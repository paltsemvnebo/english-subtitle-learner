# AGENTS.md — English Subtitle Learner (Handoff & Architecture Guide)

> **Purpose:** This file gives any AI coding agent immediate, complete context on the project architecture, live infrastructure, invariants, build commands, and backlog so work can continue seamlessly across any IDE/agent.

---

## 1. Project Mission & Non-Negotiable Principles

- **Product:** Chrome Extension (MV3) + Telegram Mini App (`@lyazgin_esl_bot`) + Zero-Cost Sync Worker for learning English while watching YouTube and HTML5/HLS streaming sites (including `iframe`-embedded players).
- **Zero-Cost ($0/month):** No paid backend servers, no author-paid LLM/translation APIs. Everything runs client-side or on free-tier serverless infrastructure.
- **Closed-Loop Retention:** Users collect words in Chrome and review them inside **`@lyazgin_esl_bot`**. Public JSON export/import is intentionally **removed** from the free UI so users stay inside the Telegram ecosystem (export may return later as a paid/Pro feature).
- **Language:** User communicates in **Russian**. Keep all UI copy in Russian (except Chrome Web Store `manifest.json` / `privacy.html` English metadata where required).

---

## 2. Live Production Endpoints & Artifacts

| Component | URL / Location | Notes |
|-----------|----------------|-------|
| **GitHub Repo** | `https://github.com/paltsemvnebo/english-subtitle-learner` | Branch `main`; auto-deploys `packages/miniapp` to GitHub Pages |
| **Telegram Mini App** | `https://paltsemvnebo.github.io/english-subtitle-learner/` | Bot `@lyazgin_esl_bot` (`setChatMenuButton` currently points to `?v=7`) |
| **Privacy Policy** | `https://paltsemvnebo.github.io/english-subtitle-learner/privacy.html` | Hosted from `packages/miniapp/public/privacy.html` |
| **Sync Worker (D1)** | `https://esl-sync-worker.paltsemvnebo.workers.dev` | Cloudflare Worker + D1 (`esl-sync-db`, id `1add9ac0-a7e8-4a8c-9c57-28aae4a8b581`) |
| **Chrome Web Store** | `https://chromewebstore.google.com/detail/cgnlhlmlggfpjikapocolamckchmpgba` | ID `cgnlhlmlggfpjikapocolamckchmpgba`, submitted `18.12.2026` as `Unlisted` (`Pending review`) |
| **CWS Release Zip** | `packages/extension/english-subtitle-learner-v1.0.0.zip` | Built (`d29b08d`) + `cws-screenshots/01-subtitles-1280x800.jpg` |
| **Obsidian Docs** | Root `📋 PRD и Архитектура.md`, `📋 Задачи.md`, `💰 Монетизация и Анализ рынка.md`, `📅 Итоги дня — 16.12.2026.md`, `📅 Итоги дня — 18.12.2026.md` + `📊 Маркетинг и Конкуренты/` (`🏆 Конкурентный анализ InterSub...md`, `🌍 Конкурентный ландшафт РФ и СНГ (2026).md`, `⚖️ DeepResearch от ChatGPT — Анализ перспектив и Go-No-Go.md`, `🧭 DeepResearch от Gemini — Feasibility Study (39 из 100).md`, `📉 DeepResearch от Claude — Жёсткий аудит (30 из 100).md`, `📣 Плейбук запуска — ASO, PR и Отстройка.md`, `🎬 Сценарий WOW-демо для сопартнёра.md`) | Tasks also synced to `../../TaskNotes/Tasks/` (`#task`, `[[🇬🇧 English Subtitle Extension]]`) |

---

## 3. Monorepo Structure

