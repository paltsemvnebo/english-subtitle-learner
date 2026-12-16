/**
 * MAIN-world bridge: intercepts subtitle network requests (fetch/XHR) and
 * reads player globals (YouTube, Uppod, etc.), forwarding them via postMessage
 * to the ISOLATED content script.
 */

(function installMainBridge() {
  const win = window as any;
  if (win.__ESL_BRIDGE_INSTALLED__) return;
  win.__ESL_BRIDGE_INSTALLED__ = true;

  const BRIDGE_SOURCE = 'ESL_MAIN_BRIDGE';

  function isNonSubtitleUrl(url: string): boolean {
    return /(?:thumbnails?|thumbs?|sprites?|storyboard|preview)/i.test(url);
  }

  function isSubtitleUrl(url: string): boolean {
    if (!url || isNonSubtitleUrl(url)) return false;
    return (
      /\.(vtt|srt|ass|ssa|webvtt)(\?|$|#)/i.test(url) ||
      /\/api\/timedtext/i.test(url) ||
      /timedtext/i.test(url) ||
      /subtitle|captions?|subs\//i.test(url) ||
      /\.m3u8(\?|$|#)/i.test(url)
    );
  }

  function inferLanguageFromLabel(label?: string): string | undefined {
    if (!label) return undefined;
    const l = label.toLowerCase();
    if (/english|англ|^en\b/i.test(l)) return 'en';
    if (/рус|russian|^ru\b/i.test(l)) return 'ru';
    if (/укр|ukrain|^uk\b|^ua\b/i.test(l)) return 'uk';
    return undefined;
  }

  function extractLabeledPlayerTracks(rawText: string): Array<{ url: string; language?: string; label: string }> {
    if (!rawText || !rawText.includes('[') || !/\.(vtt|srt|ass)/i.test(rawText)) {
      return [];
    }
    const text = rawText.replace(/\\\//g, '/');
    const regex = /\[([^\]]{1,40})\]((?:https?:)?\/\/[^"',\s\\<>]+\.(?:vtt|srt|ass)(?:\?[^"',\s\\<>]*)?)/gi;
    const found: Array<{ url: string; language?: string; label: string }> = [];
    const seen = new Set<string>();
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const label = match[1].trim();
      let trackUrl = match[2].trim();
      if (trackUrl.startsWith('//')) {
        trackUrl = `${window.location.protocol}${trackUrl}`;
      }
      if (!trackUrl || isNonSubtitleUrl(trackUrl) || seen.has(trackUrl)) continue;
      seen.add(trackUrl);
      found.push({
        url: trackUrl,
        label,
        language: inferLanguageFromLabel(label),
      });
    }
    // Skip whole-season bulk dumps
    if (found.length > 6) return [];
    return found;
  }

  function looksLikeSubtitleBody(text: string): boolean {
    if (!text || text.length < 10) return false;
    const head = text.slice(0, 500).trimStart();
    if (head.startsWith('WEBVTT')) return true;
    if (/^\d+\s*\r?\n\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(head)) return true;
    if (head.startsWith('[Script Info]')) return true;
    if (head.includes('"wireMagic"') && head.includes('"pb3"')) return true;
    if (head.startsWith('<') && (head.includes('<transcript') || head.includes('<timedtext'))) return true;
    return false;
  }

  let allowAutoActivateYouTube = true;
  let ytEnLoadedForVideoId = '';
  let ytPlayerActivatedForVideoId = '';
  let ytAutoRetryTimers: ReturnType<typeof setTimeout>[] = [];

  function getYouTubeVideoId(): string {
    if (!/youtube\.com|youtu\.be/i.test(window.location.hostname)) return '';
    try {
      const v = new URLSearchParams(window.location.search).get('v');
      if (v) return v;
      const m = window.location.pathname.match(/\/(?:shorts|embed|live)\/([^/?#]+)/);
      if (m?.[1]) return m[1];
    } catch {}
    return window.location.href;
  }

  function clearYouTubeRetryTimers() {
    for (const t of ytAutoRetryTimers) clearTimeout(t);
    ytAutoRetryTimers = [];
  }

  function markTrackIfEnglishYouTube(url: string, content: string, language?: string) {
    const vid = getYouTubeVideoId();
    if (!vid) return;
    let lang = (language || '').toLowerCase();
    if (!lang && url) {
      try {
        lang = (new URL(url, window.location.href).searchParams.get('lang') || '').toLowerCase();
      } catch {}
    }
    const isEn = lang.startsWith('en') || (!lang && /[a-zA-Z]{3,}/.test(content.slice(0, 400)));
    if (isEn && (content.includes('"events"') || content.includes('<text') || content.includes('<p ') || content.includes('WEBVTT'))) {
      ytEnLoadedForVideoId = vid;
    }
  }

  function pickEssentialYouTubeTracks(captionTracks: any[]): Array<{ url: string; language?: string; label?: string }> {
    if (!Array.isArray(captionTracks) || captionTracks.length === 0) return [];

    const normalized = captionTracks
      .filter((ct) => ct?.baseUrl)
      .map((ct) => ({
        url: String(ct.baseUrl),
        language: String(ct.languageCode || ''),
        kind: String(ct.kind || ''),
        label: ct.name?.simpleText || ct.name?.runs?.[0]?.text || undefined,
      }));

    const enManual = normalized.find(
      (t) => t.language.toLowerCase().startsWith('en') && t.kind !== 'asr'
    );
    const enAsr = normalized.find((t) => t.language.toLowerCase().startsWith('en'));
    const ruTrack =
      normalized.find((t) => t.language.toLowerCase().startsWith('ru') && t.kind !== 'asr') ||
      normalized.find((t) => t.language.toLowerCase().startsWith('ru'));

    const picked: Array<{ url: string; language?: string; label?: string }> = [];
    const seen = new Set<string>();
    for (const item of [enManual, enAsr, ruTrack]) {
      if (item && !seen.has(item.url)) {
        seen.add(item.url);
        picked.push({ url: item.url, language: item.language, label: item.label });
      }
    }
    return picked;
  }

  function activateYouTubeCaptionsTrack(expectedVid: string): boolean {
    if (!allowAutoActivateYouTube) return true;
    if (!expectedVid || ytEnLoadedForVideoId === expectedVid || ytPlayerActivatedForVideoId === expectedVid) {
      return true;
    }
    const moviePlayer = document.getElementById('movie_player') as any;
    if (!moviePlayer || typeof moviePlayer.getOption !== 'function' || typeof moviePlayer.setOption !== 'function') {
      return false;
    }

    try {
      if (typeof moviePlayer.loadModule === 'function') {
        moviePlayer.loadModule('captions');
      }
      const tracklist = moviePlayer.getOption('captions', 'tracklist');
      if (!Array.isArray(tracklist) || tracklist.length === 0) {
        return false;
      }

      const enTrack =
        tracklist.find((t: any) => String(t?.languageCode || '').toLowerCase() === 'en' && t?.kind !== 'asr') ||
        tracklist.find((t: any) => String(t?.languageCode || '').toLowerCase().startsWith('en') && t?.kind !== 'asr') ||
        tracklist.find((t: any) => String(t?.languageCode || '').toLowerCase().startsWith('en'));

      if (!enTrack) {
        // Video has no English captions at all
        ytPlayerActivatedForVideoId = expectedVid;
        return true;
      }

      const currentTrack = moviePlayer.getOption('captions', 'track');
      const currentLang = String(currentTrack?.languageCode || '').toLowerCase();
      if (!currentLang.startsWith('en')) {
        moviePlayer.setOption('captions', 'track', {
          languageCode: enTrack.languageCode,
          ...(enTrack.kind ? { kind: enTrack.kind } : {}),
          ...(enTrack.vssId ? { vssId: enTrack.vssId } : {}),
        });
      }
      ytPlayerActivatedForVideoId = expectedVid;
      return true;
    } catch {
      return false;
    }
  }

  function scheduleYouTubeAutoActivation(forceRetry = false) {
    const vid = getYouTubeVideoId();
    if (!vid || !allowAutoActivateYouTube) return;
    if (forceRetry && ytPlayerActivatedForVideoId === vid && ytEnLoadedForVideoId !== vid) {
      ytPlayerActivatedForVideoId = '';
    }
    if (ytEnLoadedForVideoId === vid || ytPlayerActivatedForVideoId === vid) return;

    clearYouTubeRetryTimers();
    const delays = [350, 1000, 2200, 4000];
    for (const delay of delays) {
      const timer = setTimeout(() => {
        if (getYouTubeVideoId() !== vid) return;
        activateYouTubeCaptionsTrack(vid);
      }, delay);
      ytAutoRetryTimers.push(timer);
    }
  }

  function emitSubtitleResponse(url: string, content: string, contentType?: string | null) {
    if (!content) return;
    if (isNonSubtitleUrl(url)) return;

    // Extract PlayerJS / HDRezka / Uppod [Label]url subtitle lists from dynamic player JSON/JS responses
    const labeledTracks = extractLabeledPlayerTracks(content);
    if (labeledTracks.length > 0) {
      for (const t of labeledTracks) {
        fetchAndEmitTrack(t.url, t.language, t.label);
      }
    }
    // If this is an HLS master/media playlist with subtitle tracks, extract their URLs
    if (content.includes('#EXTM3U') && content.includes('TYPE=SUBTITLES')) {
      const lines = content.split(/\r?\n/);
      for (const line of lines) {
        if (line.includes('TYPE=SUBTITLES')) {
          const uriMatch = line.match(/URI="([^"]+)"/);
          const langMatch = line.match(/LANGUAGE="([^"]+)"/);
          const nameMatch = line.match(/NAME="([^"]+)"/);
          if (uriMatch?.[1]) {
            try {
              const absUrl = new URL(uriMatch[1], url).href;
              window.postMessage(
                {
                  source: BRIDGE_SOURCE,
                  type: 'HLS_SUBTITLE_PLAYLIST',
                  payload: { url: absUrl, language: langMatch?.[1], label: nameMatch?.[1] },
                },
                '*'
              );
            } catch {}
          }
        }
      }
      return;
    }

    // If this is an HLS subtitle segment playlist (.m3u8 containing .vtt/.webvtt segments), fetch segments
    if (content.includes('#EXTM3U') && /\.(vtt|webvtt)/i.test(content)) {
      const lines = content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      for (const seg of lines.slice(0, 200)) {
        try {
          const segUrl = new URL(seg, url).href;
          fetchAndEmitTrack(segUrl, undefined, 'HLS Subtitles');
        } catch {}
      }
      return;
    }

    // Intercept YouTube player JSON responses (initial & SPA navigation)
    if (/youtubei\/v\d+\/player/i.test(url) && content.includes('captionTracks')) {
      try {
        const ytJson = JSON.parse(content);
        const captionTracks = ytJson?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        for (const t of pickEssentialYouTubeTracks(captionTracks)) {
          fetchAndEmitTrack(t.url, t.language, t.label);
        }
        scheduleYouTubeAutoActivation();
      } catch {}
    }

    if (!isSubtitleUrl(url) && !looksLikeSubtitleBody(content)) return;
    markTrackIfEnglishYouTube(url, content);
    window.postMessage(
      {
        source: BRIDGE_SOURCE,
        type: 'SUBTITLE_RESPONSE',
        payload: { url, content, contentType: contentType || '' },
      },
      '*'
    );
  }

  // Intercept fetch
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = async function (...args: Parameters<typeof fetch>): Promise<Response> {
      const response = await originalFetch.apply(this, args);
      try {
        const input = args[0];
        const url =
          typeof input === 'string'
            ? input
            : input instanceof Request
              ? input.url
              : String(input);

        if (isSubtitleUrl(url) || /json|vtt|text|xml/i.test(response.headers.get('content-type') || '')) {
          const cloned = response.clone();
          cloned
            .text()
            .then((text) => emitSubtitleResponse(url, text, response.headers.get('content-type')))
            .catch(() => {});
        }
      } catch {
        // Never break page fetch
      }
      return response;
    };
  }

  // Intercept XMLHttpRequest
  const OriginalXHR = window.XMLHttpRequest;
  if (OriginalXHR) {
    const origOpen = OriginalXHR.prototype.open;
    const origSend = OriginalXHR.prototype.send;

    OriginalXHR.prototype.open = function (method: string, url: string | URL, ...rest: any[]) {
      (this as any).__eslUrl = typeof url === 'string' ? url : url.toString();
      return origOpen.apply(this, [method, url, ...rest] as any);
    };

    OriginalXHR.prototype.send = function (...args: any[]) {
      this.addEventListener('load', function () {
        try {
          const url: string = (this as any).__eslUrl || this.responseURL || '';
          let responseText = '';
          if (this.responseType === '' || this.responseType === 'text') {
            responseText = this.responseText;
          } else if (this.responseType === 'json' && this.response) {
            responseText = JSON.stringify(this.response);
          } else if (this.responseType === 'arraybuffer' && this.response instanceof ArrayBuffer) {
            responseText = new TextDecoder().decode(this.response);
          }
          if (responseText) {
            emitSubtitleResponse(url, responseText, this.getResponseHeader('content-type'));
          }
        } catch {
          // Ignore cross-origin or binary responses
        }
      });
      return origSend.apply(this, args as any);
    };
  }

  // Extract player globals (YouTube ytInitialPlayerResponse / movie_player, Uppod, PlayerJS)
  const fetchedPlayerUrls = new Set<string>();

  async function fetchAndEmitTrack(url: string, language?: string, label?: string) {
    if (!url || fetchedPlayerUrls.has(url)) return;
    fetchedPlayerUrls.add(url);
    try {
      const fetchUrl =
        url.includes('youtube.com/api/timedtext') && !url.includes('fmt=')
          ? `${url}&fmt=json3`
          : url;
      const resp = await originalFetch(fetchUrl);
      if (!resp.ok) {
        if (url.includes('youtube.com/api/timedtext')) scheduleYouTubeAutoActivation();
        return;
      }
      const text = await resp.text();
      if (!text || text.trim().length < 5) {
        // YouTube returns 0 bytes when &pot= PoToken is required -> activate via movie_player
        if (url.includes('youtube.com/api/timedtext')) {
          fetchedPlayerUrls.delete(url);
          scheduleYouTubeAutoActivation();
        }
        return;
      }
      markTrackIfEnglishYouTube(fetchUrl, text, language);
      window.postMessage(
        {
          source: BRIDGE_SOURCE,
          type: 'SUBTITLE_RESPONSE',
          payload: { url: fetchUrl, content: text, language, label },
        },
        '*'
      );
    } catch {
      // Fallback: let isolated script know the URL
      window.postMessage(
        {
          source: BRIDGE_SOURCE,
          type: 'PLAYER_TRACK_URLS',
          payload: [{ url, language, label }],
        },
        '*'
      );
    }
  }

  function scanPlayerGlobals() {
    try {
      const tracks: Array<{ url: string; language?: string; label?: string }> = [];

      // YouTube: movie_player.getPlayerResponse() works even after SPA navigation
      const moviePlayer = document.getElementById('movie_player') as any;
      const ytResp =
        (typeof moviePlayer?.getPlayerResponse === 'function' ? moviePlayer.getPlayerResponse() : null) ||
        win.ytInitialPlayerResponse;

      const captionTracks = ytResp?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (Array.isArray(captionTracks)) {
        tracks.push(...pickEssentialYouTubeTracks(captionTracks));
        scheduleYouTubeAutoActivation();
      } else if (getYouTubeVideoId()) {
        scheduleYouTubeAutoActivation();
      }

      // Uppod / generic global playlist
      const uppodSubs = win.uppod?.playlist?.subtitles;
      if (Array.isArray(uppodSubs)) {
        for (const sub of uppodSubs) {
          const url = sub?.file || sub?.url;
          if (url) {
            tracks.push({ url, language: sub.lang || sub.language, label: sub.label || sub.title });
          }
        }
      }

      for (const t of tracks) {
        fetchAndEmitTrack(t.url, t.language, t.label);
      }
    } catch {
      // Ignore
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data?.source === 'ESL_ISOLATED' && event.data?.type === 'SCAN_PLAYER_GLOBALS') {
      if (typeof event.data?.payload?.allowAutoActivate === 'boolean') {
        allowAutoActivateYouTube = event.data.payload.allowAutoActivate;
      }
      scanPlayerGlobals();
      if (event.data?.payload?.forceYouTubeEnglish) {
        scheduleYouTubeAutoActivation(true);
      }
    }
  });

  window.addEventListener('yt-navigate-finish', () => {
    setTimeout(scanPlayerGlobals, 350);
  });

  // Initial scan once DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(scanPlayerGlobals, 450));
  } else {
    setTimeout(scanPlayerGlobals, 450);
  }
})();
