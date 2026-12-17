/** Background service worker - handles dictionary, translation, settings, sync */

import type {
  ExtensionSettings,
  SavedWord,
  WordContext,
  ExtensionMessage,
  TranslationResult,
} from '../shared/types';
import { getDefaultProvider } from '../shared/translation';
import { syncWithGist } from '../shared/sync/gist';
import { createSyncCode, syncWithCloudflare } from '../shared/sync/cloudflare';

// Default settings
const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  targetLanguage: 'ru',
  sourceLanguage: 'en',
  translationProvider: 'google',
  apiKeys: {},
  ui: {
    trigger: 'click',
    tooltipPosition: 'auto',
    theme: 'system',
    fontSize: 14,
    autoPause: true,
    pauseOnHover: true,
    showSubtitleOverlay: true,
    subtitleMode: 'dual',
    subtitleScale: 1,
    subtitleOffset: { x: 0, y: 0 },
    hideNativeSubtitles: true,
    blurTranslation: false,
  },
  sites: {},
  sync: {
    enabled: true,
    provider: 'cloudflare',
  },
};

// In-memory cache (persisted to storage)
let settingsCache: ExtensionSettings = DEFAULT_SETTINGS;
let dictionaryCache: SavedWord[] = [];
let dictionaryDirty = false;
let lastSyncTimestamp = 0;

const SYNC_ALARM_NAME = 'esl-sync-batch';
const SYNC_INTERVAL_MS = 5 * 60 * 1000;

// Register listeners synchronously at top-level (MV3 requirement)
setupMessageListener();
setupAlarms();

const initPromise = init();

// Initialize
async function init(): Promise<void> {
  await loadSettings();
  await loadDictionary();
  updateActionBadge();
  if (dictionaryDirty && Date.now() - lastSyncTimestamp >= SYNC_INTERVAL_MS) {
    void maybeRunScheduledSync();
  } else if (dictionaryDirty) {
    ensureSyncAlarm();
  }
  console.log('[ESL] Background initialized');
}

function updateActionBadge(): void {
  try {
    if (settingsCache.enabled === false) {
      chrome.action.setBadgeText({ text: 'OFF' });
      chrome.action.setBadgeBackgroundColor({ color: '#475569' });
    } else {
      chrome.action.setBadgeText({ text: '' });
    }
  } catch {}
}

// Load settings from storage
async function loadSettings(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.sync.get('esl_settings', (result) => {
      if (result.esl_settings) {
        settingsCache = {
          ...DEFAULT_SETTINGS,
          ...result.esl_settings,
          apiKeys: { ...DEFAULT_SETTINGS.apiKeys, ...(result.esl_settings.apiKeys || {}) },
          ui: { ...DEFAULT_SETTINGS.ui, ...(result.esl_settings.ui || {}) },
        };
      }
      resolve();
    });
  });
}

// Save settings to storage
async function saveSettings(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.sync.set({ esl_settings: settingsCache }, resolve);
  });
}

// Load dictionary from storage.local (plus persisted dirty/sync timestamps for MV3 wakeups)
async function loadDictionary(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.get(
      ['esl_dictionary', 'esl_dictionary_dirty', 'esl_last_sync_ts'],
      (result) => {
        if (Array.isArray(result.esl_dictionary)) {
          dictionaryCache = result.esl_dictionary;
        }
        dictionaryDirty = Boolean(result.esl_dictionary_dirty);
        lastSyncTimestamp = typeof result.esl_last_sync_ts === 'number' ? result.esl_last_sync_ts : 0;
        resolve();
      }
    );
  });
}

// Save dictionary to storage
async function saveDictionary(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.set(
      {
        esl_dictionary: dictionaryCache,
        esl_dictionary_dirty: dictionaryDirty,
        esl_last_sync_ts: lastSyncTimestamp,
      },
      resolve
    );
  });
}

function persistSyncMeta(): void {
  try {
    chrome.storage.local.set({
      esl_dictionary_dirty: dictionaryDirty,
      esl_last_sync_ts: lastSyncTimestamp,
    });
  } catch {}
}

