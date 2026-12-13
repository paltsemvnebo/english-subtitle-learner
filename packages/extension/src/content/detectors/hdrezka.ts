/** HDRezka / Rezka mirrors subtitle detector */

import { BaseSiteAdapter } from './base';
import { siteAdapterRegistry } from './base';
import type { SubtitleDetectionResult, SubtitleTrack } from '../../shared/types';
import { parseSubtitles } from '../parsers';

const REZKA_HOSTNAMES = [
  'hdrezka.film',
  'hello-rezka.tv',
  'rezka.ag',
  'rezka.cc',
  'rezka.me',
  'rezka.tv',
];

export class HDRezkaAdapter extends BaseSiteAdapter {
  constructor() {
    super({
      hostname: REZKA_HOSTNAMES,
      name: 'HDRezka',
      videoSelector: '#player video, .uppod-video video, .jwplayer video, video[id*="player"]',
      subtitleSelector: 'track[kind="subtitles"]',
      usesShadowDOM: true,
      ocrFallback: true,
    });
  }

  matches(): boolean {
    const host = window.location.hostname.toLowerCase();
    return REZKA_HOSTNAMES.some(h => host.includes(h)) || /rezka/i.test(host);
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

    // 2. HDRezka stores subtitle info in player config (often encrypted/obfuscated)
    const configTracks = await this.extractFromPlayerConfig();
    tracks.push(...configTracks);

    // 3. Shadow DOM (Rezka uses custom player with shadow DOM)
    if (this.config.usesShadowDOM) {
      const shadowTracks = this.findSubtitlesInShadowDOM();
      for (const track of shadowTracks) {
        tracks.push(this.convertTextTrack(track, 'shadow-dom'));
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

  /** Extract subtitle info from HDRezka player configuration */
  private async extractFromPlayerConfig(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      // HDRezka often uses Uppod or JWPlayer with config in various places
      const possibleSources = [
        // Global player instances
        (window as any).uppod,
        (window as any).jwplayer,
        (window as any).player,
        (window as any).videoPlayer,
        // Config objects
        (window as any).playerConfig,
        (window as any).videoConfig,
        (window as any).__INITIAL_STATE__,
        (window as any).REZKA_CONFIG,
        // Data attributes on player container
      ];

      for (const source of possibleSources) {
        if (!source) continue;
        const subtitleData = this.findSubtitlesInConfig(source);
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

      // Also check script tags for inline config
      const scriptTracks = await this.extractFromScripts();
      tracks.push(...scriptTracks);

    } catch (e) {
      console.debug('[HDRezkaAdapter] Config extraction failed:', e);
    }

    return tracks;
  }

  /** Extract subtitle URLs from script tags */
  private async extractFromScripts(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      const scripts = document.querySelectorAll('script:not([src])');
      for (const script of scripts) {
        const content = script.textContent || '';
        // Look for subtitle URLs in inline scripts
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
      console.debug('[HDRezkaAdapter] Script extraction failed:', e);
    }

    return tracks;
  }

  private extractSubtitleUrlsFromText(text: string): string[] {
    const urls: string[] = [];
    // Match URLs ending with subtitle extensions
    const patterns = [
      /["']([^"']+\.(?:vtt|srt|ass|json))["']/g,
      /["']([^"']*subtitle[^"']*\.(?:vtt|srt|ass|json))["']/g,
      /["']([^"']*caption[^"']*\.(?:vtt|srt|ass|json))["']/g,
      /subtitles?["']?\s*:\s*["']([^"']+)["']/g,
      /captions?["']?\s*:\s*["']([^"']+)["']/g,
      /file["']?\s*:\s*["']([^"']+\.(?:vtt|srt|ass|json))["']/g,
    ];

    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const url = match[1];
        if (url && (url.includes('.vtt') || url.includes('.srt') || url.includes('.ass') || url.includes('.json'))) {
          // Make absolute URL if relative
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

        // Check for subtitle URL patterns
        if (typeof value === 'string' && (value.includes('.vtt') || value.includes('.srt') || value.includes('.json') || value.includes('.ass'))) {
          if (lowerPath.includes('subtitle') || lowerPath.includes('caption') || lowerPath.includes('sub') || lowerPath.includes('track')) {
            results.push({ url: value, language: 'en' });
          }
        }

        // Check for subtitle objects
        if (value && typeof value === 'object') {
          // Uppod playlist format
          if (value.playlist && Array.isArray(value.playlist)) {
            for (const item of value.playlist) {
              if (item.subtitles && Array.isArray(item.subtitles)) {
                for (const sub of item.subtitles) {
                  if (sub.file || sub.url) {
                    results.push({
                      url: sub.file || sub.url,
                      language: sub.language || sub.lang || 'en',
                      label: sub.label || sub.name,
                    });
                  }
                }
              }
            }
          }

          // Direct subtitle properties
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

  /** Scan performance entries for subtitle file requests */
  private async scanPerformanceEntries(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const subtitleExtensions = ['.vtt', '.srt', '.ass', '.json'];

      for (const entry of entries) {
        const url = entry.name;
        if (/(?:thumbnails?|thumbs?|sprites?|storyboard|preview)/i.test(url)) continue;
        const isSubtitle = subtitleExtensions.some(ext => url.includes(ext));
        if (!isSubtitle) continue;

        // Filter for likely subtitle URLs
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
      console.debug('[HDRezkaAdapter] Performance scan failed:', e);
    }

    return tracks;
  }
}

siteAdapterRegistry.register(new HDRezkaAdapter());