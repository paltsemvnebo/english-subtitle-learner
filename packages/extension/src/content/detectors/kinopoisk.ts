/** Kinopoisk-specific subtitle detector */

import { BaseSiteAdapter } from './base';
import { siteAdapterRegistry } from './base';
import type { SubtitleDetectionResult, SubtitleTrack } from '../../shared/types';
import { parseSubtitles } from '../parsers';

export class KinopoiskAdapter extends BaseSiteAdapter {
  constructor() {
    super({
      hostname: 'kinopoisk.ru',
      name: 'Kinopoisk',
      videoSelector: 'video[data-player-video], .video-player__video video, #player video',
      subtitleSelector: 'track[kind="subtitles"]',
      usesShadowDOM: true,
      subtitleUrlAttribute: 'data-subtitle-url',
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

    // 2. Shadow DOM (Kinopoisk uses custom player with shadow DOM)
    if (this.config.usesShadowDOM) {
      const shadowTracks = this.findSubtitlesInShadowDOM();
      for (const track of shadowTracks) {
        tracks.push(this.convertTextTrack(track, 'shadow-dom'));
      }
    }

    // 3. Look for subtitle data in player config (often in window.__KP_CONFIG__ or similar)
    const configTracks = await this.extractFromPlayerConfig();
    tracks.push(...configTracks);

    // 4. Check for subtitle URL in data attributes
    const subtitleUrl = this.findSubtitleUrlFromDOM();
    if (subtitleUrl) {
      const content = await this.fetchSubtitleContent(subtitleUrl);
      if (content) {
        const parsed = parseSubtitles(content, subtitleUrl);
        if (parsed) {
          tracks.push(parsed);
        }
      }
    }

    return {
      tracks,
      videoElement: video,
      activeTrackIndex: tracks.length > 0 ? 0 : undefined,
    };
  }

  /** Extract subtitle info from Kinopoisk player configuration */
  private async extractFromPlayerConfig(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      // Kinopoisk often stores player config in global variables
      const possibleConfigs = [
        (window as any).__KP_CONFIG__,
        (window as any).__KP_PLAYER_CONFIG__,
        (window as any).kinopoiskPlayerConfig,
        (window as any).playerConfig,
      ];

      for (const config of possibleConfigs) {
        if (!config) continue;

        // Look for subtitles in various config structures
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

      // Also check React props on player container
      const playerContainer = document.querySelector('[data-player-container], .video-player, #player');
      if (playerContainer) {
        // Try to find React fiber with subtitle data
        const fiberKey = Object.keys(playerContainer).find(k => k.startsWith('__reactFiber'));
        if (fiberKey) {
          // This is complex and fragile - better to rely on network interception
        }
      }
    } catch (e) {
      console.debug('[KinopoiskAdapter] Config extraction failed:', e);
    }

    return tracks;
  }

  private findSubtitlesInConfig(config: any): Array<{ url: string; language?: string; label?: string }> {
    const results: Array<{ url: string; language?: string; label?: string }> = [];

    function traverse(obj: any, path: string = '') {
      if (!obj || typeof obj !== 'object') return;

      // Look for subtitle-related keys
      const keys = Object.keys(obj);
      for (const key of keys) {
        const value = obj[key];
        const newPath = path ? `${path}.${key}` : key;

        // Check for subtitle URL patterns
        if (typeof value === 'string' && (value.includes('.vtt') || value.includes('.srt') || value.includes('.json'))) {
          if (newPath.toLowerCase().includes('subtitle') || newPath.toLowerCase().includes('caption')) {
            results.push({ url: value, language: 'en' });
          }
        }

        // Check for subtitle objects
        if (value && typeof value === 'object') {
          if (value.url && (value.url.includes('.vtt') || value.url.includes('.srt'))) {
            results.push({
              url: value.url,
              language: value.language || value.lang || 'en',
              label: value.label || value.name,
            });
          }
          // Recurse
          if (!Array.isArray(value) || value.length < 100) {
            traverse(value, newPath);
          }
        }
      }
    }

    traverse(config);
    return results;
  }
}

// Register the adapter
siteAdapterRegistry.register(new KinopoiskAdapter());