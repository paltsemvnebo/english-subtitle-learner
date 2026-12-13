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
    return false;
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

    if (!isSubtitleUrl(url) && !looksLikeSubtitleBody(content)) return;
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
          if (this.responseType === '' || this.responseType === 'text') {
            emitSubtitleResponse(url, this.responseText, this.getResponseHeader('content-type'));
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
      if (!resp.ok) return;
      const text = await resp.text();
      if (!text) return;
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
        for (const ct of captionTracks) {
          if (ct?.baseUrl) {
            tracks.push({
              url: ct.baseUrl,
              language: ct.languageCode,
              label: ct.name?.simpleText || ct.name?.runs?.[0]?.text,
            });
          }
        }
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
      scanPlayerGlobals();
    }
  });

  // Initial scan once DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(scanPlayerGlobals, 500));
  } else {
    setTimeout(scanPlayerGlobals, 500);
  }
})();