```
.
├── .github/workflows/deploy-miniapp.yml   # Builds & deploys packages/miniapp to GitHub Pages
├── package.json                           # pnpm workspaces + turbo scripts
├── packages/
│   ├── extension/                         # Chrome Extension (MV3 + Vite + CRXJS + React + Vanilla TS overlay)
│   │   ├── scripts/zip.mjs                # Packs dist/ -> english-subtitle-learner-v1.0.0.zip
│   │   └── src/
│   │       ├── manifest.ts                # MV3 manifest (MAIN + ISOLATED content scripts, all_frames: true)
│   │       ├── background/index.ts        # Service worker: Google Translate default, 5-min batched D1/Gist sync
│   │       ├── content/
│   │       │   ├── main-bridge.ts         # MAIN world: fetch/XHR/HLS .m3u8 + ytInitialPlayerResponse/uppod hooks
│   │       │   ├── index.ts               # ISOLATED world: tracks, dual cue sync, phrase lookup, arrow nav, hide native captions
│   │       │   ├── detectors/             # YouTube, HDRezka, LordSerials, KinoGo, Seasonvar, Kinopoisk, Generic
│   │       │   ├── parsers/index.ts       # WebVTT, SRT, ASS, JSON (incl. YouTube json3 & srv3 XML)
│   │       │   └── overlay/
│   │       │       ├── shadow-host.ts     # Custom-tag Shadow DOM isolator (<esl-*-host> + inline styles.css)
│   │       │       ├── subtitle-bar.ts    # Shadow DOM dual EN+RU bar, floating ‹/› arrows, draggable 'E' menu, ResizeObserver auto-scale
│   │       │       ├── overlay.ts         # Shadow DOM word/phrase tooltip + OpenRouter '✨ Сленг' + edge clamping
│   │       │       └── styles.css         # Overlay & subtitle bar styles (baked via ?inline)
│   │       ├── popup/
│   │       │   ├── App.tsx            # iOS Glass 3 tabs + live site dashboard + onboarding + live preview + QR/1-click TG + OpenRouter
│   │       │   └── components/        # GlassSelect.tsx (dark glass dropdown) + QrCodeSvg.tsx (offline QR)
│   │       ├── options/App.tsx            # Minimal settings fallback page
│   │       └── shared/
│   │           ├── types/index.ts         # Core types & message union
│   │           ├── translation/           # Google (default, free), LibreTranslate, DeepL, Yandex
│   │           └── sync/                  # cloudflare.ts (default 6-digit sync) & gist.ts (advanced)
│   ├── miniapp/                           # Telegram Mini App (React + Vite)
│   │   ├── public/privacy.html            # Public Privacy Policy for Chrome Web Store
│   │   └── src/
│   │       ├── main.tsx                   # tg.ready(), expand(), disableVerticalSwipes(), requestFullscreen()
│   │       ├── App.tsx                    # 4 tabs: Учить (swipe stack), Словарь, Статистика, Настройки (reminders + sync)
│   │       ├── components/GlassSelect.tsx # Custom dark glass dropdown (.open lifts z-index: 95)
│   │       ├── srs/
│   │       │   ├── sm2.ts                 # Pace presets (fast/standard/long), same-day SRS guard, decomposed daily plan
│   │       │   ├── exercises.ts           # 4 study modes: mix, cards, quiz (4 options), cloze (movie quote)
│   │       │   └── gamification.ts        # XP, levels, combo multiplier, 5 hearts, 6 badges, +50 XP daily goal bonus
│   │       ├── storage/cloud.ts           # Telegram.WebApp.CloudStorage (3.5KB chunking) + stats + study prefs + reminders
│   │       ├── sync/                      # cloudflare.ts (6-digit + /reminders/subscribe) & gist.ts
│   │       └── utils/tg.ts                # HapticFeedback, Telegram user ID, startapp/tgWebAppStartParam reader
│   └── sync-worker/                       # Cloudflare Worker + D1 SQLite (100k writes/day, 5M reads/day free)
│       ├── schema.sql                     # Tables: sync_buckets, reminders
│       ├── wrangler.toml                  # D1 binding + hourly cron trigger ("0 * * * *")
│       ├── setup.mjs                      # Automated D1 + deploy helper
│       └── src/index.ts                   # /sync/create, /sync/:code, /reminders/subscribe, scheduled() cron
```

---

## 4. Toolchain & Build Commands

On this Mac, `node` and `corepack` are located at `/Users/lyazgin/.local/node-v22.21.0-darwin-x64/bin`.

