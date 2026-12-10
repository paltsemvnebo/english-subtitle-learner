/** Options Page App Component */

import { useEffect, useState } from 'react';
import type { ExtensionSettings } from '../shared/types';

export function OptionsApp() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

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

  const updateSettings = (patch: Partial<ExtensionSettings>) => {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    chrome.runtime.sendMessage(
      { type: 'SETTINGS_CHANGED', payload: patch, requestId: Date.now().toString(), timestamp: Date.now() },
      () => {
        setSavedNotice(true);
        setTimeout(() => setSavedNotice(false), 1500);
      }
    );
  };

  if (!settings) {
    return (
      <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif', color: '#f1f5f9', background: '#0f172a', minHeight: '100vh' }}>
        Loading settings...
      </div>
    );
  }

  return (
    <div style={{ padding: 24, maxWidth: 640, margin: '0 auto', fontFamily: 'system-ui, sans-serif', color: '#f1f5f9', background: '#0f172a', minHeight: '100vh' }}>
      <h1 style={{ fontSize: 22, marginBottom: 8 }}>English Subtitle Learner — Settings</h1>
      <p style={{ color: '#94a3b8', marginBottom: 24 }}>
        All data and translations run locally on your device. You can also manage settings from the extension popup.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span>Translation Provider</span>
          <select
            value={settings.translationProvider}
            onChange={(e) => updateSettings({ translationProvider: e.target.value as ExtensionSettings['translationProvider'] })}
            style={{ padding: 8, borderRadius: 6, background: '#1e293b', color: '#f1f5f9', border: '1px solid #334155' }}
          >
            <option value="google">Google Translate (Free, no key)</option>
            <option value="libretranslate">LibreTranslate</option>
            <option value="deepl">DeepL API</option>
            <option value="yandex">Yandex Translate</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span>Target Language</span>
          <select
            value={settings.targetLanguage}
            onChange={(e) => updateSettings({ targetLanguage: e.target.value })}
            style={{ padding: 8, borderRadius: 6, background: '#1e293b', color: '#f1f5f9', border: '1px solid #334155' }}
          >
            <option value="ru">Russian (ru)</option>
            <option value="uk">Ukrainian (uk)</option>
            <option value="es">Spanish (es)</option>
            <option value="de">German (de)</option>
            <option value="fr">French (fr)</option>
          </select>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="checkbox"
            checked={settings.ui.autoPause ?? true}
            onChange={(e) => updateSettings({ ui: { ...settings.ui, autoPause: e.target.checked } })}
          />
          <span>Auto-pause video when clicking a subtitle word</span>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="checkbox"
            checked={settings.ui.pauseOnHover ?? true}
            onChange={(e) => updateSettings({ ui: { ...settings.ui, pauseOnHover: e.target.checked } })}
          />
          <span>Pause video when hovering over subtitles</span>
        </label>

        {savedNotice && <div style={{ color: '#22c55e', fontSize: 13 }}>Settings saved</div>}
      </div>
    </div>
  );
}