function ensureSyncAlarm(): void {
  try {
    chrome.alarms?.get(SYNC_ALARM_NAME, (existing) => {
      if (!existing) {
        chrome.alarms.create(SYNC_ALARM_NAME, { delayInMinutes: 5, periodInMinutes: 5 });
      }
    });
  } catch {}
}

function markDictionaryDirty(): void {
  dictionaryDirty = true;
  persistSyncMeta();
  ensureSyncAlarm();
}

// Generate UUID
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

// Set up message listener
function setupMessageListener(): void {
  chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
    handleMessage(message, sender).then(sendResponse).catch(err => {
      console.error('[ESL] Message handler error:', err);
      sendResponse({ error: err.message });
    });
    return true;
  });
}

// Handle messages
async function handleMessage(message: ExtensionMessage, sender: chrome.runtime.MessageSender): Promise<any> {
  await initPromise;
  switch (message.type) {
    case 'GET_SUBTITLES':
      // Forward to content script
      return forwardToContentScript(message, sender.tab?.id);

    case 'TRANSLATE_WORD':
      return await translateWord(message.payload.word, message.payload.context);

    case 'TRANSLATE_BATCH':
      return await translateBatch(message.payload.texts);

    case 'EXPLAIN_WITH_AI':
      return await explainWithAI(message.payload);

    case 'SAVE_WORD':
      return await saveWord(message.payload);

    case 'GET_DICTIONARY':
      return getDictionary(message.payload);

    case 'DELETE_WORD':
      return await deleteWord(message.payload.id);

    case 'EXPORT_DICTIONARY':
      return exportDictionary();

    case 'IMPORT_DICTIONARY':
      return await importDictionary(message.payload);

    case 'GET_SETTINGS':
      return { settings: settingsCache };

    case 'SETTINGS_CHANGED':
      settingsCache = {
        ...settingsCache,
        ...message.payload,
        apiKeys: { ...settingsCache.apiKeys, ...(message.payload?.apiKeys || {}) },
        ui: { ...settingsCache.ui, ...(message.payload?.ui || {}) },
        sync: { ...settingsCache.sync, ...(message.payload?.sync || {}) },
      };
      await saveSettings();
      updateActionBadge();
      // Notify all content scripts
      notifyContentScripts('SETTINGS_CHANGED', message.payload);
      return { success: true, settings: settingsCache };

    case 'SYNC_NOW':
      if (message.payload?.provider === 'cloudflare' || (!message.payload?.githubToken && settingsCache.sync?.provider === 'cloudflare')) {
        return await syncDictionary({
          provider: 'cloudflare',
          syncCode: message.payload?.syncCode,
          workerUrl: message.payload?.workerUrl,
        });
      }
      if (message.payload?.githubToken) {
        settingsCache = {
          ...settingsCache,
          sync: {
            ...settingsCache.sync,
            enabled: true,
            provider: 'github-gist',
            config: {
              ...(settingsCache.sync?.config || {}),
              githubToken: message.payload.githubToken,
              gistId: message.payload.gistId || settingsCache.sync?.config?.gistId,
            },
          },
        };
        await saveSettings();
      }
      return await syncDictionary();

    case 'PING':
      return { pong: true, source: 'background' };

    default:
      return { error: 'Unknown message type' };
  }
}

// Forward message to content script
function forwardToContentScript(message: ExtensionMessage, tabId?: number): Promise<any> {
  return new Promise((resolve, reject) => {
    if (!tabId) {
      reject(new Error('No tab ID'));
      return;
    }
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });
}

// Notify all content scripts
function notifyContentScripts(type: string, payload: any): void {
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, { type, payload, requestId: Date.now().toString(), timestamp: Date.now() })
          .catch(() => {}); // Ignore errors for tabs without content script
      }
    }
  });
}

const bgTranslationCache = new Map<string, string>();
const MAX_BG_CACHE = 3000;

function setBgCache(key: string, value: string): void {
  if (bgTranslationCache.size >= MAX_BG_CACHE) {
    const firstKey = bgTranslationCache.keys().next().value;
    if (firstKey !== undefined) bgTranslationCache.delete(firstKey);
  }
  bgTranslationCache.set(key, value);
}

