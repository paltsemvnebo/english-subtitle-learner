# AGENTS.md — English Subtitle Learner

Product: $0 Chrome MV3 Extension + Telegram Mini App (`@lyazgin_esl_bot`) + Cloudflare Worker/D1 for YouTube & HTML5/HLS learning. User & UI copy: Russian (except CWS/`privacy.html`). No free JSON export (keeps users in Telegram).

## 1. Карта проекта
*Обновлять при добавлении/переносе ключевых модулей.*
- `AGENTS.md`: карта, правила экономии токенов, инварианты, прод-URL.
- `package.json`, `pnpm-workspace.yaml`, `turbo.json`: pnpm+turbo конфиг.
- `.github/workflows/deploy-miniapp.yml`: автодеплой `packages/miniapp` на GitHub Pages (`main`).
- `packages/extension/`:
  - `manifest.ts`: MV3 манифест (`MAIN`+`ISOLATED`, `all_frames: true`, `alarms`).
  - `scripts/zip.mjs`, `english-subtitle-learner-v1.0.0.zip`, `cws-screenshots/01-subtitles-1280x800.jpg`: сборка/скрины CWS.
  - `src/background/index.ts`: SW — Google Translate, `chrome.alarms` 5-мин батч-синк D1/Gist, OpenRouter `✨ Сленг`, контекстное меню.
  - `src/content/main-bridge.ts`: `MAIN` (`document_start`) — fetch/XHR/HLS `.m3u8`, YouTube `movie_player`/`ytInitialPlayerResponse`, Uppod.
  - `src/content/index.ts`: `ISOLATED` — треки, EN+RU синхронизация, `TRANSLATE_BATCH`, фразы, хоткеи, `SHOW_TRANSLATION`.
  - `src/content/parsers/index.ts`: VTT/SRT/ASS/JSON (`json3`/`srv3`), фильтр `isNonDialogueTrack()`.
  - `src/content/detectors/`: `base.ts`, `index.ts`, `youtube.ts`, `kinopoisk.ts`, `hdrezka.ts`, `lordserials.ts`, `kinogo.ts`, `seasonvar.ts`, `generic.ts`.
  - `src/content/overlay/`: `shadow-host.ts` (`<esl-*-host>`), `subtitle-bar.ts`, `overlay.ts`, `styles.css`, `index.ts`.
  - `src/popup/`: `App.tsx` (iOS Glass, 3 таба, тумблер ВКЛ/ВЫКЛ, превью, авто-код TG+QR), `components/GlassSelect.tsx`, `QrCodeSvg.tsx`.
  - `src/options/App.tsx`: Welcome/настройки (без пиратских доменов).
  - `src/shared/`: `types/index.ts`, `translation/providers.ts` (Google/LibreTranslate/DeepL/Yandex), `sync/cloudflare.ts`, `sync/gist.ts`.
- `packages/miniapp/`:
  - `index.html`, `public/privacy.html`: веб-вход и Privacy Policy.
  - `src/main.tsx`, `src/App.tsx`: `tg.ready/expand/disableVerticalSwipes/requestFullscreen`; 4 таба (Учить/Словарь/Статистика/Настройки).
  - `src/components/GlassSelect.tsx`, `src/types.ts`, `src/utils/tg.ts`, `speech.ts`.
  - `src/srs/`: `sm2.ts` (темпы + same-day guard), `exercises.ts` (4 режима), `gamification.ts` (XP/комбо/5 сердец/бейджи).
  - `src/storage/cloud.ts`, `src/sync/cloudflare.ts`, `gist.ts`: `CloudStorage` чанки `3.5KB` + `localStorage`, D1/reminders.
- `packages/sync-worker/`: `src/index.ts` (`/sync/create`, `/sync/:code`, `/reminders/subscribe`, `scheduled()` cron), `schema.sql`, `wrangler.toml`, `setup.mjs`.
- Obsidian docs: `📋 PRD и Архитектура.md`, `📋 Задачи.md` (1-в-1 с `../../TaskNotes/Tasks/`), `💰 Монетизация и Анализ рынка.md`, `📅 Итоги дня — 16.12.2026.md`, `📅 Итоги дня — 18.12.2026.md`, `📊 Маркетинг и Конкуренты/` (InterSub, Рынок 2026, DeepResearch ChatGPT 55 / Gemini 39 / Claude 30, ASO/PR, WOW-демо).

## 2. Регламент экономии токенов (каждый чат)
- **Caveman режимы:**
  - `Full` (`/caveman`, активен по умолч.): без вступлений, пересказов и воды; только суть, статусы, команды, пути, чистый код.
  - `Lite` (обычный подробный текст): ТОЛЬКО по явному запросу подробного объяснения или `stop caveman` / `normal mode` (и для кода/коммитов/доков).
  - `Ultra` (`/ultracave` / `/caveman ultra`): максимум сжатия фрагментами при низких лимитах.
- **Точечное чтение (`@`):** не читать репо вслепую; опираться на Карту и `@`-файлы. Задача без `@` и файл неочевиден -> уточнить файл у пользователя до чтения.
- **`/plan` до крупного кода:** перед рефакторингом, архитектурой или правкой >2 файлов дать краткий пошаговый план и ждать подтверждения.
- **Батчинг:** список мелких правок делать за 1 проход; при поштучных правках напоминать объединять их в один список.
- **Гигиена контекста:**
  - Задача закрыта -> финал ответа: `Задача закрыта → открой New Conversation` (без снежного кома истории).
  - Длинная незавершённая задача разрослась -> напомнить `/compact`.
  - Быстрый побочный вопрос -> ответить кратко + напомнить выносить такие вопросы в `/btw`.