```bash
export PATH="/Users/lyazgin/.local/node-v22.21.0-darwin-x64/bin:$PATH"

# Typecheck all packages
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter extension exec tsc --noEmit
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter miniapp exec tsc --noEmit
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter sync-worker typecheck

# Build & package CWS zip
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter extension build
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter miniapp build
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm --filter extension run zip
```

---

## 5. Critical Invariants & Gotchas (Do Not Break)

1. **Two-World MV3 Content Scripts:**
   - `main-bridge.ts` runs in `world: "MAIN"` (`document_start`, `all_frames: true`) to intercept `fetch`/`XHR`/HLS `.m3u8` and read `movie_player.getPlayerResponse()` / `uppod`.
   - `content/index.ts` runs in `ISOLATED` world (`document_idle`, `all_frames: true`) because only `ISOLATED` has access to `chrome.runtime` and `chrome.storage`.
   - Never merge them back into `MAIN` world.
2. **Bulk Script & Thumbnail Sprite VTT Filters:**
   - Sites like LordSerials embed 80–115 episode subtitle URLs in inline `<script>` tags. `scanInlineScriptsForSubtitles()` intentionally skips any script with `> 4` subtitle URLs and waits for the active episode's network request.
   - HTML5 players (HDRezka/Voidboost, PlayerJS, etc.) load seek-bar preview thumbnail `.vtt` files whose cues are image URLs / sprite coordinates (`...jpg#xywh=0,0,160,90`). `isNonDialogueTrack()` in `parsers/index.ts` and `addOrMergeTrack()` in `content/index.ts` **must** always reject `metadata`/`chapters` and image/URL cues so preview sprites never masquerade as English subtitles.
   - `main-bridge.ts` extracts `[Label]url` configs from dynamic JSON/JS player responses and `setupVideoTracking()` subscribes to `video.textTracks` (`addtrack`) universally across domains (plus `/rezka/i` mirror matching in `hdrezka.ts`).
3. **Shadow DOM UI Isolation & Subtitles UX (Never Break):**
   - All in-player UI (`esl-subtitle-host`, `esl-controls-host`, `esl-overlay-host`) renders inside **custom-tag open Shadow DOM** (`createShadowWidget` in `shadow-host.ts`) with `styles.css?inline`. Never put `!important` on `:host { all: initial; }` — inner shadow `:host !important` overrides outer inline `host.style.setProperty(..., 'important')` (`position`, `bottom`, `right`, `z-index`) and collapses widgets to static flow.
   - Keep apostrophes inside English contractions (`I'm`, `don't`, `it's`) as single `.esl-subtitle-word` spans.
   - Dragging across words in `SubtitleBar` snaps selection via `(barShadow as any).getSelection?.() || window.getSelection()` to full `.esl-subtitle-word` boundaries.
   - Prev/Next arrows (`‹` / `›`) float **outside** `#esl-subtitle-bar`, with a `::before` hover bridge + `100ms` leave debounce; `ResizeObserver` scales bar & arrows (`0.68x`–`1.0x`) for small vs fullscreen players.
   - The `E` launcher circle itself is draggable within player bounds (`controlsOffset`), auto-flips drawer direction (`drawer-right`) on the left side, and resets on double-click; subtitle drag-to-move mode (`✥`) stays inside the `E` drawer.
   - Native captions (`.ytp-caption-window-container`, `.vjs-text-track-display`, etc.) are hidden via `opacity: 0` (not `display: none`) so DOM caption observers still read live text.
   - `detectTrackLanguage()` & `getRussianCueAt()` explicitly filter out Ukrainian/Belarusian/Kazakh cyrillic (`[іїєґІЇЄҐ]`, `[ўЎ]`, `[әғқңөұүһ]`) so mislabeled non-Russian player tracks fall back cleanly to Google Translate.
4. **Popup & Telegram Mini App WebView:**
   - Use `<GlassSelect>` instead of native `<select>` everywhere; `.glass-select.open` must lift `z-index: 95` while closed `.glass-select` stays at `z-index: 2` so menus open above sibling controls.
   - Keep `touch-action: none` on `.swipe-card` + `disableVerticalSwipes()` + `requestFullscreen()` so swiping cards never collapses the Mini App.
   - Mini App learning rules: never show technical jargon like "SRS" in user-facing Russian copy; keep the **same-day SRS advance guard** in `reviewWord()` so round-robin daily-goal drill rounds don't over-advance intervals in a single day.
   - Telegram WebView caches Mini App HTML aggressively: after updating `packages/miniapp`, bump `?v=N` via Bot API `setChatMenuButton` if immediate cache refresh is needed.
   - **No TTS speaker buttons:** removed intentionally because free TTS endpoints either required Referer workarounds or spelled short words letter-by-letter.
