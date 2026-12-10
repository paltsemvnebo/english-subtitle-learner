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

  /** Extract subtitle info from ytInitialData */
  private async extractFromYTInitialData(): Promise<SubtitleTrack[]> {
    const tracks: SubtitleTrack[] = [];

    try {
      // ytInitialData is loaded in a script tag
      const scripts = document.querySelectorAll('script');
      for (const script of scripts) {
        const content = script.textContent || '';
        if (content.includes('ytInitialData') || content.includes('ytcfg')) {
          // Try to extract caption tracks from the data
          const captionTracks = this.parseCaptionTracks(content);
          for (const ct of captionTracks) {
            if (ct.url) {
              const subtitleContent = await this.fetchSubtitleContent(ct.url);
              if (subtitleContent) {
                const parsed = parseSubtitles(subtitleContent, ct.url);
                if (parsed) {
                  tracks.push(parsed);
                }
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

  private parseCaptionTracks(data: string): Array<{ url: string; language: string; label?: string }> {
    const tracks: Array<{ url: string; language: string; label?: string }> = [];

    // Look for captionTracks in various formats
    const patterns = [
      /"captionTracks"\s*:\s*(\[.*?\])/,
      /"captions"\s*:\s*\{.*?"playerCaptionsTracklistRenderer"\s*:\s*\{.*?"captionTracks"\s*:\s*(\[.*?\])/,
    ];

    for (const pattern of patterns) {
      const match = data.match(pattern);
      if (match) {
        try {
          const captionData = JSON.parse(match[1]);
          for (const ct of captionData) {
            if (ct.baseUrl || ct.url) {
              tracks.push({
                url: ct.baseUrl || ct.url,
                language: ct.languageCode || ct.language || 'en',
                label: ct.name?.simpleText || ct.name || undefined,
              });
            }
          }
        } catch {
          // Ignore parse errors
        }
      }
    }

    return tracks;
  }
}

// Register the adapter
siteAdapterRegistry.register(new YouTubeAdapter());