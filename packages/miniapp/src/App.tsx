import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  PacePreset,
  ReminderSettings,
  SavedWord,
  StudyMode,
  StudyPreferences,
  StudyStats,
  SyncConfig,
} from './types';
import {
  DEFAULT_STUDY_PREFS,
  loadReminderSettings,
  loadStudyPreferences,
  loadStudyStats,
  loadSyncConfig,
  loadWordsFromStorage,
  recordStudyReview,
  saveReminderSettings,
  saveStudyPreferences,
  saveSyncConfig,
  saveWordsToStorage,
} from './storage/cloud';
import {
  PACE_META,
  buildDecomposedSessionPlan,
  getDueWords,
  getNextIntervalLabel,
  isWordMastered,
  reviewWord,
  type SessionPracticeKind,
  type SessionQueueItem,
} from './srs/sm2';
import { createExercise, type QuizOption, type ResolvedExerciseKind } from './srs/exercises';
import {
  BADGES,
  DAILY_GOAL_BONUS_XP,
  HEAL_STREAK_STEP,
  MAX_HEARTS,
  computeAnswerXp,
  evaluateNewBadges,
  getComboMultiplier,
  getLevelInfo,
} from './srs/gamification';
import { syncWithGist } from './sync/gist';
import { syncWithCloudflare, updateReminderSubscription } from './sync/cloudflare';
import {
  getStartParamSyncCode,
  getTelegramUserId,
  hapticSuccess,
  hapticTap,
  hapticWarning,
} from './utils/tg';
import { GlassSelect } from './components/GlassSelect';

type Tab = 'study' | 'dictionary' | 'stats' | 'settings';
type DictFilter = 'all' | 'new' | 'learning' | 'mastered';

function getSourceName(w: SavedWord): string {
  const raw = w.context?.mediaInfo?.title || w.context?.mediaInfo?.source || 'Другое';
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
  if (!cleaned || /^плеер|player|iframe$/i.test(cleaned)) {
    return w.context?.mediaInfo?.source || 'Сериал';
  }
  return cleaned;
}

const WEEK_DAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

