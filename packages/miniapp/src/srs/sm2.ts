/** SM-2 / FSRS-inspired spaced repetition scheduler */

import type { SRSData, SavedWord } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;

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

/**
 * Rate a word:
 * - 'again' (swipe left): reset interval, relearn soon
 * - 'good' (swipe right): increase interval
 */
export function reviewWord(word: SavedWord, rating: 'again' | 'good'): SavedWord {
  const now = Date.now();
  const prev = word.srsData || createInitialSRS();

  let next: SRSData;
  if (rating === 'again') {
    next = {
      stability: 0.5,
      difficulty: Math.min(3.0, prev.difficulty + 0.2),
      due: now + 10 * 60 * 1000, // 10 minutes
      lastReview: now,
      reps: prev.reps + 1,
      lapses: prev.lapses + 1,
      state: 3,
    };
  } else {
    const nextIntervalDays =
      prev.reps === 0 ? 1 : prev.reps === 1 ? 3 : Math.round(prev.stability * prev.difficulty);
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
  return words.filter((w) => !w.srsData || w.srsData.due <= now);
}
