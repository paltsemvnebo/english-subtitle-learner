/** Main content script (ISOLATED world) - orchestrates subtitle detection, overlay, and background messaging */

import { siteAdapterRegistry } from './detectors';
import { isNonDialogueTrack, parseSubtitles } from './parsers';
import { getOverlay, SubtitleBar, type SubtitleDisplayMode } from './overlay';
import type {
  ExtensionSettings,
  SubtitleTrack,
  SubtitleCue,
  TranslationResult,
  SavedWord,
  ExtensionMessage,
} from '../shared/types';

// Global state
let currentSettings: ExtensionSettings = getDefaultSettings();
let currentSubtitles: SubtitleTrack[] = [];
let activeTrackIndex = 0;
let currentCues: SubtitleCue[] = [];
let activeVideo: HTMLVideoElement | null = null;
let pausedByOverlay = false;
let pausedByHover = false;
let isHoveringBar = false;
let isHoveringOverlay = false;
let overlayOpenedByHover = false;
let hoverDismissTimer: ReturnType<typeof setTimeout> | null = null;
let activeLookupSeq = 0;
let subtitleUpdateInterval: ReturnType<typeof setInterval> | null = null;
let isInitialized = false;

const trackedVideos = new WeakSet<HTMLVideoElement>();
const seenUrls = new Set<string>();
const cueTranslationCache = new Map<string, string>();
const inFlightTranslations = new Set<string>();

let subtitleBar: SubtitleBar | null = null;
let currentMode: SubtitleDisplayMode = 'dual';
let suppressOutsideClickUntil = 0;

function getDefaultSettings(): ExtensionSettings {
  return {
    enabled: true,
    targetLanguage: 'ru',
    sourceLanguage: 'en',
    translationProvider: 'google',
    apiKeys: {},
    ui: {
      trigger: 'click',
      tooltipPosition: 'auto',
      theme: 'system',
      fontSize: 14,
      autoPause: true,
      pauseOnHover: true,
      showSubtitleOverlay: true,
      subtitleMode: 'dual',
      subtitleScale: 1,
      subtitleOffset: { x: 0, y: 0 },
      hideNativeSubtitles: true,
    },
    sites: {},
    sync: {
      enabled: true,
      provider: 'cloudflare',
    },
  };
}

function sendRuntimeMessage<T = any>(message: Omit<ExtensionMessage, 'requestId' | 'timestamp'> & Record<string, any>): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        ...message,
        requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: Date.now(),
      },
      (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else if (response?.error) {
          reject(new Error(response.error));
        } else {
          resolve(response);
        }
      }
    );
  });
}

// Initialize content script
async function init(): Promise<void> {
  if (isInitialized) return;
  isInitialized = true;

  await loadSettings();
  currentMode = currentSettings.ui.subtitleMode || 'dual';
  setupSubtitleBar();
  updateNativeCaptionsVisibility();
  setupMainBridgeListener();
  setupMessageListener();
  setupGlobalClickDismiss();
  setupKeyboardNavigation();

  // Ask MAIN bridge to scan player globals (and auto-enable English captions on YouTube)
  window.postMessage(
    {
      source: 'ESL_ISOLATED',
      type: 'SCAN_PLAYER_GLOBALS',
      payload: {
        allowAutoActivate:
          currentSettings.enabled !== false && currentSettings.ui.showSubtitleOverlay !== false,
      },
    },
    '*'
  );

  await detectAndSetupSubtitles();

  // Attach immediately whenever a dynamic <video> starts playing or loads metadata (e.g. Seasonvar)
  const onVideoActivity = (e: Event) => {
    if (e.target instanceof HTMLVideoElement) {
      activeVideo = e.target;
      ensureVideoAttached();
    }
  };
  document.addEventListener('play', onVideoActivity, true);
  document.addEventListener('loadedmetadata', onVideoActivity, true);

  subtitleUpdateInterval = setInterval(() => {
    detectAndSetupSubtitles();
  }, 4000);

  console.log('[ESL] Content script initialized (ISOLATED)');
}

async function loadSettings(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.sync.get('esl_settings', (result) => {
      if (result.esl_settings) {
        currentSettings = {
          ...getDefaultSettings(),
          ...result.esl_settings,
          ui: { ...getDefaultSettings().ui, ...(result.esl_settings.ui || {}) },
        };
      }
      resolve();
    });
  });
}

function updateNativeCaptionsVisibility(): void {
  const shouldHide =
    currentSettings.enabled !== false &&
    currentSettings.ui.hideNativeSubtitles !== false &&
    currentSettings.ui.showSubtitleOverlay !== false &&
    (subtitleBar?.isEnabled() ?? true) &&
    (currentSubtitles.length > 0 || !!activeVideo);
  document.documentElement.classList.toggle('esl-hide-native-captions', shouldHide);
}

function cancelHoverDismiss(): void {
  if (hoverDismissTimer) {
    clearTimeout(hoverDismissTimer);
    hoverDismissTimer = null;
  }
}

function scheduleHoverDismiss(delayMs: number): void {
  cancelHoverDismiss();
  hoverDismissTimer = setTimeout(() => {
    hoverDismissTimer = null;
    if (isHoveringBar || isHoveringOverlay) return;

    const overlay = getOverlay(currentSettings);
    if (overlay.isVisible() && overlayOpenedByHover) {
      closeOverlay();
      return;
    }

    if (
      pausedByHover &&
      !overlay.isVisible() &&
      !pausedByOverlay &&
      activeVideo &&
      activeVideo.paused
    ) {
      pausedByHover = false;
      activeVideo.play().catch(() => {});
    }
  }, delayMs);
}

function ensureOverlayWithHover(): ReturnType<typeof getOverlay> {
  const overlay = getOverlay(currentSettings);
  overlay.setHoverCallback((hovering) => {
    isHoveringOverlay = hovering;
    if (hovering) {
      cancelHoverDismiss();
    } else if (overlay.isVisible() && overlayOpenedByHover) {
      scheduleHoverDismiss(140);
    }
  });
  return overlay;
}

