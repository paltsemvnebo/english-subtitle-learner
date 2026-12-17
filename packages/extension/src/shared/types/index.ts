/** Core subtitle data structures */

export interface SubtitleCue {
  startTime: number; // seconds
  endTime: number;   // seconds
  text: string;
  /** Optional: word-level timing if available (e.g., from WebVTT with <c> tags) */
  words?: WordTiming[];
}

export interface WordTiming {
  word: string;
  startTime: number;
  endTime: number;
  /** Position in the original text */
  index: number;
}

export interface SubtitleTrack {
  id: string;
  label?: string;
  language?: string;
  kind: 'subtitles' | 'captions' | 'descriptions' | 'chapters' | 'metadata';
  cues: SubtitleCue[];
  /** Source of this track */
  source: 'track-element' | 'network-vtt' | 'network-srt' | 'network-ass' | 'network-json' | 'dom-extraction' | 'ocr';
  /** URL if fetched from network */
  url?: string;
}

export interface SubtitleDetectionResult {
  tracks: SubtitleTrack[];
  /** Current video element if found */
  videoElement?: HTMLVideoElement;
  /** Current active track index */
  activeTrackIndex?: number;
}

/** Dictionary / Word storage */

export interface SavedWord {
  id: string; // UUID
  word: string;
  translation: string;
  /** Original context from subtitle */
  context: WordContext;
  /** Metadata */
  createdAt: number; // timestamp
  updatedAt: number;
  /** Learning stats (for SRS) */
  srsData?: SRSData;
  /** User tags */
  tags?: string[];
}

export interface WordContext {
  /** The full subtitle cue text */
  sentence: string;
  /** Video timestamp when saved */
  timestamp: number;
  /** Video URL / page URL */
  pageUrl: string;
  /** Series/episode info if detectable */
  mediaInfo?: MediaInfo;
  /** Screenshot data URL (optional) */
  screenshot?: string;
}

export interface MediaInfo {
  title?: string;
  season?: number;
  episode?: number;
  seriesTitle?: string;
  /** Source site (kinopoisk, ivi, okko, etc.) */
  source: string;
}

export interface SRSData {
  /** FSRS / SM-2 parameters */
  stability: number;
  difficulty: number;
  /** Due date for next review */
  due: number; // timestamp
  /** Last review timestamp */
  lastReview?: number;
  /** Review count */
  reps: number;
  /** Lapses count */
  lapses: number;
  /** Current state: 0=New, 1=Learning, 2=Review, 3=Relearning */
  state: 0 | 1 | 2 | 3;
}

/** Translation */

export interface TranslationResult {
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  /** Alternative translations */
  alternatives?: string[];
  /** Dictionary definitions if available */
  definitions?: DictionaryDefinition[];
  /** Provider used */
  provider: string;
}

export interface DictionaryDefinition {
  partOfSpeech?: string;
  definition: string;
  examples?: Array<string | { source?: string; target?: string }>;
}

/** Settings */

export interface ExtensionSettings {
  /** Global master switch: disables subtitles, floating E launcher, and tooltip across sites */
  enabled?: boolean;
  /** Target language for translation */
  targetLanguage: string; // e.g., 'ru'
  /** Source language (auto-detect if empty) */
  sourceLanguage: string; // e.g., 'en'
  /** Translation provider */
  translationProvider: 'libretranslate' | 'deepl' | 'google' | 'yandex';
  /** Provider-specific API keys */
  apiKeys: {
    deepl?: string;
    google?: string;
    yandex?: string;
    libretranslateUrl?: string; // self-hosted URL
    openrouter?: string;
  };
  /** UI preferences */
  ui: {
    /** Show translation on hover vs click */
    trigger: 'click' | 'hover' | 'double-click';
    /** Tooltip position preference */
    tooltipPosition: 'auto' | 'top' | 'bottom';
    /** Theme */
    theme: 'light' | 'dark' | 'system';
    /** Font size for tooltip */
    fontSize: number;
    /** Auto-pause video when clicking a word */
    autoPause?: boolean;
    /** Pause video when hovering over subtitle bar */
    pauseOnHover?: boolean;
    /** Show custom clickable subtitle bar over video */
    showSubtitleOverlay?: boolean;
    /** Subtitle display mode: English only, Russian only, or Dual (EN + RU) */
    subtitleMode?: 'dual' | 'en' | 'ru';
    /** Subtitle bar scale factor (0.75 - 1.6) */
    subtitleScale?: number;
    /** Custom subtitle position offset from default bottom-center */
    subtitleOffset?: { x: number; y: number };
    /** Custom top-right E controls widget offset inside player */
    controlsOffset?: { x: number; y: number };
    /** Hide native player captions when custom ESL overlay is active */
    hideNativeSubtitles?: boolean;
    /** Blur Russian subtitle line until hovered (spoiler training mode) */
    blurTranslation?: boolean;
    /** OpenRouter model ID for slang/context AI breakdown */
    openrouterModel?: string;
    /** Hide first-run onboarding checklist */
    onboardingDismissed?: boolean;
  };
  /** Site-specific settings */
  sites: Record<string, SiteSettings>;
  /** Dictionary sync */
  sync: {
    enabled: boolean;
    provider: 'cloudflare' | 'github-gist' | 'supabase' | 'pocketbase' | 'none';
    config?: Record<string, string>;
  };
}

