/** Popup App — iOS Glass UI matching Telegram Mini App */

import React, { useEffect, useState } from 'react';
import type {
  ExtensionMessage,
  ExtensionSettings,
  SavedWord,
} from '../shared/types';
import { syncWithGist } from '../shared/sync/gist';
import { GlassSelect } from './components/GlassSelect';
import { QrCodeSvg } from './components/QrCodeSvg';

type Tab = 'dictionary' | 'translate' | 'settings';
type SubtitleMode = 'dual' | 'en' | 'ru';

const YOUTUBE_DEMO_URL = 'https://www.youtube.com/watch?v=eIho2S0ZahI';
const BOT_BASE_URL = 'https://t.me/lyazgin_esl_bot';

function buildTelegramDeepLink(syncCode?: string): string {
  return syncCode ? `${BOT_BASE_URL}?startapp=${syncCode}` : BOT_BASE_URL;
}

interface WordWithMeta extends SavedWord {
  isSaved: boolean;
}

interface TabSubtitleStatus {
  tabId?: number;
  hasVideo: boolean;
  tracks: Array<{ index: number; label: string; language?: string; cueCount: number }>;
  activeTrackIndex: number;
  overlayEnabled: boolean;
  subtitleMode: SubtitleMode;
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
  const [toast, setToast] = useState('');

