/** Base classes for site-specific subtitle detectors */

import type { SubtitleTrack, SubtitleDetectionResult } from '../../shared/types';

export interface SiteAdapterConfig {
  hostname: string | string[] | RegExp;
  name: string;
  /** CSS selector for video element */
  videoSelector?: string;
  /** CSS selector for subtitle container/track */
  subtitleSelector?: string;
  /** Whether this site uses Shadow DOM for subtitles */
  usesShadowDOM?: boolean;
  /** Custom attribute where subtitle URL might be stored */
  subtitleUrlAttribute?: string;
  /** Enable OCR fallback for this site */
  ocrFallback?: boolean;
}

export interface SubtitleSource {
  type: 'track' | 'network' | 'dom' | 'shadow-dom' | 'attribute';
  element?: Element;
  url?: string;
  track?: TextTrack;
}

/** Base Site Adapter */
export abstract class BaseSiteAdapter {
  protected config: SiteAdapterConfig;

  constructor(config: SiteAdapterConfig) {
    this.config = config;
  }

  get name(): string {
    return this.config.name;
  }

  get hostname(): string | string[] | RegExp {
    return this.config.hostname;
  }

  /** Check if this adapter matches the current page */
  matches(): boolean {
    if (typeof this.config.hostname === 'string') {
      return window.location.hostname.includes(this.config.hostname);
    }
    if (Array.isArray(this.config.hostname)) {
      return this.config.hostname.some(h => window.location.hostname.includes(h));
    }
    return this.config.hostname.test(window.location.hostname);
  }

  /** Find video element on the page (with fallback across document and open shadow roots) */
  findVideoElement(): HTMLVideoElement | null {
    if (this.config.videoSelector) {
      const selected = document.querySelector(this.config.videoSelector) as HTMLVideoElement | null;
      if (selected) return selected;
    }

    const videos: HTMLVideoElement[] = Array.from(document.querySelectorAll('video'));
    const walkShadow = (root: Document | ShadowRoot | Element) => {
      const els = root.querySelectorAll('*');
      for (const el of els) {
        if ((el as HTMLElement).shadowRoot) {
          const sr = (el as HTMLElement).shadowRoot!;
          videos.push(...Array.from(sr.querySelectorAll('video')));
          walkShadow(sr);
        }
      }
    };
    if (videos.length === 0) {
      walkShadow(document);
    }

    if (videos.length === 0) return null;
    if (videos.length === 1) return videos[0];

    let best = videos[0];
    let bestArea = 0;
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        best = v;
      }
    }
    return best;
  }

  /** Find subtitle tracks from <track> elements */
  findTrackElements(video?: HTMLVideoElement): TextTrack[] {
    const tracks: TextTrack[] = [];
    const videoEl = video || this.findVideoElement();

    if (videoEl?.textTracks) {
      for (const track of videoEl.textTracks) {
        if (track.kind === 'subtitles' || track.kind === 'captions') {
          tracks.push(track);
        }
      }
    }

    // Also check for standalone track elements
    const selector = this.config.subtitleSelector || 'track[kind="subtitles"], track[kind="captions"]';
    const trackElements = document.querySelectorAll(selector);
    for (const el of trackElements) {
      const trackEl = el as HTMLTrackElement;
      if (trackEl.track) tracks.push(trackEl.track);
    }

    return tracks;
  }

  /** Extract subtitle URL from DOM attributes */
  findSubtitleUrlFromDOM(): string | null {
    if (!this.config.subtitleUrlAttribute) return null;

    const elements = document.querySelectorAll(`[${this.config.subtitleUrlAttribute}]`);
    for (const el of elements) {
      const url = el.getAttribute(this.config.subtitleUrlAttribute!);
      if (url && (url.includes('.vtt') || url.includes('.srt') || url.includes('.ass') || url.includes('.json'))) {
        return url;
      }
    }
    return null;
  }

  /** Search Shadow DOM for subtitles */
  findSubtitlesInShadowDOM(root: Element | Document | ShadowRoot = document): TextTrack[] {
    const tracks: TextTrack[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);

    while (walker.nextNode()) {
      const node = walker.currentNode as Element;
      if (node.shadowRoot) {
        const shadowTracks = this.findTrackElementsInRoot(node.shadowRoot);
        tracks.push(...shadowTracks);
        // Recurse into nested shadow roots
        tracks.push(...this.findSubtitlesInShadowDOM(node.shadowRoot));
      }
    }

    return tracks;
  }

  protected findTrackElementsInRoot(root: Document | ShadowRoot): TextTrack[] {
    const tracks: TextTrack[] = [];
    const videos = root.querySelectorAll('video');
    for (const video of videos) {
      if (video.textTracks) {
        for (const track of video.textTracks) {
          if (track.kind === 'subtitles' || track.kind === 'captions') {
            tracks.push(track);
          }
        }
      }
    }
    return tracks;
  }

  /** Main detection method - override in subclasses */
  abstract detect(): Promise<SubtitleDetectionResult>;

  /** Convert TextTrack to our SubtitleTrack format */
  protected convertTextTrack(track: TextTrack, source: SubtitleSource['type'] = 'track'): SubtitleTrack {
    const cues: SubtitleTrack['cues'] = [];

    if (track.cues) {
      for (let i = 0; i < track.cues.length; i++) {
        const cue = track.cues[i] as VTTCue;
        cues.push({
          startTime: cue.startTime,
          endTime: cue.endTime,
          text: cue.text || '',
        });
      }
    }

    const mappedSource: SubtitleTrack['source'] =
      source === 'network' ? 'network-vtt' : source === 'dom' || source === 'shadow-dom' ? 'dom-extraction' : 'track-element';

    return {
      id: `${source}-${track.language || 'unknown'}-${Date.now()}`,
      label: track.label || undefined,
      language: track.language || 'en',
      kind: track.kind as SubtitleTrack['kind'],
      cues,
      source: mappedSource,
    };
  }

  /** Fetch subtitle content from URL */
  protected async fetchSubtitleContent(url: string): Promise<string | null> {
    try {
      const response = await fetch(url, {
        credentials: 'omit', // Don't send cookies for CORS
        headers: {
          'Accept': 'text/vtt, text/srt, application/json, */*',
        },
      });
      if (!response.ok) return null;
      return await response.text();
    } catch {
      return null;
    }
  }
}

/** Registry for site adapters */
export class SiteAdapterRegistry {
  private adapters: BaseSiteAdapter[] = [];

  register(adapter: BaseSiteAdapter): void {
    this.adapters.push(adapter);
  }

  getAdapterForCurrentSite(): BaseSiteAdapter | null {
    for (const adapter of this.adapters) {
      if (adapter.matches()) {
        return adapter;
      }
    }
    return null;
  }

  getAllAdapters(): BaseSiteAdapter[] {
    return [...this.adapters];
  }
}

// Global registry instance
export const siteAdapterRegistry = new SiteAdapterRegistry();