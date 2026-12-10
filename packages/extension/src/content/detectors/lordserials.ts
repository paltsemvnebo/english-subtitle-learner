/** LordSerials subtitle detector */

import { BaseSiteAdapter } from './base';
import { siteAdapterRegistry } from './base';
import type { SubtitleDetectionResult, SubtitleTrack } from '../../shared/types';
import { parseSubtitles } from '../parsers';

export class LordSerialsAdapter extends BaseSiteAdapter {
  constructor() {
    super({
      hostname: 'lordserials.fan',
      name: 'LordSerials',
      videoSelector: '#player video, .uppod-video video, video[data-uppod]',
      subtitleSelector: 'track[kind="subtitles"]',
      usesShadowDOM: false,
      subtitleUrlAttribute: 'data-subtitle',
      ocrFallback: false,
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

    // 2. LordSerials often stores subtitle URLs in player config
    const configTracks = await this.extractFromPlayerConfig();
    tracks.push(...configTracks);

    // 3. Check for subtitle URLs in data attributes on video/container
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

    // 4. Scan network requests for subtitle files
    const networkTracks = await this.scanPerformanceEntries();
    tracks.push(...networkTracks);

    return {
      tracks,
      videoElement: video,
      activeTrackIndex: tracks.length > 0 ? 0 : undefined,
    };
  }

  /** Extract subtitle info from LordSerials player configuration */
  private async extractFromPlayerConfig(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      // LordSerials often uses Uppod player with config in global variables
      const possibleConfigs = [
        (window as any).uppod,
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

      // Also check for Uppod playlist structure
      if ((window as any).uppod && (window as any).uppod.playlist) {
        const playlist = (window as any).uppod.playlist;
        if (playlist.subtitles && Array.isArray(playlist.subtitles)) {
          for (const sub of playlist.subtitles) {
            if (sub.file || sub.url) {
              const content = await this.fetchSubtitleContent(sub.file || sub.url);
              if (content) {
                const parsed = parseSubtitles(content, sub.file || sub.url);
                if (parsed) {
                  tracks.push(parsed);
                }
              }
            }
          }
        }
      }
    } catch (e) {
      console.debug('[LordSerialsAdapter] Config extraction failed:', e);
    }

    return tracks;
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

        // Check for subtitle URL patterns
        if (typeof value === 'string' && (value.includes('.vtt') || value.includes('.srt') || value.includes('.json') || value.includes('.ass'))) {
          if (lowerPath.includes('subtitle') || lowerPath.includes('caption') || lowerPath.includes('sub')) {
            results.push({ url: value, language: 'en' });
          }
        }

        // Check for subtitle objects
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
          // Recurse (avoid huge objects)
          if (!Array.isArray(value) || value.length < 50) {
            traverse(value, newPath);
          }
        }
      }
    }

    traverse(config);
    return results;
  }

  /** Find subtitle URLs in DOM attributes */
  private findSubtitleUrlsInDOM(): string[] {
    const urls: string[] = [];
    const selectors = [
      '[data-subtitle]',
      '[data-subtitles]',
      '[data-captions]',
      '[data-track]',
      'video[data-subtitle]',
      '.player-subtitles [data-src]',
    ];

    for (const selector of selectors) {
      const elements = document.querySelectorAll(selector);
      for (const el of elements) {
        const url = el.getAttribute('data-subtitle') ||
                   el.getAttribute('data-subtitles') ||
                   el.getAttribute('data-captions') ||
                   el.getAttribute('data-track') ||
                   el.getAttribute('data-src');
        if (url && (url.includes('.vtt') || url.includes('.srt') || url.includes('.json'))) {
          urls.push(url);
        }
      }
    }

    return [...new Set(urls)]; // deduplicate
  }

  /** Scan performance entries for subtitle file requests */
  private async scanPerformanceEntries(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const subtitleExtensions = ['.vtt', '.srt', '.ass', '.json'];

      for (const entry of entries) {
        const url = entry.name;
        const isSubtitle = subtitleExtensions.some(ext => url.includes(ext));
        if (!isSubtitle) continue;

        // Filter for likely subtitle URLs from this domain
        if (!url.includes('lordserials') && !url.includes('cdn') && !url.includes('static')) continue;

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
      console.debug('[LordSerialsAdapter] Performance scan failed:', e);
    }

    return tracks;
  }
}

siteAdapterRegistry.register(new LordSerialsAdapter());