5. **Sync Quota Protection (MV3 Safe):**
   - `background/index.ts` marks `esl_dictionary_dirty` both in memory and `chrome.storage.local` on `saveWord`/`deleteWord`/`importDictionary`, and schedules a `chrome.alarms` wakeup (`5` minutes, permission `alarms`, never `setInterval`) so D1 sync survives MV3 service worker sleep while syncing at most once every **5 minutes** (or immediately on `SYNC_NOW`).
6. **Unified Hover Zone & Async Lookup Guard (`overlay.ts` + `content/index.ts`):**
   - In `ui.trigger === 'hover'`, `SubtitleBar` and `TranslationOverlay` share a unified hover state (`isHoveringBar || isHoveringOverlay` with ~140–200ms bridge delays). Leaving both automatically hides hover-opened tooltips and resumes `activeVideo.play()` (only if paused by hover/overlay, never overriding manual user pauses).
   - Guard all async `TRANSLATE_WORD` / `EXPLAIN_WITH_AI` renders with `activeLookupSeq` so closed tooltips never pop back up late.
7. **Universal Dynamic `<video>` Attachment & No-Subtitles UX (`detectors/base.ts` + `subtitle-bar.ts`):**
   - `BaseSiteAdapter.findVideoElement()` must fall back to the largest visible `<video>` across `document` and open `shadowRoot`s when site selectors fail (e.g., Seasonvar), and `content/index.ts` must listen to `play`/`loadedmetadata` capture events so dynamically injected players attach `E`.
   - Never show cryptic `"включите CC"` — keep the amber status dot + plain Russian hint to enable subtitles or pick `"Оригинал / с субтитрами"`.
8. **Stage-Gated Backlog & RF Compliance Invariants:**
   - Maintain strict 1-to-1 parity between `📋 Задачи.md` and `../../TaskNotes/Tasks/` (`#task`, `[[🇬🇧 English Subtitle Extension]]`, `high` = Stages 1–3, `low` = frozen Stage 4).
   - **Never build Stage 4 features** before Stage 1 blockers and the 30-day Kill Gate pass.
   - **Compliance:** No VPN CPA/affiliate links; СБП/Mir only on external website (Stars only inside Telegram); `erid` on VK/Дзен/Rutube/MAX ads; zero pirate-mirror mentions in Chrome Web Store listings or payment flows.
9. **"Подведи итог в Obsidian" Workflow Convention:**
   - Whenever the user says `"подведи итог в Obsidian"` (wrap up in Obsidian), save a full `📅 Итоги дня — DD.MM.YYYY.md` note (commits, deployed URLs/IDs, decisions, backlog ideas), close finished tasks in both `📋 Задачи.md` and `../../TaskNotes/Tasks/` with `completedDate` + strict 1-to-1 parity check, update `AGENTS.md` (keeping it `< 24,000` bytes) with any new stable facts/IDs/invariants, and commit + push to `origin/main`.

---

## 6. Current Status & Backlog

### Completed (v1.0.x Ready for Beta & Reels)
- **Chrome Extension (`english-subtitle-learner-v1.0.0.zip`):**
  - Full **Shadow DOM CSS isolation** (`<esl-subtitle-host>`, `<esl-controls-host>`, `<esl-overlay-host>`) + `ResizeObserver` responsive scaling across mini-players and fullscreen (tested on YouTube, LordSerials, LordFilm, Rezka mirror `rezka-ua.tv`).
  - Dual subtitles (`EN+RU` / `EN` / `RU`), hover-pause, click or hover word translation (`ui.trigger`), spoiler blur mode (`blurTranslation` / `👁`), phrase drag-selection, hotkeys (`←`/`→` paused cue nav, `R` replay cue, `D` toggle subtitles, `Shift+↑↓` vertical offset), YouTube auto-caption activation via `movie_player`, lookahead batch pre-translation (`TRANSLATE_BATCH`), draggable collapsible `E` corner menu (`controlsOffset`), global `enabled` power switch (hides floating `E` & shows `OFF` badge), clean media title extraction, Ukrainian/Cyrillic track disambiguation.
  - **iOS Glass Popup redesign:** `<GlassSelect>`, live tab dashboard, first-run onboarding checklist + YouTube demo button, live subtitle preview, **1-click Telegram deep-link (`?startapp=CODE`) + offline SVG QR code**.
  - **OpenRouter BYOK Smart Translation (`✨ Сленг`):** user-provided free API key for contextual slang/idiom explanations in both video tooltip and Popup translator (while keeping Google Translate free & instant by default).