function setupSubtitleBar(): void {
  ensureOverlayWithHover();
  subtitleBar = new SubtitleBar({
    onWordClick: (word, cue, element, event) => {
      handleWordClick(word, cue, element, event);
    },
    onPhraseSelect: (phrase, cue, rect) => {
      suppressOutsideClickUntil = Date.now() + 250;
      const openedByHover = currentSettings.ui.trigger === 'hover';
      handleTermLookup(phrase, cue, rect, openedByHover);
    },
    onHoverChange: (hovering) => {
      isHoveringBar = hovering;
      if (hovering) {
        cancelHoverDismiss();
        if (currentSettings.ui.pauseOnHover !== false && activeVideo && !activeVideo.paused) {
          activeVideo.pause();
          pausedByHover = true;
        }
      } else {
        const overlay = getOverlay(currentSettings);
        if (overlay.isVisible() && overlayOpenedByHover) {
          // Allow pointer to cross the gap from subtitle bar to the translation card
          scheduleHoverDismiss(200);
        } else if (!overlay.isVisible()) {
          scheduleHoverDismiss(0);
        }
      }
    },
    onModeChange: (mode) => {
      currentMode = mode;
      sendRuntimeMessage({
        type: 'SETTINGS_CHANGED',
        payload: { ui: { ...currentSettings.ui, subtitleMode: mode } },
      }).catch(() => {});
      updateCurrentCueDisplay();
    },
    onBlurChange: (blur) => {
      currentSettings.ui.blurTranslation = blur;
      sendRuntimeMessage({
        type: 'SETTINGS_CHANGED',
        payload: { ui: { ...currentSettings.ui, blurTranslation: blur } },
      }).catch(() => {});
    },
    onScaleChange: (scale) => {
      currentSettings.ui.subtitleScale = scale;
      sendRuntimeMessage({
        type: 'SETTINGS_CHANGED',
        payload: { ui: { ...currentSettings.ui, subtitleScale: scale } },
      }).catch(() => {});
    },
    onOffsetChange: (offset) => {
      currentSettings.ui.subtitleOffset = offset;
      sendRuntimeMessage({
        type: 'SETTINGS_CHANGED',
        payload: { ui: { ...currentSettings.ui, subtitleOffset: offset } },
      }).catch(() => {});
    },
    onControlsOffsetChange: (offset) => {
      currentSettings.ui.controlsOffset = offset;
      sendRuntimeMessage({
        type: 'SETTINGS_CHANGED',
        payload: { ui: { ...currentSettings.ui, controlsOffset: offset } },
      }).catch(() => {});
    },
    onNavigateCue: (direction) => {
      navigateCue(direction);
    },
  });
  subtitleBar.setMode(currentMode);
  if (typeof currentSettings.ui.subtitleScale === 'number') {
    subtitleBar.setScale(currentSettings.ui.subtitleScale);
  }
  if (currentSettings.ui.subtitleOffset) {
    subtitleBar.setOffset(currentSettings.ui.subtitleOffset);
  }
  if (currentSettings.ui.controlsOffset) {
    subtitleBar.setControlsOffset(currentSettings.ui.controlsOffset);
  }
  subtitleBar.setEnabled(currentSettings.ui.showSubtitleOverlay !== false);
  subtitleBar.setBlurTranslation(!!currentSettings.ui.blurTranslation);
  subtitleBar.setTrigger(currentSettings.ui.trigger || 'click');
  subtitleBar.setPluginEnabled(currentSettings.enabled !== false);

  // Load saved words to highlight in subtitles
  sendRuntimeMessage<{ words: SavedWord[] }>({
    type: 'GET_DICTIONARY',
    payload: { limit: 500, offset: 0 },
  })
    .then((res) => {
      if (res?.words && subtitleBar) {
        subtitleBar.setSavedWords(res.words.map((w) => w.word));
      }
    })
    .catch(() => {});
}

function setupMainBridgeListener(): void {
  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    if (event.data?.source !== 'ESL_MAIN_BRIDGE') return;

    const { type, payload } = event.data;

    if (type === 'SUBTITLE_RESPONSE' && payload?.content) {
      const key = `${payload.url || 'inline'}::${payload.content.length}`;
      if (seenUrls.has(key)) return;
      seenUrls.add(key);

      const parsed = parseSubtitles(payload.content, payload.url);
      if (parsed && parsed.cues.length > 0) {
        if (payload.language) parsed.language = payload.language;
        if (payload.label) parsed.label = payload.label;
        addOrMergeTrack(parsed);
      }
    }

    if (type === 'HLS_SUBTITLE_PLAYLIST' && payload?.url) {
      if (seenUrls.has(payload.url)) return;
      seenUrls.add(payload.url);
      try {
        const resp = await fetch(payload.url);
        if (resp.ok) {
          const text = await resp.text();
          // Trigger segment fetching if it's an m3u8 media playlist
          const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
          for (const seg of lines.slice(0, 200)) {
            const segUrl = new URL(seg, payload.url).href;
            if (seenUrls.has(segUrl)) continue;
            seenUrls.add(segUrl);
            fetch(segUrl)
              .then((r) => (r.ok ? r.text() : ''))
              .then((vtt) => {
                if (!vtt) return;
                const parsed = parseSubtitles(vtt, segUrl);
                if (parsed && parsed.cues.length > 0) {
                  if (payload.language) parsed.language = payload.language;
                  if (payload.label) parsed.label = payload.label;
                  parsed.id = `hls-${payload.language || 'en'}`;
                  addOrMergeTrack(parsed, true);
                }
              })
              .catch(() => {});
          }
        }
      } catch {
        // Ignore
      }
    }

    if (type === 'PLAYER_TRACK_URLS' && Array.isArray(payload)) {
      for (const item of payload) {
        if (!item?.url || seenUrls.has(item.url)) continue;
        seenUrls.add(item.url);
        try {
          const resp = await fetch(item.url);
          if (!resp.ok) continue;
          const text = await resp.text();
          const parsed = parseSubtitles(text, item.url);
          if (parsed && parsed.cues.length > 0) {
            if (item.language) parsed.language = item.language;
            if (item.label) parsed.label = item.label;
            addOrMergeTrack(parsed);
          }
        } catch {
          // Ignore fetch failures
        }
      }
    }
  });
}

