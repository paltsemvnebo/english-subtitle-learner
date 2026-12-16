/** Translation provider interfaces and implementations */

import type {
  TranslationResult,
  ExtensionSettings,
  DictionaryDefinition,
} from '../types';

export interface TranslationProvider {
  name: string;
  translate(
    text: string,
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<TranslationResult>;
  /** Optional: batch translate multiple short lines in one request */
  translateBatch?(
    texts: string[],
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<string[]>;
  /** Optional: get dictionary definitions */
  getDefinitions?(
    word: string,
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<DictionaryDefinition[]>;
  /** Check if provider is configured and available */
  isAvailable(settings: ExtensionSettings): boolean;
}

/** LibreTranslate - free, self-hostable */
export class LibreTranslateProvider implements TranslationProvider {
  name = 'libretranslate';

  isAvailable(settings: ExtensionSettings): boolean {
    const url = settings.apiKeys.libretranslateUrl || 'https://libretranslate.de';
    return !!url;
  }

  async translate(
    text: string,
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<TranslationResult> {
    const url = settings.apiKeys.libretranslateUrl || 'https://libretranslate.de';
    const endpoint = `${url.replace(/\/$/, '')}/translate`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q: text,
        source: sourceLang || 'auto',
        target: targetLang,
        format: 'text',
      }),
    });

    if (!response.ok) {
      throw new Error(`LibreTranslate error: ${response.status}`);
    }

    const data = await response.json();
    return {
      sourceText: text,
      translatedText: data.translatedText,
      sourceLang: data.detectedLanguage || sourceLang,
      targetLang,
      provider: this.name,
    };
  }

  async getDefinitions(
    word: string,
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<DictionaryDefinition[]> {
    // LibreTranslate doesn't provide definitions
    return [];
  }
}

/** DeepL API - high quality, paid */
export class DeepLProvider implements TranslationProvider {
  name = 'deepl';

  isAvailable(settings: ExtensionSettings): boolean {
    return !!settings.apiKeys.deepl;
  }

  async translate(
    text: string,
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<TranslationResult> {
    const apiKey = settings.apiKeys.deepl;
    if (!apiKey) throw new Error('DeepL API key not configured');

    const isFree = !apiKey.includes(':'); // Free keys don't have colon
    const baseUrl = isFree
      ? 'https://api-free.deepl.com/v2'
      : 'https://api.deepl.com/v2';

    const params = new URLSearchParams({
      auth_key: apiKey,
      text,
      target_lang: targetLang.toUpperCase(),
    });

    if (sourceLang !== 'auto') {
      params.append('source_lang', sourceLang.toUpperCase());
    }

    const response = await fetch(`${baseUrl}/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(`DeepL error: ${response.status} - ${error.message || 'Unknown'}`);
    }

    const data = await response.json();
    const translation = data.translations[0];

    return {
      sourceText: text,
      translatedText: translation.text,
      sourceLang: translation.detected_source_language?.toLowerCase() || sourceLang,
      targetLang,
      provider: this.name,
    };
  }

  async getDefinitions(
    word: string,
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<DictionaryDefinition[]> {
    const apiKey = settings.apiKeys.deepl;
    if (!apiKey) return [];

    const isFree = !apiKey.includes(':');
    const baseUrl = isFree
      ? 'https://api-free.deepl.com/v2'
      : 'https://api.deepl.com/v2';

    const params = new URLSearchParams({
      auth_key: apiKey,
      source_lang: sourceLang.toUpperCase(),
      target_lang: targetLang.toUpperCase(),
    });

    try {
      const response = await fetch(`${baseUrl}/dictionary?${params}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ word }).toString(),
      });

      if (!response.ok) return [];

      const data = await response.json();
      return data.entries?.map((entry: any) => ({
        partOfSpeech: entry.grammar?.part_of_speech,
        definition: entry.translations[0]?.native,
        examples: entry.examples?.map((ex: any) => ({
          source: ex.source,
          target: ex.target,
        })) || [],
      })) || [];
    } catch {
      return [];
    }
  }
}

/** Google Translate (unofficial, via public endpoint) */
export class GoogleTranslateProvider implements TranslationProvider {
  name = 'google';

  isAvailable(_settings: ExtensionSettings): boolean {
    return true; // Always available (no API key needed for unofficial)
  }

