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

function isSameCalendarDay(a?: number, b = Date.now()): boolean {
  if (!a) return false;
  return new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10);
}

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
  if (prev.state === 2 && isSameCalendarDay(prev.lastReview)) {
    return 'Закрепление';
  }
  if (prev.reps + 1 >= prefs.masteryTarget) {
    return '✓ Выучено';
  }
  const days = getNextIntervalDays(prev.reps, prev.stability, prev.difficulty, prefs.pace);
  return `${days} дн.`;
}

/**
 * Rate a word:
 * - 'again': step back one ladder rung, record lapse (re-queued in active session)
 * - 'good': advance ladder rung & schedule next interval (at most once per calendar day!)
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
  } else if (prev.state === 2 && isSameCalendarDay(prev.lastReview, now)) {
    // Already advanced SRS today: extra practice rounds reinforce memory without inflating schedule
    next = {
      ...prev,
      lastReview: now,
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
      const aRev = (a.srsData?.state || 0) >= 2 ? 0 : 1;
      const bRev = (b.srsData?.state || 0) >= 2 ? 0 : 1;
      if (aRev !== bRev) return aRev - bRev;
      return b.createdAt - a.createdAt;
    });
}

export type SessionPracticeKind = 'daily' | 'hard' | 'random' | 'heal' | 'extra_due';

export interface SessionQueueItem {
  key: string;
  wordId: string;
  phase: 'srs' | 'drill';
}

export interface DecomposedSessionPlan {
  items: SessionQueueItem[];
  srsDueCount: number;
  practiceDrillCount: number;
}

export function buildDecomposedSessionPlan(
  scopedWords: SavedWord[],
  prefs: StudyPreferences,
  reviewedToday: number,
  kind: SessionPracticeKind = 'daily'
): DecomposedSessionPlan {
  if (scopedWords.length === 0) {
    return { items: [], srsDueCount: 0, practiceDrillCount: 0 };
  }

  if (kind === 'daily') {
    const due = getDueWords(scopedWords);
    const remainingGoal =
      prefs.dailyGoal > 0 ? Math.max(0, prefs.dailyGoal - reviewedToday) : due.length;

    const srsWords = due.slice(0, remainingGoal);
    const items: SessionQueueItem[] = srsWords.map((w, idx) => ({
      key: `srs-${idx}-${w.id}`,
      wordId: w.id,
      phase: 'srs',
    }));

    let practiceDrillCount = 0;
    if (prefs.dailyGoal > 0 && srsWords.length < remainingGoal) {
      const needed = remainingGoal - srsWords.length;
      const drillPool = [...scopedWords].sort((a, b) => {
        const aScore = (a.srsData?.lapses || 0) * 2 - (a.srsData?.reps || 0);
        const bScore = (b.srsData?.lapses || 0) * 2 - (b.srsData?.reps || 0);
        if (aScore !== bScore) return bScore - aScore;
        return b.createdAt - a.createdAt;
      });

      let cursor = 0;
      for (let i = 0; i < needed; i++) {
        let candidate = drillPool[cursor % drillPool.length];
        cursor++;
        // Avoid repeating the exact same word back-to-back when > 1 word exists
        if (
          drillPool.length > 1 &&
          items.length > 0 &&
          items[items.length - 1].wordId === candidate.id
        ) {
          candidate = drillPool[cursor % drillPool.length];
          cursor++;
        }
        items.push({
          key: `drill-${i}-${candidate.id}`,
          wordId: candidate.id,
          phase: 'drill',
        });
        practiceDrillCount++;
      }
    }

    return {
      items,
      srsDueCount: srsWords.length,
      practiceDrillCount,
    };
  }

  if (kind === 'extra_due') {
    const words = getDueWords(scopedWords).slice(0, 10);
    return {
      items: words.map((w, i) => ({ key: `extra-${i}-${w.id}`, wordId: w.id, phase: 'srs' })),
      srsDueCount: words.length,
      practiceDrillCount: 0,
    };
  }

  if (kind === 'hard') {
    const words = [...scopedWords]
      .sort((a, b) => {
        const aScore =
          (a.srsData?.lapses || 0) * 3 +
          ((a.srsData?.state || 0) === 3 ? 2 : 0) -
          (a.srsData?.reps || 0);
        const bScore =
          (b.srsData?.lapses || 0) * 3 +
          ((b.srsData?.state || 0) === 3 ? 2 : 0) -
          (b.srsData?.reps || 0);
        return bScore - aScore;
      })
      .slice(0, 10);
    return {
      items: words.map((w, i) => ({ key: `hard-${i}-${w.id}`, wordId: w.id, phase: 'drill' })),
      srsDueCount: 0,
      practiceDrillCount: words.length,
    };
  }

  if (kind === 'heal') {
    const words = [...scopedWords]
      .sort((a, b) => (b.srsData?.reps || 0) - (a.srsData?.reps || 0))
      .slice(0, 3);
    return {
      items: words.map((w, i) => ({ key: `heal-${i}-${w.id}`, wordId: w.id, phase: 'drill' })),
      srsDueCount: 0,
      practiceDrillCount: words.length,
    };
  }

  // 'random'
  const copy = [...scopedWords];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  const picked = copy.slice(0, 10);
  return {
    items: picked.map((w, i) => ({ key: `rand-${i}-${w.id}`, wordId: w.id, phase: 'drill' })),
    srsDueCount: 0,
    practiceDrillCount: picked.length,
  };
}
