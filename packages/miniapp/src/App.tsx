import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReminderSettings, SavedWord, StudyStats, SyncConfig } from './types';
import {
  loadReminderSettings,
  loadStudyStats,
  loadSyncConfig,
  loadWordsFromStorage,
  recordStudyReview,
  saveReminderSettings,
  saveSyncConfig,
  saveWordsToStorage,
} from './storage/cloud';
import { getDueWords, reviewWord } from './srs/sm2';
import { syncWithGist } from './sync/gist';
import { syncWithCloudflare, updateReminderSubscription } from './sync/cloudflare';
import { getTelegramUserId, hapticSuccess, hapticTap, hapticWarning } from './utils/tg';
import { prefetchWordAudio, speakEnglish } from './utils/speech';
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
  });
  const [reminder, setReminder] = useState<ReminderSettings>({ enabled: false, localHour: 19 });
  const [codeInput, setCodeInput] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [dictFilter, setDictFilter] = useState<DictFilter>('all');
  const [revealed, setRevealed] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [sessionDoneCount, setSessionDoneCount] = useState(0);
  const [search, setSearch] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [reminderMsg, setReminderMsg] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);

  const startXRef = useRef<number | null>(null);

  useEffect(() => {
    (async () => {
      const [loadedWords, loadedCfg, loadedStats, loadedRem] = await Promise.all([
        loadWordsFromStorage(),
        loadSyncConfig(),
        loadStudyStats(),
        loadReminderSettings(),
      ]);
      setWords(loadedWords);
      setSyncCfg(loadedCfg);
      setStats(loadedStats);
      setReminder(loadedRem);
      if (loadedCfg.syncCode) setCodeInput(loadedCfg.syncCode);

      if (loadedCfg.syncCode) {
        runCloudflareSync(loadedCfg.syncCode, loadedWords, loadedCfg.workerUrl, true);
      } else if (loadedCfg.githubToken) {
        runGistSync(loadedCfg.githubToken, loadedCfg.gistId, loadedWords, true);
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
  const currentCard = dueWords[0] || null;
  const nextCard = dueWords[1] || null;

  useEffect(() => {
    if (currentCard?.word) {
      prefetchWordAudio(currentCard.word);
    }
    if (nextCard?.word) {
      prefetchWordAudio(nextCard.word);
    }
  }, [currentCard?.word, nextCard?.word]);

  const masteredCount = useMemo(
    () => words.filter((w) => (w.srsData?.reps || 0) >= 3 && (w.srsData?.stability || 0) >= 7).length,
    [words]
  );

  const filteredWords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedWords.filter((w) => {
      if (dictFilter === 'new' && (w.srsData?.reps || 0) > 0) return false;
      if (
        dictFilter === 'learning' &&
        ((w.srsData?.reps || 0) === 0 || ((w.srsData?.reps || 0) >= 3 && (w.srsData?.stability || 0) >= 7))
      ) {
        return false;
      }
      if (
        dictFilter === 'mastered' &&
        !((w.srsData?.reps || 0) >= 3 && (w.srsData?.stability || 0) >= 7)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        w.word.toLowerCase().includes(q) ||
        w.translation.toLowerCase().includes(q) ||
        w.context?.sentence?.toLowerCase().includes(q)
      );
    });
  }, [scopedWords, search, dictFilter]);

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

  async function syncReminderRemote(nextRem: ReminderSettings, nextStreak: number, nextDue: number) {
    const chatId = getTelegramUserId();
    if (!chatId) return;
    await updateReminderSubscription({
      chatId,
      localHour: nextRem.localHour,
      enabled: nextRem.enabled,
      streak: nextStreak,
      dueCount: nextDue,
      workerUrl: syncCfg.workerUrl,
    });
  }

  async function runCloudflareSync(
    code: string,
    local: SavedWord[],
    workerUrl?: string,
    silent = false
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
        ...syncCfg,
        syncCode: res.code,
        workerUrl,
        lastSyncedAt: Date.now(),
      };
      setSyncCfg(nextCfg);
      await saveSyncConfig(nextCfg);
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
    silent = false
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

  async function handleRate(rating: 'again' | 'good') {
    if (!currentCard) return;
    if (rating === 'good') hapticSuccess();
    else hapticWarning();

    const updated = reviewWord(currentCard, rating);
    const nextWords = words.map((w) => (w.id === updated.id ? updated : w));
    setWords(nextWords);
    setRevealed(false);
    setDragX(0);
    setSessionDoneCount((c) => c + 1);

    await saveWordsToStorage(nextWords);
    const nextStats = await recordStudyReview(stats);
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

  function speak(text: string) {
    hapticTap();
    speakEnglish(text);
  }

  function shareProgress() {
    hapticTap();
    const text = `🔥 Стрик ${stats.streak || 1} дн. | Повторил ${stats.reviewedToday} слов сегодня (всего ${words.length}) с сериалов в @lyazgin_esl_bot!`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent('https://t.me/lyazgin_esl_bot')}&text=${encodeURIComponent(text)}`;
    const tg = (window as any).Telegram?.WebApp;
    if (tg?.openTelegramLink) tg.openTelegramLink(shareUrl);
    else window.open(shareUrl, '_blank');
  }

  async function handleDelete(id: string) {
    hapticTap();
    const next = words.filter((w) => w.id !== id);
    setWords(next);
    await saveWordsToStorage(next);
  }

  const needsOnboarding = words.length === 0 && !syncCfg.syncCode && !syncCfg.githubToken;
  const sessionTotal = sessionDoneCount + dueWords.length;
  const sessionPct = sessionTotal > 0 ? Math.round((sessionDoneCount / sessionTotal) * 100) : 100;

  const goodStampOpacity = Math.min(1, Math.max(0, (dragX - 24) / 80));
  const againStampOpacity = Math.min(1, Math.max(0, (-dragX - 24) / 80));

  return (
    <div className="app">
      <header className="header">
        <div className="header-brand">
          <div className="brand-mark">E</div>
          <div>
            <div className="header-title">Subtitle Learner</div>
            <div className="header-sub">
              Сегодня: {stats.reviewedToday} · Осталось: {dueWords.length}
            </div>
          </div>
        </div>
        <div className="streak-pill">🔥 {stats.streak} дн.</div>
      </header>

      {(tab === 'study' || tab === 'dictionary') && sources.length > 1 && (
        <GlassSelect
          value={sourceFilter}
          onChange={setSourceFilter}
          options={[
            { value: 'all', label: `Все сериалы и видео (${words.length})` },
            ...sources.map((src) => ({ value: src, label: src })),
          ]}
        />
      )}

      {tab === 'study' && (
        <div className="card-stage">
          {!needsOnboarding && sessionTotal > 0 && (
            <div className="progress-wrap" style={{ width: '100%' }}>
              <div className="progress-meta">
                <span>Прогресс сессии</span>
                <span>
                  {sessionDoneCount} / {sessionTotal}
                </span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${sessionPct}%` }} />
              </div>
            </div>
          )}

          {needsOnboarding ? (
            <div className="glass-panel" style={{ width: '100%' }}>
              <div style={{ fontSize: 20, fontWeight: 800 }}>
                Подключи расширение за 10 сек
              </div>
              <div style={{ fontSize: 13, color: 'var(--hint)', lineHeight: 1.5 }}>
                Открой расширение в Chrome → <b>Настройки</b> → нажми <b>«Получить новый 6-значный код»</b> и введи его здесь:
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
          ) : currentCard ? (
            <>
              <div className="stack-container">
                {nextCard && (
                  <div className="swipe-card swipe-card--under">
                    <div className="card-word">{nextCard.word}</div>
                  </div>
                )}

                <div
                  className="swipe-card"
                  style={{
                    transform: `translateX(${dragX}px) rotate(${dragX * 0.045}deg)`,
                    transition: startXRef.current === null ? 'transform 0.22s cubic-bezier(.2,.8,.2,1)' : 'none',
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
                    if (dragX > 95) handleRate('good');
                    else if (dragX < -95) handleRate('again');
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
                    <div className="card-word-row">
                      <div className="card-word">{currentCard.word}</div>
                      <button
                        className="speak-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          speak(currentCard.word);
                        }}
                        title="Произнести"
                      >
                        🔊
                      </button>
                    </div>

                    {currentCard.context?.sentence && (
                      <div className="card-context">«{currentCard.context.sentence}»</div>
                    )}

                    {revealed ? (
                      <div className="card-translation">{currentCard.translation}</div>
                    ) : (
                      <div className="card-hint-reveal">👆 Нажми на карточку, чтобы увидеть перевод</div>
                    )}
                  </div>

                  <div className="card-meta">
                    <span>{getSourceName(currentCard)}</span>
                    <span>Повторов: {currentCard.srsData?.reps || 0}</span>
                  </div>
                </div>
              </div>

              <div className="card-actions">
                <button className="btn btn-again" onClick={() => handleRate('again')}>
                  👈 Не знаю
                </button>
                <button className="btn btn-good" onClick={() => handleRate('good')}>
                  Знаю 👉
                </button>
              </div>
            </>
          ) : (
            <div className="glass-panel" style={{ width: '100%', textAlign: 'center', padding: 24 }}>
              <div style={{ fontSize: 28 }}>🎉</div>
              <div style={{ fontSize: 20, fontWeight: 800 }}>
                {words.length === 0 ? 'Словарь пока пуст' : 'На сегодня всё повторено!'}
              </div>
              <div style={{ color: 'var(--hint)', fontSize: 13, lineHeight: 1.5 }}>
                {words.length === 0
                  ? 'Добавляй слова при просмотре сериалов в Chrome — они автоматически появятся здесь.'
                  : `Отличная работа! Стрик: ${stats.streak} дн. · Повторено сегодня: ${stats.reviewedToday}`}
              </div>
              {words.length > 0 && (
                <button className="btn" onClick={shareProgress}>
                  🚀 Поделиться прогрессом
                </button>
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
            {([
              { id: 'all', label: `Все (${scopedWords.length})` },
              { id: 'new', label: 'Новые' },
              { id: 'learning', label: 'Учатся' },
              { id: 'mastered', label: 'Выучены' },
            ] as const).map((f) => (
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
            {filteredWords.map((w) => (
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
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="speak-btn"
                    style={{ padding: '5px 8px', fontSize: 13 }}
                    onClick={() => speak(w.word)}
                  >
                    🔊
                  </button>
                  <button
                    className="speak-btn"
                    style={{ padding: '5px 8px', fontSize: 12 }}
                    onClick={() => handleDelete(w.id)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'stats' && (
        <div className="list">
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-val" style={{ color: '#fbbf24' }}>🔥 {stats.streak}</div>
              <div className="stat-lbl">Дней подряд</div>
            </div>
            <div className="stat-card">
              <div className="stat-val" style={{ color: 'var(--accent)' }}>{stats.reviewedToday}</div>
              <div className="stat-lbl">Повторено сегодня</div>
            </div>
            <div className="stat-card">
              <div className="stat-val">{words.length}</div>
              <div className="stat-lbl">Всего слов</div>
            </div>
            <div className="stat-card">
              <div className="stat-val" style={{ color: 'var(--green)' }}>{masteredCount}</div>
              <div className="stat-lbl">Уверенно выучено</div>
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

          <button className="btn" onClick={shareProgress}>
            🚀 Поделиться прогрессом с друзьями
          </button>
        </div>
      )}

      {tab === 'settings' && (
        <div className="list">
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

            {reminderMsg && (
              <div style={{ fontSize: 12, color: 'var(--accent)' }}>{reminderMsg}</div>
            )}
          </div>

          {/* 6-digit Sync */}
          <div className="glass-panel">
            <div style={{ fontWeight: 700, fontSize: 15 }}>Синхронизация с Chrome</div>
            <div style={{ fontSize: 12, color: 'var(--hint)' }}>
              6-значный код из настроек расширения:
            </div>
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
            {statusMsg && (
              <div style={{ fontSize: 12, color: 'var(--accent)' }}>{statusMsg}</div>
            )}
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
          <span>Учить ({dueWords.length})</span>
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