function detectTrackLanguage(track: SubtitleTrack): string {
  const sample = track.cues.slice(0, 25).map((c) => c.text).join(' ');
  const cyrillicCount = (sample.match(/[а-яА-ЯёЁіїєґІЇЄҐўЎ]/g) || []).length;
  const latinCount = (sample.match(/[a-zA-Z]/g) || []).length;
  if (cyrillicCount > latinCount && cyrillicCount > 5) {
    if (/[іїєґІЇЄҐ]/.test(sample)) return 'uk';
    if (/[ўЎ]/.test(sample)) return 'be';
    if (/[әғқңөұүһӘҒҚҢӨҰҮҺ]/.test(sample)) return 'kk';
    return 'ru';
  }
  if (latinCount > cyrillicCount && latinCount > 5) return 'en';
  return track.language || 'unknown';
}

function addOrMergeTrack(track: SubtitleTrack, mergeSegments = false): void {
  if (isNonDialogueTrack(track)) {
    return;
  }
  track.language = detectTrackLanguage(track);
  if (!track.label) {
    track.label =
      track.language === 'en'
        ? 'English'
        : track.language === 'ru'
          ? 'Русский'
          : track.language === 'uk'
            ? 'Українська'
            : track.language;
  }

  // Detect HLS/segmented VTT chunks (short segments or explicit merge flag) and append cues into one track
  const isSegmentChunk =
    mergeSegments ||
    (track.url && /seg|chunk|part|frag|hls/i.test(track.url) && track.cues.length <= 25);

  if (isSegmentChunk) {
    const existingSegmentTrack = currentSubtitles.find(
      (t) => t.id === track.id || (t.source === track.source && t.language === track.language && t.label === track.label)
    );
    if (existingSegmentTrack) {
      let added = 0;
      for (const cue of track.cues) {
        const exists = existingSegmentTrack.cues.some(
          (c) => Math.abs(c.startTime - cue.startTime) < 0.05 && c.text === cue.text
        );
        if (!exists) {
          existingSegmentTrack.cues.push(cue);
          added++;
        }
      }
      if (added > 0) {
        existingSegmentTrack.cues.sort((a, b) => a.startTime - b.startTime);
        if (currentSubtitles[activeTrackIndex] === existingSegmentTrack) {
          currentCues = existingSegmentTrack.cues;
        }
      }
      return;
    }
  }

  const duplicate = currentSubtitles.some(
    (t) => (t.url && track.url && t.url === track.url) || (t.cues.length === track.cues.length && t.cues[0]?.text === track.cues[0]?.text)
  );
  if (duplicate) return;

  currentSubtitles.push(track);

  // Prefer English track by default; if a new English track arrives via network (e.g. episode switch), select it
  let engIndex = -1;
  for (let i = currentSubtitles.length - 1; i >= 0; i--) {
    if ((currentSubtitles[i].language || '').toLowerCase().startsWith('en')) {
      engIndex = i;
      break;
    }
  }
  if (engIndex >= 0) {
    activeTrackIndex = engIndex;
  } else if (currentSubtitles.length === 1) {
    activeTrackIndex = 0;
  }

  currentCues = currentSubtitles[activeTrackIndex]?.cues || [];
  ensureVideoAttached();
  updateNativeCaptionsVisibility();
  const activeLang = currentSubtitles[activeTrackIndex]?.language?.toUpperCase() || '';
  subtitleBar?.setStatusText(`ESL: ${activeLang || currentSubtitles.length + ' трек'}`, true);
  updateCurrentCueDisplay();
  console.log('[ESL] Track added:', track.language, track.cues.length, 'cues');
}

function findBestVideoElement(): HTMLVideoElement | null {
  const videos: HTMLVideoElement[] = Array.from(document.querySelectorAll('video'));
  if (videos.length === 0) {
    const walkShadow = (root: Document | ShadowRoot) => {
      for (const el of root.querySelectorAll('*')) {
        const sr = (el as HTMLElement).shadowRoot;
        if (sr) {
          videos.push(...Array.from(sr.querySelectorAll('video')));
          walkShadow(sr);
        }
      }
    };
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

function ensureVideoAttached(): void {
  const video =
    activeVideo && activeVideo.isConnected ? activeVideo : findBestVideoElement();
  if (video) {
    activeVideo = video;
    subtitleBar?.attachToVideo(video);
    setupVideoTracking(video);
    if (currentSubtitles.length === 0) {
      subtitleBar?.setStatusText('Нет субтитров', false);
    }
  }
}

function setupMessageListener(): void {
  chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
    const isSubtitleControl =
      message.type === 'GET_SUBTITLES' ||
      message.type === 'SET_ACTIVE_TRACK' ||
      message.type === 'TOGGLE_OVERLAY' ||
      message.type === 'SET_SUBTITLE_MODE';

    // Let a frame with an actual video/tracks answer first instead of an empty parent/sibling frame
    if (isSubtitleControl && currentSubtitles.length === 0 && !activeVideo) {
      if (window !== window.top) {
        return false;
      }
      setTimeout(() => {
        handleMessage(message, sender)
          .then(sendResponse)
          .catch((err) => sendResponse({ error: err?.message || 'Unknown error' }));
      }, 120);
      return true;
    }

    handleMessage(message, sender)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: err?.message || 'Unknown error' }));
    return true;
  });
}