  async translate(
    text: string,
    sourceLang: string,
    targetLang: string,
    _settings: ExtensionSettings
  ): Promise<TranslationResult> {
    // Use the public translate.googleapis.com endpoint
    const params = new URLSearchParams({
      client: 'gtx',
      sl: sourceLang || 'auto',
      tl: targetLang,
      dt: 't',
      q: text,
    });

    const response = await fetch(
      `https://translate.googleapis.com/translate_a/single?${params}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      }
    );

    if (!response.ok) {
      throw new Error(`Google Translate error: ${response.status}`);
    }

    const data = await response.json();
    // Response format: [[["translated", "original", ...]], ...]
    const translatedText = data[0]?.map((item: any) => item[0]).join('') || '';

    return {
      sourceText: text,
      translatedText,
      sourceLang: data[2] || sourceLang, // detected language
      targetLang,
      provider: this.name,
    };
  }

  async translateBatch(
    texts: string[],
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<string[]> {
    const clean = texts.map((t) => t.replace(/\s+/g, ' ').trim());
    if (clean.length === 0) return [];
    if (clean.length === 1) {
      const single = await this.translate(clean[0], sourceLang, targetLang, settings);
      return [single.translatedText];
    }

    try {
      const joined = clean.join('\n');
      const params = new URLSearchParams({
        client: 'gtx',
        sl: sourceLang || 'auto',
        tl: targetLang,
        dt: 't',
        q: joined,
      });

      const response = await fetch(
        `https://translate.googleapis.com/translate_a/single?${params}`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
        }
      );

      if (response.ok) {
        const data = await response.json();
        const combined = data[0]?.map((item: any) => item[0]).join('') || '';
        const lines = combined.split(/\r?\n/).map((l: string) => l.trim());
        if (lines.length === clean.length && lines.every((l: string) => l.length > 0)) {
          return lines;
        }
      }
    } catch {
      // Fall back to parallel single requests below
    }

    const fallbackResults = await Promise.all(
      clean.map((item) =>
        this.translate(item, sourceLang, targetLang, settings)
          .then((r) => r.translatedText)
          .catch(() => '')
      )
    );
    return fallbackResults;
  }
}

/** Yandex Translate */
export class YandexTranslateProvider implements TranslationProvider {
  name = 'yandex';

  isAvailable(settings: ExtensionSettings): boolean {
    return !!settings.apiKeys.yandex;
  }

  async translate(
    text: string,
    sourceLang: string,
    targetLang: string,
    settings: ExtensionSettings
  ): Promise<TranslationResult> {
    const apiKey = settings.apiKeys.yandex;
    if (!apiKey) throw new Error('Yandex API key not configured');

    const params = new URLSearchParams({
      key: apiKey,
      text,
      lang: `${sourceLang || 'auto'}-${targetLang}`,
    });

    const response = await fetch(
      `https://translate.yandex.net/api/v1.5/tr.json/translate?${params}`
    );

    if (!response.ok) {
      throw new Error(`Yandex Translate error: ${response.status}`);
    }

    const data = await response.json();
    return {
      sourceText: text,
      translatedText: data.text[0],
      sourceLang: data.lang?.split('-')[0] || sourceLang,
      targetLang,
      provider: this.name,
    };
  }
}

/** Provider factory */
export function getProvider(name: string): TranslationProvider {
  switch (name) {
    case 'libretranslate':
      return new LibreTranslateProvider();
    case 'deepl':
      return new DeepLProvider();
    case 'google':
      return new GoogleTranslateProvider();
    case 'yandex':
      return new YandexTranslateProvider();
    default:
      throw new Error(`Unknown translation provider: ${name}`);
  }
}

/** Get all available providers for current settings */
export function getAvailableProviders(settings: ExtensionSettings): TranslationProvider[] {
  const providers = [
    new LibreTranslateProvider(),
    new DeepLProvider(),
    new GoogleTranslateProvider(),
    new YandexTranslateProvider(),
  ];
  return providers.filter(p => p.isAvailable(settings));
}

/** Default provider based on settings */
export function getDefaultProvider(settings: ExtensionSettings): TranslationProvider {
  const preferred = settings.translationProvider;
  const provider = getProvider(preferred);
  if (provider.isAvailable(settings)) {
    return provider;
  }
  // Fallback to first available
  const available = getAvailableProviders(settings);
  if (available.length > 0) return available[0];
  throw new Error('No translation providers available');
}