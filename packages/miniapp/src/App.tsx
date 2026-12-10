import { useEffect, useMemo, useRef, useState } from 'react';
import type { SavedWord, StudyStats, SyncConfig } from './types';
import {
  loadStudyStats,
  loadSyncConfig,
  loadWordsFromStorage,
  recordStudyReview,
  saveSyncConfig,
  saveWordsToStorage,
} from './storage/cloud';
import { getDueWords, reviewWord } from './srs/sm2';
import { mergeDictionaries, syncWithGist } from './sync/gist';
import { syncWithCloudflare } from './sync/cloudflare';

type Tab = 'study' | 'dictionary' | 'sync';

function getSourceName(w: SavedWord): string {
  return w.context?.mediaInfo?.title || w.context?.mediaInfo?.source || 'Другое';
}

export function App() {
  const [tab, setTab] = useState<Tab>('study');
  const [words, setWords] = useState<SavedWord[]>([]);
  const [syncCfg, setSyncCfg] = useState<SyncConfig>({});
  const [stats, setStats] = useState<StudyStats>({
    streak: 0,
    lastStudyDate: '',
    reviewedToday: 0,
    totalReviewed: 0,
  });
  const [codeInput, setCodeInput] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [revealed, setRevealed] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [search, setSearch] = useState('');
  const [jsonInput, setJsonInput] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);

  const startXRef = useRef<number | null>(null);

  useEffect(() => {
    (async () => {
      const [loadedWords, loadedCfg, loadedStats] = await Promise.all([
        loadWordsFromStorage(),
        loadSyncConfig(),
        loadStudyStats(),
      ]);
      setWords(loadedWords);
      setSyncCfg(loadedCfg);
      setStats(loadedStats);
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

  const filteredWords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return scopedWords;
    return scopedWords.filter(
      (w) =>
        w.word.toLowerCase().includes(q) ||
        w.translation.toLowerCase().includes(q) ||
        w.context?.sentence?.toLowerCase().includes(q)
    );
  }, [scopedWords, search]);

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
      if (!silent) setStatusMsg(`Подключено! Загружено слов: ${res.words.length}`);
    } catch (err: any) {
      if (!silent) setStatusMsg(`Ошибка: ${err?.message || 'не удалось подключиться'}`);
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
      if (!silent) setStatusMsg(`Синхронизировано слов: ${res.words.length}`);
    } catch (err: any) {
      if (!silent) setStatusMsg(`Ошибка синка: ${err?.message || 'проверьте токен'}`);
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleRate(rating: 'again' | 'good') {
    if (!currentCard) return;
    const updated = reviewWord(currentCard, rating);
    const nextWords = words.map((w) => (w.id === updated.id ? updated : w));
    setWords(nextWords);
    setRevealed(false);
    setDragX(0);
    await saveWordsToStorage(nextWords);
    const nextStats = await recordStudyReview(stats);
    setStats(nextStats);

    if (syncCfg.syncCode) {
      runCloudflareSync(syncCfg.syncCode, nextWords, syncCfg.workerUrl, true);
    } else if (syncCfg.githubToken && syncCfg.gistId) {
      runGistSync(syncCfg.githubToken, syncCfg.gistId, nextWords, true);
    }
  }

  function speak(text: string) {
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      window.speechSynthesis.speak(utter);
    } catch {}
  }

  function shareProgress() {
    const text = `🔥 Стрик ${stats.streak || 1} дн. | Повторил ${stats.reviewedToday} слов сегодня (всего в словаре ${words.length}) с сериалов в @lyazgin_esl_bot!`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent('https://t.me/lyazgin_esl_bot')}&text=${encodeURIComponent(text)}`;
    const tg = (window as any).Telegram?.WebApp;
    if (tg?.openTelegramLink) {
      tg.openTelegramLink(shareUrl);
    } else {
      window.open(shareUrl, '_blank');
    }
  }

  async function handleImportJson() {
    try {
      const parsed = JSON.parse(jsonInput);
      if (!Array.isArray(parsed)) throw new Error('Ожидается JSON-массив');
      const merged = mergeDictionaries(words, parsed);
      setWords(merged);
      await saveWordsToStorage(merged);
      setJsonInput('');
      setStatusMsg(`Импортировано! Всего слов: ${merged.length}`);
    } catch (err: any) {
      setStatusMsg(`Ошибка импорта: ${err?.message || 'неверный JSON'}`);
    }
  }

  async function handleDelete(id: string) {
    const next = words.filter((w) => w.id !== id);
    setWords(next);
    await saveWordsToStorage(next);
  }

  const needsOnboarding = words.length === 0 && !syncCfg.syncCode && !syncCfg.githubToken;

  return (
    <div className="app">
      <header className="header">
        <div>
          <div className="header-title">English Subtitle Learner</div>
          <div style={{ fontSize: 12, color: 'var(--hint)', marginTop: 2 }}>
            🔥 {stats.streak} дн. · Сегодня: {stats.reviewedToday}
          </div>
        </div>
        <div className="badge">
          {dueWords.length} / {scopedWords.length}
        </div>
      </header>

      {(tab === 'study' || tab === 'dictionary') && sources.length > 1 && (
        <select
          className="input"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          style={{ marginBottom: 12 }}
        >
          <option value="all">Все сериалы и видео ({words.length})</option>
          {sources.map((src) => (
            <option key={src} value={src}>
              {src}
            </option>
          ))}
        </select>
      )}

      {tab === 'study' && (
        <div className="card-stage">
          {needsOnboarding ? (
            <div className="swipe-card" style={{ cursor: 'default', gap: 14 }}>
              <div>
                <div style={{ fontSize: 20, fontWeight: 800, marginBottom: 6 }}>
                  Подключи расширение за 10 секунд
                </div>
                <div style={{ fontSize: 13, color: 'var(--hint)', lineHeight: 1.45 }}>
                  Открой расширение в Chrome → вкладка <b>Настройки</b> → нажми <b>«Получить 6-значный код»</b> и введи его ниже:
                </div>
              </div>

              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                className="input"
                placeholder="Например: 482910"
                style={{ fontSize: 22, textAlign: 'center', letterSpacing: 6, fontWeight: 700, marginBottom: 0 }}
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
                <div style={{ fontSize: 13, color: '#38bdf8', textAlign: 'center' }}>{statusMsg}</div>
              )}
            </div>
          ) : currentCard ? (
            <>
              <div
                className="swipe-card"
                style={{
                  transform: `translateX(${dragX}px) rotate(${dragX * 0.04}deg)`,
                  transition: startXRef.current === null ? 'transform 0.2s ease' : 'none',
                }}
                onClick={() => setRevealed((r) => !r)}
                onPointerDown={(e) => {
                  startXRef.current = e.clientX;
                }}
                onPointerMove={(e) => {
                  if (startXRef.current !== null) {
                    setDragX(e.clientX - startXRef.current);
                  }
                }}
                onPointerUp={() => {
                  if (dragX > 90) handleRate('good');
                  else if (dragX < -90) handleRate('again');
                  else setDragX(0);
                  startXRef.current = null;
                }}
                onPointerCancel={() => {
                  setDragX(0);
                  startXRef.current = null;
                }}
              >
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
                    <div className="card-meta" style={{ marginTop: 22 }}>
                      Нажми на карточку, чтобы увидеть перевод
                    </div>
                  )}
                </div>

                <div className="card-meta">{getSourceName(currentCard)}</div>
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
            <div className="swipe-card" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 14, cursor: 'default' }}>
              <div style={{ fontSize: 22, fontWeight: 700 }}>
                {words.length === 0 ? 'Словарь пока пуст' : 'На сегодня всё повторено! 🎉'}
              </div>
              <div style={{ color: 'var(--hint)', fontSize: 14 }}>
                {words.length === 0
                  ? 'Добавь слова при просмотре сериала и нажми «Синк».'
                  : `🔥 Стрик: ${stats.streak} дн. · Повторено сегодня: ${stats.reviewedToday}`}
              </div>
              {words.length > 0 && (
                <button className="btn" onClick={shareProgress} style={{ width: '100%' }}>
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
            placeholder="Поиск слова или фразы..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="list">
            {filteredWords.map((w) => (
              <div key={w.id} className="word-row">
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>
                    {w.word} — <span style={{ color: '#38bdf8' }}>{w.translation}</span>
                  </div>
                  {w.context?.sentence && (
                    <div style={{ fontSize: 12, color: 'var(--hint)', marginTop: 4 }}>
                      {w.context.sentence}
                    </div>
                  )}
                </div>
                <button
                  className="speak-btn"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                  onClick={() => handleDelete(w.id)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'sync' && (
        <div className="list">
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Быстрая синхронизация (6-значный код)</div>
          <div style={{ fontSize: 12, color: 'var(--hint)', marginBottom: 8 }}>
            Код выдаётся в настройках Chrome-расширения во вкладке «Настройки».
          </div>
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            className="input"
            placeholder="6-значный код (например, 482910)"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
          />
          <button
            className="btn"
            disabled={isSyncing || codeInput.length !== 6}
            onClick={() => runCloudflareSync(codeInput, words, syncCfg.workerUrl)}
          >
            {isSyncing ? 'Синхронизация...' : 'Синхронизировать по коду'}
          </button>

          <details style={{ marginTop: 18 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14, color: 'var(--hint)' }}>
              Продвинутый синк (GitHub Gist / JSON)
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
              <textarea
                className="input"
                rows={3}
                placeholder="Вставь JSON из кнопки «Экспорт» в расширении..."
                value={jsonInput}
                onChange={(e) => setJsonInput(e.target.value)}
                style={{ marginTop: 8 }}
              />
              <button className="btn" onClick={handleImportJson} disabled={!jsonInput.trim()}>
                Импортировать JSON
              </button>
            </div>
          </details>

          {statusMsg && (
            <div style={{ marginTop: 10, fontSize: 13, color: '#38bdf8' }}>{statusMsg}</div>
          )}
        </div>
      )}

      <nav className="tabbar">
        <button className={`tab ${tab === 'study' ? 'active' : ''}`} onClick={() => setTab('study')}>
          Учить ({dueWords.length})
        </button>
        <button className={`tab ${tab === 'dictionary' ? 'active' : ''}`} onClick={() => setTab('dictionary')}>
          Словарь ({scopedWords.length})
        </button>
        <button className={`tab ${tab === 'sync' ? 'active' : ''}`} onClick={() => setTab('sync')}>
          Синк
        </button>
      </nav>
    </div>
  );
}