// Translate word
async function translateWord(word: string, context?: string): Promise<TranslationResult> {
  const provider = getDefaultProvider(settingsCache);
  const src = settingsCache.sourceLanguage || 'en';
  const tgt = settingsCache.targetLanguage || 'ru';
  const cacheKey = `${provider.name}:${src}:${tgt}:${word}`;
  const cached = bgTranslationCache.get(cacheKey);
  if (cached && !context) {
    return {
      sourceText: word,
      translatedText: cached,
      sourceLang: src,
      targetLang: tgt,
      provider: provider.name,
    };
  }

  try {
    const result = await provider.translate(word, src, tgt, settingsCache);
    if (result?.translatedText) {
      setBgCache(cacheKey, result.translatedText);
    }

    // Get definitions if available
    if (provider.getDefinitions) {
      const definitions = await provider.getDefinitions(word, src, tgt, settingsCache);
      if (definitions.length > 0) {
        (result as any).definitions = definitions;
      }
    }

    return result;
  } catch (error) {
    console.error('[ESL] Translation failed:', error);
    throw error;
  }
}

// Batch translate upcoming subtitle lines ahead of playback
async function translateBatch(texts: string[]): Promise<{ translations: Record<string, string> }> {
  const provider = getDefaultProvider(settingsCache);
  const src = settingsCache.sourceLanguage || 'en';
  const tgt = settingsCache.targetLanguage || 'ru';
  const translations: Record<string, string> = {};
  const missing: string[] = [];

  for (const raw of texts) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = `${provider.name}:${src}:${tgt}:${clean}`;
    const cached = bgTranslationCache.get(key);
    if (cached) {
      translations[clean] = cached;
    } else if (!missing.includes(clean)) {
      missing.push(clean);
    }
  }

  if (missing.length === 0) {
    return { translations };
  }

  try {
    const translatedList = provider.translateBatch
      ? await provider.translateBatch(missing, src, tgt, settingsCache)
      : await Promise.all(
          missing.map((item) =>
            provider
              .translate(item, src, tgt, settingsCache)
              .then((r) => r.translatedText)
              .catch(() => '')
          )
        );

    missing.forEach((clean, idx) => {
      const tr = translatedList[idx]?.trim();
      if (tr) {
        setBgCache(`${provider.name}:${src}:${tgt}:${clean}`, tr);
        translations[clean] = tr;
      }
    });
  } catch (error) {
    console.error('[ESL] Batch translation failed:', error);
  }

  return { translations };
}

