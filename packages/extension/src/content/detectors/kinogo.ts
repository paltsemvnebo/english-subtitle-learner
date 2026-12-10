/** KinoGo subtitle detector */

import { BaseSiteAdapter } from './base';
import { siteAdapterRegistry } from './base';
import type { SubtitleDetectionResult, SubtitleTrack } from '../../shared/types';
import { parseSubtitles } from '../parsers';

const KINOGO_HOSTNAMES = [
  'kinogo-films.org',
  'kinogo-films.vip',
  'kinogo.cc',
  'kinogo.by',
  'kinogo.net',
];

export class KinoGoAdapter extends BaseSiteAdapter {
  constructor() {
    super({
      hostname: KINOGO_HOSTNAMES,
      name: 'KinoGo',
      videoSelector: '#player video, .uppod-video video, .jwplayer video, video[data-player]',
      subtitleSelector: 'track[kind="subtitles"]',
      usesShadowDOM: false,
      subtitleUrlAttribute: 'data-subtitle',
      ocrFallback: false,
    });
  }

  matches(): boolean {
    return KINOGO_HOSTNAMES.some(h => window.location.hostname.includes(h));
  }

  async detect(): Promise<SubtitleDetectionResult> {
    const video = this.findVideoElement();
    if (!video) {
      return { tracks: [] };
    }

    const tracks: SubtitleTrack[] = [];

    // 1. Check standard track elements
    const trackElements = this.findTrackElements(video);
    for (const track of trackElements) {
      tracks.push(this.convertTextTrack(track, 'track'));
    }

    // 2. KinoGo often has subtitle URLs in player config or data attributes
    const configTracks = await this.extractFromPlayerConfig();
    tracks.push(...configTracks);

    // 3. Check for subtitle URLs in data attributes
    const subtitleUrls = this.findSubtitleUrlsInDOM();
    for (const url of subtitleUrls) {
      const content = await this.fetchSubtitleContent(url);
      if (content) {
        const parsed = parseSubtitles(content, url);
        if (parsed) {
          tracks.push(parsed);
        }
      }
    }

    // 4. Scan network requests
    const networkTracks = await this.scanPerformanceEntries();
    tracks.push(...networkTracks);

    return {
      tracks,
      videoElement: video,
      activeTrackIndex: tracks.length > 0 ? 0 : undefined,
    };
  }

  private async extractFromPlayerConfig(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      const possibleConfigs = [
        (window as any).uppod,
        (window as any).jwplayer,
        (window as any).playerConfig,
        (window as any).videoConfig,
        (window as any).__INITIAL_STATE__,
      ];

      for (const config of possibleConfigs) {
        if (!config) continue;
        const subtitleData = this.findSubtitlesInConfig(config);
        for (const sd of subtitleData) {
          if (sd.url) {
            const content = await this.fetchSubtitleContent(sd.url);
            if (content) {
              const parsed = parseSubtitles(content, sd.url);
              if (parsed) {
                tracks.push(parsed);
              }
            }
          }
        }
      }

      // Check script tags
      const scriptTracks = await this.extractFromScripts();
      tracks.push(...scriptTracks);

    } catch (e) {
      console.debug('[KinoGoAdapter] Config extraction failed:', e);
    }

