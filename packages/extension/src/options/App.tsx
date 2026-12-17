/** Welcome & Options Page — Russian iOS Glass UI */

import { useEffect, useState } from 'react';
import type { ExtensionSettings } from '../shared/types';
import { GlassSelect } from '../popup/components/GlassSelect';
import { QrCodeSvg } from '../popup/components/QrCodeSvg';

const YOUTUBE_DEMO_URL = 'https://www.youtube.com/watch?v=eIho2S0ZahI';
const BOT_BASE_URL = 'https://t.me/lyazgin_esl_bot';

export function OptionsApp() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [notice, setNotice] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [restoreCode, setRestoreCode] = useState('');
  const [syncMsg, setSyncMsg] = useState('');

  useEffect(() => {
    chrome.runtime.sendMessage(
      { type: 'GET_SETTINGS', requestId: Date.now().toString(), timestamp: Date.now() },
      (response) => {
        if (response?.settings) {
          setSettings(response.settings);
        }
      }
    );
  }, []);

  const flashNotice = (text: string) => {
    setNotice(text);
    setTimeout(() => {
      setNotice((prev) => (prev === text ? '' : prev));
    }, 1800);
  };

  const updateSettings = (patch: Partial<ExtensionSettings>) => {
    if (!settings) return;
    const next: ExtensionSettings = {
      ...settings,
      ...patch,
      apiKeys: { ...settings.apiKeys, ...(patch.apiKeys || {}) },
      ui: { ...settings.ui, ...(patch.ui || {}) },
      sync: { ...settings.sync, ...(patch.sync || {}) },
    };
    setSettings(next);
    chrome.runtime.sendMessage(
      { type: 'SETTINGS_CHANGED', payload: patch, requestId: Date.now().toString(), timestamp: Date.now() },
      () => flashNotice('Настройки сохранены')
    );
  };

  const handleCloudflareSync = (codeOverride?: string) => {
    if (!settings) return;
    const codeToUse = typeof codeOverride === 'string' ? codeOverride : settings.sync?.config?.syncCode || '';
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
          if (res.syncCode && res.syncCode !== settings.sync?.config?.syncCode) {
            updateSettings({
              sync: {
                ...settings.sync,
                enabled: true,
                provider: 'cloudflare',
                config: {
                  ...(settings.sync?.config || {}),
                  syncCode: res.syncCode,
                },
              },
            });
          }
          setRestoreCode('');
          setSyncMsg(`Готово! Синхронизировано слов: ${res.count ?? 0}`);
        } else {
          setSyncMsg(`Ошибка: ${res?.error || 'не удалось подключиться к серверу'}`);
        }
      }
    );
  };

  if (!settings) {
    return (
      <div className="options-shell">
        <div className="options-card">Загрузка настроек...</div>
      </div>
    );
  }

  const syncCode = settings.sync?.config?.syncCode || '';
  const telegramUrl = syncCode ? `${BOT_BASE_URL}?startapp=${syncCode}` : BOT_BASE_URL;

  return (
    <div className="options-shell">
      {/* Hero Onboarding */}
      <section className="options-hero">
        <div className="hero-top">
          <div className="options-logo">E</div>
          <div>
            <h1 className="options-title">English Subtitle Learner установлен</h1>
            <p className="options-subtitle">
              Учи живой английский по фильмам, сериалам и YouTube — без серверов и платных подписок.
            </p>
          </div>
        </div>

        <div className="steps-grid">
          <div className="step-card">
            <span className="step-badge">1</span>
            <div className="step-title">Открой видео (YouTube / сериал)</div>
            <div className="step-desc">
              На YouTube субтитры включатся и подгрузятся сами. На других видеосайтах (VK Видео, Кинопоиск, образовательные платформы и HTML5-плееры) просто выбери английские субтитры в плеере.
            </div>
          </div>
          <div className="step-card">
            <span className="step-badge">E</span>
            <div className="step-title">Значок «E» в углу видео</div>
            <div className="step-desc">
              В правом верхнем углу плеера есть круглая кнопка «E» — нажми её, чтобы сменить режим (EN+RU / EN / RU), размер или подвинуть субтитры. Кнопку «E» тоже можно перетащить.
            </div>
          </div>
          <div className="step-card">
            <span className="step-badge">2</span>
            <div className="step-title">Кликай слова и протягивай фразы</div>
            <div className="step-desc">
              Видео само встанет на паузу при наведении. Нажимай на слово или выдели фразу и сохрани в свой словарь.
            </div>
          </div>
          <div className="step-card">
            <span className="step-badge">3</span>
            <div className="step-title">Повторяй в Telegram</div>
            <div className="step-desc">
              Привяжи бота @lyazgin_esl_bot в 1 клик или по QR — тренируй слова из своих фильмов каждый день.
            </div>
          </div>
        </div>

        <div className="hero-actions">
          <button
            type="button"
            className="btn primary"
            onClick={() => chrome.tabs.create({ url: YOUTUBE_DEMO_URL })}
          >
            Проверить прямо сейчас на YouTube →
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => chrome.tabs.create({ url: telegramUrl })}
          >
            Открыть тренажёр @lyazgin_esl_bot
          </button>
        </div>
      </section>

      {/* Telegram Sync & Restore */}
      <section className="options-card">
        <div className="card-heading">
          <div>
            <div className="card-title">Синхронизация словаря с Telegram</div>
            <div className="card-hint">
              Если ты уже пользовался расширением раньше — просто введи свой 6-значный код для восстановления слов.
            </div>
          </div>
        </div>

        {syncCode ? (
          <div className="sync-row">
            <div style={{ flex: 1, minWidth: 230, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="sync-code-box">
                <span className="sync-code-digits">{syncCode}</span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '6px 12px', fontSize: 12.5 }}
                  onClick={() => {
                    navigator.clipboard.writeText(syncCode);
                    flashNotice('Код скопирован');
                  }}
                >
                  Копировать
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => chrome.tabs.create({ url: telegramUrl })}
                >
                  Подключить Telegram в 1 клик
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={syncing}
                  onClick={() => handleCloudflareSync()}
                >
                  {syncing ? 'Синхронизация...' : 'Обновить сейчас'}
                </button>
              </div>
            </div>
            <QrCodeSvg value={telegramUrl} size={120} />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn primary"
                disabled={syncing}
                onClick={() => handleCloudflareSync('')}
              >
                {syncing ? 'Создаю код...' : 'Получить новый 6-значный код'}
              </button>
              <div style={{ display: 'flex', gap: 8, flex: 1, minWidth: 220 }}>
                <input
                  type="text"
                  className="glass-input"
                  style={{ flex: 1 }}
                  placeholder="Уже есть код? Введи 6 цифр"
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
            </div>
          </div>
        )}

        {syncMsg && (
          <div style={{ fontSize: 13, color: syncMsg.startsWith('Ошибка') ? 'var(--error)' : 'var(--success)' }}>
            {syncMsg}
          </div>
        )}
      </section>

      {/* Main Settings */}
      <section className="options-card">
        <div className="card-title">Основные настройки</div>

        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Язык перевода</span>
            <span className="settings-desc">На какой язык переводить слова и нижнюю строку субтитров</span>
          </div>
          <GlassSelect
            compact
            value={settings.targetLanguage}
            onChange={(val) => updateSettings({ targetLanguage: val })}
            options={[
              { value: 'ru', label: 'Русский' },
              { value: 'en', label: 'English' },
              { value: 'es', label: 'Español' },
              { value: 'de', label: 'Deutsch' },
              { value: 'fr', label: 'Français' },
            ]}
          />
        </div>

        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Провайдер перевода</span>
            <span className="settings-desc">По умолчанию используется бесплатный Google Translate без ключей</span>
          </div>
          <GlassSelect
            compact
            value={settings.translationProvider}
            onChange={(val) =>
              updateSettings({ translationProvider: val as ExtensionSettings['translationProvider'] })
            }
            options={[
              { value: 'google', label: 'Google (бесплатно)' },
              { value: 'libretranslate', label: 'LibreTranslate' },
              { value: 'deepl', label: 'DeepL (API ключ)' },
              { value: 'yandex', label: 'Яндекс (API ключ)' },
            ]}
          />
        </div>

        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Пауза при наведении на субтитры</span>
            <span className="settings-desc">Останавливать видео, пока курсор находится на плашке субтитров</span>
          </div>
          <input
            type="checkbox"
            className="toggle"
            checked={settings.ui.pauseOnHover ?? true}
            onChange={(e) => updateSettings({ ui: { ...settings.ui, pauseOnHover: e.target.checked } })}
          />
        </div>

        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Автопауза при клике на слово</span>
            <span className="settings-desc">Ставить видео на паузу, когда ты открываешь карточку перевода</span>
          </div>
          <input
            type="checkbox"
            className="toggle"
            checked={settings.ui.autoPause ?? true}
            onChange={(e) => updateSettings({ ui: { ...settings.ui, autoPause: e.target.checked } })}
          />
        </div>

        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">Скрывать родные субтитры плеера</span>
            <span className="settings-desc">Убирать встроенные титры сайта, чтобы они не двоились с нашими</span>
          </div>
          <input
            type="checkbox"
            className="toggle"
            checked={settings.ui.hideNativeSubtitles ?? true}
            onChange={(e) => updateSettings({ ui: { ...settings.ui, hideNativeSubtitles: e.target.checked } })}
          />
        </div>

        <div className="settings-row">
          <div className="settings-info">
            <span className="settings-name">OpenRouter API Key (для кнопки «✨ Сленг»)</span>
            <span className="settings-desc">Опционально: бесплатный ключ с openrouter.ai/keys для разбора идиом</span>
          </div>
          <input
            type="password"
            className="glass-input"
            style={{ width: 210 }}
            placeholder="sk-or-v1-..."
            value={settings.apiKeys?.openrouter || ''}
            onChange={(e) =>
              updateSettings({ apiKeys: { ...(settings.apiKeys || {}), openrouter: e.target.value } })
            }
          />
        </div>
      </section>

      {notice && <div className="saved-toast">✓ {notice}</div>}
    </div>
  );
}
