# English Subtitle Learner — PRD и Архитектура

> **Статус (18.12.2026):** ✅ `v1.0.0` отправлен в Chrome Web Store (`Unlisted` — `Pending review`, ID `cgnlhlmlggfpjikapocolamckchmpgba`). TMA `@lyazgin_esl_bot` и Worker/D1 в проде.
> - **Ссылки:** [[AGENTS]] · [[📋 Задачи]] · [[💰 Монетизация и Анализ рынка]] · [Repo](https://github.com/paltsemvnebo/english-subtitle-learner) · [Mini App](https://paltsemvnebo.github.io/english-subtitle-learner/) · [Privacy](https://paltsemvnebo.github.io/english-subtitle-learner/privacy.html) · [Worker](https://esl-sync-worker.paltsemvnebo.workers.dev) · `@lyazgin_esl_bot`

## 1. Проблема и Решение
- **Проблема:** на стримингах СНГ/веб-плеерах субтитры часто в закрытом/Shadow DOM, HLS `.m3u8`, JSON или кастомных плеерах (`Uppod`/`PlayerJS`); западные расширения (Language Reactor и др.) их не видят.
- **Решение (Zero-Cost Client-First):**
  - **Chrome Extension (MV3):** извлекает субтитры (`MAIN` + `ISOLATED`), показывает двойные титры `EN+RU`, переводит слова/фразы (Google Translate по умолч. + OpenRouter BYOK `✨ Сленг`), хранит словарь в `chrome.storage.local`.
  - **Telegram Mini App:** карточки (SM-2 с same-day guard, 4 режима), 5 сердец, XP/комбо/бейджи, цель дня, хранение в `Telegram.WebApp.CloudStorage` (чанки `3.5KB`) + `localStorage`.
  - **Sync Worker (Cloudflare + D1):** бесплатный 6-значный код синка (`/sync/create`, `/sync/:code`) и почасовой Cron напоминаний (`/reminders/subscribe`).

## 2. Архитектура (текущая реализация)
- **Extension (`packages/extension`):**
  - `main-bridge.ts` (`MAIN`, `document_start`, `all_frames: true`): перехват `fetch`/`XHR`/HLS `.m3u8`, YouTube `movie_player`/`ytInitialPlayerResponse`, Uppod.
  - `content/index.ts` (`ISOLATED`): парсинг (VTT/SRT/ASS/JSON), `TRANSLATE_BATCH`, hover-пауза, фразы, хоткеи (`←/→`, `R`, `D`, `Shift+↑↓`, `Esc`), `SHOW_TRANSLATION`.
  - `overlay/`: Shadow DOM (`<esl-subtitle-host>`, `<esl-controls-host>`, `<esl-overlay-host>`), `ResizeObserver` `0.68x–1.0x`, перетаскиваемый `E`, спойлер-блюр, `opacity: 0` скрытие родных титров.
  - `background/index.ts`: Google/LibreTranslate/DeepL/Yandex, `chrome.alarms` 5-мин батч-синк D1/Gist, OpenRouter AI, контекстное меню.
  - `popup/` & `options/`: iOS Glass UI, `<GlassSelect>`, живой дашборд видео, авто-код TG + SVG QR.
- **Mini App (`packages/miniapp`):** React + Vite → GitHub Pages (`deploy-miniapp.yml`).
- **Worker (`packages/sync-worker`):** Cloudflare Worker + D1 (`sync_buckets`, `reminders`).

## 3. Технические решения
- **Shadow DOM / закрытый DOM:** `world: "MAIN"` + обход `shadowRoot` (`findVideoElement()` fallback).
- **Форматы и фильтрация:** VTT/SRT/ASS/JSON → `SubtitleCue[]`; отсев превью-спрайтов (`#xywh=`), массовых плейлистов (`>4` URL) и не-RU кириллицы (`[іїєґІЇЄҐ]`, `[ўЎ]`, `[әғқңөұүһ]`).
- **MV3 Service Worker:** персистентный флаг `esl_dictionary_dirty` + `chrome.alarms` вместо `setInterval`.

## 4. Эволюция версий
- **v0.1–v0.2:** MV3 bridge, локальный словарь, Mini App + Gist sync.
- **v1.0.0 (`d29b08d`, текущая):** Shadow DOM, двойные титры, фразы, hover-зона, спойлер-блюр, хоткеи, YouTube авто-активация, `TRANSLATE_BATCH`, OpenRouter BYOK, D1 6-значный синк + QR + Cron-напоминания, геймифицированный Mini App.
- **Дальше (по [[📋 Задачи]]):** Этап 1 (блокеры РФ/веб-тренажёр/лимит Free + предзаказ `1 490 ₽`) → Этап 2 (CWS апрув, 5-юзер бета, KPI Оли, Edge) → Этап 3 (30-дн. валидация, B2B-пивот репетиторов `990 ₽/мес`, Kill Gate) → Этап 4 (заморожен до Kill Gate).

## 5. Идеи на будущее (Этап 4 / v1.1+)
- Pro ИИ-тьютор (`DeepSeek V4.1-Flash`), квотированный `Groq Whisper` ASR (`$0.04/ч`), Anki `.tsv`, `Shadowing`, `A1–A2` фильтр, перевод на обычных сайтах, `.srt/.vtt` дроп, `EN-EN` толкования + алфавитная сортировка, ТВ-пульт по QR.