  // Translate tab state
  const [translateInput, setTranslateInput] = useState('');
  const [translateResult, setTranslateResult] = useState<{
    text: string;
    definitions?: any[];
    aiExplanation?: string;
    aiLoading?: boolean;
    aiError?: string;
  } | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);

  // Active tab subtitle status
  const [tabStatus, setTabStatus] = useState<TabSubtitleStatus | null>(null);
  const [footerSyncing, setFooterSyncing] = useState(false);

  const showToast = (text: string) => {
    setToast(text);
    setTimeout(() => {
      setToast((prev) => (prev === text ? '' : prev));
    }, 2000);
  };

  useEffect(() => {
    loadSettings();
    checkActiveTab();
  }, []);

  useEffect(() => {
    loadDictionary();
  }, [searchQuery, page]);

  const sendMessage = (message: ExtensionMessage, tabId?: number): Promise<any> => {
    return new Promise((resolve, reject) => {
      const callback = (response: any) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(response);
        }
      };

      if (tabId) {
        chrome.tabs.sendMessage(tabId, message, callback);
      } else {
        chrome.runtime.sendMessage(message, callback);
      }
    });
  };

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
    } catch (error) {
      console.error('[ESL Popup] Failed to load settings:', error);
    }
  };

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
          setWords((prev) => [...prev, ...newWords]);
        }
        setTotalWords(data.total || 0);
        setHasMore(data.words.length === 20);
      }
    } catch (error) {
      console.error('[ESL Popup] Failed to load dictionary:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const checkActiveTab = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url || tab.url.startsWith('chrome://')) return;

      const response = await sendMessage(
        {
          type: 'GET_SUBTITLES',
          payload: { tabId: tab.id },
          requestId: Date.now().toString(),
          timestamp: Date.now(),
        },
        tab.id
      );
      if (response) {
        setTabStatus({
          tabId: tab.id,
          hasVideo: !!response.hasVideo,
          tracks: response.tracks || [],
          activeTrackIndex: response.activeTrackIndex ?? 0,
          overlayEnabled: response.overlayEnabled !== false,
          subtitleMode: response.subtitleMode || 'dual',
        });
      }
    } catch {
      // Content script might not be loaded on this page
    }
  };

  const handleWordClick = async (word: WordWithMeta) => {
    try {
      await navigator.clipboard.writeText(`${word.word} — ${word.translation}`);
      showToast('Скопировано в буфер');
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDeleteWord = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await sendMessage({
        type: 'DELETE_WORD',
        payload: { id },
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      });
      setWords((prev) => prev.filter((w) => w.id !== id));
      setTotalWords((prev) => Math.max(0, prev - 1));
    } catch (error) {
      console.error('[ESL Popup] Failed to delete word:', error);
    }
  };

  const handleTranslate = async () => {
    if (!translateInput.trim()) return;
    setIsTranslating(true);
    setTranslateResult(null);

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
    } catch (error) {
      console.error('[ESL Popup] Translation failed:', error);
    } finally {
      setIsTranslating(false);
    }
  };

  const handleExplainTranslateInput = async () => {
    if (!translateInput.trim() || !translateResult || translateResult.aiLoading) return;
    setTranslateResult((prev) => (prev ? { ...prev, aiLoading: true, aiError: undefined } : prev));
    try {
      const res = await sendMessage({
        type: 'EXPLAIN_WITH_AI',
        payload: {
          text: translateInput.trim(),
          targetLang: settings?.targetLanguage || 'ru',
        },
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      });
      if (res?.error) {
        setTranslateResult((prev) => (prev ? { ...prev, aiLoading: false, aiError: res.error } : prev));
      } else {
        setTranslateResult((prev) =>
          prev ? { ...prev, aiLoading: false, aiExplanation: res?.explanation || 'Нет ответа' } : prev
        );
      }
    } catch (err: any) {
      setTranslateResult((prev) =>
        prev ? { ...prev, aiLoading: false, aiError: err?.message || 'Ошибка OpenRouter' } : prev
      );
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
            timestamp: 0,
            pageUrl: 'popup://translate',
            mediaInfo: { title: 'Переводчик', source: 'popup' },
          },
        },
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      });
      setTranslateInput('');
      setTranslateResult(null);
      setPage(0);
      loadDictionary();
      showToast('Добавлено в словарь');
    } catch (error) {
      console.error('[ESL Popup] Failed to save word:', error);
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
    const updatedParent = {
      ...((settings as any)[parentKey] || {}),
      [key]: value,
    };
    const newSettings = {
      ...settings,
      [parentKey]: updatedParent,
    };
    setSettings(newSettings);
    await sendMessage({
      type: 'SETTINGS_CHANGED',
      payload: { [parentKey]: updatedParent },
      requestId: Date.now().toString(),
      timestamp: Date.now(),
    });
  };

  const formatTime = (timestamp: number) => {
    const diff = Date.now() - timestamp;
    if (diff < 60000) return 'только что';
    if (diff < 3600000) return `${Math.floor(diff / 60000)} м назад`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)} ч назад`;
    return `${Math.floor(diff / 86400000)} д назад`;
  };

  const getWordSourceLabel = (word: WordWithMeta) => {
    if (word.context.mediaInfo?.title) return word.context.mediaInfo.title;
    try {
      return new URL(word.context.pageUrl).hostname.replace('www.', '');
    } catch {
      return 'Видео';
    }
  };

  const pluginEnabled = settings ? settings.enabled !== false : true;
  const syncCode = settings?.sync?.config?.syncCode || '';
  const telegramUrl = buildTelegramDeepLink(syncCode);

  const openTelegramWithSync = async () => {
    if (syncCode) {
      chrome.tabs.create({ url: telegramUrl });
      return;
    }
    if (footerSyncing) return;
    setFooterSyncing(true);
    try {
      const res = await sendMessage({
        type: 'SYNC_NOW',
        payload: {
          provider: 'cloudflare',
          syncCode: '',
          workerUrl: settings?.sync?.config?.workerUrl,
        },
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      });
      if (res?.success && res?.syncCode) {
        await loadSettings();
        chrome.tabs.create({ url: buildTelegramDeepLink(res.syncCode) });
        return;
      }
      showToast(res?.error || 'Не удалось создать код — проверьте интернет');
    } catch {
      showToast('Не удалось подключиться — открываю бота без кода');
      chrome.tabs.create({ url: BOT_BASE_URL });
    } finally {
      setFooterSyncing(false);
    }
  };

  const setSubtitleMode = async (mode: SubtitleMode) => {
    setTabStatus((prev) => (prev ? { ...prev, subtitleMode: mode } : prev));
    await handleNestedSettingChange('ui', 'subtitleMode', mode);
    if (tabStatus?.tabId) {
      await sendMessage(
        {
          type: 'SET_SUBTITLE_MODE',
          payload: { mode },
          requestId: Date.now().toString(),
          timestamp: Date.now(),
        },
        tabStatus.tabId
      ).catch(() => {});
    }
  };

  return (
    <div className="popup-app">
      {/* Header */}
      <header className="popup-header">
        <div className="popup-brand">
          <div className={`popup-logo ${pluginEnabled ? '' : 'paused'}`}>E</div>
          <div className="popup-brand-text">
            <span className="popup-brand-title">English Subtitle</span>
            <span className="popup-brand-sub">
              {pluginEnabled ? `Активен · ${totalWords} слов` : 'На паузе · нажми для старта'}
            </span>
          </div>
        </div>
        <label
          className={`master-switch ${pluginEnabled ? 'on' : ''}`}
          title={pluginEnabled ? 'Выключить плагин и скрыть кружок E на видео' : 'Включить плагин'}
        >
          <span className={`master-switch__label ${pluginEnabled ? 'on' : ''}`}>
            {pluginEnabled ? 'ВКЛ' : 'ВЫКЛ'}
          </span>
          <input
            type="checkbox"
            className="toggle"
            checked={pluginEnabled}
            onChange={(e) => handleSettingChange('enabled', e.target.checked)}
          />
        </label>
      </header>

      {/* Live Site Dashboard */}
      <section className="site-dashboard">
        {!pluginEnabled ? (
          <div className="site-dashboard__row">
            <span className="site-dashboard__hint">
              Плагин выключен — субтитры и значок E на видео скрыты
            </span>
            <button
              type="button"
              className="mini-link-btn"
              onClick={() => handleSettingChange('enabled', true)}
            >
              Включить
            </button>
          </div>
        ) : tabStatus && (tabStatus.tracks.length > 0 || tabStatus.hasVideo) ? (
          <>
            <div className="site-dashboard__row">
              {tabStatus.tracks.length > 0 ? (
                <GlassSelect
                  value={String(tabStatus.activeTrackIndex)}
                  options={tabStatus.tracks.map((t) => ({
                    value: String(t.index),
                    label: `${t.label} (${t.cueCount})`,
                  }))}
                  onChange={async (val) => {
                    const index = Number(val);
                    setTabStatus((prev) => (prev ? { ...prev, activeTrackIndex: index } : prev));
                    if (tabStatus.tabId) {
                      await sendMessage(
                        {
                          type: 'SET_ACTIVE_TRACK',
                          payload: { index },
                          requestId: Date.now().toString(),
                          timestamp: Date.now(),
                        },
                        tabStatus.tabId
                      ).catch(() => {});
                    }
                  }}
                />
              ) : (
                <div className="site-dashboard__hint">
                  Видео найдено — включите субтитры в плеере или выберите вариант «Оригинал / с субтитрами»
                </div>
              )}

              <button
                type="button"
                className={`pill-toggle ${tabStatus.overlayEnabled ? 'on' : ''}`}
                onClick={async () => {
                  const enabled = !tabStatus.overlayEnabled;
                  setTabStatus((prev) => (prev ? { ...prev, overlayEnabled: enabled } : prev));
                  if (tabStatus.tabId) {
                    await sendMessage(
                      {
                        type: 'TOGGLE_OVERLAY',
                        payload: { enabled },
                        requestId: Date.now().toString(),
                        timestamp: Date.now(),
                      },
                      tabStatus.tabId
                    ).catch(() => {});
                  }
                }}
              >
                {tabStatus.overlayEnabled ? 'Субтитры ВКЛ' : 'ВЫКЛ'}
              </button>
            </div>

            <div className="mode-pills">
              {(
                [
                  { id: 'dual', label: 'EN + RU' },
                  { id: 'en', label: 'Только EN' },
                  { id: 'ru', label: 'Только RU' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`mode-pill ${tabStatus.subtitleMode === m.id ? 'active' : ''}`}
                  onClick={() => setSubtitleMode(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="site-dashboard__row">
            <span className="site-dashboard__hint">
              Открой YouTube или сериал с субтитрами
            </span>
            <button
              type="button"
              className="mini-link-btn"
              onClick={() => chrome.tabs.create({ url: YOUTUBE_DEMO_URL })}
            >
              Тест на YouTube →
            </button>
          </div>
        )}
      </section>

      {/* Segmented Tabs */}
      <div className="popup-tabs-wrap">
        <nav className="popup-tabs" role="tablist">
          <button
            role="tab"
            className={`tab-btn ${activeTab === 'dictionary' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('dictionary');
              setPage(0);
            }}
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
      </div>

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
            getWordSourceLabel={getWordSourceLabel}
            showOnboarding={!settings?.ui?.onboardingDismissed && (totalWords === 0 || !syncCode)}
            hasVideo={!!tabStatus?.hasVideo}
            hasSyncCode={!!syncCode}
            onDismissOnboarding={() => handleNestedSettingChange('ui', 'onboardingDismissed', true)}
            onGoToSync={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'translate' && (
          <TranslateTab
            translateInput={translateInput}
            setTranslateInput={setTranslateInput}
            translateResult={translateResult}
            isTranslating={isTranslating}
            hasOpenRouter={!!settings?.apiKeys?.openrouter?.trim()}
            onTranslate={handleTranslate}
            onExplainAI={handleExplainTranslateInput}
            onAddToDictionary={handleAddToDictionary}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            settings={settings}
            onSettingChange={handleSettingChange}
            onNestedSettingChange={handleNestedSettingChange}
            onSubtitleModeChange={setSubtitleMode}
            onDictionarySynced={() => {
              setPage(0);
              loadDictionary();
            }}
            showToast={showToast}
          />
        )}
      </main>

      {toast && <div className="popup-toast">{toast}</div>}

      {/* Sticky Footer */}
      <footer className="popup-footer">
        <button
          type="button"
          className="btn primary"
          style={{ width: '100%' }}
          disabled={footerSyncing}
          onClick={openTelegramWithSync}
        >
          {footerSyncing
            ? 'Создаю код и подключаю Telegram...'
            : syncCode
              ? 'Открыть тренажёр в 1 клик (@lyazgin_esl_bot)'
              : 'Подключить Telegram в 1 клик (@lyazgin_esl_bot)'}
        </button>
      </footer>
    </div>
  );
}