- **Telegram Mini App (`@lyazgin_esl_bot` on GitHub Pages):**
  - `iOS Glass` 4-tab UI, `startapp` / `tgWebAppStartParam` auto-connect, customizable study rules (3 pace presets, daily goal `10/15/25/40/custom/unlimited`, mastery threshold `3-7`, reverse cards), decomposed Daily Goal with round-robin drill refill + same-day SRS guard, 4 exercise modes (`Микс`, `Карточки`, `Тест`, `Цитата`), session error re-queue, 5 hearts with heal mode, XP/Levels/Combo/6 Badges, `+50 XP` daily bonus, Free Practice, 7-day activity chart, series/status filters, and daily reminder settings.
- **Cloudflare Worker + D1 (`esl-sync-worker.paltsemvnebo.workers.dev`):** deployed with `sync_buckets` + `reminders` tables, `BOT_TOKEN` secret, hourly cron reminders, and `@BotFather` Main Mini App active (`t.me/lyazgin_esl_bot?startapp=...`).

### Stage-Gated Roadmap (See `📋 Задачи.md` for 1-to-1 TaskNotes Links)
1. **Stage 1 — Pre-Release Blockers (P0):**
   - Verify Cloudflare Worker (`16KB` throttling) & Telegram from RF without VPN; expose Web Trainer independently of Telegram; plan RF DB migration (152-ФЗ).
   - Compliance cleanup: remove VPN CPA ideas, keep СБП/Mir strictly on website (Stars only inside Telegram), apply `erid` on VK/Дзен/Rutube/MAX, keep CWS listing free of pirate mirror mentions.
   - Add Free trainer cap (`10` new words/day; screen translation unlimited) + Early Access pre-order screen (`1 490 ₽/yr` refundable) before launch.
2. **Stage 2 — Partner Alignment & Store Launch (P1):**
   - ✅ Olya's WOW-demo done (5 beta testers agreed; EN-EN & alphabetical sort added to Stage 4) & CWS submitted (`cgnlhlmlggfpjikapocolamckchmpgba`, `Unlisted` — `Pending review`).
   - Next: sign trial/KPI terms with Olya (30d trial -> 24m vesting / 6m cliff), publish to Microsoft Edge Add-ons; add Кинопоиск (`hd.kinopoisk.ru`) + VK Video / Rutube detectors as convenience wedges.
3. **Stage 3 — 30-Day Validation Sprint & Kill Gate (P1):**
   - Run 4-week validation (10 interviews, 30 tutor DMs, 10 VK Clips / Shorts, Habr/VC/Pikabu/DTF), test B2B Tutor Cabinet (`~990 ₽/mo` — 3 prepays before coding), and enforce Kill Criteria on Day 30 (`>= 150` installs, `>= 5` prepays, `D7 >= 12–25%`, `>= 3` partners).
4. **Stage 4 — Frozen Backlog (Build ONLY after passing Kill Gate):**
   - Pro AI Tutor (`DeepSeek / GPT-mini` + СБП on site / Stars), RevShare Ambassador Dashboard (`40%` 12m or `30% LTV`), Anki `.tsv` export, Shadowing (`S`), A1–A2 filter, web-page translation, subtitles-only-on-pause, `.srt/.vtt` drag-and-drop, Coursera/Udemy, local MP4/MKV player, lemmatization + IPA + FSRS, Whisper ASR, mobile QR remote.
