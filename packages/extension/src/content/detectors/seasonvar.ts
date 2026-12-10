/** Seasonvar subtitle detector */

import { BaseSiteAdapter } from './base';
import { siteAdapterRegistry } from './base';
import type { SubtitleDetectionResult, SubtitleTrack } from '../../shared/types';
import { parseSubtitles } from '../parsers';

export class SeasonvarAdapter extends BaseSiteAdapter {
  constructor() {
    super({
      hostname: 'seasonvar.ru',
      name: 'Seasonvar',
      videoSelector: '#player video, .uppod-video video, video[id*="player"]',
      subtitleSelector: 'track[kind="subtitles"]',
      usesShadowDOM: false,
      subtitleUrlAttribute: 'data-subtitle',
      ocrFallback: true,
    });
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

    // 2. Seasonvar often embeds subtitles in m3u8 playlist or player config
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

    // 5. Check for m3u8 with embedded subtitles
    const m3u8Tracks = await this.extractFromM3U8();
    tracks.push(...m3u8Tracks);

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
        (window as any).playerConfig,
        (window as any).videoConfig,
        (window as any).__INITIAL_STATE__,
        (window as any).seasonvarConfig,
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
      console.debug('[SeasonvarAdapter] Config extraction failed:', e);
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
      console.debug('[SeasonvarAdapter] Script extraction failed:', e);
    }

    return tracks;
  }

  /** Extract subtitles from m3u8 playlist (Seasonvar often uses HLS with embedded subtitles) */
  private async extractFromM3U8(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      // Find video source URLs
      const video = this.findVideoElement();
      if (!video) return tracks;

      const src = video.currentSrc || video.src;
      if (!src || !src.includes('.m3u8')) return tracks;

      // Fetch and parse m3u8
      const m3u8Content = await this.fetchSubtitleContent(src);
      if (!m3u8Content) return tracks;

      // Look for subtitle streams in m3u8
      const subtitleUrls = this.parseM3U8ForSubtitles(m3u8Content, src);
      for (const subUrl of subtitleUrls) {
        const content = await this.fetchSubtitleContent(subUrl);
        if (content) {
          const parsed = parseSubtitles(content, subUrl);
          if (parsed) {
            tracks.push(parsed);
          }
        }
      }
    } catch (e) {
      console.debug('[SeasonvarAdapter] M3U8 extraction failed:', e);
    }

    return tracks;
  }

  private parseM3U8ForSubtitles(m3u8: string, baseUrl: string): string[] {
    const urls: string[] = [];
    const lines = m3u8.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Look for EXT-X-MEDIA with TYPE=SUBTITLES
      if (line.startsWith('#EXT-X-MEDIA:') && line.includes('TYPE=SUBTITLES')) {
        const uriMatch = line.match(/URI="([^"]+)"/);
        if (uriMatch) {
          try {
            urls.push(new URL(uriMatch[1], baseUrl).href);
          } catch {
            urls.push(uriMatch[1]);
          }
        }
      }

      // Also check for segment lines that might be subtitle segments
      if (line.includes('.vtt') || line.includes('.srt')) {
        try {
          urls.push(new URL(line, baseUrl).href);
        } catch {
          urls.push(line);
        }
      }
    }

    return [...new Set(urls)];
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
      'select[name="subtitle"] option[value]',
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
      console.debug('[SeasonvarAdapter] Performance scan failed:', e);
    }

    return tracks;
  }
}

siteAdapterRegistry.register(new SeasonvarAdapter());