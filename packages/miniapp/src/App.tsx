import { useEffect, useMemo, useRef, useState } from 'react';
import type { SavedWord, SyncConfig } from './types';
import {
  loadSyncConfig,
  loadWordsFromStorage,
  saveSyncConfig,
  saveWordsToStorage,
} from './storage/cloud';
import { getDueWords, reviewWord } from './srs/sm2';
import { mergeDictionaries, syncWithGist } from './sync/gist';

type Tab = 'study' | 'dictionary' | 'sync';

export function App() {
  const [tab, setTab] = useState<Tab>('study');
  const [words, setWords] = useState<SavedWord[]>([]);
  const [syncCfg, setSyncCfg] = useState<SyncConfig>({});
  const [revealed, setRevealed] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [search, setSearch] = useState('');
  const [jsonInput, setJsonInput] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);

  const startXRef = useRef<number | null>(null);

  useEffect(() => {
    (async () => {
      const [loadedWords, loadedCfg] = await Promise.all([
        loadWordsFromStorage(),
        loadSyncConfig(),
      ]);
      setWords(loadedWords);
      setSyncCfg(loadedCfg);

      if (loadedCfg.githubToken) {
        runGistSync(loadedCfg.githubToken, loadedCfg.gistId, loadedWords, true);
      }
    })();
  }, []);

  const dueWords = useMemo(() => getDueWords(words), [words]);
  const currentCard = dueWords[0] || null;

  const filteredWords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return words;
    return words.filter(
      (w) =>
        w.word.toLowerCase().includes(q) ||
        w.translation.toLowerCase().includes(q) ||
        w.context?.sentence?.toLowerCase().includes(q)
    );
  }, [words, search]);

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
      const nextCfg = { githubToken: token.trim(), gistId: res.gistId, lastSyncedAt: Date.now() };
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
    if (syncCfg.githubToken && syncCfg.gistId) {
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

  return (
    <div className="app">
      <header className="header">
        <div className="header-title">English Subtitle Learner</div>
        <div className="badge">
          {dueWords.length} к повтору / {words.length} всего
        </div>
      </header>

      {tab === 'study' && (
        <div className="card-stage">
          {currentCard ? (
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

                <div className="card-meta">
                  {currentCard.context?.mediaInfo?.title ||
                    currentCard.context?.mediaInfo?.source ||
                    'Из сериала'}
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
            <div className="swipe-card" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
              <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
                {words.length === 0 ? 'Словарь пока пуст' : 'На сегодня всё повторено! 🎉'}
              </div>
              <div style={{ color: 'var(--hint)', fontSize: 14 }}>
                {words.length === 0
                  ? 'Настрой GitHub Gist или импортируй JSON во вкладке «Синк».'
                  : 'Новые слова из расширения появятся здесь автоматически.'}
              </div>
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
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Авто-синк через GitHub Gist (0 ₽)</div>
          <div style={{ fontSize: 12, color: 'var(--hint)', marginBottom: 8 }}>
            Вставь тот же GitHub Token (classic, право gist), что и в расширении. Токен хранится в Telegram CloudStorage.
          </div>
          <input
            type="password"
            className="input"
            placeholder="GitHub Token (ghp_...)"
            value={syncCfg.githubToken || ''}
            onChange={(e) => setSyncCfg((prev) => ({ ...prev, githubToken: e.target.value }))}
          />
          <input
            type="text"
            className="input"
            placeholder="Gist ID (необязательно — найдётся сам)"
            value={syncCfg.gistId || ''}
            onChange={(e) => setSyncCfg((prev) => ({ ...prev, gistId: e.target.value }))}
          />
          <button
            className="btn"
            disabled={isSyncing || !syncCfg.githubToken}
            onClick={() => runGistSync(syncCfg.githubToken || '', syncCfg.gistId, words)}
          >
            {isSyncing ? 'Синхронизация...' : 'Синхронизировать с расширением'}
          </button>

          <div style={{ fontWeight: 700, marginTop: 18, marginBottom: 4 }}>Ручной импорт JSON</div>
          <textarea
            className="input"
            rows={4}
            placeholder="Вставь JSON из кнопки «Экспорт JSON» в расширении..."
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
          />
          <button className="btn" onClick={handleImportJson} disabled={!jsonInput.trim()}>
            Импортировать JSON
          </button>

          {statusMsg && (
            <div style={{ marginTop: 8, fontSize: 13, color: '#38bdf8' }}>{statusMsg}</div>
          )}
        </div>
      )}

      <nav className="tabbar">
        <button className={`tab ${tab === 'study' ? 'active' : ''}`} onClick={() => setTab('study')}>
          Учить ({dueWords.length})
        </button>
        <button className={`tab ${tab === 'dictionary' ? 'active' : ''}`} onClick={() => setTab('dictionary')}>
          Словарь ({words.length})
        </button>
        <button className={`tab ${tab === 'sync' ? 'active' : ''}`} onClick={() => setTab('sync')}>
          Синк
        </button>
      </nav>
    </div>
  );
}
