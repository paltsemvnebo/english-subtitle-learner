/** Interactive exercise builder: Swipe Cards, 4-Option Quiz, and Movie-Context Cloze */

import type { SavedWord, StudyMode } from '../types';

export type ResolvedExerciseKind = 'cards' | 'quiz' | 'cloze';

export interface QuizOption {
  id: string;
  text: string;
  isCorrect: boolean;
}

export interface GeneratedExercise {
  kind: ResolvedExerciseKind;
  maskedSentence?: string;
  options?: QuizOption[];
}

const FALLBACK_RU_DISTRACTORS = [
  'неожиданно',
  'притворяться',
  'надежный',
  'сомневаться',
  'сделка',
  'постоянно',
  'разбирать',
  'случайно',
  'настаивать',
  'убедить',
];

const FALLBACK_EN_DISTRACTORS = [
  'figure out',
  'pretend',
  'hesitate',
  'reluctant',
  'bargain',
  'meanwhile',
  'awkward',
  'tough',
  'reckon',
  'fade away',
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Builds a masked sentence if the saved word appears cleanly inside its context quote */
export function buildMaskedSentence(word: SavedWord): string | null {
  const sentence = word.context?.sentence?.trim();
  const target = word.word?.trim();
  if (!sentence || !target || sentence.length < target.length + 4) return null;

  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRegExp(target)})(?=$|[^\\p{L}\\p{N}])`, 'iu');
  if (!pattern.test(sentence)) return null;
  return sentence.replace(pattern, '$1______');
}

export function resolveExerciseMode(
  requested: StudyMode,
  word: SavedWord,
  stepSeed: number
): ResolvedExerciseKind {
  const canCloze = !!buildMaskedSentence(word);

  if (requested === 'cards') return 'cards';
  if (requested === 'quiz') return 'quiz';
  if (requested === 'cloze') return canCloze ? 'cloze' : 'quiz';

  // 'mix': adapt to word familiarity
  const reps = word.srsData?.reps || 0;
  if (reps === 0) {
    return stepSeed % 2 === 0 ? 'cards' : 'quiz';
  }
  if (reps === 1) {
    return stepSeed % 3 === 0 ? 'cards' : 'quiz';
  }
  if (canCloze) {
    return stepSeed % 3 === 0 ? 'quiz' : 'cloze';
  }
  return stepSeed % 2 === 0 ? 'quiz' : 'cards';
}

function buildOptions(
  correctText: string,
  candidatePool: string[],
  fallbackPool: string[]
): QuizOption[] {
  const normalizedCorrect = correctText.trim().toLowerCase();
  const distractors: string[] = [];
  const seen = new Set<string>([normalizedCorrect]);

  for (const cand of shuffle(candidatePool)) {
    const clean = cand.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    distractors.push(clean);
    if (distractors.length === 3) break;
  }

  if (distractors.length < 3) {
    for (const fb of shuffle(fallbackPool)) {
      const key = fb.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      distractors.push(fb);
      if (distractors.length === 3) break;
    }
  }

  const options: QuizOption[] = [
    { id: 'correct', text: correctText.trim(), isCorrect: true },
    ...distractors.map((text, idx) => ({ id: `d-${idx}`, text, isCorrect: false })),
  ];
  return shuffle(options);
}

export function createExercise(
  word: SavedWord,
  allWords: SavedWord[],
  requestedMode: StudyMode,
  stepSeed: number
): GeneratedExercise {
  const kind = resolveExerciseMode(requestedMode, word, stepSeed);

  if (kind === 'cloze') {
    const maskedSentence = buildMaskedSentence(word);
    if (maskedSentence) {
      const enPool = allWords
        .filter((w) => w.id !== word.id)
        .map((w) => w.word);
      return {
        kind: 'cloze',
        maskedSentence,
        options: buildOptions(word.word, enPool, FALLBACK_EN_DISTRACTORS),
      };
    }
  }

  if (kind === 'quiz') {
    const ruPool = allWords
      .filter((w) => w.id !== word.id)
      .map((w) => w.translation);
    return {
      kind: 'quiz',
      options: buildOptions(word.translation, ruPool, FALLBACK_RU_DISTRACTORS),
    };
  }

  return { kind: 'cards' };
}