async function handleMessage(message: ExtensionMessage, _sender: chrome.runtime.MessageSender): Promise<any> {
  switch (message.type) {
    case 'GET_SUBTITLES':
      return {
        tracks: currentSubtitles.map((t, idx) => ({
          index: idx,
          id: t.id,
          label: t.label || t.language || `Track ${idx + 1}`,
          language: t.language || 'unknown',
          source: t.source,
          cueCount: t.cues.length,
        })),
        activeTrackIndex,
        overlayEnabled: subtitleBar?.isEnabled() ?? true,
        subtitleMode: currentMode,
        hasVideo: !!(activeVideo || document.querySelector('video')),
      };

    case 'SET_SUBTITLE_MODE': {
      const mode = (message.payload?.mode as SubtitleDisplayMode) || 'dual';
      currentMode = mode;
      subtitleBar?.setMode(mode);
      updateCurrentCueDisplay();
      return { success: true, mode };
    }

    case 'SET_ACTIVE_TRACK': {
      const idx = message.payload?.index ?? 0;
      if (idx >= 0 && idx < currentSubtitles.length) {
        activeTrackIndex = idx;
        currentCues = currentSubtitles[activeTrackIndex].cues;
        updateCurrentCueDisplay();
      }
      return { success: true, activeTrackIndex };
    }

    case 'TOGGLE_OVERLAY': {
      const enabled = !!message.payload?.enabled;
      subtitleBar?.setEnabled(enabled);
      updateNativeCaptionsVisibility();
      return { success: true, enabled };
    }

    case 'SETTINGS_CHANGED':
      currentSettings = {
        ...currentSettings,
        ...message.payload,
        apiKeys: { ...currentSettings.apiKeys, ...(message.payload?.apiKeys || {}) },
        ui: { ...currentSettings.ui, ...(message.payload?.ui || {}) },
      };
      getOverlay(currentSettings).updateSettings(currentSettings);
      if (typeof message.payload?.enabled === 'boolean') {
        subtitleBar?.setPluginEnabled(message.payload.enabled);
        updateNativeCaptionsVisibility();
        if (!message.payload.enabled) {
          closeOverlay();
        } else {
          window.postMessage(
            {
              source: 'ESL_ISOLATED',
              type: 'SCAN_PLAYER_GLOBALS',
              payload: { allowAutoActivate: currentSettings.ui.showSubtitleOverlay !== false },
            },
            '*'
          );
          detectAndSetupSubtitles();
          updateCurrentCueDisplay();
        }
      }
      if (typeof message.payload?.ui?.showSubtitleOverlay === 'boolean') {
        subtitleBar?.setEnabled(message.payload.ui.showSubtitleOverlay);
      }
      if (typeof message.payload?.ui?.hideNativeSubtitles === 'boolean') {
        updateNativeCaptionsVisibility();
      }
      if (message.payload?.ui?.subtitleMode) {
        currentMode = message.payload.ui.subtitleMode;
        subtitleBar?.setMode(currentMode);
        updateCurrentCueDisplay();
      }
      if (typeof message.payload?.ui?.subtitleScale === 'number') {
        subtitleBar?.setScale(message.payload.ui.subtitleScale);
      }
      if (message.payload?.ui?.subtitleOffset) {
        subtitleBar?.setOffset(message.payload.ui.subtitleOffset);
      }
      if (message.payload?.ui?.controlsOffset) {
        subtitleBar?.setControlsOffset(message.payload.ui.controlsOffset);
      }
      if (typeof message.payload?.ui?.blurTranslation === 'boolean') {
        subtitleBar?.setBlurTranslation(message.payload.ui.blurTranslation);
      }
      if (message.payload?.ui?.trigger) {
        subtitleBar?.setTrigger(message.payload.ui.trigger);
        updateCurrentCueDisplay();
      }
      if (message.payload?.targetLanguage || message.payload?.translationProvider) {
        cueTranslationCache.clear();
        inFlightTranslations.clear();
        updateCurrentCueDisplay();
      }
      return { success: true };

    case 'PING':
      return { pong: true, source: 'content' };

    case 'SHOW_TRANSLATION': {
      const { word, translation } = message.payload || {};
      if (!word || !translation || window !== window.top) {
        return { ignored: true };
      }
      const sel = window.getSelection();
      let rect = new DOMRect(window.innerWidth / 2 - 40, window.innerHeight / 3, 80, 20);
      if (sel && sel.rangeCount > 0) {
        const selRect = sel.getRangeAt(0).getBoundingClientRect();
        if (selRect.width > 0 || selRect.height > 0) {
          rect = selRect;
        }
      }
      const seq = ++activeLookupSeq;
      const overlay = ensureOverlayWithHover();
      let isSaved = false;
      const renderContextTooltip = () => {
        if (seq !== activeLookupSeq) return;
        overlay.show(
          {
            word,
            translation,
            definitions: translation.definitions,
            contextSentence: word,
            isSaved,
          },
          {
            x: rect.left + rect.width / 2,
            y: rect.top,
            preferredPosition: 'auto',
          }
        );
      };
      overlay.setActionCallback(async (action, targetWord) => {
        if (action === 'save' && !isSaved) {
          await sendRuntimeMessage({
            type: 'SAVE_WORD',
            payload: {
              word: targetWord,
              translation: translation.translatedText,
              context: {
                sentence: targetWord,
                timestamp: 0,
                pageUrl: window.location.href,
                mediaInfo: { title: getCleanMediaTitle(), source: getSourceHost() },
              },
            },
          }).catch(() => {});
          isSaved = true;
          renderContextTooltip();
        } else if (action === 'copy') {
          navigator.clipboard?.writeText(`${targetWord} — ${translation.translatedText}`).catch(() => {});
        } else if (action === 'close') {
          closeOverlay();
        }
      });
      renderContextTooltip();
      return { success: true };
    }

    default:
      return { error: 'Unknown message type' };
  }
}