export interface SiteSettings {
  enabled: boolean;
  /** Custom subtitle selector for this site */
  subtitleSelector?: string;
  /** Custom video selector */
  videoSelector?: string;
  /** Whether to use OCR fallback */
  ocrFallback: boolean;
}

/** Messages between content script and background */

export type MessageType =
  | 'GET_SUBTITLES'
  | 'SUBTITLES_FOUND'
  | 'TRANSLATE_WORD'
  | 'TRANSLATE_BATCH'
  | 'TRANSLATION_RESULT'
  | 'SAVE_WORD'
  | 'WORD_SAVED'
  | 'GET_DICTIONARY'
  | 'DICTIONARY_DATA'
  | 'DELETE_WORD'
  | 'WORD_DELETED'
  | 'EXPORT_DICTIONARY'
  | 'IMPORT_DICTIONARY'
  | 'GET_SETTINGS'
  | 'SETTINGS_CHANGED'
  | 'SET_ACTIVE_TRACK'
  | 'TOGGLE_OVERLAY'
  | 'SET_SUBTITLE_MODE'
  | 'EXPLAIN_WITH_AI'
  | 'SHOW_TRANSLATION'
  | 'SYNC_NOW'
  | 'PING';

export interface BaseMessage<T extends MessageType = MessageType> {
  type: T;
  requestId: string;
  timestamp: number;
  payload?: any;
}

export interface GetSubtitlesMessage extends BaseMessage<'GET_SUBTITLES'> {
  payload: { tabId: number };
}

export interface SubtitlesFoundMessage extends BaseMessage<'SUBTITLES_FOUND'> {
  payload: SubtitleDetectionResult;
}

export interface TranslateWordMessage extends BaseMessage<'TRANSLATE_WORD'> {
  payload: {
    word: string;
    context?: string;
    sourceLang?: string;
    targetLang?: string;
  };
}

export interface TranslateBatchMessage extends BaseMessage<'TRANSLATE_BATCH'> {
  payload: {
    texts: string[];
    sourceLang?: string;
    targetLang?: string;
  };
}

export interface TranslationResultMessage extends BaseMessage<'TRANSLATION_RESULT'> {
  payload: TranslationResult;
}

export interface SaveWordMessage extends BaseMessage<'SAVE_WORD'> {
  payload: Omit<SavedWord, 'id' | 'createdAt' | 'updatedAt'>;
}

export interface WordSavedMessage extends BaseMessage<'WORD_SAVED'> {
  payload: SavedWord;
}

export interface GetDictionaryMessage extends BaseMessage<'GET_DICTIONARY'> {
  payload: { limit?: number; offset?: number; search?: string };
}

export interface DictionaryDataMessage extends BaseMessage<'DICTIONARY_DATA'> {
  payload: { words: SavedWord[]; total: number };
}

export interface DeleteWordMessage extends BaseMessage<'DELETE_WORD'> {
  payload: { id: string };
}

export interface WordDeletedMessage extends BaseMessage<'WORD_DELETED'> {
  payload: { id: string; success: boolean };
}

export interface SettingsChangedMessage extends BaseMessage<'SETTINGS_CHANGED'> {
  payload: Partial<ExtensionSettings>;
}

export interface GetSettingsMessage extends BaseMessage<'GET_SETTINGS'> {
  payload?: undefined;
}

export interface SetActiveTrackMessage extends BaseMessage<'SET_ACTIVE_TRACK'> {
  payload: { index: number };
}

export interface ToggleOverlayMessage extends BaseMessage<'TOGGLE_OVERLAY'> {
  payload: { enabled: boolean };
}

export interface ExplainWithAIMessage extends BaseMessage<'EXPLAIN_WITH_AI'> {
  payload: {
    text: string;
    sentence?: string;
    targetLang?: string;
  };
}

export interface ShowTranslationMessage extends BaseMessage<'SHOW_TRANSLATION'> {
  payload: {
    word: string;
    translation: TranslationResult;
  };
}

export interface PingMessage extends BaseMessage<'PING'> {
  payload: { source: 'content' | 'popup' | 'options' };
}

export type ExtensionMessage =
  | GetSubtitlesMessage
  | SubtitlesFoundMessage
  | TranslateWordMessage
  | TranslateBatchMessage
  | TranslationResultMessage
  | SaveWordMessage
  | WordSavedMessage
  | GetDictionaryMessage
  | DictionaryDataMessage
  | DeleteWordMessage
  | WordDeletedMessage
  | GetSettingsMessage
  | SettingsChangedMessage
  | SetActiveTrackMessage
  | ToggleOverlayMessage
  | ExplainWithAIMessage
  | ShowTranslationMessage
  | PingMessage
  | BaseMessage;

/** Utility: generate request ID */
export function generateRequestId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Utility: create base message */
export function createMessage<T extends MessageType>(type: T, payload: any): ExtensionMessage {
  return {
    type,
    requestId: generateRequestId(),
    timestamp: Date.now(),
    payload,
  } as ExtensionMessage;
}