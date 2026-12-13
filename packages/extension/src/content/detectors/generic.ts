/** Generic fallback subtitle detector - works on any site with standard HTML5 video */

import { BaseSiteAdapter } from './base';
import { siteAdapterRegistry } from './base';
import type { SubtitleDetectionResult, SubtitleTrack } from '../../shared/types';
import { parseSubtitles } from '../parsers';

export class GenericAdapter extends BaseSiteAdapter {
  constructor() {
    super({
      hostname: /.*/, // Matches any hostname
      name: 'Generic HTML5 Video',
      videoSelector: 'video',
      subtitleSelector: 'track[kind="subtitles"], track[kind="captions"]',
      usesShadowDOM: true,
      ocrFallback: true,
    });
  }

  /** This adapter always matches but has lowest priority */
  matches(): boolean {
    return true;
  }

  async detect(): Promise<SubtitleDetectionResult> {
    const video = this.findVideoElement();
    if (!video) {
      return { tracks: [] };
    }

    const tracks: SubtitleTrack[] = [];

    // 1. Standard <track> elements (also fetch <track src="..."> directly in case mode === 'disabled')
    const trackElements = this.findTrackElements(video);
    for (const track of trackElements) {
      if (track.mode === 'disabled') {
        track.mode = 'hidden';
      }
      const converted = this.convertTextTrack(track, 'track');
      if (converted.cues.length > 0) {
        tracks.push(converted);
      }
    }

    const trackDomEls = document.querySelectorAll('track[src]');
    for (const el of trackDomEls) {
      const src = el.getAttribute('src');
      if (!src || tracks.some((t) => t.url === src)) continue;
      const content = await this.fetchSubtitleContent(src);
      if (content) {
        const parsed = parseSubtitles(content, src);
        if (parsed && parsed.cues.length > 0) {
          parsed.language = el.getAttribute('srclang') || parsed.language;
          parsed.label = el.getAttribute('label') || parsed.label;
          tracks.push(parsed);
        }
      }
    }

    // 2. Shadow DOM (common in modern players)
    if (this.config.usesShadowDOM) {
      const shadowTracks = this.findSubtitlesInShadowDOM();
      for (const track of shadowTracks) {
        tracks.push(this.convertTextTrack(track, 'shadow-dom'));
      }
    }

    // 3. Look for subtitle URLs in data attributes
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

    // 4. Scan network requests for subtitle files (via performance API)
    const networkTracks = await this.scanPerformanceEntries();
    tracks.push(...networkTracks);

    return {
      tracks,
      videoElement: video,
      activeTrackIndex: tracks.length > 0 ? 0 : undefined,
    };
  }

  /** Scan performance entries for subtitle file requests */
  private async scanPerformanceEntries(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const subtitleExtensions = ['.vtt', '.srt', '.ass', '.ssa', '.ttml', '.json'];

      for (const entry of entries) {
        const url = entry.name;
        if (/(?:thumbnails?|thumbs?|sprites?|storyboard|preview)/i.test(url)) continue;
        const isSubtitle = subtitleExtensions.some(ext => url.includes(ext));
        if (!isSubtitle) continue;

        // Avoid duplicates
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
      console.debug('[GenericAdapter] Performance scan failed:', e);
    }

    return tracks;
  }
}

// Register with lowest priority (last)
siteAdapterRegistry.register(new GenericAdapter());