// Detect subtitles using site adapters + script URL scan
async function detectAndSetupSubtitles(): Promise<void> {
  try {
    const adapter = siteAdapterRegistry.getAdapterForCurrentSite();
    if (adapter) {
      const result = await adapter.detect();
      if (result.videoElement) {
        activeVideo = result.videoElement;
        ensureVideoAttached();
      }

      for (const track of result.tracks) {
        if (track.cues.length > 0) {
          addOrMergeTrack(track);
        }
      }
    }

    ensureVideoAttached();

    // Also scan inline scripts for .vtt / .srt URLs if no English track found yet
    const hasEnglish = currentSubtitles.some((t) => (t.language || '').toLowerCase().startsWith('en'));
    if (!hasEnglish) {
      await scanInlineScriptsForSubtitles();
    }
  } catch (error) {
    console.debug('[ESL] Subtitle detection error:', error);
  }
}

async function scanInlineScriptsForSubtitles(): Promise<void> {
  const scripts = document.querySelectorAll('script');
  // Match normal URLs, escaped JSON URLs (https:\/\/...), and protocol-relative URLs (//...)
  const urlRegex = /(?:https?:)?(?:\\?\/){2}[^"'\s\\<>]+\.(?:vtt|srt|ass)(?:\?[^"'\s\\<>]*)?/gi;
  // Also match PlayerJS / Uppod subtitle string: [Label]url
  const playerJsRegex = /\[([^\]]+)\]((?:https?:)?\/\/[^"',\s\\<>]+)/gi;

  for (const script of scripts) {
    const raw = script.textContent || '';
    if (!raw || (!raw.includes('.vtt') && !raw.includes('.srt') && !raw.includes('subtitle'))) continue;

    const text = raw.replace(/\\\//g, '/');
    const candidates: Array<{ url: string; label?: string }> = [];

    let m: RegExpExecArray | null;
    while ((m = playerJsRegex.exec(text)) !== null) {
      if (/\.(vtt|srt|ass)/i.test(m[2])) {
        candidates.push({ label: m[1], url: m[2] });
      }
    }

    const matches = text.match(urlRegex) || [];
    for (const url of matches) {
      candidates.push({ url });
    }

    // Deduplicate candidates and skip bulk series playlists (> 4 URLs = whole season/series dump)
    const uniqueCandidates = candidates.filter(
      (c, idx, arr) => arr.findIndex((x) => x.url === c.url) === idx
    );
    if (uniqueCandidates.length > 4) {
      console.debug('[ESL] Skipping bulk script playlist with', uniqueCandidates.length, 'subtitle URLs; waiting for active episode network request');
      continue;
    }

    for (const item of uniqueCandidates) {
      const normalizedUrl = item.url.startsWith('//') ? `${location.protocol}${item.url}` : item.url;
      if (/(?:thumbnails?|thumbs?|sprites?|storyboard|preview)/i.test(normalizedUrl)) continue;
      if (seenUrls.has(normalizedUrl)) continue;
      seenUrls.add(normalizedUrl);
      try {
        const resp = await fetch(normalizedUrl);
        if (!resp.ok) continue;
        const content = await resp.text();
        const parsed = parseSubtitles(content, normalizedUrl);
        if (parsed && parsed.cues.length > 0) {
          if (item.label) parsed.label = item.label;
          addOrMergeTrack(parsed);
        }
      } catch {
        // Ignore CORS/network errors
      }
    }
  }
}

let hasActiveTimedCue = false;

function setupVideoTracking(video: HTMLVideoElement): void {
  if (trackedVideos.has(video)) return;
  trackedVideos.add(video);

  video.addEventListener('timeupdate', updateCurrentCueDisplay);
  video.addEventListener('seeked', updateCurrentCueDisplay);
  video.addEventListener('pause', () => subtitleBar?.setPaused(true));
  video.addEventListener('play', () => {
    subtitleBar?.setPaused(false);
    pausedByOverlay = false;
    pausedByHover = false;
  });

  // Automatically pick up dynamically added HTML5 TextTracks (<track> / addTextTrack)
  const captureTextTrack = (tt: TextTrack) => {
    if (!tt || (tt.kind !== 'subtitles' && tt.kind !== 'captions')) return;
    if (tt.mode === 'disabled') tt.mode = 'hidden';
    const extract = () => {
      if (!tt.cues || tt.cues.length === 0) return;
      const cues: SubtitleCue[] = [];
      for (let i = 0; i < tt.cues.length; i++) {
        const c = tt.cues[i] as VTTCue;
        const text = (c.text || '').trim();
        if (text) cues.push({ startTime: c.startTime, endTime: c.endTime, text });
      }
      if (cues.length > 0) {
        addOrMergeTrack({
          id: `texttrack-${tt.language || 'unk'}-${cues.length}`,
          label: tt.label || undefined,
          language: tt.language || 'en',
          kind: tt.kind as SubtitleTrack['kind'],
          cues,
          source: 'track-element',
        });
      }
    };
    if (tt.cues && tt.cues.length > 0) extract();
    else setTimeout(extract, 350);
  };

  if (video.textTracks) {
    for (let i = 0; i < video.textTracks.length; i++) {
      captureTextTrack(video.textTracks[i]);
    }
    video.textTracks.addEventListener?.('addtrack', (e: TrackEvent) => {
      if (e.track) captureTextTrack(e.track);
    });
  }

  // Live DOM caption observer (YouTube .ytp-caption-segment + VideoJS/JWPlayer/Plyr)
  setupDOMCaptionObserver();
}

function getRussianCueAt(time: number): string | null {
  const targetLang = (currentSettings.targetLanguage || 'ru').toLowerCase();
  const matchingTrack = currentSubtitles.find((t) => {
    const lang = (t.language || '').toLowerCase();
    if (!lang.startsWith(targetLang)) return false;
    if (targetLang === 'ru') {
      const sample = t.cues.slice(0, 25).map((c) => c.text).join(' ');
      if (/[іїєґІЇЄҐ]/.test(sample)) return false;
    }
    return true;
  });
  if (!matchingTrack) return null;
  const matchingCue = matchingTrack.cues.find((c) => time >= c.startTime && time <= c.endTime);
  return matchingCue?.text || null;
}

function normalizeCueText(raw: string): string {
  return raw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function prefetchUpcomingTranslations(startTime: number): void {
  if (currentMode === 'en' || currentCues.length === 0) return;
  if (getRussianCueAt(startTime)) return;

  let startIdx = currentCues.findIndex((c) => c.endTime >= startTime - 0.5);
  if (startIdx < 0) startIdx = 0;

  const windowCues = currentCues.slice(startIdx, startIdx + 14);
  const uncached: string[] = [];
  let nearMissing = false;

  for (let i = 0; i < windowCues.length; i++) {
    const clean = normalizeCueText(windowCues[i].text);
    if (!clean) continue;
    if (!cueTranslationCache.has(clean) && !inFlightTranslations.has(clean) && !uncached.includes(clean)) {
      uncached.push(clean);
      if (i < 6) nearMissing = true;
    }
  }

  if (uncached.length === 0) return;
  if (!nearMissing && uncached.length < 6) return;

  const batch = uncached.slice(0, 12);
  batch.forEach((t) => inFlightTranslations.add(t));

  sendRuntimeMessage<{ translations?: Record<string, string> }>({
    type: 'TRANSLATE_BATCH',
    payload: { texts: batch },
  })
    .then((res) => {
      const map = res?.translations || {};
      let updatedAny = false;
      for (const [src, translated] of Object.entries(map)) {
        if (translated) {
          cueTranslationCache.set(src, translated);
          updatedAny = true;
        }
      }
      if (updatedAny) {
        updateCurrentCueDisplay();
      }
    })
    .catch(() => {})
    .finally(() => {
      batch.forEach((t) => inFlightTranslations.delete(t));
    });
}

function requestSentenceTranslation(cleanText: string, onDone: (translated: string) => void): void {
  if (!cleanText) return;
  const cached = cueTranslationCache.get(cleanText);
  if (cached) {
    onDone(cached);
    return;
  }
  if (inFlightTranslations.has(cleanText)) return;
  inFlightTranslations.add(cleanText);

  sendRuntimeMessage<TranslationResult>({
    type: 'TRANSLATE_WORD',
    payload: { word: cleanText },
  })
    .then((res) => {
      if (res?.translatedText) {
        cueTranslationCache.set(cleanText, res.translatedText);
        onDone(res.translatedText);
      }
    })
    .catch(() => {})
    .finally(() => {
      inFlightTranslations.delete(cleanText);
    });
}

function updateCurrentCueDisplay(): void {
  if (!activeVideo || !subtitleBar) return;
  if (currentSettings.enabled === false) return;
  const currentTime = activeVideo.currentTime;
  const cue = currentCues.find(
    (c) => currentTime >= c.startTime && currentTime <= c.endTime
  ) || null;

  if (currentCues.length > 0 && currentMode !== 'en') {
    prefetchUpcomingTranslations(currentTime);
  }

  if (cue) {
    hasActiveTimedCue = true;
    if (currentMode === 'en') {
      subtitleBar.updateCue(cue, null);
      return;
    }

    const nativeRu = getRussianCueAt(currentTime);
    if (nativeRu) {
      subtitleBar.updateCue(cue, nativeRu);
      return;
    }

    const cleanEn = normalizeCueText(cue.text);
    const cachedRu = cueTranslationCache.get(cleanEn) || null;
    subtitleBar.updateCue(cue, cachedRu);

    if (!cachedRu && cleanEn) {
      requestSentenceTranslation(cleanEn, (translated) => {
        if (!activeVideo || !subtitleBar) return;
        const stillSame =
          activeVideo.currentTime >= cue.startTime && activeVideo.currentTime <= cue.endTime;
        if (stillSame) {
          subtitleBar.updateCue(cue, translated);
        }
      });
    }
  } else {
    hasActiveTimedCue = false;
    if (currentCues.length > 0) {
      subtitleBar.updateCue(null, null);
    }
  }
}

let domObserverStarted = false;
function setupDOMCaptionObserver(): void {
  if (domObserverStarted) return;
  domObserverStarted = true;

  let lastText = '';
  const syncDOMCaptions = () => {
    if (currentSettings.enabled === false) return;
    // If timed cues are loaded/active, don't overwrite them with DOM text
    if (hasActiveTimedCue || currentCues.length > 0) return;

    const selectors = [
      '.ytp-caption-window-container .ytp-caption-segment',
      '.vjs-text-track-display .vjs-text-track-cue',
      '.vjs-text-track-display > div',
      '.jw-captions .jw-captions-text',
      '.plyr__captions .plyr__caption',
      '.art-subtitle',
      '.dplayer-subtitle',
      '[class*="subtitle-text"]',
      '[class*="subtitles-text"]',
      '[class*="caption-text"]',
    ];

    let text = '';
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length > 0) {
        text = Array.from(nodes)
          .map((n) => n.textContent || '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (text) break;
      }
    }

    if (!text) {
      if (lastText) {
        lastText = '';
        subtitleBar?.updateCue(null);
      }
      return;
    }

    if (text !== lastText) {
      lastText = text;
      const targetLang = (currentSettings.targetLanguage || 'ru').toLowerCase();
      const cyrillicCount = (text.match(/[а-яА-ЯёЁіїєґІЇЄҐўЎ]/g) || []).length;
      const latinCount = (text.match(/[a-zA-Z]/g) || []).length;
      const isRussianDomCaption = targetLang === 'ru' && cyrillicCount > latinCount && !/[іїєґІЇЄҐ]/.test(text);

      if (isRussianDomCaption) {
        // Never translate Russian DOM captions into Russian again (prevents RU+RU double lines)
        if (/youtube\.com/i.test(window.location.hostname)) {
          window.postMessage(
            {
              source: 'ESL_ISOLATED',
              type: 'SCAN_PLAYER_GLOBALS',
              payload: { allowAutoActivate: currentSettings.ui.showSubtitleOverlay !== false, forceYouTubeEnglish: true },
            },
            '*'
          );
        }
        subtitleBar?.setStatusText('ESL: переключите CC на EN', false);
        subtitleBar?.updateCue(null, text);
        return;
      }

      subtitleBar?.setStatusText('ESL: живые субтитры', true);
      const now = activeVideo ? activeVideo.currentTime : 0;
      const domCue = { startTime: now, endTime: now + 5, text };

      if (currentMode === 'en') {
        subtitleBar?.updateCue(domCue, null);
      } else {
        const cachedRu = cueTranslationCache.get(text) || null;
        subtitleBar?.updateCue(domCue, cachedRu);
        if (!cachedRu) {
          requestSentenceTranslation(text, (translated) => {
            if (lastText === text) {
              subtitleBar?.updateCue(domCue, translated);
            }
          });
        }
      }
    }
  };

  const observer = new MutationObserver(syncDOMCaptions);
  const root = document.getElementById('movie_player') || document.body;
  if (root) {
    observer.observe(root, { childList: true, subtree: true, characterData: true });
  }
  // Also poll lightly in case captions update without observed mutations
  setInterval(syncDOMCaptions, 400);
}

async function handleWordClick(
  word: string,
  cue: SubtitleCue,
  element: Element,
  event: MouseEvent
): Promise<void> {
  const openedByHover = currentSettings.ui.trigger === 'hover' || event.type === 'mouseenter';
  await handleTermLookup(word, cue, element.getBoundingClientRect(), openedByHover);
}

async function handleTermLookup(
  word: string,
  cue: SubtitleCue,
  rect: DOMRect,
  openedByHover: boolean = false
): Promise<void> {
  const lookupSeq = ++activeLookupSeq;
  overlayOpenedByHover = openedByHover;
  cancelHoverDismiss();

  if (currentSettings.ui.autoPause !== false && activeVideo && !activeVideo.paused) {
    activeVideo.pause();
    pausedByOverlay = true;
  }

  const position = {
    x: rect.left + rect.width / 2,
    y: rect.top,
    preferredPosition: 'top' as const,
  };

  const overlay = ensureOverlayWithHover();
  overlay.showLoading(position);

  try {
    const translation = await sendRuntimeMessage<TranslationResult>({
      type: 'TRANSLATE_WORD',
      payload: { word, context: cue.text },
    });
    if (lookupSeq !== activeLookupSeq) return;

    let isSaved = false;
    let aiState: { explanation?: string; loading?: boolean; error?: string } = {};
    const cleanSentence = cue.text.replace(/<[^>]+>/g, '');

    const renderTooltip = () => {
      if (lookupSeq !== activeLookupSeq) return;
      overlay.show(
        {
          word,
          translation,
          definitions: translation.definitions,
          contextSentence: cleanSentence,
          isSaved,
          aiExplanation: aiState.explanation,
          aiLoading: aiState.loading,
          aiError: aiState.error,
        },
        position
      );
    };

    overlay.setActionCallback(async (action, targetWord) => {
      if (action === 'save' && !isSaved) {
        try {
          await sendRuntimeMessage<SavedWord>({
            type: 'SAVE_WORD',
            payload: {
              word: targetWord,
              translation: aiState.explanation
                ? `${translation.translatedText} (${aiState.explanation.split('\n')[0].slice(0, 80)})`
                : translation.translatedText,
              context: {
                sentence: cleanSentence,
                timestamp: activeVideo ? Math.floor(activeVideo.currentTime) : Date.now(),
                pageUrl: window.location.href,
                mediaInfo: {
                  title: getCleanMediaTitle(),
                  source: getSourceHost(),
                },
              },
            },
          });
          isSaved = true;
          subtitleBar?.markWordSaved(targetWord);
          renderTooltip();
        } catch (err) {
          console.error('[ESL] Failed to save word:', err);
        }
      } else if (action === 'explain' && !aiState.loading) {
        aiState = { loading: true };
        renderTooltip();
        try {
          const aiRes = await sendRuntimeMessage<{ explanation?: string; error?: string }>({
            type: 'EXPLAIN_WITH_AI',
            payload: {
              text: targetWord,
              sentence: cleanSentence,
              targetLang: currentSettings.targetLanguage,
            },
          });
          if (aiRes?.error) {
            aiState = { error: aiRes.error };
          } else if (aiRes?.explanation) {
            aiState = { explanation: aiRes.explanation };
          } else {
            aiState = { error: 'Не удалось получить разбор' };
          }
        } catch (err: any) {
          aiState = { error: err?.message || 'Ошибка OpenRouter' };
        }
        renderTooltip();
      } else if (action === 'copy') {
        navigator.clipboard?.writeText(`${targetWord} — ${translation.translatedText}`).catch(() => {});
      } else if (action === 'close') {
        closeOverlay();
      }
    });

    renderTooltip();
  } catch (error) {
    if (lookupSeq !== activeLookupSeq) return;
    console.error('[ESL] Translation failed:', error);
    overlay.show(
      {
        word,
        translation: {
          sourceText: word,
          translatedText: 'Не удалось перевести (проверьте интернет или провайдера)',
          sourceLang: currentSettings.sourceLanguage,
          targetLang: currentSettings.targetLanguage,
          provider: currentSettings.translationProvider,
        },
        contextSentence: cue.text.replace(/<[^>]+>/g, ''),
        isSaved: false,
      },
      position
    );
  }
}

function getSourceHost(): string {
  try {
    if (window !== window.top && document.referrer) {
      return new URL(document.referrer).hostname.replace(/^www\./, '');
    }
  } catch {}
  return window.location.hostname.replace(/^www\./, '');
}

function getCleanMediaTitle(): string {
  const raw = document.title || '';
  const cleaned = raw
    .replace(/\s*[-–|]\s*YouTube$/i, '')
    .replace(/\b\d+\s*[-–]\s*\d+\s*сери[яий]\b/gi, '')
    .replace(/\b\d+\s*сезон\b/gi, '')
    .replace(/\bвсе серии\b/gi, '')
    .replace(/\bсмотреть онлайн.*$/gi, '')
    .replace(/\bв хорошем качестве.*$/gi, '')
    .replace(/\bбесплатно.*$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–|.,]+|[\s\-–|.,]+$/g, '')
    .trim();
  if (!cleaned || /^(плеер|player|iframe|video)$/i.test(cleaned)) {
    return getSourceHost();
  }
  return cleaned;
}

function closeOverlay(): void {
  ++activeLookupSeq;
  cancelHoverDismiss();
  overlayOpenedByHover = false;
  isHoveringOverlay = false;
  getOverlay(currentSettings).hide();
  if ((pausedByOverlay || pausedByHover) && activeVideo && activeVideo.paused) {
    pausedByOverlay = false;
    pausedByHover = false;
    activeVideo.play().catch(() => {});
  } else {
    pausedByOverlay = false;
    pausedByHover = false;
  }
}

function setupKeyboardNavigation(): void {
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (currentSettings.enabled === false) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      // Escape — dismiss open translation card
      if (e.code === 'Escape' && getOverlay(currentSettings).isVisible()) {
        closeOverlay();
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // D — toggle dual subtitles overlay on/off
      if (e.code === 'KeyD' && activeVideo && subtitleBar) {
        const next = !subtitleBar.isEnabled();
        subtitleBar.setEnabled(next);
        updateNativeCaptionsVisibility();
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // R — replay current (or just-spoken) subtitle cue from its start
      if (e.code === 'KeyR' && activeVideo && currentCues.length > 0) {
        const t = activeVideo.currentTime;
        let cue = currentCues.find((c) => t >= c.startTime - 0.15 && t <= c.endTime + 0.15) || null;
        if (!cue) {
          for (let i = currentCues.length - 1; i >= 0; i--) {
            if (currentCues[i].startTime <= t) {
              cue = currentCues[i];
              break;
            }
          }
        }
        if (cue) {
          activeVideo.currentTime = Math.max(0, cue.startTime + 0.02);
          updateCurrentCueDisplay();
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      // Shift + Up/Down — nudge subtitle bar vertically
      if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && activeVideo && subtitleBar) {
        const cur = subtitleBar.getOffset();
        const delta = e.key === 'ArrowUp' ? -14 : 14;
        const next = { x: cur.x, y: cur.y + delta };
        subtitleBar.setOffset(next);
        currentSettings.ui.subtitleOffset = subtitleBar.getOffset();
        sendRuntimeMessage({
          type: 'SETTINGS_CHANGED',
          payload: { ui: { ...currentSettings.ui, subtitleOffset: currentSettings.ui.subtitleOffset } },
        }).catch(() => {});
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Left / Right when paused — jump to previous / next subtitle cue + frame
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (!activeVideo || !activeVideo.paused || currentCues.length === 0) return;

      const direction = e.key === 'ArrowLeft' ? -1 : 1;
      if (navigateCue(direction)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );
}

function navigateCue(direction: -1 | 1): boolean {
  if (!activeVideo || currentCues.length === 0) return false;
  const targetCue = findAdjacentCue(activeVideo.currentTime, direction);
  if (!targetCue) return false;

  // Seek slightly inside the cue so both frame and subtitle match cleanly
  activeVideo.currentTime = Math.max(0, targetCue.startTime + 0.05);
  updateCurrentCueDisplay();
  return true;
}

function findAdjacentCue(currentTime: number, direction: -1 | 1): SubtitleCue | null {
  if (currentCues.length === 0) return null;

  const currentIdx = currentCues.findIndex(
    (c) => currentTime >= c.startTime - 0.05 && currentTime <= c.endTime + 0.05
  );

  if (direction === -1) {
    if (currentIdx > 0) {
      return currentCues[currentIdx - 1];
    }
    if (currentIdx === 0) {
      return currentCues[0];
    }
    for (let i = currentCues.length - 1; i >= 0; i--) {
      if (currentCues[i].startTime < currentTime - 0.15) {
        return currentCues[i];
      }
    }
    return currentCues[0];
  }

  if (currentIdx >= 0) {
    return currentIdx + 1 < currentCues.length ? currentCues[currentIdx + 1] : null;
  }
  for (let i = 0; i < currentCues.length; i++) {
    if (currentCues[i].startTime > currentTime + 0.05) {
      return currentCues[i];
    }
  }
  return null;
}

function setupGlobalClickDismiss(): void {
  document.addEventListener('click', (e) => {
    if (Date.now() < suppressOutsideClickUntil) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const overlay = getOverlay(currentSettings);
    if (overlay.containsElement(target) || subtitleBar?.containsElement(target)) {
      return;
    }
    if (overlay.isVisible()) {
      closeOverlay();
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

// Handle SPA navigation (e.g. YouTube)
let lastUrl = location.href;
new MutationObserver(() => {
  const url = location.href;
  if (url !== lastUrl) {
    lastUrl = url;
    console.log('[ESL] URL changed, re-detecting subtitles');
    currentSubtitles = [];
    currentCues = [];
    activeTrackIndex = 0;
    hasActiveTimedCue = false;
    inFlightTranslations.clear();
    seenUrls.clear();
    subtitleBar?.updateCue(null);
    setTimeout(() => {
      window.postMessage(
        {
          source: 'ESL_ISOLATED',
          type: 'SCAN_PLAYER_GLOBALS',
          payload: {
            allowAutoActivate:
              currentSettings.enabled !== false && currentSettings.ui.showSubtitleOverlay !== false,
          },
        },
        '*'
      );
      detectAndSetupSubtitles();
    }, 800);
  }
}).observe(document, { subtree: true, childList: true });
