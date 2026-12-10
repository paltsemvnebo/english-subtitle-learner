/** Telegram CloudStorage wrapper with automatic 3.5KB chunking + localStorage fallback */

import type {
  ReminderSettings,
  SavedWord,
  StudyPreferences,
  StudyStats,
  SyncConfig,
} from '../types';

interface TgCloudStorage {
  setItem(key: string, value: string, cb?: (err: Error | null, ok?: boolean) => void): void;
  getItem(key: string, cb: (err: Error | null, value?: string) => void): void;
  getItems(keys: string[], cb: (err: Error | null, values?: Record<string, string>) => void): void;
  removeItems(keys: string[], cb?: (err: Error | null, ok?: boolean) => void): void;
}

function getTgCloud(): TgCloudStorage | null {
  const tg = (window as any).Telegram?.WebApp;
  return tg?.CloudStorage || null;
}

function cloudGet(key: string): Promise<string> {
  const cloud = getTgCloud();
  if (!cloud) return Promise.resolve(localStorage.getItem(key) || '');
  return new Promise((resolve) => {
    cloud.getItem(key, (err, val) => {
      resolve(err ? localStorage.getItem(key) || '' : val || '');
    });
  });
}

function cloudSet(key: string, value: string): Promise<void> {
  localStorage.setItem(key, value);
  const cloud = getTgCloud();
  if (!cloud) return Promise.resolve();
  return new Promise((resolve) => {
    cloud.setItem(key, value, () => resolve());
  });
}

const CHUNK_SIZE = 3500;
const META_KEY = 'esl_words_meta';
const CHUNK_PREFIX = 'esl_words_c_';
const SYNC_KEY = 'esl_sync_cfg';
const STATS_KEY = 'esl_study_stats';
const PREFS_KEY = 'esl_study_prefs';
const REMINDER_KEY = 'esl_reminder_cfg';

export const DEFAULT_STUDY_PREFS: StudyPreferences = {
  pace: 'standard',
  dailyGoal: 15,
  masteryTarget: 4,
  defaultMode: 'mix',
  reverseCards: false,
  goalChosen: false,
};

export async function loadWordsFromStorage(): Promise<SavedWord[]> {
  try {
    const metaRaw = await cloudGet(META_KEY);
    if (!metaRaw) {
      const local = localStorage.getItem('esl_words_fallback');
      return local ? JSON.parse(local) : [];
    }
    const meta = JSON.parse(metaRaw) as { chunks: number };
    const parts: string[] = [];
    for (let i = 0; i < meta.chunks; i++) {
      parts.push(await cloudGet(`${CHUNK_PREFIX}${i}`));
    }
    const parsed = JSON.parse(parts.join(''));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveWordsToStorage(words: SavedWord[]): Promise<void> {
  const json = JSON.stringify(words);
  localStorage.setItem('esl_words_fallback', json);

  const chunks: string[] = [];
  for (let i = 0; i < json.length; i += CHUNK_SIZE) {
    chunks.push(json.slice(i, i + CHUNK_SIZE));
  }

  for (let i = 0; i < chunks.length; i++) {
    await cloudSet(`${CHUNK_PREFIX}${i}`, chunks[i]);
  }
  await cloudSet(META_KEY, JSON.stringify({ chunks: chunks.length, updatedAt: Date.now() }));
}

export async function loadSyncConfig(): Promise<SyncConfig> {
  try {
    const raw = await cloudGet(SYNC_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export async function saveSyncConfig(cfg: SyncConfig): Promise<void> {
  await cloudSet(SYNC_KEY, JSON.stringify(cfg));
}

function getTodayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function getYesterdayStr(): string {
  return new Date(Date.now() - 86400000).toISOString().slice(0, 10);
}

export async function loadStudyStats(): Promise<StudyStats> {
  const empty: StudyStats = {
    streak: 0,
    lastStudyDate: '',
    reviewedToday: 0,
    totalReviewed: 0,
    weeklyHistory: {},
    xp: 0,
    bestCombo: 0,
    perfectSessions: 0,
    badges: [],
    dailyGoalBonusDate: '',
  };
  try {
    const raw = await cloudGet(STATS_KEY);
    const parsed: StudyStats = raw ? { ...empty, ...JSON.parse(raw) } : empty;
    const today = getTodayStr();
    const weeklyHistory = parsed.weeklyHistory || {};
    const badges = Array.isArray(parsed.badges) ? parsed.badges : [];
    if (parsed.lastStudyDate !== today) {
      return {
        ...parsed,
        reviewedToday: 0,
        streak: parsed.lastStudyDate === getYesterdayStr() ? parsed.streak : 0,
        weeklyHistory,
        badges,
      };
    }
    return { ...parsed, weeklyHistory, badges };
  } catch {
    return empty;
  }
}

export interface StudyReviewMeta {
  xpEarned?: number;
  combo?: number;
  bonusPerfectSession?: boolean;
  dailyGoalBonusAwarded?: boolean;
  newBadges?: string[];
}

export async function recordStudyReview(
  prev: StudyStats,
  meta: StudyReviewMeta = {}
): Promise<StudyStats> {
  const today = getTodayStr();
  const yesterday = getYesterdayStr();
  const nextStreak =
    prev.lastStudyDate === today
      ? Math.max(1, prev.streak)
      : prev.lastStudyDate === yesterday
        ? prev.streak + 1
        : 1;

  const reviewedToday = prev.lastStudyDate === today ? prev.reviewedToday + 1 : 1;
  const weeklyHistory = { ...(prev.weeklyHistory || {}), [today]: reviewedToday };
  const mergedBadges = Array.from(
    new Set([...(prev.badges || []), ...(meta.newBadges || [])])
  );

  const next: StudyStats = {
    streak: nextStreak,
    lastStudyDate: today,
    reviewedToday,
    totalReviewed: (prev.totalReviewed || 0) + 1,
    weeklyHistory,
    xp: (prev.xp || 0) + (meta.xpEarned || 0),
    bestCombo: Math.max(prev.bestCombo || 0, meta.combo || 0),
    perfectSessions: (prev.perfectSessions || 0) + (meta.bonusPerfectSession ? 1 : 0),
    badges: mergedBadges,
    dailyGoalBonusDate: meta.dailyGoalBonusAwarded ? today : prev.dailyGoalBonusDate || '',
  };
  await cloudSet(STATS_KEY, JSON.stringify(next));
  return next;
}

export async function saveStudyStatsDirect(next: StudyStats): Promise<void> {
  await cloudSet(STATS_KEY, JSON.stringify(next));
}

export async function loadStudyPreferences(): Promise<StudyPreferences> {
  try {
    const raw = await cloudGet(PREFS_KEY);
    return raw ? { ...DEFAULT_STUDY_PREFS, ...JSON.parse(raw) } : DEFAULT_STUDY_PREFS;
  } catch {
    return DEFAULT_STUDY_PREFS;
  }
}

export async function saveStudyPreferences(prefs: StudyPreferences): Promise<void> {
  await cloudSet(PREFS_KEY, JSON.stringify(prefs));
}

export async function loadReminderSettings(): Promise<ReminderSettings> {
  try {
    const raw = await cloudGet(REMINDER_KEY);
    return raw ? JSON.parse(raw) : { enabled: false, localHour: 19 };
  } catch {
    return { enabled: false, localHour: 19 };
  }
}

export async function saveReminderSettings(cfg: ReminderSettings): Promise<void> {
  await cloudSet(REMINDER_KEY, JSON.stringify(cfg));
}