// Dictionary Tab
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
  getWordSourceLabel,
  showOnboarding,
  hasVideo,
  hasSyncCode,
  onDismissOnboarding,
  onGoToSync,
}: any) {
  return (
    <div>
      {showOnboarding && (
        <div className="onboarding-card">
          <div className="onboarding-header">
            <span className="onboarding-title">Быстрый старт за 30 секунд</span>
            <button
              type="button"
              className="onboarding-close"
              onClick={onDismissOnboarding}
              title="Скрыть подсказку"
            >
              ×
            </button>
          </div>
          <div className="onboarding-steps">
            <div className="onboarding-step">
              <div className="onboarding-step-left">
                <span className={`step-num ${hasVideo ? 'done' : ''}`}>{hasVideo ? '✓' : '1'}</span>
                <span>Открой YouTube или сериал с субтитрами</span>
              </div>
              {!hasVideo && (
                <button
                  type="button"
                  className="mini-link-btn"
                  onClick={() => chrome.tabs.create({ url: YOUTUBE_DEMO_URL })}
                >
                  YouTube →
                </button>
              )}
            </div>
            <div className="onboarding-step">
              <div className="onboarding-step-left">
                <span className={`step-num ${totalWords > 0 ? 'done' : ''}`}>{totalWords > 0 ? '✓' : '2'}</span>
                <span>Кликни на значок <b>E</b> в углу видео или сразу на слово/фразу</span>
              </div>
            </div>
            <div className="onboarding-step">
              <div className="onboarding-step-left">
                <span className={`step-num ${hasSyncCode ? 'done' : ''}`}>{hasSyncCode ? '✓' : '3'}</span>
                <span>Привяжи Telegram-бот в 1 клик (QR / код)</span>
              </div>
              {!hasSyncCode && (
                <button type="button" className="mini-link-btn" onClick={onGoToSync}>
                  Подключить →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {totalWords === 0 && !searchQuery ? (
        <div className="empty-state">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.6 }}>
            <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
          </svg>
          <p>
            Словарь пока пуст. Кликай по словам прямо в субтитрах видео или добавляй фразы во вкладке «Перевод».
          </p>
        </div>
      ) : (
        <>
          <div className="dict-stats">
            <div className="stat-item">
              <div className="stat-value">{totalWords}</div>
              <div className="stat-label">Всего слов</div>
            </div>
            <div className="stat-item">
              <div className="stat-value">{words.filter((w: any) => !w.srsData || w.srsData.state === 0).length}</div>
              <div className="stat-label">Новые</div>
            </div>
            <div className="stat-item">
              <div className="stat-value">{words.filter((w: any) => w.srsData && w.srsData.state >= 2).length}</div>
              <div className="stat-label">На повторении</div>
            </div>
          </div>

          <div className="search-box">
            <svg className="search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.35-4.35" />
            </svg>
            <input
              type="text"
              className="search-input"
              placeholder="Поиск по словам и контексту..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(0);
              }}
            />
          </div>

          <div className="word-list">
            {words.map((word: WordWithMeta) => (
              <div key={word.id} className="word-item" onClick={() => onWordClick(word)}>
                <div className="word-info">
                  <div className="word-text">{word.word}</div>
                  <div className="word-translation">{word.translation}</div>
                  <div className="word-meta">
                    <span className="word-source">{getWordSourceLabel(word)}</span>
                    <span>{formatTime(word.createdAt)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={(e) => onDeleteWord(word.id, e)}
                  title="Удалить"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  </svg>
                </button>
              </div>
            ))}

            {hasMore && (
              <button
                type="button"
                className="btn"
                style={{ width: '100%' }}
                onClick={() => setPage((p: number) => p + 1)}
                disabled={isLoading}
              >
                {isLoading ? 'Загрузка...' : 'Загрузить ещё'}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// Translate Tab
function TranslateTab({
  translateInput,
  setTranslateInput,
  translateResult,
  isTranslating,
  hasOpenRouter,
  onTranslate,
  onExplainAI,
  onAddToDictionary,
}: any) {
  return (
    <div className="translate-box">
      <textarea
        className="translate-input"
        placeholder="Введи слово, сленг или фразу для перевода..."
        value={translateInput}
        onChange={(e) => setTranslateInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            onTranslate();
          }
        }}
        rows={3}
      />
      <button
        type="button"
        className="btn primary"
        style={{ width: '100%' }}
        onClick={onTranslate}
        disabled={isTranslating || !translateInput.trim()}
      >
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

            {translateResult.aiExplanation && (
              <div className="ai-explain-box">
                <div className="ai-explain-title">✨ Разбор сленга и оттенков</div>
                <div>{translateResult.aiExplanation}</div>
              </div>
            )}

            {translateResult.aiError && (
              <div className="ai-explain-box" style={{ borderColor: 'rgba(244,63,94,0.4)', color: '#fda4af' }}>
                {translateResult.aiError}
              </div>
            )}

            <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
              <button
                type="button"
                className="btn primary"
                style={{ flex: 1 }}
                onClick={onAddToDictionary}
              >
                + В словарь
              </button>
              {hasOpenRouter && !translateResult.aiExplanation && (
                <button
                  type="button"
                  className="btn ai"
                  onClick={onExplainAI}
                  disabled={translateResult.aiLoading}
                >
                  {translateResult.aiLoading ? '✨ Думаю...' : '✨ Сленг'}
                </button>
              )}
            </div>
          </>
        ) : (
          <p>Перевод появится здесь</p>
        )}
      </div>
    </div>
  );
}

// Settings Tab
function SettingsTab({
  settings,
  onSettingChange,
  onNestedSettingChange,
  onSubtitleModeChange,
  onDictionarySynced,
  showToast,
}: any) {
  const [syncMsg, setSyncMsg] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [restoreCode, setRestoreCode] = useState('');
  const [showQr, setShowQr] = useState(false);

  if (!settings) return <div style={{ color: 'var(--text-muted)' }}>Загрузка настроек...</div>;

  const syncCode = settings.sync?.config?.syncCode || '';
  const telegramDeepLink = buildTelegramDeepLink(syncCode);
  const previewMode: SubtitleMode = settings.ui?.subtitleMode || 'dual';
  const previewScale: number = settings.ui?.subtitleScale ?? 1;

  const handleCloudflareSync = async (codeOverride?: string) => {
    const codeToUse = typeof codeOverride === 'string' ? codeOverride : syncCode;
    setSyncing(true);
    setSyncMsg('');
    chrome.runtime.sendMessage(
      {
        type: 'SYNC_NOW',
        payload: {
          provider: 'cloudflare',
          syncCode: codeToUse,
          workerUrl: settings.sync?.config?.workerUrl,
        },
        requestId: Date.now().toString(),
        timestamp: Date.now(),
      },
      (res) => {
        setSyncing(false);
        if (chrome.runtime.lastError) {
          setSyncMsg(`Ошибка: ${chrome.runtime.lastError.message}`);
          return;
        }
        if (res?.success) {
          if (res.syncCode && res.syncCode !== syncCode) {
            onNestedSettingChange('sync', 'config', {
              ...(settings.sync?.config || {}),
              syncCode: res.syncCode,
            });
          }
          setRestoreCode('');
          onDictionarySynced?.();
          setSyncMsg(`Готово! Синхронизировано слов: ${res.count}`);
        } else {
          setSyncMsg(`Ошибка: ${res?.error || 'не удалось подключиться к серверу синка'}`);
        }
      }
    );
  };

  return (
    <div>
      {/* Telegram 1-Click Sync + QR */}
      <div className="settings-section">
        <span className="settings-label">Синхронизация с Telegram</span>
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            Подключи <b>@lyazgin_esl_bot</b> в 1 клик, по QR с телефона или через 6-значный код.
          </div>

          {syncCode ? (
            <>
              <div className="sync-code-box">
                <span className="sync-code-digits">{syncCode}</span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '5px 10px', fontSize: '11.5px' }}
                  onClick={() => {
                    navigator.clipboard.writeText(syncCode);
                    showToast('Код скопирован');
                  }}
                >
                  Копировать
                </button>
              </div>

              <button
                type="button"
                className="btn primary"
                style={{ width: '100%' }}
                onClick={() => chrome.tabs.create({ url: telegramDeepLink })}
              >
                Подключить Telegram в 1 клик
              </button>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  disabled={syncing}
                  onClick={() => handleCloudflareSync()}
                >
                  {syncing ? 'Синхронизация...' : 'Обновить синк'}
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  onClick={() => setShowQr((v) => !v)}
                >
                  {showQr ? 'Скрыть QR' : 'QR для телефона'}
                </button>
              </div>

              {showQr && (
                <div className="qr-wrap">
                  <QrCodeSvg value={telegramDeepLink} size={146} />
                  <div className="qr-caption">
                    Наведи камеру телефона — Mini App сразу подхватит код {syncCode}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn primary"
                style={{ width: '100%' }}
                disabled={syncing}
                onClick={() => handleCloudflareSync('')}
              >
                {syncing ? 'Создаю код...' : 'Создать код и подключить Telegram'}
              </button>
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input
                  type="text"
                  className="glass-input"
                  style={{ flex: 1 }}
                  placeholder="Уже есть код? (6 цифр)"
                  maxLength={6}
                  value={restoreCode}
                  onChange={(e) => setRestoreCode(e.target.value.replace(/\D/g, ''))}
                />
                <button
                  type="button"
                  className="btn"
                  disabled={syncing || restoreCode.length !== 6}
                  onClick={() => handleCloudflareSync(restoreCode)}
                >
                  Восстановить
                </button>
              </div>
            </>
          )}

          {syncMsg && (
            <div style={{ fontSize: '12px', color: syncMsg.startsWith('Ошибка') ? 'var(--error)' : 'var(--success)' }}>
              {syncMsg}
            </div>
          )}
        </div>
      </div>

      {/* Live Subtitle Preview & Appearance */}
      <div className="settings-section">
        <span className="settings-label">Вид субтитров и превью</span>
        <div className="live-preview-stage">
          <span className="live-preview-badge">Live превью · {Math.round(previewScale * 100)}%</span>
          <div className="live-preview-bar" style={{ transform: `scale(${Math.min(1.25, Math.max(0.75, previewScale))})` }}>
            {previewMode !== 'ru' && <div className="live-preview-en">It&apos;s gonna be legendary!</div>}
            {previewMode !== 'en' && (
              <div className={`live-preview-ru ${settings.ui.blurTranslation ? 'blurred' : ''}`}>
                Это будет легендарно!
              </div>
            )}
          </div>
        </div>

        <div className="settings-group">
          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Масштаб субтитров</span>
              <span className="settings-desc">{Math.round(previewScale * 100)}% от базового</span>
            </div>
            <input
              type="range"
              className="range-slider"
              min="0.75"
              max="1.5"
              step="0.05"
              value={previewScale}
              onChange={(e) => onNestedSettingChange('ui', 'subtitleScale', Number(e.target.value))}
            />
          </div>
          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Режим субтитров</span>
            </div>
            <GlassSelect
              compact
              value={previewMode}
              options={[
                { value: 'dual', label: 'EN + RU' },
                { value: 'en', label: 'Только EN' },
                { value: 'ru', label: 'Только RU' },
              ]}
              onChange={(val) => onSubtitleModeChange(val as SubtitleMode)}
            />
          </div>
          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Язык перевода</span>
              <span className="settings-desc">Основной перевод карточек</span>
            </div>
            <GlassSelect
              compact
              value={settings.targetLanguage}
              options={[
                { value: 'ru', label: 'Русский' },
                { value: 'en', label: 'English' },
                { value: 'es', label: 'Español' },
                { value: 'de', label: 'Deutsch' },
                { value: 'fr', label: 'Français' },
              ]}
              onChange={(val) => onSettingChange('targetLanguage', val)}
            />
          </div>
        </div>
      </div>

      {/* Player Behavior */}
      <div className="settings-section">
        <span className="settings-label">Плеер и управление</span>
        <div className="settings-group">
          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Спойлер-режим перевода</span>
              <span className="settings-desc">Размывать русскую строку, пока не наведёшь курсор</span>
            </div>
            <input
              type="checkbox"
              className="toggle"
              checked={settings.ui.blurTranslation ?? false}
              onChange={(e) => onNestedSettingChange('ui', 'blurTranslation', e.target.checked)}
            />
          </div>
          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Перевод слова</span>
              <span className="settings-desc">Открывать карточку по клику или наведению</span>
            </div>
            <GlassSelect
              compact
              value={settings.ui.trigger || 'click'}
              options={[
                { value: 'click', label: 'По клику' },
                { value: 'hover', label: 'По наведению' },
              ]}
              onChange={(val) => onNestedSettingChange('ui', 'trigger', val)}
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
          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Автопауза по клику</span>
              <span className="settings-desc">Пауза видео при клике на слово</span>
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
              <span className="settings-name">Скрывать родные субтитры</span>
              <span className="settings-desc">Чтобы титры плеера не двоились с ESL</span>
            </div>
            <input
              type="checkbox"
              className="toggle"
              checked={settings.ui.hideNativeSubtitles ?? true}
              onChange={(e) => onNestedSettingChange('ui', 'hideNativeSubtitles', e.target.checked)}
            />
          </div>
          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Горячие клавиши в плеере</span>
              <span className="settings-desc">R — повтор фразы · D — вкл/выкл · ←/→ — на паузе · Shift+↑↓ — позиция</span>
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Advanced Settings + OpenRouter AI */}
      <details className="advanced-details">
        <summary className="advanced-summary">
          <span>ИИ-разбор сленга (OpenRouter) и API</span>
          <span>▾</span>
        </summary>
        <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">OpenRouter Key</span>
              <a
                href="https://openrouter.ai/keys"
                target="_blank"
                rel="noreferrer"
                className="ext-link"
              >
                Взять бесплатный ключ →
              </a>
            </div>
            <input
              type="password"
              className="glass-input"
              style={{ flex: 1, maxWidth: '175px' }}
              placeholder="sk-or-v1-..."
              value={settings.apiKeys.openrouter || ''}
              onChange={(e) => onNestedSettingChange('apiKeys', 'openrouter', e.target.value)}
            />
          </div>

          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">ИИ-модель</span>
              <span className="settings-desc">Для кнопки «✨ Сленг»</span>
            </div>
            <GlassSelect
              compact
              value={settings.ui.openrouterModel || 'google/gemini-2.0-flash-exp:free'}
              options={[
                { value: 'google/gemini-2.0-flash-exp:free', label: 'Gemini 2.0 Flash (Free)' },
                { value: 'meta-llama/llama-3.3-70b-instruct:free', label: 'Llama 3.3 70B (Free)' },
                { value: 'qwen/qwen-2.5-72b-instruct:free', label: 'Qwen 2.5 72B (Free)' },
              ]}
              onChange={(val) => onNestedSettingChange('ui', 'openrouterModel', val)}
            />
          </div>

          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Провайдер перевода</span>
              <span className="settings-desc">Базовый мгновенный перевод</span>
            </div>
            <GlassSelect
              compact
              value={settings.translationProvider}
              options={[
                { value: 'google', label: 'Google (бесплатно)' },
                { value: 'libretranslate', label: 'LibreTranslate' },
                { value: 'deepl', label: 'DeepL (ключ)' },
                { value: 'yandex', label: 'Яндекс (ключ)' },
              ]}
              onChange={(val) => onSettingChange('translationProvider', val)}
            />
          </div>

          <div className="settings-row">
            <div className="settings-info">
              <span className="settings-name">Способ синка</span>
            </div>
            <GlassSelect
              compact
              value={settings.sync.provider}
              options={[
                { value: 'cloudflare', label: '6-значный код' },
                { value: 'github-gist', label: 'GitHub Gist' },
                { value: 'none', label: 'Выключен' },
              ]}
              onChange={(val) => onNestedSettingChange('sync', 'provider', val)}
            />
          </div>

          {settings.sync.provider === 'github-gist' && (
            <>
              <div className="settings-row">
                <div className="settings-info">
                  <span className="settings-name">GitHub Token</span>
                </div>
                <input
                  type="password"
                  className="glass-input"
                  style={{ flex: 1, maxWidth: '175px' }}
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
              <button
                type="button"
                className="btn primary"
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
                        setSyncMsg(`Gist синхронизирован: ${res.count} слов`);
                        return;
                      }
                      try {
                        const dictRes = await new Promise<any>((resolve) =>
                          chrome.runtime.sendMessage(
                            { type: 'GET_DICTIONARY', payload: { limit: 10000 }, requestId: Date.now().toString(), timestamp: Date.now() },
                            resolve
                          )
                        );
                        const localWords: SavedWord[] = dictRes?.words || dictRes?.payload?.words || [];
                        const synced = await syncWithGist(token, gistId, localWords);
                        await new Promise<void>((resolve) =>
                          chrome.runtime.sendMessage(
                            { type: 'IMPORT_DICTIONARY', payload: JSON.stringify(synced.words), requestId: Date.now().toString(), timestamp: Date.now() },
                            () => resolve()
                          )
                        );
                        setSyncMsg(`Gist синхронизирован: ${synced.words.length} слов`);
                      } catch (err: any) {
                        setSyncMsg(`Ошибка: ${err?.message || 'проверьте токен'}`);
                      }
                    }
                  );
                }}
              >
                Синхронизировать с Gist
              </button>
            </>
          )}

          {settings.translationProvider === 'deepl' && (
            <div className="settings-row">
              <div className="settings-info">
                <span className="settings-name">DeepL Key</span>
              </div>
              <input
                type="password"
                className="glass-input"
                style={{ flex: 1, maxWidth: '175px' }}
                placeholder="Опционально"
                value={settings.apiKeys.deepl || ''}
                onChange={(e) => onNestedSettingChange('apiKeys', 'deepl', e.target.value)}
              />
            </div>
          )}

          {settings.translationProvider === 'yandex' && (
            <div className="settings-row">
              <div className="settings-info">
                <span className="settings-name">Яндекс Key</span>
              </div>
              <input
                type="password"
                className="glass-input"
                style={{ flex: 1, maxWidth: '175px' }}
                placeholder="Опционально"
                value={settings.apiKeys.yandex || ''}
                onChange={(e) => onNestedSettingChange('apiKeys', 'yandex', e.target.value)}
              />
            </div>
          )}

          {settings.translationProvider === 'libretranslate' && (
            <div className="settings-row">
              <div className="settings-info">
                <span className="settings-name">LibreTranslate URL</span>
              </div>
              <input
                type="text"
                className="glass-input"
                style={{ flex: 1, maxWidth: '175px' }}
                placeholder="https://libretranslate.de"
                value={settings.apiKeys.libretranslateUrl || ''}
                onChange={(e) => onNestedSettingChange('apiKeys', 'libretranslateUrl', e.target.value)}
              />
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
