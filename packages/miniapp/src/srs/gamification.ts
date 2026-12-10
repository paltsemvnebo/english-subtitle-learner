/** XP, Levels, Combo Multiplier, Hearts, and Achievement Badges */

import type { SavedWord, StudyStats } from '../types';
import type { ResolvedExerciseKind } from './exercises';

export const MAX_HEARTS = 5;
export const HEAL_STREAK_STEP = 5; // Every 5 correct answers in a row restores +1 heart
export const DAILY_GOAL_BONUS_XP = 50;

export interface LevelInfo {
  level: number;
  title: string;
  xpInLevel: number;
  xpForNext: number;
  progressPct: number;
}

const LEVEL_TITLES = [
  'Зритель',
  'Ловец фраз',
  'Охотник за сленгом',
  'Сериаломан',
  'Кинолингвист',
  'Билингв',
  'Носитель вайба',
];

export function getLevelInfo(totalXp: number): LevelInfo {
  const xp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  let threshold = 100;
  let remaining = xp;

  while (remaining >= threshold) {
    remaining -= threshold;
    level += 1;
    threshold = 100 + (level - 1) * 50;
  }

  const title = LEVEL_TITLES[Math.min(level - 1, LEVEL_TITLES.length - 1)];
  return {
    level,
    title,
    xpInLevel: remaining,
    xpForNext: threshold,
    progressPct: Math.min(100, Math.round((remaining / threshold) * 100)),
  };
}

export function getComboMultiplier(combo: number): number {
  if (combo >= 10) return 3;
  if (combo >= 6) return 2;
  if (combo >= 3) return 1.5;
  return 1;
}

export function computeAnswerXp(kind: ResolvedExerciseKind, nextCombo: number): number {
  const base = kind === 'cards' ? 10 : 15;
  return Math.round(base * getComboMultiplier(nextCombo));
}

export interface BadgeDef {
  id: string;
  icon: string;
  title: string;
  desc: string;
}

export const BADGES: BadgeDef[] = [
  { id: 'first_step', icon: '🎬', title: 'Первая сцена', desc: 'Повторить хотя бы 1 слово' },
  { id: 'goal_daily', icon: '🎯', title: 'План выполнен', desc: 'Закрыть 100% дневной цели' },
  { id: 'binge_25', icon: '🍿', title: 'Сериаломан', desc: 'Собрать 25+ слов из видео' },
  { id: 'combo_10', icon: '⚡', title: 'Снайпер', desc: 'Комбо 10 верных ответов подряд' },
  { id: 'perfect_hearts', icon: '❤️', title: 'Неуязвимый', desc: 'Завершить сессию с 5/5 сердечек' },
  { id: 'streak_7', icon: '🔥', title: 'Неделя огня', desc: 'Заниматься 7 дней подряд' },
  { id: 'master_20', icon: '🎓', title: 'Мастер кадра', desc: 'Выучить 20+ слов полностью' },
];

export function evaluateNewBadges(params: {
  words: SavedWord[];
  stats: StudyStats;
  masteredCount: number;
  currentCombo: number;
  heartsRemaining: number;
  sessionCompleted: boolean;
}): string[] {
  const owned = new Set(params.stats.badges || []);
  const newlyUnlocked: string[] = [];

  const check = (id: string, condition: boolean) => {
    if (!owned.has(id) && condition) {
      newlyUnlocked.push(id);
    }
  };

  check('first_step', (params.stats.totalReviewed || 0) >= 1);
  check('goal_daily', !!params.stats.dailyGoalBonusDate);
  check('binge_25', params.words.length >= 25);
  check('combo_10', Math.max(params.stats.bestCombo || 0, params.currentCombo) >= 10);
  check('perfect_hearts', params.sessionCompleted && params.heartsRemaining >= MAX_HEARTS);
  check('streak_7', (params.stats.streak || 0) >= 7);
  check('master_20', params.masteredCount >= 20);

  return newlyUnlocked;
}