- **Модели, Effort, Квоты Antigravity:**
  - Рутина (вёрстка, копирайт, мелкий баг) -> напомнить лёгкую модель или `Effort: Medium` (не жечь `High`).
  - `Effort: High` / оркестратор / флагман -> только сложная архитектура и запутанные баги.
  - Квоты: главный ресурс — `Weekly Limit` (часовой откатывается быстро); пул Gemini на нуле -> напомнить, что пул Claude/GPT считается отдельно и доступен для переключения.

## 3. Прод, Сборка, Команды
- GitHub: `https://github.com/paltsemvnebo/english-subtitle-learner` (`main`)
- Mini App: `https://paltsemvnebo.github.io/english-subtitle-learner/` (`@lyazgin_esl_bot`, `?v=7`, Main Mini App active)
- Privacy: `https://paltsemvnebo.github.io/english-subtitle-learner/privacy.html`
- Worker/D1: `https://esl-sync-worker.paltsemvnebo.workers.dev` (`esl-sync-db`, `1add9ac0-a7e8-4a8c-9c57-28aae4a8b581`)
- CWS: `https://chromewebstore.google.com/detail/cgnlhlmlggfpjikapocolamckchmpgba` (ID `cgnlhlmlggfpjikapocolamckchmpgba`, `18.12.2026`, `Unlisted` — `Pending review`; zip `packages/extension/english-subtitle-learner-v1.0.0.zip`, shot `cws-screenshots/01-subtitles-1280x800.jpg`)

```bash
export PATH="/Users/lyazgin/.local/node-v22.21.0-darwin-x64/bin:$PATH"
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter extension exec tsc --noEmit
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter miniapp exec tsc --noEmit
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter sync-worker typecheck
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter extension build
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter miniapp build
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter extension run zip
```

## 4. Инварианты (не ломать)
1. **MV3 2-world:** `main-bridge.ts` in `MAIN` (`document_start`, `all_frames: true`); `content/index.ts` in `ISOLATED` (`chrome.*`). Never merge.
2. **Track filters:** `scanInlineScriptsForSubtitles()` skips scripts with `> 4` sub URLs. `isNonDialogueTrack()` & `addOrMergeTrack()` reject `metadata`/`chapters` and sprite URLs (`...jpg#xywh=`). `main-bridge.ts` parses `[Label]url`; `setupVideoTracking()` hooks `video.textTracks` + `addtrack`.
3. **Shadow DOM UI:** `<esl-*-host>` (`styles.css?inline`). Never add `!important` to `:host { all: initial; }`. Keep contractions (`I'm`, `don't`) single `.esl-subtitle-word`. Snap selection via `(barShadow as any).getSelection?.() || window.getSelection()`. Arrows `‹/›` outside bar (`::before` + `100ms`), `ResizeObserver` `0.68x–1.0x`, draggable `E` (`controlsOffset`, `drawer-right` flip). Hide native captions with `opacity: 0` (not `display: none`). Filter `[іїєґІЇЄҐ]`, `[ўЎ]`, `[әғқңөұүһ]` from RU tracks.
4. **Popup / Mini App:** `<GlassSelect>` everywhere (`.glass-select.open` `z-index: 95`). `.swipe-card` `touch-action: none` + `disableVerticalSwipes()` + `requestFullscreen()`. No "SRS" copy in RU UI; keep same-day guard in `reviewWord()`; bump `?v=N` via `setChatMenuButton` on cache; no TTS buttons.
5. **Sync quota (MV3):** `background/index.ts` persists `esl_dictionary_dirty` in memory + `chrome.storage.local`; syncs D1 via `chrome.alarms` (`5` min, never `setInterval`) or immediate `SYNC_NOW`.
6. **Hover zone & async guard:** `ui.trigger === 'hover'` shares `isHoveringBar || isHoveringOverlay` (`140–200ms`); leaving resumes `activeVideo.play()` only if paused by hover/overlay. Guard async lookups with `activeLookupSeq`.
7. **Dynamic `<video>` & hint:** `findVideoElement()` falls back across `document` + open `shadowRoot`s; listen capture `play`/`loadedmetadata`. Keep amber dot + plain RU hint (never `"включите CC"`).
8. **Backlog & RF compliance:** strict 1-to-1 parity `📋 Задачи.md` ↔ `../../TaskNotes/Tasks/` (`high` = Stages 1–3, `low` = Stage 4). Never build Stage 4 before Stage 1 + 30d Kill Gate. No VPN CPA; СБП/Mir on site only (Stars only in TG); `erid` on VK/Дзен/Rutube/MAX; zero pirate mentions in CWS UI/listings/payments.
9. **«Подведи итог в Obsidian»:** save `📅 Итоги дня — DD.MM.YYYY.md`, close finished tasks in `📋 Задачи.md` + `../../TaskNotes/Tasks/` (`completedDate`, 1-to-1 parity check), update `AGENTS.md` (`< 24,000` bytes), commit + push `origin/main`.

## 5. Статус (18.12.2026)
- **Готово:** Extension v1.0.0 (`d29b08d`, CWS `Unlisted` — `Pending review`), TMA `@lyazgin_esl_bot` (GitHub Pages), Worker+D1 Cron, Olya WOW-demo done (5 beta testers agreed), 3 DeepResearch (ChatGPT `55`, Gemini `39`, Claude `30`).
- **Далее (`📋 Задачи.md` Stages 1–3):** CWS approval -> 5-user beta -> RF check Cloudflare (`16KB`) & TG without VPN + standalone Web Trainer -> RF legal/СБП on site -> Free cap (`10` words/day) + Early Access (`1 490 ₽/yr`) -> Olya KPI contract + Edge Add-ons + B2B tutor interviews (`990 ₽/mo`) + Day-30 Kill Gate.
