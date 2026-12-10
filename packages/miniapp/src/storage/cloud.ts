/** Telegram CloudStorage wrapper with automatic 3.5KB chunking + localStorage fallback */

import type { ReminderSettings, SavedWord, StudyStats, SyncConfig } from '../types';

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
const REMINDER_KEY = 'esl_reminder_cfg';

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
  try {
    const raw = await cloudGet(STATS_KEY);
    const parsed: StudyStats = raw
      ? JSON.parse(raw)
      : { streak: 0, lastStudyDate: '', reviewedToday: 0, totalReviewed: 0, weeklyHistory: {} };
    const today = getTodayStr();
    const weeklyHistory = parsed.weeklyHistory || {};
    if (parsed.lastStudyDate !== today) {
      return {
        ...parsed,
        reviewedToday: 0,
        streak: parsed.lastStudyDate === getYesterdayStr() ? parsed.streak : 0,
        weeklyHistory,
      };
    }
    return { ...parsed, weeklyHistory };
  } catch {
    return { streak: 0, lastStudyDate: '', reviewedToday: 0, totalReviewed: 0, weeklyHistory: {} };
  }
}

export async function recordStudyReview(prev: StudyStats): Promise<StudyStats> {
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

  const next: StudyStats = {
    streak: nextStreak,
    lastStudyDate: today,
    reviewedToday,
    totalReviewed: (prev.totalReviewed || 0) + 1,
    weeklyHistory,
  };
  await cloudSet(STATS_KEY, JSON.stringify(next));
  return next;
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
