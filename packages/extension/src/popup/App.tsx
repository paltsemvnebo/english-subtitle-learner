/** Popup App Component */

import { useState, useEffect, useCallback } from 'react';
import type { SavedWord, ExtensionSettings, ExtensionMessage } from '../shared/types';
import { syncWithGist } from '../shared/sync/gist';

type Tab = 'dictionary' | 'translate' | 'settings';

interface WordWithMeta extends SavedWord {
  isSaved: boolean;
}

export function PopupApp() {
  const [activeTab, setActiveTab] = useState<Tab>('dictionary');
  const [words, setWords] = useState<WordWithMeta[]>([]);
  const [totalWords, setTotalWords] = useState(0);
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);

  // Translate tab state
  const [translateInput, setTranslateInput] = useState('');
  const [translateResult, setTranslateResult] = useState<{ text: string; definitions?: any[] } | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);

  // Active tab subtitle status
  const [tabStatus, setTabStatus] = useState<{
    tabId?: number;
    tracks: Array<{ index: number; label: string; language: string; cueCount: number }>;
    activeTrackIndex: number;
    overlayEnabled: boolean;
    subtitleMode: 'dual' | 'en' | 'ru';
    hasVideo?: boolean;
  } | null>(null);

  // Load initial data
  useEffect(() => {
    loadSettings();
    loadDictionary();
    checkActiveTab();
  }, []);

  useEffect(() => {
    if (activeTab === 'dictionary') {
      loadDictionary();
    }
  }, [activeTab, page, searchQuery]);

  // Load settings
  const loadSettings = async () => {
    try {
      const response = await sendMessage({
        type: 'GET_SETTINGS',
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      });
      if (response?.settings) {
        setSettings(response.settings);
      }
    } catch (e) {
      console.error('Failed to load settings:', e);
    }
  };

  // Load dictionary
  const loadDictionary = async () => {
    setIsLoading(true);
    try {
      const response = await sendMessage({
        type: 'GET_DICTIONARY',
        payload: { limit: 20, offset: page * 20, search: searchQuery || undefined },
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      });
      const data = response?.payload || response;
      if (data?.words) {
        const newWords = data.words.map((w: SavedWord) => ({ ...w, isSaved: true }));
        if (page === 0) {
          setWords(newWords);
        } else {
          setWords(prev => [...prev, ...newWords]);
        }
        setTotalWords(data.total ?? newWords.length);
        setHasMore(newWords.length === 20);
      }
    } catch (e) {
      console.error('Failed to load dictionary:', e);
    } finally {
      setIsLoading(false);
    }
  };

  // Check current tab for subtitle status
  const checkActiveTab = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      try {
        const response = await sendMessage(
          { type: 'GET_SUBTITLES', payload: { tabId: tab.id }, requestId: Date.now().toString(), timestamp: Date.now() },
          tab.id
        );
        if (response && Array.isArray(response.tracks)) {
          setTabStatus({
            tabId: tab.id,
            tracks: response.tracks,
            activeTrackIndex: response.activeTrackIndex ?? 0,
            overlayEnabled: response.overlayEnabled ?? true,
            subtitleMode: response.subtitleMode || 'dual',
            hasVideo: response.hasVideo,
          });
        }
      } catch {
        // Tab might not have content script
      }
    }
  };

  // Send message to background
  const sendMessage = (message: ExtensionMessage, tabId?: number): Promise<any> => {
    return new Promise((resolve, reject) => {
      if (tabId) {
        chrome.tabs.sendMessage(tabId, message, (response) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(response);
        });
      } else {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(response);
        });
      }
    });
  };

  // Handle word actions
  const handleWordClick = async (word: WordWithMeta) => {
    // Could open details or copy
    await copyToClipboard(word.word);
  };

  const handleDeleteWord = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await sendMessage({ type: 'DELETE_WORD', payload: { id }, requestId: Date.now().toString(), timestamp: Date.now() });
      setWords(prev => prev.filter(w => w.id !== id));
      setTotalWords(prev => prev - 1);
    } catch (e) {
      console.error('Delete failed:', e);
    }
  };

  const handleTranslate = async () => {
    if (!translateInput.trim()) return;
    setIsTranslating(true);
    try {
      const response = await sendMessage({
        type: 'TRANSLATE_WORD',
        payload: { word: translateInput.trim() },
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      });
      const data = response?.payload || response;
      if (data?.translatedText) {
        setTranslateResult({
          text: data.translatedText,
          definitions: data.definitions,
        });
      }
    } catch (e) {
      console.error('Translate failed:', e);
    } finally {
      setIsTranslating(false);
    }
  };

  const handleAddToDictionary = async () => {
    if (!translateInput.trim() || !translateResult) return;
    try {
      await sendMessage({
        type: 'SAVE_WORD',
        payload: {
          word: translateInput.trim(),
          translation: translateResult.text,
          context: {
            sentence: translateInput.trim(),
            timestamp: Date.now(),
            pageUrl: window.location.href,
          },
        },
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      });
      // Refresh dictionary
      setPage(0);
      loadDictionary();
    } catch (e) {
      console.error('Save failed:', e);
    }
  };

  const handleSettingChange = async (key: string, value: any) => {
    if (!settings) return;
    const newSettings = { ...settings, [key]: value };
    setSettings(newSettings);
    await sendMessage({
      type: 'SETTINGS_CHANGED',
      payload: { [key]: value },
      requestId: Date.now().toString(),
      timestamp: Date.now(),
    });
  };

  const handleNestedSettingChange = async (parentKey: string, key: string, value: any) => {
    if (!settings) return;
    const newSettings = {
      ...settings,
      [parentKey]: { ...(settings[parentKey as keyof ExtensionSettings] as Record<string, any>), [key]: value },
    };
    setSettings(newSettings);
    await sendMessage({
      type: 'SETTINGS_CHANGED',
      payload: { [parentKey]: newSettings[parentKey as keyof ExtensionSettings] },
      requestId: Date.now().toString(),
      timestamp: Date.now(),
    });
  };

  const copyToClipboard = async (text: string) => {
    await navigator.clipboard.writeText(text);
    // Could show toast
  };

  const formatTime = (timestamp: number) => {
    const date = new Date(timestamp);
    const now = new Date();
    const diff = now.getTime() - date.getTime();

    if (diff < 60000) return 'только что';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}м назад`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}ч назад`;
    if (diff < 604800000) return `${Math.floor(diff / 86400000)}д назад`;
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  };

  const getSourceLabel = (url: string) => {
    try {
      const hostname = new URL(url).hostname.replace('www.', '');
      return hostname;
    } catch {
      return 'unknown';
    }
  };

  return (
    <div className="popup-app">
      {/* Header */}
      <header className="popup-header">
        <div className="popup-title">
          <div className="popup-logo">E</div>
          <span>English Subtitle Learner</span>
        </div>
        <div className="popup-status">
          <span className={`status-dot ${words.length > 0 ? '' : 'inactive'}`}></span>
          <span>{totalWords} слов</span>
        </div>
      </header>

      {/* Subtitle Status Bar */}
      {tabStatus && (
        <div style={{ padding: '8px 14px', background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            {tabStatus.tracks.length > 0 ? (
              <select
                className="select"
                style={{ flex: 1, fontSize: '12px', padding: '4px 8px' }}
                value={tabStatus.activeTrackIndex}
                onChange={async (e) => {
                  const index = Number(e.target.value);
                  setTabStatus(prev => prev ? { ...prev, activeTrackIndex: index } : prev);
                  if (tabStatus.tabId) {
                    await sendMessage({ type: 'SET_ACTIVE_TRACK', payload: { index }, requestId: Date.now().toString(), timestamp: Date.now() }, tabStatus.tabId).catch(() => {});
                  }
                }}
              >
                {tabStatus.tracks.map((t) => (
                  <option key={t.index} value={t.index}>
                    {t.label} ({t.cueCount})
                  </option>
                ))}
              </select>
            ) : (
              <span style={{ color: 'var(--text-muted)', flex: 1 }}>
                {tabStatus.hasVideo
                  ? 'Видео найдено. Включите субтитры (CC) в плеере'
                  : 'На этой вкладке видео не обнаружено'}
              </span>
            )}
            <button
              className={`footer-btn ${tabStatus.overlayEnabled ? 'primary' : ''}`}
              style={{ padding: '4px 8px', fontSize: '11px', flex: 'none' }}
              onClick={async () => {
                const enabled = !tabStatus.overlayEnabled;
                setTabStatus(prev => prev ? { ...prev, overlayEnabled: enabled } : prev);
                if (tabStatus.tabId) {
                  await sendMessage({ type: 'TOGGLE_OVERLAY', payload: { enabled }, requestId: Date.now().toString(), timestamp: Date.now() }, tabStatus.tabId).catch(() => {});
                }
              }}
            >
              {tabStatus.overlayEnabled ? 'ВКЛ' : 'ВЫКЛ'}
            </button>
          </div>
          {(tabStatus.tracks.length > 0 || tabStatus.hasVideo) && (
            <div style={{ display: 'flex', gap: '4px' }}>
              {([
                { id: 'dual', label: 'EN + RU' },
                { id: 'en', label: 'Только EN' },
                { id: 'ru', label: 'Только RU' },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  className={`footer-btn ${tabStatus.subtitleMode === m.id ? 'primary' : ''}`}
                  style={{ padding: '3px 6px', fontSize: '11px', flex: 1 }}
                  onClick={async () => {
                    setTabStatus(prev => prev ? { ...prev, subtitleMode: m.id } : prev);
                    await handleNestedSettingChange('ui', 'subtitleMode', m.id);
                    if (tabStatus.tabId) {
                      await sendMessage({ type: 'SET_SUBTITLE_MODE', payload: { mode: m.id }, requestId: Date.now().toString(), timestamp: Date.now() }, tabStatus.tabId).catch(() => {});
                    }
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tabs */}
      <nav className="popup-tabs" role="tablist">
        <button
          role="tab"
          className={`tab-btn ${activeTab === 'dictionary' ? 'active' : ''}`}
          onClick={() => { setActiveTab('dictionary'); setPage(0); }}
          aria-selected={activeTab === 'dictionary'}
        >
          Словарь ({totalWords})
        </button>
        <button
          role="tab"
          className={`tab-btn ${activeTab === 'translate' ? 'active' : ''}`}
          onClick={() => setActiveTab('translate')}
          aria-selected={activeTab === 'translate'}
        >
          Перевод
        </button>
        <button
          role="tab"
          className={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
          aria-selected={activeTab === 'settings'}
        >
          Настройки
        </button>
      </nav>

      {/* Content */}
      <main className="popup-content">
        {activeTab === 'dictionary' && (
          <DictionaryTab
            words={words}
            totalWords={totalWords}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            isLoading={isLoading}
            hasMore={hasMore}
            page={page}
            setPage={setPage}
            onWordClick={handleWordClick}
            onDeleteWord={handleDeleteWord}
            formatTime={formatTime}
            getSourceLabel={getSourceLabel}
          />
        )}

        {activeTab === 'translate' && (
          <TranslateTab
            translateInput={translateInput}
            setTranslateInput={setTranslateInput}
            translateResult={translateResult}
            isTranslating={isTranslating}
            onTranslate={handleTranslate}
            onAddToDictionary={handleAddToDictionary}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            settings={settings}
            onSettingChange={handleSettingChange}
            onNestedSettingChange={handleNestedSettingChange}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="popup-footer">
        <button className="footer-btn" onClick={() => chrome.runtime.openOptionsPage()}>
          Настройки
        </button>
        <button
          className="footer-btn"
          onClick={() => chrome.tabs.create({ url: 'https://t.me/lyazgin_esl_bot' })}
        >
          Telegram
        </button>
        <button
          className="footer-btn primary"
          onClick={async () => {
            try {
              const json = await sendMessage({ type: 'EXPORT_DICTIONARY', requestId: Date.now().toString(), timestamp: Date.now() });
              const blob = new Blob([typeof json === 'string' ? json : JSON.stringify(json, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `esl-dictionary-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              URL.revokeObjectURL(url);
            } catch (e) {
              console.error('Export failed:', e);
            }
          }}
        >
          Экспорт
        </button>
      </footer>
    </div>
  );
}

// Dictionary Tab Component
function DictionaryTab({
  words,
  totalWords,
  searchQuery,
  setSearchQuery,
  isLoading,
  hasMore,
  page,
  setPage,
  onWordClick,
  onDeleteWord,
  formatTime,
  getSourceLabel,
}: any) {
  if (totalWords === 0) {
    return (
      <div className="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M19 21V5a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5m-4 0h4"/>
        </svg>
        <p>Словарь пуст. Начни добавлять слова из субтитров или вкладки «Перевод».</p>
      </div>
    );
  }

  return (
    <div>
      <div className="dict-stats">
        <div className="stat-item">
          <div className="stat-value">{totalWords}</div>
          <div className="stat-label">Всего слов</div>
        </div>
        <div className="stat-item">
          <div className="stat-value">{words.filter((w: any) => w.srsData?.state === 0).length}</div>
          <div className="stat-label">Новые</div>
        </div>
        <div className="stat-item">
          <div className="stat-value">{words.filter((w: any) => w.srsData && w.srsData.state === 2).length}</div>
          <div className="stat-label">На повторении</div>
        </div>
      </div>

      <div className="search-box">
        <svg className="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="11" cy="11" r="8"/>
          <path d="m21 21-4.35-4.35"/>
        </svg>
        <input
          type="text"
          className="search-input"
          placeholder="Поиск по словам, переводам, контексту..."
          value={searchQuery}
          onChange={(e) => { setSearchQuery(e.target.value); setPage(0); }}
        />
      </div>

      <div className="word-list">
        {words.map((word: any) => (
          <div key={word.id} className={`word-item ${word.isSaved ? 'saved' : ''}`} onClick={() => onWordClick(word)}>
            <div className="word-info">
              <div className="word-text">{word.word}</div>
              <div className="word-translation">{word.translation}</div>
              <div className="word-meta">
                <span className="word-source">{getSourceLabel(word.context.pageUrl)}</span>
                <span className="word-time">{formatTime(word.createdAt)}</span>
              </div>
            </div>
            <div className="word-actions">
              <button
                className="icon-btn"
                onClick={(e) => onDeleteWord(word.id, e)}
                title="Удалить"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="3 6 5 6 21 6"/>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                </svg>
              </button>
            </div>
          </div>
        ))}
        {hasMore && (
          <button
            className="word-item"
            style={{ justifyContent: 'center', color: 'var(--primary)' }}
            onClick={() => setPage((p: number) => p + 1)}
            disabled={isLoading}
          >
            {isLoading ? 'Загрузка...' : 'Загрузить ещё'}
          </button>
        )}
        {isLoading && page === 0 && (
          <div className="word-item" style={{ justifyContent: 'center', color: 'var(--text-muted)' }}>
            Загрузка...
          </div>
        )}
      </div>
    </div>
  );
}

// Translate Tab Component
function TranslateTab({
  translateInput,
  setTranslateInput,
  translateResult,
  isTranslating,
  onTranslate,
  onAddToDictionary,
}: any) {
  return (
    <div className="translate-box">
      <textarea
        className="translate-input"
        placeholder="Введите слово или фразу для перевода..."
        value={translateInput}
        onChange={(e) => setTranslateInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onTranslate(); } }}
        rows={4}
      />
      <button className="translate-btn" onClick={onTranslate} disabled={isTranslating || !translateInput.trim()}>
        {isTranslating ? 'Перевожу...' : 'Перевести'}
      </button>

      <div className={`translate-result ${!translateResult ? 'empty' : ''}`}>
        {translateResult ? (
          <>
            <div className="result-text">{translateResult.text}</div>
            {translateResult.definitions && translateResult.definitions.length > 0 && (
              <div className="result-definitions">
                {translateResult.definitions.slice(0, 3).map((def: any, i: number) => (
                  <div key={i} className="definition-item">
                    {def.partOfSpeech && <span className="definition-pos">{def.partOfSpeech}</span>}
                    <span>{def.definition}</span>
                  </div>
                ))}
              </div>
            )}
            <button
              className="footer-btn primary"
              style={{ marginTop: '12px', width: '100%' }}
              onClick={onAddToDictionary}
            >
              + Добавить в словарь
            </button>
          </>
        ) : (
          <p>Перевод появится здесь</p>
        )}
      </div>
    </div>
  );
}

// Settings Tab Component
function SettingsTab({
  settings,
  onSettingChange,
  onNestedSettingChange,
}: any) {
  if (!settings) return <div>Загрузка настроек...</div>;

  return (
    <div>
      <div className="settings-section">
        <span className="settings-label">Переводчик</span>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Провайдер</span>
            <span className="settings-desc">Сервис для перевода слов</span>
          </div>
          <select
            className="select"
            value={settings.translationProvider}
            onChange={(e) => onSettingChange('translationProvider', e.target.value)}
          >
            <option value="google">Google Translate (бесплатно, без ключа)</option>
            <option value="libretranslate">LibreTranslate</option>
            <option value="deepl">DeepL (нужен API ключ)</option>
            <option value="yandex">Яндекс.Переводчик (нужен API ключ)</option>
          </select>
        </div>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Целевой язык</span>
            <span className="settings-desc">На какой язык переводить</span>
          </div>
          <select
            className="select"
            value={settings.targetLanguage}
            onChange={(e) => onSettingChange('targetLanguage', e.target.value)}
          >
            <option value="ru">Русский</option>
            <option value="en">English</option>
            <option value="es">Español</option>
            <option value="de">Deutsch</option>
            <option value="fr">Français</option>
          </select>
        </div>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Исходный язык</span>
            <span className="settings-desc">Язык субтитров (auto = автоопределение)</span>
          </div>
          <select
            className="select"
            value={settings.sourceLanguage}
            onChange={(e) => onSettingChange('sourceLanguage', e.target.value)}
          >
            <option value="auto">Автоопределение</option>
            <option value="en">English</option>
            <option value="ru">Русский</option>
          </select>
        </div>
      </div>

      <div className="settings-section">
        <span className="settings-label">Интерфейс</span>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Тема</span>
            <span className="settings-desc">Внешний вид расширения</span>
          </div>
          <select
            className="select"
            value={settings.ui.theme}
            onChange={(e) => onNestedSettingChange('ui', 'theme', e.target.value)}
          >
            <option value="system">Системная</option>
            <option value="light">Светлая</option>
            <option value="dark">Тёмная</option>
          </select>
        </div>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Триггер перевода</span>
            <span className="settings-desc">Как показывать перевод слова</span>
          </div>
          <select
            className="select"
            value={settings.ui.trigger}
            onChange={(e) => onNestedSettingChange('ui', 'trigger', e.target.value)}
          >
            <option value="click">По клику</option>
            <option value="hover">При наведении</option>
            <option value="double-click">По двойному клику</option>
          </select>
        </div>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Размер шрифта</span>
            <span className="settings-desc">Размер текста в подсказке</span>
          </div>
          <input
            type="range"
            min="12"
            max="18"
            step="1"
            value={settings.ui.fontSize}
            onChange={(e) => onNestedSettingChange('ui', 'fontSize', parseInt(e.target.value))}
            style={{ width: '100px' }}
          />
          <span style={{ width: '30px', textAlign: 'right' }}>{settings.ui.fontSize}px</span>
        </div>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Автопауза по клику</span>
            <span className="settings-desc">Ставить видео на паузу при клике на слово</span>
          </div>
          <input
            type="checkbox"
            className="toggle"
            checked={settings.ui.autoPause ?? true}
            onChange={(e) => onNestedSettingChange('ui', 'autoPause', e.target.checked)}
          />
        </div>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Пауза при наведении</span>
            <span className="settings-desc">Останавливать кадр, когда курсор на субтитрах</span>
          </div>
          <input
            type="checkbox"
            className="toggle"
            checked={settings.ui.pauseOnHover ?? true}
            onChange={(e) => onNestedSettingChange('ui', 'pauseOnHover', e.target.checked)}
          />
        </div>
      </div>

      <div className="settings-section">
        <span className="settings-label">Синхронизация</span>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Включить синхронизацию</span>
            <span className="settings-desc">Синхронизировать словарь между устройствами</span>
          </div>
          <input
            type="checkbox"
            className="toggle"
            checked={settings.sync.enabled}
            onChange={(e) => onNestedSettingChange('sync', 'enabled', e.target.checked)}
          />
        </div>
        {settings.sync.enabled && (
          <>
            <div className="settings-row">
              <div className="settings-info">
                <span className="settings-name">Провайдер синхронизации</span>
                <span className="settings-desc">Без сервера, через ваш GitHub</span>
              </div>
              <select
                className="select"
                value={settings.sync.provider}
                onChange={(e) => onNestedSettingChange('sync', 'provider', e.target.value)}
              >
                <option value="github-gist">GitHub Gist (рекомендуется)</option>
                <option value="none">Выключен</option>
              </select>
            </div>
            {settings.sync.provider === 'github-gist' && (
              <>
                <div className="settings-row">
                  <div className="settings-info">
                    <span className="settings-name">GitHub Token</span>
                    <span className="settings-desc">Classic token с правом gist</span>
                  </div>
                  <input
                    type="password"
                    className="select"
                    style={{ flex: 1, maxWidth: '180px' }}
                    placeholder="ghp_..."
                    value={settings.sync.config?.githubToken || ''}
                    onChange={(e) =>
                      onNestedSettingChange('sync', 'config', {
                        ...(settings.sync.config || {}),
                        githubToken: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="settings-row">
                  <div className="settings-info">
                    <span className="settings-name">Gist ID</span>
                    <span className="settings-desc">Оставьте пустым — создастся сам</span>
                  </div>
                  <input
                    type="text"
                    className="select"
                    style={{ flex: 1, maxWidth: '180px' }}
                    placeholder="Авто"
                    value={settings.sync.config?.gistId || ''}
                    onChange={(e) =>
                      onNestedSettingChange('sync', 'config', {
                        ...(settings.sync.config || {}),
                        gistId: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="settings-row">
                  <button
                    className="footer-btn primary"
                    style={{ width: '100%' }}
                    onClick={async () => {
                      const token = settings.sync.config?.githubToken || '';
                      const gistId = settings.sync.config?.gistId || '';
                      chrome.runtime.sendMessage(
                        {
                          type: 'SYNC_NOW',
                          payload: { githubToken: token, gistId },
                          requestId: Date.now().toString(),
                          timestamp: Date.now(),
                        },
                        async (res) => {
                          if (res?.success) {
                            alert(`Синхронизировано слов: ${res.count}\nGist ID: ${res.gistId}`);
                            return;
                          }
                          // Fallback if Chrome kept an older Service Worker in memory before reload
                          if (res?.error === 'Unknown message type' || chrome.runtime.lastError) {
                            try {
                              const dictRes = await new Promise<any>((resolve) =>
                                chrome.runtime.sendMessage({ type: 'GET_DICTIONARY', payload: { limit: 10000 }, requestId: Date.now().toString(), timestamp: Date.now() }, resolve)
                              );
                              const localWords: SavedWord[] = dictRes?.words || dictRes?.payload?.words || [];
                              const synced = await syncWithGist(token, gistId, localWords);
                              await new Promise<void>((resolve) =>
                                chrome.runtime.sendMessage(
                                  { type: 'IMPORT_DICTIONARY', payload: JSON.stringify(synced.words), requestId: Date.now().toString(), timestamp: Date.now() },
                                  () => resolve()
                                )
                              );
                              onNestedSettingChange('sync', 'config', {
                                ...(settings.sync.config || {}),
                                githubToken: token,
                                gistId: synced.gistId,
                              });
                              alert(`Синхронизировано слов: ${synced.words.length}\nGist ID: ${synced.gistId}`);
                              return;
                            } catch (err: any) {
                              alert(`Ошибка синка: ${err?.message || 'проверьте токен'}`);
                              return;
                            }
                          }
                          alert(`Ошибка синка: ${res?.error || 'проверьте токен'}`);
                        }
                      );
                    }}
                  >
                    Синхронизировать с GitHub Gist сейчас
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>

      <div className="settings-section">
        <span className="settings-label">API Ключи</span>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">DeepL API Key</span>
            <span className="settings-desc">Получить на deepl.com/pro-api</span>
          </div>
          <input
            type="password"
            className="select"
            style={{ flex: 1, maxWidth: '200px' }}
            placeholder="Введите ключ..."
            value={settings.apiKeys.deepl || ''}
            onChange={(e) => onNestedSettingChange('apiKeys', 'deepl', e.target.value)}
          />
        </div>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Яндекс API Key</span>
            <span className="settings-desc">Получить на translate.yandex.ru/developers</span>
          </div>
          <input
            type="password"
            className="select"
            style={{ flex: 1, maxWidth: '200px' }}
            placeholder="Введите ключ..."
            value={settings.apiKeys.yandex || ''}
            onChange={(e) => onNestedSettingChange('apiKeys', 'yandex', e.target.value)}
          />
        </div>
        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">LibreTranslate URL</span>
            <span className="settings-desc">Свой сервер (например, https://translate.example.com)</span>
          </div>
          <input
            type="text"
            className="select"
            style={{ flex: 1, maxWidth: '200px' }}
            placeholder="https://libretranslate.de"
            value={settings.apiKeys.libretranslateUrl || ''}
            onChange={(e) => onNestedSettingChange('apiKeys', 'libretranslateUrl', e.target.value)}
          />
        </div>
      </div>
    </div>
  );
}