    return tracks;
  }

  private async extractFromScripts(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      const scripts = document.querySelectorAll('script:not([src])');
      for (const script of scripts) {
        const content = script.textContent || '';
        const urls = this.extractSubtitleUrlsFromText(content);
        for (const url of urls) {
          if (tracks.some(t => t.url === url)) continue;
          const subtitleContent = await this.fetchSubtitleContent(url);
          if (subtitleContent) {
            const parsed = parseSubtitles(subtitleContent, url);
            if (parsed) {
              tracks.push(parsed);
            }
          }
        }
      }
    } catch (e) {
      console.debug('[KinoGoAdapter] Script extraction failed:', e);
    }

    return tracks;
  }

  private extractSubtitleUrlsFromText(text: string): string[] {
    const urls: string[] = [];
    const patterns = [
      /["']([^"']+\.(?:vtt|srt|ass|json))["']/g,
      /["']([^"']*subtitle[^"']*\.(?:vtt|srt|ass|json))["']/g,
      /file["']?\s*:\s*["']([^"']+\.(?:vtt|srt|ass|json))["']/g,
      /subtitles?["']?\s*:\s*["']([^"']+)["']/g,
    ];

    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const url = match[1];
        if (url && (url.includes('.vtt') || url.includes('.srt') || url.includes('.ass') || url.includes('.json'))) {
          try {
            const absoluteUrl = new URL(url, window.location.origin).href;
            urls.push(absoluteUrl);
          } catch {
            urls.push(url);
          }
        }
      }
    }

    return [...new Set(urls)];
  }

  private findSubtitlesInConfig(config: any): Array<{ url: string; language?: string; label?: string }> {
    const results: Array<{ url: string; language?: string; label?: string }> = [];

    function traverse(obj: any, path: string = '') {
      if (!obj || typeof obj !== 'object') return;

      const keys = Object.keys(obj);
      for (const key of keys) {
        const value = obj[key];
        const newPath = path ? `${path}.${key}` : key;
        const lowerPath = newPath.toLowerCase();

        if (typeof value === 'string' && (value.includes('.vtt') || value.includes('.srt') || value.includes('.json') || value.includes('.ass'))) {
          if (lowerPath.includes('subtitle') || lowerPath.includes('caption') || lowerPath.includes('sub') || lowerPath.includes('track')) {
            results.push({ url: value, language: 'en' });
          }
        }

        if (value && typeof value === 'object') {
          if (value.file && (value.file.includes('.vtt') || value.file.includes('.srt'))) {
            results.push({
              url: value.file,
              language: value.language || value.lang || 'en',
              label: value.label || value.name,
            });
          }
          if (value.url && (value.url.includes('.vtt') || value.url.includes('.srt'))) {
            results.push({
              url: value.url,
              language: value.language || value.lang || 'en',
              label: value.label || value.name,
            });
          }
          if (!Array.isArray(value) || value.length < 50) {
            traverse(value, newPath);
          }
        }
      }
    }

    traverse(config);
    return results;
  }

  private findSubtitleUrlsInDOM(): string[] {
    const urls: string[] = [];
    const selectors = [
      '[data-subtitle]',
      '[data-subtitles]',
      '[data-captions]',
      '[data-track]',
      'video[data-subtitle]',
      '.player-subtitles [data-src]',
      '.subtitle-selector option[value]',
    ];

    for (const selector of selectors) {
      const elements = document.querySelectorAll(selector);
      for (const el of elements) {
        const url = el.getAttribute('data-subtitle') ||
                   el.getAttribute('data-subtitles') ||
                   el.getAttribute('data-captions') ||
                   el.getAttribute('data-track') ||
                   el.getAttribute('data-src') ||
                   el.getAttribute('value');
        if (url && (url.includes('.vtt') || url.includes('.srt') || url.includes('.json'))) {
          urls.push(url);
        }
      }
    }

    return [...new Set(urls)];
  }

  private async scanPerformanceEntries(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const subtitleExtensions = ['.vtt', '.srt', '.ass', '.json'];

      for (const entry of entries) {
        const url = entry.name;
        const isSubtitle = subtitleExtensions.some(ext => url.includes(ext));
        if (!isSubtitle) continue;

        if (tracks.some(t => t.url === url)) continue;

        const content = await this.fetchSubtitleContent(url);
        if (content) {
          const parsed = parseSubtitles(content, url);
          if (parsed) {
            tracks.push(parsed);
          }
        }
      }
    } catch (e) {
      console.debug('[KinoGoAdapter] Performance scan failed:', e);
    }

    return tracks;
  }
}

siteAdapterRegistry.register(new KinoGoAdapter());