export function App() {
  const [tab, setTab] = useState<Tab>('study');
  const [words, setWords] = useState<SavedWord[]>([]);
  const [syncCfg, setSyncCfg] = useState<SyncConfig>({});
  const [stats, setStats] = useState<StudyStats>({
    streak: 0,
    lastStudyDate: '',
    reviewedToday: 0,
    totalReviewed: 0,
    weeklyHistory: {},
    xp: 0,
    bestCombo: 0,
    perfectSessions: 0,
    badges: [],
  });
  const [prefs, setPrefs] = useState<StudyPreferences>(DEFAULT_STUDY_PREFS);
  const [reminder, setReminder] = useState<ReminderSettings>({ enabled: false, localHour: 19 });

  const [codeInput, setCodeInput] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [dictFilter, setDictFilter] = useState<DictFilter>('all');
  const [search, setSearch] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [reminderMsg, setReminderMsg] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);

  // Study arena & gamification session state
  const [studyMode, setStudyMode] = useState<StudyMode>('mix');
  const [practiceKind, setPracticeKind] = useState<SessionPracticeKind>('daily');
  const [sessionQueue, setSessionQueue] = useState<SessionQueueItem[]>([]);
  const [sessionPlanMeta, setSessionPlanMeta] = useState<{ srsDueCount: number; practiceDrillCount: number }>({
    srsDueCount: 0,
    practiceDrillCount: 0,
  });
  const [sessionTotalCount, setSessionTotalCount] = useState(0);
  const [sessionDoneCount, setSessionDoneCount] = useState(0);
  const [attemptTick, setAttemptTick] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [quizChoice, setQuizChoice] = useState<string | null>(null);
  const [hearts, setHearts] = useState(MAX_HEARTS);
  const [unlimitedHearts, setUnlimitedHearts] = useState(false);
  const [combo, setCombo] = useState(0);
  const [sessionXp, setSessionXp] = useState(0);
  const [xpBurstText, setXpBurstText] = useState('');
  const [freshBadges, setFreshBadges] = useState<string[]>([]);
  const [showGoalPicker, setShowGoalPicker] = useState(false);
  const [customGoalInput, setCustomGoalInput] = useState('15');

  const startXRef = useRef<number | null>(null);
  const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quizLockRef = useRef(false);

  function showBurst(text: string) {
    setXpBurstText(text);
    if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
    burstTimerRef.current = setTimeout(() => setXpBurstText(''), 1800);
  }

  function startSession(
    kind: SessionPracticeKind,
    allWords: SavedWord[],
    activePrefs: StudyPreferences,
    activeReviewedToday: number,
    activeSource: string,
    options?: { resetHearts?: boolean }
  ) {
    const scoped =
      activeSource === 'all'
        ? allWords
        : allWords.filter((w) => getSourceName(w) === activeSource);
    const plan = buildDecomposedSessionPlan(scoped, activePrefs, activeReviewedToday, kind);

    setPracticeKind(kind);
    setSessionQueue(plan.items);
    setSessionPlanMeta({
      srsDueCount: plan.srsDueCount,
      practiceDrillCount: plan.practiceDrillCount,
    });
    setSessionTotalCount(plan.items.length);
    setSessionDoneCount(0);
    setRevealed(false);
    setDragX(0);
    setQuizChoice(null);
    quizLockRef.current = false;
    setAttemptTick((t) => t + 1);

    if (options?.resetHearts !== false) {
      setHearts(MAX_HEARTS);
      setUnlimitedHearts(false);
      setCombo(0);
      setSessionXp(0);
      setFreshBadges([]);
    }
  }

  useEffect(() => {
    (async () => {
      const [loadedWords, loadedCfg, loadedStats, loadedRem, loadedPrefs] = await Promise.all([
        loadWordsFromStorage(),
        loadSyncConfig(),
        loadStudyStats(),
        loadReminderSettings(),
        loadStudyPreferences(),
      ]);
      setWords(loadedWords);
      setSyncCfg(loadedCfg);
      setStats(loadedStats);
      setReminder(loadedRem);
      setPrefs(loadedPrefs);
      setStudyMode(loadedPrefs.defaultMode);
      if (loadedPrefs.dailyGoal > 0) setCustomGoalInput(String(loadedPrefs.dailyGoal));
      if (!loadedPrefs.goalChosen && loadedWords.length > 0) {
        setShowGoalPicker(true);
      }

      startSession('daily', loadedWords, loadedPrefs, loadedStats.reviewedToday, 'all');

      const startCode = getStartParamSyncCode();
      const effectiveCode = startCode || loadedCfg.syncCode;
      if (effectiveCode) {
        setCodeInput(effectiveCode);
        const isFreshDeepLink = Boolean(startCode && startCode !== loadedCfg.syncCode);
        runCloudflareSync(effectiveCode, loadedWords, loadedCfg.workerUrl, !isFreshDeepLink, loadedCfg, loadedPrefs, loadedStats);
      } else if (loadedCfg.githubToken) {
        runGistSync(loadedCfg.githubToken, loadedCfg.gistId, loadedWords, true, loadedPrefs, loadedStats);
      }
    })();
  }, []);

  const sources = useMemo(() => {
    const set = new Set<string>();
    words.forEach((w) => set.add(getSourceName(w)));
    return Array.from(set).sort();
  }, [words]);

  const scopedWords = useMemo(() => {
    if (sourceFilter === 'all') return words;
    return words.filter((w) => getSourceName(w) === sourceFilter);
  }, [words, sourceFilter]);

  const dueWords = useMemo(() => getDueWords(scopedWords), [scopedWords]);

  const wordsById = useMemo(() => {
    const map = new Map<string, SavedWord>();
    words.forEach((w) => map.set(w.id, w));
    return map;
  }, [words]);

  const currentItem = sessionQueue[0] || null;
  const currentCard = currentItem ? wordsById.get(currentItem.wordId) || null : null;
  const nextCard = sessionQueue[1] ? wordsById.get(sessionQueue[1].wordId) || null : null;

  const currentExercise = useMemo(() => {
    if (!currentCard) return null;
    return createExercise(currentCard, words, studyMode, attemptTick);
  }, [currentCard?.id, studyMode, attemptTick, words.length]);

  const masteredCount = useMemo(
    () => words.filter((w) => isWordMastered(w, prefs.masteryTarget)).length,
    [words, prefs.masteryTarget]
  );

  const filteredWords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedWords.filter((w) => {
      const mastered = isWordMastered(w, prefs.masteryTarget);
      if (dictFilter === 'new' && (w.srsData?.reps || 0) > 0) return false;
      if (dictFilter === 'learning' && ((w.srsData?.reps || 0) === 0 || mastered)) {
        return false;
      }
      if (dictFilter === 'mastered' && !mastered) {
        return false;
      }
      if (!q) return true;
      return (
        w.word.toLowerCase().includes(q) ||
        w.translation.toLowerCase().includes(q) ||
        w.context?.sentence?.toLowerCase().includes(q)
      );
    });
  }, [scopedWords, search, dictFilter, prefs.masteryTarget]);

  const weekBars = useMemo(() => {
    const arr: Array<{ label: string; count: number; isToday: boolean }> = [];
    const todayStr = new Date().toISOString().slice(0, 10);
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      arr.push({
        label: WEEK_DAYS[d.getDay()],
        count: stats.weeklyHistory?.[key] || 0,
        isToday: key === todayStr,
      });
    }
    return arr;
  }, [stats.weeklyHistory]);

  const maxWeekCount = Math.max(1, ...weekBars.map((b) => b.count));

  async function syncReminderRemote(nextRem: ReminderSettings, streakVal: number, dueCount: number) {
    const chatId = getTelegramUserId();
    if (!chatId) return;
    await updateReminderSubscription({
      chatId,
      enabled: nextRem.enabled,
      localHour: nextRem.localHour,
      streak: streakVal,
      dueCount,
      workerUrl: syncCfg.workerUrl,
    });
  }

  async function runCloudflareSync(
    code: string,
    local: SavedWord[],
    workerUrl?: string,
    silent = false,
    baseCfg?: SyncConfig,
    activePrefs?: StudyPreferences,
    activeStats?: StudyStats
  ) {
    const clean = code.replace(/\D/g, '').slice(0, 6);
    if (clean.length !== 6) {
      if (!silent) setStatusMsg('Введите 6-значный код из расширения');
      return;
    }
    setIsSyncing(true);
    try {
      const res = await syncWithCloudflare(clean, local, workerUrl);
      setWords(res.words);
      await saveWordsToStorage(res.words);
      const nextCfg: SyncConfig = {
        ...(baseCfg || syncCfg),
        syncCode: res.code,
        workerUrl,
        lastSyncedAt: Date.now(),
      };
      setSyncCfg(nextCfg);
      await saveSyncConfig(nextCfg);

      if (sessionQueue.length === 0 && res.words.length > 0) {
        startSession(
          'daily',
          res.words,
          activePrefs || prefs,
          (activeStats || stats).reviewedToday,
          sourceFilter
        );
      }

      if (!silent) {
        hapticSuccess();
        setStatusMsg(`Подключено! Слов в словаре: ${res.words.length}`);
      }
    } catch (err: any) {
      if (!silent) {
        hapticWarning();
        setStatusMsg(`Ошибка: ${err?.message || 'не удалось подключиться'}`);
      }
    } finally {
      setIsSyncing(false);
    }
  }

  async function runGistSync(
    token: string,
    gistId: string | undefined,
    local: SavedWord[],
    silent = false,
    activePrefs?: StudyPreferences,
    activeStats?: StudyStats
  ) {
    if (!token.trim()) return;
    setIsSyncing(true);
    try {
      const res = await syncWithGist(token, gistId, local);
      setWords(res.words);
      await saveWordsToStorage(res.words);
      const nextCfg: SyncConfig = {
        ...syncCfg,
        githubToken: token.trim(),
        gistId: res.gistId,
        lastSyncedAt: Date.now(),
      };
      setSyncCfg(nextCfg);
      await saveSyncConfig(nextCfg);
      if (sessionQueue.length === 0 && res.words.length > 0) {
        startSession(
          'daily',
          res.words,
          activePrefs || prefs,
          (activeStats || stats).reviewedToday,
          sourceFilter
        );
      }
      if (!silent) {
        hapticSuccess();
        setStatusMsg(`Синхронизировано слов: ${res.words.length}`);
      }
    } catch (err: any) {
      if (!silent) setStatusMsg(`Ошибка синка: ${err?.message || 'проверьте токен'}`);
    } finally {
      setIsSyncing(false);
    }
  }

  async function updatePrefs(patch: Partial<StudyPreferences>) {
    hapticTap();
    const next = { ...prefs, ...patch };
    setPrefs(next);
    await saveStudyPreferences(next);
    if (patch.defaultMode) {
      setStudyMode(patch.defaultMode);
    }
    if (patch.dailyGoal !== undefined || patch.pace !== undefined) {
      startSession('daily', words, next, stats.reviewedToday, sourceFilter);
    }
  }

  async function handleRate(rating: 'again' | 'good', kindUsed: ResolvedExerciseKind = 'cards') {
    if (!currentCard || !currentItem) return;
    if (rating === 'good') hapticSuccess();
    else hapticWarning();

    const updated = reviewWord(currentCard, rating, prefs);
    const nextWords = words.map((w) => (w.id === updated.id ? updated : w));
    setWords(nextWords);
    setRevealed(false);
    setDragX(0);
    setQuizChoice(null);
    quizLockRef.current = false;
    setAttemptTick((t) => t + 1);

    const restQueue = sessionQueue.slice(1);
    let xpGain = 0;
    let nextCombo = combo;
    let nextHearts = hearts;
    let sessionCompleted = false;
    const todayStr = new Date().toISOString().slice(0, 10);
    const dailyGoalBonusAwarded =
      prefs.dailyGoal > 0 &&
      stats.dailyGoalBonusDate !== todayStr &&
      stats.reviewedToday + 1 >= prefs.dailyGoal;

    if (rating === 'good') {
      nextCombo = combo + 1;
      setCombo(nextCombo);
      xpGain = computeAnswerXp(kindUsed, nextCombo);

      if (!unlimitedHearts && nextCombo > 0 && nextCombo % HEAL_STREAK_STEP === 0 && hearts < MAX_HEARTS) {
        nextHearts = hearts + 1;
        setHearts(nextHearts);
      }

      if (practiceKind === 'heal' && restQueue.length === 0) {
        setHearts(MAX_HEARTS);
        nextHearts = MAX_HEARTS;
      }

      sessionCompleted = restQueue.length === 0;
      if (sessionCompleted && !unlimitedHearts && practiceKind !== 'heal') {
        xpGain += nextHearts * 5;
      }
      if (dailyGoalBonusAwarded) {
        xpGain += DAILY_GOAL_BONUS_XP;
      }

      setSessionDoneCount((c) => c + 1);
      setSessionQueue(restQueue);
      setSessionXp((x) => x + xpGain);

      const mult = getComboMultiplier(nextCombo);
      if (dailyGoalBonusAwarded) {
        showBurst(`🎯 Цель дня закрыта! +${DAILY_GOAL_BONUS_XP} XP!`);
      } else if (practiceKind === 'heal' && sessionCompleted) {
        showBurst('❤️ Сердечки восстановлены!');
      } else if (mult > 1) {
        showBurst(`+${xpGain} XP · Комбо x${mult} 🔥`);
      } else {
        showBurst(`+${xpGain} XP`);
      }
    } else {
      // Mistake: re-insert card 2 steps later in the active session
      const insertAt = Math.min(restQueue.length, 2);
      const nextQueue = [...restQueue];
      nextQueue.splice(insertAt, 0, { ...currentItem, key: `${currentItem.key}-r${attemptTick}` });
      setSessionQueue(nextQueue);
      nextCombo = 0;
      setCombo(0);
      if (!unlimitedHearts) {
        nextHearts = Math.max(0, hearts - 1);
        setHearts(nextHearts);
      }
      if (dailyGoalBonusAwarded) {
        xpGain += DAILY_GOAL_BONUS_XP;
        setSessionXp((x) => x + DAILY_GOAL_BONUS_XP);
        showBurst(`🎯 Цель дня закрыта! +${DAILY_GOAL_BONUS_XP} XP`);
      } else {
        showBurst('Вернём через пару карточек ↺');
      }
    }

    await saveWordsToStorage(nextWords);

    const nextMasteredCount = nextWords.filter((w) => isWordMastered(w, prefs.masteryTarget)).length;
    const tentativeStats: StudyStats = {
      ...stats,
      totalReviewed: (stats.totalReviewed || 0) + 1,
      bestCombo: Math.max(stats.bestCombo || 0, nextCombo),
      dailyGoalBonusDate: dailyGoalBonusAwarded ? todayStr : stats.dailyGoalBonusDate,
    };
    const unlockedNow = evaluateNewBadges({
      words: nextWords,
      stats: tentativeStats,
      masteredCount: nextMasteredCount,
      currentCombo: nextCombo,
      heartsRemaining: nextHearts,
      sessionCompleted,
    });
    if (unlockedNow.length > 0) {
      setFreshBadges((prev) => Array.from(new Set([...prev, ...unlockedNow])));
    }

    const nextStats = await recordStudyReview(stats, {
      xpEarned: xpGain,
      combo: nextCombo,
      bonusPerfectSession: sessionCompleted && !unlimitedHearts && nextHearts >= MAX_HEARTS && practiceKind !== 'heal',
      dailyGoalBonusAwarded,
      newBadges: unlockedNow,
    });
    setStats(nextStats);

    if (reminder.enabled) {
      syncReminderRemote(reminder, nextStats.streak, getDueWords(nextWords).length).catch(() => {});
    }

    if (syncCfg.syncCode) {
      runCloudflareSync(syncCfg.syncCode, nextWords, syncCfg.workerUrl, true);
    } else if (syncCfg.githubToken && syncCfg.gistId) {
      runGistSync(syncCfg.githubToken, syncCfg.gistId, nextWords, true);
    }
  }

  function handleOptionSelect(opt: QuizOption, kindUsed: ResolvedExerciseKind) {
    if (quizLockRef.current || quizChoice) return;
    quizLockRef.current = true;
    setQuizChoice(opt.id);
    if (opt.isCorrect) hapticSuccess();
    else hapticWarning();

    setTimeout(() => {
      handleRate(opt.isCorrect ? 'good' : 'again', kindUsed);
    }, opt.isCorrect ? 520 : 900);
  }

  async function handleReminderToggle(enabled: boolean, hour: number) {
    const next: ReminderSettings = { enabled, localHour: hour };
    setReminder(next);
    await saveReminderSettings(next);
    const chatId = getTelegramUserId();
    if (!chatId) {
      setReminderMsg('Открой Mini App внутри Telegram, чтобы привязать напоминания к чату.');
      return;
    }
    try {
      await syncReminderRemote(next, stats.streak, getDueWords(words).length);
      hapticSuccess();
      setReminderMsg(
        enabled
          ? `Напоминание включено на ${String(hour).padStart(2, '0')}:00 каждый день`
          : 'Напоминания выключены'
      );
    } catch (err: any) {
      hapticWarning();
      setReminderMsg(err?.message || 'Не удалось сохранить напоминание');
    }
  }

  function shareProgress() {
    hapticTap();
    const lvl = getLevelInfo(stats.xp || 0);
    const text = `🔥 Стрик ${stats.streak || 1} дн. | Уровень ${lvl.level} (${lvl.title}) | Выучил ${masteredCount} слов с сериалов в @lyazgin_esl_bot!`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent('https://t.me/lyazgin_esl_bot')}&text=${encodeURIComponent(text)}`;
    const tg = (window as any).Telegram?.WebApp;
    if (tg?.openTelegramLink) tg.openTelegramLink(shareUrl);
    else window.open(shareUrl, '_blank');
  }

  async function handleDelete(id: string) {
    hapticTap();
    const next = words.filter((w) => w.id !== id);
    setWords(next);
    setSessionQueue((q) => q.filter((item) => item.wordId !== id));
    await saveWordsToStorage(next);
  }

  const needsOnboarding = words.length === 0 && !syncCfg.syncCode && !syncCfg.githubToken;
  const sessionPct =
    sessionTotalCount > 0
      ? Math.min(100, Math.round((sessionDoneCount / sessionTotalCount) * 100))
      : 100;
  const dailyGoalPct =
    prefs.dailyGoal > 0
      ? Math.min(100, Math.round((stats.reviewedToday / prefs.dailyGoal) * 100))
      : 100;

  const levelInfo = useMemo(() => getLevelInfo(stats.xp || 0), [stats.xp]);
  const goodStampOpacity = Math.min(1, Math.max(0, (dragX - 24) / 80));
  const againStampOpacity = Math.min(1, Math.max(0, (-dragX - 24) / 80));
  const outOfHearts = !unlimitedHearts && hearts === 0 && currentCard !== null && practiceKind !== 'heal';

  const cardFrontText =
    currentCard && prefs.reverseCards ? currentCard.translation : currentCard?.word || '';
  const cardBackText =
    currentCard && prefs.reverseCards ? currentCard.word : currentCard?.translation || '';

  return (
    <div className="app">
      <header className="header">
        <div className="header-brand">
          <div className="brand-mark">E</div>
          <div>
            <div className="header-title">
              Ур. {levelInfo.level} · {levelInfo.title}
            </div>
            <div className="header-sub">
              Сегодня: {stats.reviewedToday}
              {prefs.dailyGoal > 0 ? ` / ${prefs.dailyGoal}` : ''} · {stats.xp || 0} XP
            </div>
          </div>
        </div>
        <div className="streak-pill">🔥 {stats.streak} дн.</div>
      </header>

      {(tab === 'study' || tab === 'dictionary') && sources.length > 1 && (
        <GlassSelect
          value={sourceFilter}
          onChange={(val) => {
            setSourceFilter(val);
            if (tab === 'study') {
              startSession('daily', words, prefs, stats.reviewedToday, val);
            }
          }}
          options={[
            { value: 'all', label: `Все сериалы и видео (${words.length})` },
            ...sources.map((src) => ({ value: src, label: src })),
          ]}
        />
      )}

      {tab === 'study' && (
        <div className="card-stage">
          {!needsOnboarding && (
            <>
              {/* Gamification HUD */}
              <div className="hud-bar">
                <div className="hearts-pill" title="Жизни за сессию (восстанавливаются каждые 5 правильных)">
                  {unlimitedHearts
                    ? '♾️ Без сердечек'
                    : Array.from({ length: MAX_HEARTS }, (_, i) => (i < hearts ? '❤️' : '🤍')).join('')}
                </div>
                <div className="hud-badges">
                  {combo >= 2 && <span className="combo-pill">🔥 x{combo}</span>}
                  <span className="xp-pill">+{sessionXp} XP</span>
                </div>
              </div>

              {/* Decomposed Daily Goal Bar */}
              <button
                type="button"
                className={`daily-goal-card ${prefs.dailyGoal > 0 && stats.reviewedToday >= prefs.dailyGoal ? 'done' : ''}`}
                onClick={() => {
                  hapticTap();
                  const nextOpen = !showGoalPicker;
                  setShowGoalPicker(nextOpen);
                  if (!nextOpen && !prefs.goalChosen) {
                    updatePrefs({ goalChosen: true });
                  }
                }}
              >
                <div className="daily-goal-top">
                  <span>
                    🎯 Цель дня:{' '}
                    {prefs.dailyGoal > 0
                      ? `${stats.reviewedToday} / ${prefs.dailyGoal} повторов`
                      : `${stats.reviewedToday} (без лимита)`}
                  </span>
                  <span className="goal-edit-chip">
                    {showGoalPicker ? 'Скрыть ▴' : 'Изменить ▾'}
                  </span>
                </div>
                {prefs.dailyGoal > 0 && (
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${dailyGoalPct}%` }} />
                  </div>
                )}
                <div className="daily-goal-sub">
                  <span>
                    {practiceKind === 'daily'
                      ? `📌 На сегодня: ${sessionPlanMeta.srsDueCount} · 🔁 Закрепление: ${sessionPlanMeta.practiceDrillCount}`
                      : `Режим: ${practiceKind === 'hard' ? 'Сложные' : practiceKind === 'random' ? 'Случайные' : practiceKind === 'heal' ? 'Укрепление' : 'Доп. слова'}`}
                  </span>
                  {prefs.dailyGoal > 0 && stats.reviewedToday >= prefs.dailyGoal && (
                    <span style={{ color: '#4ade80', fontWeight: 700, flexShrink: 0 }}>✓ Выполнено</span>
                  )}
                </div>
              </button>

              {showGoalPicker && (
                <div className="glass-panel" style={{ width: '100%', padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 14, fontWeight: 800 }}>Выбери дневную цель</span>
                    <span style={{ fontSize: 11, color: '#4ade80', fontWeight: 700 }}>
                      +{DAILY_GOAL_BONUS_XP} XP за закрытие
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--hint)', lineHeight: 1.4 }}>
                    Если слов в словаре пока меньше цели — добьём повторения кругами в разных режимах!
                  </div>
                  <div className="goal-presets-grid">
                    {(
                      [
                        { val: 10, title: '🌱 Лайт · 10', sub: '2 мин в день' },
                        { val: 15, title: '⚡ Оптима · 15', sub: 'Золотая середина' },
                        { val: 25, title: '🔥 Профи · 25', sub: 'Уверенный рост' },
                        { val: 40, title: '🚀 Хардкор · 40', sub: 'Максимум практики' },
                      ] as const
                    ).map((g) => (
                      <button
                        key={g.val}
                        type="button"
                        className={`goal-preset-btn ${prefs.dailyGoal === g.val ? 'active' : ''}`}
                        onClick={() => {
                          setCustomGoalInput(String(g.val));
                          updatePrefs({ dailyGoal: g.val, goalChosen: true });
                          setShowGoalPicker(false);
                        }}
                      >
                        <span style={{ fontSize: 13, fontWeight: 700 }}>{g.title}</span>
                        <span style={{ fontSize: 11, color: 'var(--hint)' }}>{g.sub}</span>
                      </button>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input
                      type="number"
                      min={5}
                      max={200}
                      className="input"
                      style={{ flex: 1, padding: '8px 10px', fontSize: 13 }}
                      placeholder="Своё число"
                      value={customGoalInput}
                      onChange={(e) => setCustomGoalInput(e.target.value.replace(/\D/g, ''))}
                    />
                    <button
                      type="button"
                      className="btn"
                      style={{ width: 'auto', padding: '8px 12px', fontSize: 12 }}
                      onClick={() => {
                        const parsed = Math.min(200, Math.max(5, Number(customGoalInput) || 15));
                        setCustomGoalInput(String(parsed));
                        updatePrefs({ dailyGoal: parsed, goalChosen: true });
                        setShowGoalPicker(false);
                      }}
                    >
                      Ок
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ width: 'auto', padding: '8px 10px', fontSize: 12, background: 'rgba(255,255,255,0.08)', boxShadow: 'none' }}
                      onClick={() => {
                        updatePrefs({ dailyGoal: 0, goalChosen: true });
                        setShowGoalPicker(false);
                      }}
                    >
                      Без лимита
                    </button>
                  </div>
                </div>
              )}

              {/* Exercise Mode Switcher */}
              <div className="mode-bar">
                {(
                  [
                    { id: 'mix', label: '⚡ Микс' },
                    { id: 'cards', label: '🃏 Карты' },
                    { id: 'quiz', label: '🎯 Тест' },
                    { id: 'cloze', label: '🎬 Цитата' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`mode-tab ${studyMode === m.id ? 'active' : ''}`}
                    onClick={() => {
                      hapticTap();
                      setStudyMode(m.id);
                      setQuizChoice(null);
                      setRevealed(false);
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {sessionTotalCount > 0 && (
                <div className="progress-wrap" style={{ width: '100%' }}>
                  <div className="progress-meta">
                    <span>
                      {practiceKind === 'heal'
                        ? 'Укрепление базы (❤️)'
                        : practiceKind === 'hard'
                          ? 'Сложные слова'
                          : practiceKind === 'random'
                            ? 'Свободный микс'
                            : 'Прогресс сессии'}
                    </span>
                    <span>
                      {sessionDoneCount} / {sessionTotalCount}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${sessionPct}%` }} />
                  </div>
                </div>
              )}

              <div className="xp-burst">{xpBurstText}</div>
            </>
          )}

          {needsOnboarding ? (
            <div className="glass-panel" style={{ width: '100%' }}>
              <div style={{ fontSize: 20, fontWeight: 800 }}>Подключи расширение за 10 сек</div>
              <div style={{ fontSize: 13, color: 'var(--hint)', lineHeight: 1.5 }}>
                Открой расширение в Chrome → <b>Настройки</b> → <b>Создать код</b> или отсканируй QR-код, либо введи 6 цифр здесь:
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                className="input"
                placeholder="482910"
                style={{ fontSize: 24, textAlign: 'center', letterSpacing: 6, fontWeight: 800 }}
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
              />
              <button
                className="btn"
                disabled={isSyncing || codeInput.length !== 6}
                onClick={() => runCloudflareSync(codeInput, words, syncCfg.workerUrl)}
              >
                {isSyncing ? 'Подключаю...' : 'Подключить словарь'}
              </button>
              {statusMsg && (
                <div style={{ fontSize: 13, color: 'var(--accent)', textAlign: 'center' }}>{statusMsg}</div>
              )}
            </div>
          ) : outOfHearts ? (
            <div className="glass-panel" style={{ width: '100%', textAlign: 'center', padding: 22 }}>
              <div style={{ fontSize: 32 }}>💔</div>
              <div style={{ fontSize: 19, fontWeight: 800 }}>Сердечки закончились!</div>
              <div style={{ color: 'var(--hint)', fontSize: 13, lineHeight: 1.5 }}>
                Ошибки — нормальный путь к запоминанию. Повтори 3 знакомых слова, чтобы восстановить жизни, или продолжай без ограничений:
              </div>
              <button
                className="btn"
                onClick={() =>
                  startSession('heal', words, prefs, stats.reviewedToday, sourceFilter, { resetHearts: false })
                }
              >
                ❤️ Укрепить базу (вернуть 5 ❤️)
              </button>
              <button
                className="btn"
                style={{ background: 'rgba(255,255,255,0.08)', boxShadow: 'none' }}
                onClick={() => {
                  hapticTap();
                  setUnlimitedHearts(true);
                }}
              >
                ♾️ Продолжить без сердечек
              </button>
            </div>
          ) : currentCard && currentExercise ? (
            currentExercise.kind === 'cards' ? (
              <>
                <div className="stack-container">
                  {nextCard && (
                    <div className="swipe-card swipe-card--under">
                      <div className="card-word">
                        {prefs.reverseCards ? nextCard.translation : nextCard.word}
                      </div>
                    </div>
                  )}

                  <div
                    className="swipe-card"
                    style={{
                      transform: `translateX(${dragX}px) rotate(${dragX * 0.045}deg)`,
                      transition:
                        startXRef.current === null ? 'transform 0.22s cubic-bezier(.2,.8,.2,1)' : 'none',
                    }}
                    onClick={() => {
                      if (Math.abs(dragX) < 8) {
                        hapticTap();
                        setRevealed((r) => !r);
                      }
                    }}
                    onPointerDown={(e) => {
                      startXRef.current = e.clientX;
                    }}
                    onPointerMove={(e) => {
                      if (startXRef.current !== null) {
                        setDragX(e.clientX - startXRef.current);
                      }
                    }}
                    onPointerUp={() => {
                      if (dragX > 95) handleRate('good', 'cards');
                      else if (dragX < -95) handleRate('again', 'cards');
                      else setDragX(0);
                      startXRef.current = null;
                    }}
                    onPointerCancel={() => {
                      setDragX(0);
                      startXRef.current = null;
                    }}
                  >
                    <div className="swipe-stamp swipe-stamp--good" style={{ opacity: goodStampOpacity }}>
                      ЗНАЮ
                    </div>
                    <div className="swipe-stamp swipe-stamp--again" style={{ opacity: againStampOpacity }}>
                      УЧИТЬ
                    </div>

                    <div>
                      <div className="mastery-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <div className="mastery-dots" title="Прогресс до статуса «Выучено»">
                            {Array.from({ length: prefs.masteryTarget }, (_, idx) => (
                              <span
                                key={idx}
                                className={`mastery-dot ${idx < (currentCard.srsData?.reps || 0) ? 'filled' : ''}`}
                              />
                            ))}
                          </div>
                          <span className={`phase-pill ${currentItem?.phase === 'drill' ? 'drill' : ''}`}>
                            {currentItem?.phase === 'drill' ? '🔁 Закрепление' : '📌 По плану'}
                          </span>
                        </div>
                        <span className="interval-badge">
                          След.: {getNextIntervalLabel(currentCard, prefs)}
                        </span>
                      </div>

                      <div className="card-word-row">
                        <div className="card-word">{cardFrontText}</div>
                      </div>

                      {!prefs.reverseCards && currentCard.context?.sentence && (
                        <div className="card-context">«{currentCard.context.sentence}»</div>
                      )}

                      {revealed ? (
                        <>
                          <div className="card-translation">{cardBackText}</div>
                          {prefs.reverseCards && currentCard.context?.sentence && (
                            <div className="card-context" style={{ marginTop: 8 }}>
                              «{currentCard.context.sentence}»
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="card-hint-reveal">👆 Нажми на карточку, чтобы увидеть ответ</div>
                      )}
                    </div>

                    <div className="card-meta">
                      <span>{getSourceName(currentCard)}</span>
                      <span>
                        Шаг {Math.min(prefs.masteryTarget, currentCard.srsData?.reps || 0)}/{prefs.masteryTarget}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="card-actions">
                  <button className="btn btn-again" onClick={() => handleRate('again', 'cards')}>
                    👈 Не знаю
                  </button>
                  <button className="btn btn-good" onClick={() => handleRate('good', 'cards')}>
                    Знаю 👉 ({getNextIntervalLabel(currentCard, prefs)})
                  </button>
                </div>
              </>
            ) : (
              /* Quiz or Movie-Context Cloze Exercise */
              <div className="exercise-card">
                <div>
                  <div className="mastery-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div className="mastery-dots">
                        {Array.from({ length: prefs.masteryTarget }, (_, idx) => (
                          <span
                            key={idx}
                            className={`mastery-dot ${idx < (currentCard.srsData?.reps || 0) ? 'filled' : ''}`}
                          />
                        ))}
                      </div>
                      <span className={`phase-pill ${currentItem?.phase === 'drill' ? 'drill' : ''}`}>
                        {currentItem?.phase === 'drill' ? '🔁 Повтор' : '📌 По плану'}
                      </span>
                    </div>
                    <span className="interval-badge">
                      {currentExercise.kind === 'cloze' ? '🎬 Вставь в цитату' : '🎯 Выбери перевод'}
                    </span>
                  </div>

                  {currentExercise.kind === 'cloze' ? (
                    <>
                      <div className="cloze-sentence">«{currentExercise.maskedSentence}»</div>
                      <div style={{ fontSize: 13, color: 'var(--accent)', fontWeight: 600, marginTop: 8 }}>
                        Подсказка: {currentCard.translation}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="card-word" style={{ fontSize: 26 }}>
                        {currentCard.word}
                      </div>
                      {currentCard.context?.sentence && (
                        <div className="card-context" style={{ marginTop: 8 }}>
                          «{currentCard.context.sentence}»
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="quiz-options">
                  {currentExercise.options?.map((opt) => {
                    const isPicked = quizChoice === opt.id;
                    const showOutcome = quizChoice !== null;
                    let stateClass = '';
                    if (showOutcome) {
                      if (opt.isCorrect) stateClass = 'correct';
                      else if (isPicked) stateClass = 'wrong';
                    }
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={showOutcome}
                        className={`quiz-option ${stateClass}`}
                        onClick={() => handleOptionSelect(opt, currentExercise.kind)}
                      >
                        <span>{opt.text}</span>
                        {showOutcome && opt.isCorrect && <span>✓</span>}
                        {showOutcome && isPicked && !opt.isCorrect && <span>✕</span>}
                      </button>
                    );
                  })}
                </div>

                <div className="card-meta">
                  <span>{getSourceName(currentCard)}</span>
                  <button
                    type="button"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--hint)',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                    disabled={quizChoice !== null}
                    onClick={() => handleRate('again', currentExercise.kind)}
                  >
                    Не помню ↺
                  </button>
                </div>
              </div>
            )
          ) : (
            <div className="glass-panel" style={{ width: '100%', textAlign: 'center', padding: 22 }}>
              <div style={{ fontSize: 30 }}>🎉</div>
              <div style={{ fontSize: 20, fontWeight: 800 }}>
                {words.length === 0 ? 'Словарь пока пуст' : 'Сессия завершена!'}
              </div>
              <div style={{ color: 'var(--hint)', fontSize: 13, lineHeight: 1.5 }}>
                {words.length === 0 ? (
                  'Добавляй слова при просмотре сериалов в Chrome — они автоматически появятся здесь.'
                ) : (
                  <>
                    Сегодня: <b>{stats.reviewedToday}</b>
                    {prefs.dailyGoal > 0 ? ` / ${prefs.dailyGoal}` : ''} · Заработано <b>+{sessionXp} XP</b>
                    {!unlimitedHearts && hearts === MAX_HEARTS && sessionTotalCount > 0 && ' · Идеально 5/5 ❤️!'}
                  </>
                )}
              </div>

              {freshBadges.length > 0 && (
                <div
                  style={{
                    padding: '8px 12px',
                    borderRadius: 12,
                    background: 'rgba(34, 197, 94, 0.14)',
                    border: '1px solid rgba(34, 197, 94, 0.35)',
                    fontSize: 12,
                    color: '#bbf7d0',
                  }}
                >
                  🏆 Новый бейдж:{' '}
                  {freshBadges
                    .map((id) => BADGES.find((b) => b.id === id)?.title || id)
                    .join(', ')}
                </div>
              )}

              {words.length > 0 && (
                <>
                  <button className="btn" onClick={shareProgress}>
                    🚀 Поделиться прогрессом
                  </button>

                  <div style={{ fontSize: 12, color: 'var(--hint)', marginTop: 4 }}>
                    Свободная тренировка сверх плана:
                  </div>
                  <div className="free-practice-grid">
                    <button
                      type="button"
                      className="btn"
                      style={{ background: 'rgba(255,255,255,0.08)', boxShadow: 'none', padding: '10px 8px', fontSize: 13 }}
                      onClick={() => startSession('hard', words, prefs, stats.reviewedToday, sourceFilter)}
                    >
                      🔥 Сложные
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ background: 'rgba(255,255,255,0.08)', boxShadow: 'none', padding: '10px 8px', fontSize: 13 }}
                      onClick={() => startSession('random', words, prefs, stats.reviewedToday, sourceFilter)}
                    >
                      🎲 Случайные 10
                    </button>
                  </div>
                  {dueWords.length > 0 && (
                    <button
                      type="button"
                      className="btn"
                      style={{ background: 'rgba(56,189,248,0.16)', border: '1px solid rgba(56,189,248,0.35)', boxShadow: 'none', padding: '10px', fontSize: 13 }}
                      onClick={() => startSession('extra_due', words, prefs, stats.reviewedToday, sourceFilter)}
                    >
                      ⚡ Ещё {Math.min(10, dueWords.length)} по плану ({dueWords.length} ждут)
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'dictionary' && (
        <div>
          <input
            className="input"
            placeholder="Поиск слова, перевода или фразы..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ marginBottom: 10 }}
          />
          <div className="chips">
            {(
              [
                { id: 'all', label: `Все (${scopedWords.length})` },
                { id: 'new', label: 'Новые' },
                { id: 'learning', label: 'Учатся' },
                { id: 'mastered', label: 'Выучены' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                className={`chip ${dictFilter === f.id ? 'active' : ''}`}
                onClick={() => {
                  hapticTap();
                  setDictFilter(f.id);
                }}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="list">
            {filteredWords.map((w) => {
              const step = Math.min(prefs.masteryTarget, w.srsData?.reps || 0);
              return (
                <div key={w.id} className="word-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>
                      {w.word} — <span style={{ color: 'var(--accent)' }}>{w.translation}</span>
                    </div>
                    {w.context?.sentence && (
                      <div style={{ fontSize: 12, color: 'var(--hint)', marginTop: 4 }}>
                        {w.context.sentence}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: 'var(--hint)', marginTop: 4 }}>
                      Прогресс: {step}/{prefs.masteryTarget} · {isWordMastered(w, prefs.masteryTarget) ? '✓ Выучено' : getSourceName(w)}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="speak-btn"
                      style={{ padding: '5px 8px', fontSize: 12 }}
                      onClick={() => handleDelete(w.id)}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'stats' && (
        <div className="list">
          {/* Level & XP Card */}
          <div className="level-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12, color: 'var(--hint)' }}>Уровень {levelInfo.level}</div>
                <div style={{ fontSize: 18, fontWeight: 800 }}>{levelInfo.title}</div>
              </div>
              <div className="xp-pill" style={{ fontSize: 13 }}>
                {stats.xp || 0} XP
              </div>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${levelInfo.progressPct}%` }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--hint)' }}>
              <span>
                До уровня {levelInfo.level + 1}: {levelInfo.xpForNext - levelInfo.xpInLevel} XP
              </span>
              <span>Лучшее комбо: 🔥 x{stats.bestCombo || 0}</span>
            </div>
          </div>

          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-val" style={{ color: '#fbbf24' }}>
                🔥 {stats.streak}
              </div>
              <div className="stat-lbl">Дней подряд</div>
            </div>
            <div className="stat-card">
              <div className="stat-val" style={{ color: 'var(--accent)' }}>
                {stats.reviewedToday}
                {prefs.dailyGoal > 0 ? `/${prefs.dailyGoal}` : ''}
              </div>
              <div className="stat-lbl">Цель сегодня ({dailyGoalPct}%)</div>
            </div>
            <div className="stat-card">
              <div className="stat-val">{words.length}</div>
              <div className="stat-lbl">Всего слов</div>
            </div>
            <div className="stat-card">
              <div className="stat-val" style={{ color: 'var(--green)' }}>
                {masteredCount}
              </div>
              <div className="stat-lbl">Выучено (≥{prefs.masteryTarget}×)</div>
            </div>
          </div>

          <div className="glass-panel">
            <div style={{ fontWeight: 700, fontSize: 15 }}>Активность за 7 дней</div>
            <div className="week-chart">
              {weekBars.map((b, idx) => (
                <div key={idx} className="week-col">
                  <div
                    className={`week-bar ${b.isToday ? 'today' : ''}`}
                    style={{ height: `${Math.max(8, Math.round((b.count / maxWeekCount) * 76))}px` }}
                    title={`${b.label}: ${b.count}`}
                  />
                  <span className="week-lbl">{b.label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Achievement Badges */}
          <div className="glass-panel">
            <div style={{ fontWeight: 700, fontSize: 15 }}>
              Достижения ({(stats.badges || []).length}/{BADGES.length})
            </div>
            <div className="badges-grid">
              {BADGES.map((b) => {
                const unlocked = (stats.badges || []).includes(b.id);
                return (
                  <div key={b.id} className={`badge-card ${unlocked ? 'unlocked' : ''}`}>
                    <span className="badge-icon">{b.icon}</span>
                    <div>
                      <div style={{ fontSize: 12.5, fontWeight: 700 }}>{b.title}</div>
                      <div style={{ fontSize: 11, color: 'var(--hint)', lineHeight: 1.3 }}>{b.desc}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <button className="btn" onClick={shareProgress}>
            🚀 Поделиться прогрессом с друзьями
          </button>
        </div>
      )}

      {tab === 'settings' && (
        <div className="list">
          {/* Learning Plan & Rules Customization */}
          <div className="glass-panel">
            <div style={{ fontWeight: 700, fontSize: 15 }}>План и правила обучения</div>
            <div style={{ fontSize: 12, color: 'var(--hint)', lineHeight: 1.45 }}>
              {PACE_META[prefs.pace].desc}
            </div>

            <div className="setting-row">
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>Темп повторений</span>
              <GlassSelect
                compact
                value={prefs.pace}
                onChange={(val) => {
                  const p = val as PacePreset;
                  updatePrefs({ pace: p, masteryTarget: PACE_META[p].defaultMastery });
                }}
                options={[
                  { value: 'fast', label: 'Быстрый (3 дня)' },
                  { value: 'standard', label: 'Классика (14 дн.)' },
                  { value: 'long', label: 'Надолго (30 дн.)' },
                ]}
              />
            </div>

            <div className="setting-row">
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>Повторений в день</span>
              <GlassSelect
                compact
                value={String(prefs.dailyGoal)}
                onChange={(val) => {
                  const n = Number(val);
                  if (n > 0) setCustomGoalInput(String(n));
                  updatePrefs({ dailyGoal: n, goalChosen: true });
                }}
                options={[
                  { value: '10', label: 'Лайт · 10' },
                  { value: '15', label: 'Оптима · 15' },
                  { value: '25', label: 'Профи · 25' },
                  { value: '40', label: 'Хардкор · 40' },
                  ...([0, 10, 15, 25, 40].includes(prefs.dailyGoal)
                    ? []
                    : [{ value: String(prefs.dailyGoal), label: `Своя · ${prefs.dailyGoal}` }]),
                  { value: '0', label: 'Без лимита' },
                ]}
              />
            </div>

            <div className="setting-row">
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>До «Выучено»</span>
              <GlassSelect
                compact
                value={String(prefs.masteryTarget)}
                onChange={(val) => updatePrefs({ masteryTarget: Number(val) })}
                options={[
                  { value: '3', label: '3 повторения' },
                  { value: '4', label: '4 повторения' },
                  { value: '5', label: '5 повторений' },
                  { value: '6', label: '6 повторений' },
                  { value: '7', label: '7 повторений' },
                ]}
              />
            </div>

            <div className="setting-row">
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>Режим по умолчанию</span>
              <GlassSelect
                compact
                value={prefs.defaultMode}
                onChange={(val) => updatePrefs({ defaultMode: val as StudyMode })}
                options={[
                  { value: 'mix', label: '⚡ Микс' },
                  { value: 'cards', label: '🃏 Карточки' },
                  { value: 'quiz', label: '🎯 Тест' },
                  { value: 'cloze', label: '🎬 Цитата' },
                ]}
              />
            </div>

            <div className="setting-row">
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>Обратные карточки (RU → EN)</span>
              <input
                type="checkbox"
                className="toggle"
                checked={prefs.reverseCards}
                onChange={(e) => updatePrefs({ reverseCards: e.target.checked })}
              />
            </div>
          </div>

          {/* Daily Duolingo-style Reminders */}
          <div className="glass-panel">
            <div style={{ fontWeight: 700, fontSize: 15 }}>Ежедневные напоминания</div>
            <div style={{ fontSize: 12, color: 'var(--hint)', lineHeight: 1.45 }}>
              Бот <b>@lyazgin_esl_bot</b> напомнит о карточках раз в день, чтобы ты не терял стрик среди других чатов.
            </div>

            <div className="setting-row">
              <span style={{ fontSize: 14, fontWeight: 600 }}>Напоминать каждый день</span>
              <input
                type="checkbox"
                className="toggle"
                checked={reminder.enabled}
                onChange={(e) => handleReminderToggle(e.target.checked, reminder.localHour)}
              />
            </div>

            {reminder.enabled && (
              <div className="setting-row">
                <span style={{ fontSize: 14 }}>Удобное время</span>
                <GlassSelect
                  compact
                  value={String(reminder.localHour)}
                  onChange={(val) => handleReminderToggle(true, Number(val))}
                  options={Array.from({ length: 16 }, (_, i) => i + 8).map((h) => ({
                    value: String(h),
                    label: `${String(h).padStart(2, '0')}:00`,
                  }))}
                />
              </div>
            )}

            {reminderMsg && <div style={{ fontSize: 12, color: 'var(--accent)' }}>{reminderMsg}</div>}
          </div>

          {/* 6-digit Sync */}
          <div className="glass-panel">
            <div style={{ fontWeight: 700, fontSize: 15 }}>Синхронизация с Chrome</div>
            <div style={{ fontSize: 12, color: 'var(--hint)' }}>6-значный код из настроек расширения:</div>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              className="input"
              placeholder="482910"
              style={{ fontSize: 18, letterSpacing: 4, textAlign: 'center', fontWeight: 700 }}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
            />
            <button
              className="btn"
              disabled={isSyncing || codeInput.length !== 6}
              onClick={() => runCloudflareSync(codeInput, words, syncCfg.workerUrl)}
            >
              {isSyncing ? 'Синхронизация...' : 'Синхронизировать сейчас'}
            </button>
            {statusMsg && <div style={{ fontSize: 12, color: 'var(--accent)' }}>{statusMsg}</div>}
          </div>

          <details className="glass-panel">
            <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13, color: 'var(--hint)' }}>
              Продвинутый синк (GitHub Gist)
            </summary>
            <div className="list" style={{ marginTop: 10 }}>
              <input
                type="password"
                className="input"
                placeholder="GitHub Token (ghp_...)"
                value={syncCfg.githubToken || ''}
                onChange={(e) => setSyncCfg((prev) => ({ ...prev, githubToken: e.target.value }))}
              />
              <button
                className="btn"
                disabled={isSyncing || !syncCfg.githubToken}
                onClick={() => runGistSync(syncCfg.githubToken || '', syncCfg.gistId, words)}
              >
                Синхронизировать с GitHub Gist
              </button>
            </div>
          </details>
        </div>
      )}

      <nav className="tabbar">
        <button
          className={`tab ${tab === 'study' ? 'active' : ''}`}
          onClick={() => {
            hapticTap();
            setTab('study');
          }}
        >
          <span className="tab-icon">🃏</span>
          <span>Учить ({sessionQueue.length})</span>
        </button>
        <button
          className={`tab ${tab === 'dictionary' ? 'active' : ''}`}
          onClick={() => {
            hapticTap();
            setTab('dictionary');
          }}
        >
          <span className="tab-icon">📚</span>
          <span>Словарь</span>
        </button>
        <button
          className={`tab ${tab === 'stats' ? 'active' : ''}`}
          onClick={() => {
            hapticTap();
            setTab('stats');
          }}
        >
          <span className="tab-icon">📊</span>
          <span>Статистика</span>
        </button>
        <button
          className={`tab ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => {
            hapticTap();
            setTab('settings');
          }}
        >
          <span className="tab-icon">⚙️</span>
          <span>Настройки</span>
        </button>
      </nav>
    </div>
  );
}