// Explain slang / idioms / contextual meaning via OpenRouter (user-provided key)
async function explainWithAI(payload: {
  text: string;
  sentence?: string;
  targetLang?: string;
}): Promise<{ explanation: string; model: string }> {
  const apiKey = settingsCache.apiKeys?.openrouter?.trim();
  if (!apiKey) {
    throw new Error('Добавь OpenRouter API Key в настройках расширения');
  }

  const model = settingsCache.ui?.openrouterModel?.trim() || 'google/gemini-2.0-flash-exp:free';
  const targetLang = payload.targetLang || settingsCache.targetLanguage || 'ru';
  const userContent = payload.sentence
    ? `Фраза/слово: "${payload.text}"\nКонтекст из фильма/сериала: "${payload.sentence}"`
    : `Фраза/слово: "${payload.text}"`;

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://paltsemvnebo.github.io/english-subtitle-learner/',
      'X-Title': 'English Subtitle Learner',
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 240,
      messages: [
        {
          role: 'system',
          content:
            `Ты эксперт по живому разговорному английскому из фильмов и сериалов. Отвечай на языке "${targetLang}" (русский, если ru). ` +
            'Объясни значение слова или фразы именно в этом контексте: есть ли здесь сленг, идиома, фразовый глагол или скрытый оттенок. ' +
            'Пиши кратко, по делу, максимум 3 короткие строки без лишних вступлений и markdown-заголовков.',
        },
        {
          role: 'user',
          content: userContent,
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenRouter ошибка (${res.status}): ${errText.slice(0, 120) || 'проверь ключ'}`);
  }

  const data = await res.json();
  const explanation = data?.choices?.[0]?.message?.content?.trim();
  if (!explanation) {
    throw new Error('Пустой ответ от OpenRouter');
  }

  return { explanation, model };
}

// Save word to dictionary
async function saveWord(wordData: Omit<SavedWord, 'id' | 'createdAt' | 'updatedAt'>): Promise<SavedWord> {
  const now = Date.now();
  const word: SavedWord = {
    ...wordData,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
  };

  // Check if word already exists (by word + context)
  const existingIndex = dictionaryCache.findIndex(w =>
    w.word.toLowerCase() === word.word.toLowerCase() &&
    w.context.pageUrl === word.context.pageUrl &&
    Math.abs(w.context.timestamp - word.context.timestamp) < 5000
  );

  if (existingIndex >= 0) {
    // Update existing
    dictionaryCache[existingIndex] = { ...dictionaryCache[existingIndex], ...word, updatedAt: now };
  } else {
    // Add new
    dictionaryCache.unshift(word);
  }

  await saveDictionary();
  markDictionaryDirty();
  return word;
}

// Get dictionary with pagination/search
function getDictionary(params: { limit?: number; offset?: number; search?: string }): { words: SavedWord[]; total: number } {
  let words = [...dictionaryCache].sort((a, b) => b.createdAt - a.createdAt);

  if (params.search) {
    const search = params.search.toLowerCase();
    words = words.filter(w =>
      w.word.toLowerCase().includes(search) ||
      w.translation.toLowerCase().includes(search) ||
      w.context.sentence.toLowerCase().includes(search)
    );
  }

  const total = words.length;
  const offset = params.offset || 0;
  const limit = params.limit || 50;

  return {
    words: words.slice(offset, offset + limit),
    total,
  };
}

// Delete word
async function deleteWord(id: string): Promise<{ success: boolean }> {
  const index = dictionaryCache.findIndex(w => w.id === id);
  if (index >= 0) {
    dictionaryCache.splice(index, 1);
    await saveDictionary();
    markDictionaryDirty();
    return { success: true };
  }
  return { success: false };
}

// Export dictionary as JSON
function exportDictionary(): string {
  return JSON.stringify(dictionaryCache, null, 2);
}

// Import dictionary from JSON
async function importDictionary(jsonString: string): Promise<{ imported: number; errors: string[] }> {
  try {
    const imported = JSON.parse(jsonString);
    if (!Array.isArray(imported)) {
      return { imported: 0, errors: ['Invalid format: expected array'] };
    }

    let count = 0;
    const errors: string[] = [];

    for (const item of imported) {
      try {
        // Validate required fields
        if (!item.word || !item.translation || !item.context) {
          errors.push(`Skipping invalid item: missing required fields`);
          continue;
        }

        // Ensure IDs are unique
        if (!item.id || dictionaryCache.some(w => w.id === item.id)) {
          item.id = generateId();
        }

        if (!item.createdAt) item.createdAt = Date.now();
        if (!item.updatedAt) item.updatedAt = Date.now();

        dictionaryCache.unshift(item);
        count++;
      } catch (e) {
        errors.push(`Error importing item: ${e}`);
      }
    }

    await saveDictionary();
    if (count > 0) markDictionaryDirty();
    return { imported: count, errors };
  } catch (e) {
    return { imported: 0, errors: [`Parse error: ${e}`] };
  }
}

// Context menus
function setupContextMenus(): void {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'esl-translate-selection',
      title: 'Перевести через English Subtitle Learner',
      contexts: ['selection'],
    });

    chrome.contextMenus.create({
      id: 'esl-add-to-dictionary',
      title: 'Добавить в словарь English Subtitle Learner',
      contexts: ['selection'],
    });
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  await initPromise;
  if (!tab?.id) return;

  const text = info.selectionText?.trim();
  if (!text) return;

  if (info.menuItemId === 'esl-translate-selection') {
    try {
      const result = await translateWord(text);
      chrome.tabs
        .sendMessage(tab.id, {
          type: 'SHOW_TRANSLATION',
          payload: { word: text, translation: result },
          requestId: Date.now().toString(),
          timestamp: Date.now(),
        })
        .catch(() => {
          chrome.notifications.create({
            type: 'basic',
            iconUrl: chrome.runtime.getURL('src/assets/icons/icon-48.png'),
            title: text,
            message: result.translatedText,
          });
        });
    } catch (e) {
      console.error('[ESL] Context menu translate failed:', e);
    }
  } else if (info.menuItemId === 'esl-add-to-dictionary') {
    try {
      const result = await translateWord(text);
      await saveWord({
        word: text,
        translation: result.translatedText,
        context: {
          sentence: text,
          timestamp: Date.now(),
          pageUrl: tab.url || '',
        },
      });
      chrome.notifications.create({
        type: 'basic',
        iconUrl: chrome.runtime.getURL('src/assets/icons/icon-48.png'),
        title: 'English Subtitle Learner',
        message: `«${text}» добавлено в словарь`,
      });
    } catch (e) {
      console.error('[ESL] Context menu add failed:', e);
    }
  }
});

// Handle extension install/update
chrome.runtime.onInstalled.addListener((details) => {
  setupContextMenus();
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/options/index.html') });
  }
});

chrome.runtime.onStartup?.addListener(() => {
  setupContextMenus();
});

function setupAlarms(): void {
  try {
    chrome.alarms?.onAlarm.addListener(async (alarm) => {
      if (alarm.name !== SYNC_ALARM_NAME) return;
      await initPromise;
      await maybeRunScheduledSync();
    });
  } catch {}
}

async function maybeRunScheduledSync(): Promise<void> {
  if (
    dictionaryDirty &&
    settingsCache.sync.enabled &&
    settingsCache.sync.provider !== 'none' &&
    (settingsCache.sync.config?.syncCode || settingsCache.sync.config?.githubToken)
  ) {
    await syncDictionary();
  }
  if (!dictionaryDirty) {
    try {
      chrome.alarms?.clear(SYNC_ALARM_NAME);
    } catch {}
  }
}

async function syncDictionary(override?: {
  provider?: string;
  syncCode?: string;
  workerUrl?: string;
}): Promise<{ success: boolean; count?: number; gistId?: string; syncCode?: string; error?: string }> {
  const provider = override?.provider || settingsCache.sync?.provider;
  if (!settingsCache.sync?.enabled && !override?.provider) {
    return { success: false, error: 'Sync is disabled' };
  }

  if (provider === 'cloudflare') {
    try {
      const existingCode = override?.syncCode?.trim() || settingsCache.sync?.config?.syncCode?.trim();
      const workerUrl = override?.workerUrl?.trim() || settingsCache.sync?.config?.workerUrl?.trim();

      const result = existingCode
        ? await syncWithCloudflare(existingCode, dictionaryCache, workerUrl)
        : await createSyncCode(dictionaryCache, workerUrl);

      dictionaryCache = result.words;
      dictionaryDirty = false;
      lastSyncTimestamp = Date.now();
      await saveDictionary();

      if (result.code && result.code !== settingsCache.sync?.config?.syncCode) {
        settingsCache = {
          ...settingsCache,
          sync: {
            ...settingsCache.sync,
            enabled: true,
            provider: 'cloudflare',
            config: {
              ...(settingsCache.sync?.config || {}),
              syncCode: result.code,
              ...(workerUrl ? { workerUrl } : {}),
            },
          },
        };
        await saveSettings();
      }

      return { success: true, count: dictionaryCache.length, syncCode: result.code };
    } catch (err: any) {
      console.error('[ESL] Cloudflare sync failed:', err);
      return { success: false, error: err?.message || 'Cloudflare sync failed' };
    }
  }

  const token = settingsCache.sync?.config?.githubToken;
  if (provider !== 'github-gist' || !token) {
    return { success: false, error: 'Sync is not configured' };
  }
  try {
    const result = await syncWithGist(token, settingsCache.sync.config?.gistId, dictionaryCache);
    dictionaryCache = result.words;
    dictionaryDirty = false;
    lastSyncTimestamp = Date.now();
    await saveDictionary();
    if (result.gistId && result.gistId !== settingsCache.sync.config?.gistId) {
      settingsCache = {
        ...settingsCache,
        sync: {
          ...settingsCache.sync,
          config: { ...(settingsCache.sync.config || {}), gistId: result.gistId },
        },
      };
      await saveSettings();
    }
    return { success: true, count: dictionaryCache.length, gistId: result.gistId };
  } catch (err: any) {
    console.error('[ESL] Gist sync failed:', err);
    return { success: false, error: err?.message || 'Sync failed' };
  }
}

// Start async storage hydration
void initPromise;