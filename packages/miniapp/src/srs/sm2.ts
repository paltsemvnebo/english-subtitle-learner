/** Customizable SM-2 / FSRS-inspired spaced repetition scheduler */

import type { PacePreset, SRSData, SavedWord, StudyPreferences } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;

export const PACE_INTERVALS: Record<PacePreset, number[]> = {
  fast: [1, 2, 3],
  standard: [1, 3, 7, 14],
  long: [1, 3, 7, 14, 30],
};

export const PACE_META: Record<PacePreset, { label: string; desc: string; defaultMastery: number }> = {
  fast: { label: 'Быстрый (3 дня)', desc: '1д → 2д → 3д · к экзамену/поездке', defaultMastery: 3 },
  standard: { label: 'Классика (14 дней)', desc: '1д → 3д → 7д → 14д · оптимально', defaultMastery: 4 },
  long: { label: 'Надолго (30 дней)', desc: '1д → 3д → 7д → 14д → 30д · глубокое закрепление', defaultMastery: 5 },
};

export function createInitialSRS(): SRSData {
  return {
    stability: 1,
    difficulty: 2.5,
    due: Date.now(),
    reps: 0,
    lapses: 0,
    state: 0,
  };
}

export function getNextIntervalDays(
  prevReps: number,
  prevStability: number,
  prevDifficulty: number,
  pace: PacePreset = 'standard'
): number {
  const ladder = PACE_INTERVALS[pace] || PACE_INTERVALS.standard;
  if (prevReps < ladder.length) {
    return ladder[prevReps];
  }
  const base = Math.max(prevStability, ladder[ladder.length - 1]);
  return Math.round(base * Math.max(1.5, prevDifficulty * 0.75));
}

export function isWordMastered(word: SavedWord, masteryTarget = 4): boolean {
  return (word.srsData?.reps || 0) >= masteryTarget;
}

export function getNextIntervalLabel(word: SavedWord, prefs: StudyPreferences): string {
  const prev = word.srsData || createInitialSRS();
  if (prev.reps + 1 >= prefs.masteryTarget) {
    return '✓ Выучено';
  }
  const days = getNextIntervalDays(prev.reps, prev.stability, prev.difficulty, prefs.pace);
  return `${days} дн.`;
}

/**
 * Rate a word:
 * - 'again' (mistake / swipe left): step back one ladder rung, record lapse (re-queued in active session)
 * - 'good' (recalled / swipe right): advance ladder rung & schedule next interval
 */
export function reviewWord(
  word: SavedWord,
  rating: 'again' | 'good',
  prefs?: Partial<StudyPreferences>
): SavedWord {
  const now = Date.now();
  const prev = word.srsData || createInitialSRS();
  const pace: PacePreset = prefs?.pace || 'standard';

  let next: SRSData;
  if (rating === 'again') {
    next = {
      stability: 0.5,
      difficulty: Math.min(3.0, prev.difficulty + 0.15),
      due: now + 5 * 60 * 1000,
      lastReview: now,
      reps: Math.max(0, prev.reps - 1),
      lapses: prev.lapses + 1,
      state: 3,
    };
  } else {
    const nextIntervalDays = getNextIntervalDays(prev.reps, prev.stability, prev.difficulty, pace);
    next = {
      stability: Math.max(1, nextIntervalDays),
      difficulty: Math.max(1.3, prev.difficulty - 0.05),
      due: now + nextIntervalDays * DAY_MS,
      lastReview: now,
      reps: prev.reps + 1,
      lapses: prev.lapses,
      state: 2,
    };
  }

  return {
    ...word,
    srsData: next,
    updatedAt: now,
  };
}

export function getDueWords(words: SavedWord[]): SavedWord[] {
  const now = Date.now();
  return words
    .filter((w) => !w.srsData || w.srsData.due <= now)
    .sort((a, b) => {
      // Prioritize lapsed / in-review cards over brand new cards, then newest added
      const aRev = (a.srsData?.state || 0) >= 2 ? 0 : 1;
      const bRev = (b.srsData?.state || 0) >= 2 ? 0 : 1;
      if (aRev !== bRev) return aRev - bRev;
      return b.createdAt - a.createdAt;
    });
}

export type SessionPracticeKind = 'daily' | 'hard' | 'random' | 'heal' | 'extra_due';

export function buildSessionQueue(
  scopedWords: SavedWord[],
  prefs: StudyPreferences,
  reviewedToday: number,
  kind: SessionPracticeKind = 'daily'
): SavedWord[] {
  if (scopedWords.length === 0) return [];

  if (kind === 'daily') {
    const due = getDueWords(scopedWords);
    if (prefs.dailyGoal > 0) {
      const remainingGoal = Math.max(0, prefs.dailyGoal - reviewedToday);
      return due.slice(0, remainingGoal);
    }
    return due;
  }

  if (kind === 'extra_due') {
    return getDueWords(scopedWords).slice(0, 10);
  }

  if (kind === 'hard') {
    return [...scopedWords]
      .sort((a, b) => {
        const aScore = (a.srsData?.lapses || 0) * 3 + ((a.srsData?.state || 0) === 3 ? 2 : 0) - (a.srsData?.reps || 0);
        const bScore = (b.srsData?.lapses || 0) * 3 + ((b.srsData?.state || 0) === 3 ? 2 : 0) - (b.srsData?.reps || 0);
        return bScore - aScore;
      })
      .slice(0, 10);
  }

  if (kind === 'heal') {
    return [...scopedWords]
      .sort((a, b) => (b.srsData?.reps || 0) - (a.srsData?.reps || 0))
      .slice(0, 3);
  }

  // 'random'
  const copy = [...scopedWords];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, 10);
}
