export interface SRSData {
  stability: number;
  difficulty: number;
  due: number;
  lastReview?: number;
  reps: number;
  lapses: number;
  state: 0 | 1 | 2 | 3;
}

export interface WordContext {
  sentence: string;
  timestamp: number;
  pageUrl: string;
  mediaInfo?: {
    title?: string;
    season?: number;
    episode?: number;
    seriesTitle?: string;
    source: string;
  };
}

export interface SavedWord {
  id: string;
  word: string;
  translation: string;
  context: WordContext;
  createdAt: number;
  updatedAt: number;
  srsData?: SRSData;
  tags?: string[];
}

export interface SyncConfig {
  syncCode?: string;
  workerUrl?: string;
  githubToken?: string;
  gistId?: string;
  lastSyncedAt?: number;
}

export interface StudyStats {
  streak: number;
  lastStudyDate: string; // YYYY-MM-DD
  reviewedToday: number;
  totalReviewed: number;
  weeklyHistory: Record<string, number>;
  xp?: number;
  bestCombo?: number;
  perfectSessions?: number;
  badges?: string[];
  dailyGoalBonusDate?: string;
}

export type PacePreset = 'fast' | 'standard' | 'long';
export type StudyMode = 'mix' | 'cards' | 'quiz' | 'cloze';

export interface StudyPreferences {
  pace: PacePreset;
  dailyGoal: number; // 0 = unlimited
  masteryTarget: number; // successful recalls required for "mastered"
  defaultMode: StudyMode;
  reverseCards: boolean;
  goalChosen?: boolean;
}

export interface ReminderSettings {
  enabled: boolean;
  localHour: number; // 0..23
}
