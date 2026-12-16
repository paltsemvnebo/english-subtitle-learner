/** YouTube-specific subtitle detector */

import { BaseSiteAdapter } from './base';
import { siteAdapterRegistry } from './base';
import type { SubtitleDetectionResult, SubtitleTrack } from '../../shared/types';
import { parseSubtitles } from '../parsers';

export class YouTubeAdapter extends BaseSiteAdapter {
  constructor() {
    super({
      hostname: 'youtube.com',
      name: 'YouTube',
      videoSelector: '#movie_player video, .html5-video-player video',
      subtitleSelector: 'track[kind="subtitles"]',
      usesShadowDOM: false,
    });
  }

  async detect(): Promise<SubtitleDetectionResult> {
    const video = this.findVideoElement();
    if (!video) {
      return { tracks: [] };
    }

    const tracks: SubtitleTrack[] = [];

    // 1. Check standard <track> elements
    const trackElements = this.findTrackElements(video);
    for (const track of trackElements) {
      tracks.push(this.convertTextTrack(track, 'track'));
    }

    // 2. YouTube also loads subtitles via network (timedtext)
    // We can't easily intercept those from content script, but we can try to find them in ytInitialData
    const networkTracks = await this.extractFromYTInitialData();
    tracks.push(...networkTracks);

    // 3. If no tracks found but video has textTracks property with modes
    if (tracks.length === 0 && video.textTracks) {
      for (const track of video.textTracks) {
        if (track.mode !== 'disabled' && (track.kind === 'subtitles' || track.kind === 'captions')) {
          tracks.push(this.convertTextTrack(track, 'track'));
        }
      }
    }

    return {
      tracks,
      videoElement: video,
      activeTrackIndex: tracks.length > 0 ? 0 : undefined,
    };
  }

  /** Extract subtitle info from ytInitialPlayerResponse / ytInitialData */
  private async extractFromYTInitialData(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      const scripts = document.querySelectorAll('script');
      for (const script of scripts) {
        const content = script.textContent || '';
        if (
          content.includes('captionTracks') &&
          (content.includes('ytInitialPlayerResponse') || content.includes('ytInitialData') || content.includes('ytcfg'))
        ) {
          const captionTracks = this.parseCaptionTracks(content);
          const enManual = captionTracks.find((t) => t.language.toLowerCase().startsWith('en') && !t.isAsr);
          const enAsr = captionTracks.find((t) => t.language.toLowerCase().startsWith('en'));
          const ruTrack = captionTracks.find((t) => t.language.toLowerCase().startsWith('ru'));

          const prioritized = [enManual, enAsr, ruTrack].filter(
            (item, idx, arr): item is NonNullable<typeof item> =>
              !!item && arr.findIndex((x) => x?.url === item.url) === idx
          );

          for (const ct of prioritized) {
            const fetchUrl = ct.url.includes('fmt=') ? ct.url : `${ct.url}&fmt=json3`;
            const subtitleContent = await this.fetchSubtitleContent(fetchUrl);
            if (subtitleContent && subtitleContent.trim().length > 5) {
              const parsed = parseSubtitles(subtitleContent, fetchUrl);
              if (parsed && parsed.cues.length > 0) {
                parsed.language = ct.language || parsed.language;
                if (ct.label) parsed.label = ct.label;
                tracks.push(parsed);
              }
            }
          }
        }
      }
    } catch (e) {
      console.debug('[YouTubeAdapter] Failed to parse ytInitialData:', e);
    }

    return tracks;
  }

  private parseCaptionTracks(
    data: string
  ): Array<{ url: string; language: string; label?: string; isAsr?: boolean }> {
    const tracks: Array<{ url: string; language: string; label?: string; isAsr?: boolean }> = [];
    const marker = '"captionTracks":';
    const idx = data.indexOf(marker);
    if (idx === -1) return tracks;

    const arrStart = data.indexOf('[', idx + marker.length);
    if (arrStart === -1) return tracks;

    // Extract balanced JSON array (strings inside "runs":[...] contain nested brackets)
    let depth = 0;
    let inString = false;
    let escaped = false;
    let arrEnd = -1;
    for (let i = arrStart; i < data.length && i < arrStart + 40000; i++) {
      const ch = data[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          arrEnd = i;
          break;
        }
      }
    }

    if (arrEnd === -1) return tracks;

    try {
      const captionData = JSON.parse(data.slice(arrStart, arrEnd + 1));
      if (Array.isArray(captionData)) {
        for (const ct of captionData) {
          if (ct?.baseUrl || ct?.url) {
            tracks.push({
              url: ct.baseUrl || ct.url,
              language: ct.languageCode || ct.language || 'en',
              label: ct.name?.simpleText || ct.name?.runs?.[0]?.text || undefined,
              isAsr: ct.kind === 'asr',
            });
          }
        }
      }
    } catch {
      // Ignore parse errors
    }

    return tracks;
  }
}

// Register the adapter
siteAdapterRegistry.register(new YouTubeAdapter());