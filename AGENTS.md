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
| **CWS Release Zip** | `packages/extension/english-subtitle-learner-v1.0.0.zip` | Built from `packages/extension/dist` via `pnpm --filter extension run zip` |
| **Obsidian Docs** | Root `📋 PRD и Архитектура.md`, `📋 Задачи.md`, `💰 Монетизация и Анализ рынка.md` | Tasks also synced to `../../TaskNotes/Tasks/` (`#task`, `[[🇬🇧 English Subtitle Extension]]`) |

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
│   │       │       ├── subtitle-bar.ts    # Dual EN+RU bar, floating ‹/› arrows, collapsible 'E' menu, move-mode
│   │       │       ├── overlay.ts         # Word/phrase translation tooltip + SubtitleHighlighter
│   │       │       └── styles.css         # Overlay & subtitle bar styles
│   │       ├── popup/App.tsx              # 3 tabs (Словарь, Перевод, Настройки) + 6-digit sync card + collapsed Advanced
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
│   │       ├── components/GlassSelect.tsx # Custom dark glass dropdown (replaces native OS <select>)
│   │       ├── srs/sm2.ts                 # Spaced repetition scheduler
│   │       ├── storage/cloud.ts           # Telegram.WebApp.CloudStorage (3.5KB chunking) + stats + reminders
│   │       ├── sync/                      # cloudflare.ts (6-digit + /reminders/subscribe) & gist.ts
│   │       └── utils/tg.ts                # HapticFeedback & Telegram user ID helpers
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
2. **Bulk Script Playlist Filter:**
   - Sites like LordSerials embed 80–115 episode subtitle URLs in inline `<script>` tags. `scanInlineScriptsForSubtitles()` intentionally skips any script with `> 4` subtitle URLs and waits for the active episode's network request.
3. **Subtitles UI & Interaction:**
   - Keep apostrophes inside English contractions (`I'm`, `don't`, `it's`) as single `.esl-subtitle-word` spans.
   - Dragging across words in `SubtitleBar` snaps the selection range to full `.esl-subtitle-word` boundaries.
   - Prev/Next arrows (`‹` / `›`) float **outside** `.esl-subtitle-bar` via `position: absolute` so the dark box never resizes on pause, with a `::before` hover bridge + `100ms` leave debounce.
   - The drag-to-move mode (`✥`) is hidden on normal pause and only toggled from the collapsible top-right `E` menu.
   - Native captions (`.ytp-caption-window-container`, `.vjs-text-track-display`, etc.) are hidden via `opacity: 0` (not `display: none`) so DOM caption observers still read live text.
4. **Telegram Mini App WebView:**
   - Use `<GlassSelect>` instead of native `<select>` (macOS/iOS native selects look dated).
   - Keep `touch-action: none` on `.swipe-card` + `disableVerticalSwipes()` + `requestFullscreen()` so swiping cards never collapses the Mini App.
   - Telegram WebView caches Mini App HTML aggressively: after updating `packages/miniapp`, bump `?v=N` via Bot API `setChatMenuButton` if immediate cache refresh is needed.
   - **No TTS speaker buttons:** removed intentionally because free TTS endpoints either required Referer workarounds or spelled short words letter-by-letter.
5. **Sync Quota Protection:**
   - `background/index.ts` sets `dictionaryDirty = true` on `saveWord`/`deleteWord` and syncs to Cloudflare D1 at most once every **5 minutes** (or immediately on explicit `SYNC_NOW`).

---

## 6. Current Status & Backlog

### Completed (v1.0 Ready)
- Chrome Extension v1.0.0 built & zipped (`english-subtitle-learner-v1.0.0.zip`), tested on YouTube and streaming sites.
- Dual subtitles (`EN+RU` / `EN` / `RU`), hover-pause, click-pause, phrase drag-selection, paused `←`/`→` frame+cue navigation, collapsible `E` corner menu, scale & move mode, clean media title extraction.
- Telegram Mini App v1.0 deployed to GitHub Pages (`iOS Glass` 4-tab UI, swipe stack with stamps & `HapticFeedback`, 7-day activity chart, series/status filters, 6-digit code onboarding & daily reminder settings).
- Cloudflare Worker + D1 (`esl-sync-worker.paltsemvnebo.workers.dev`) deployed for 6-digit sync.

### Immediate Next Steps (Pending User Action / Next Sprint)
1. **Deploy D1 `reminders` schema & `BOT_TOKEN` secret** (run once in `packages/sync-worker`):
   - `npx wrangler d1 execute esl-sync-db --remote --file=schema.sql -y`
   - `npx wrangler secret put BOT_TOKEN` + `npx wrangler deploy`
2. **Chrome Web Store Submission (Blocked on user's $5 Google Developer payment profile / India->new profile switch):**
   - Upload `packages/extension/english-subtitle-learner-v1.0.0.zip`
   - Set Privacy Policy URL: `https://paltsemvnebo.github.io/english-subtitle-learner/privacy.html`
   - Prepare 1280×800 promotional screenshots (YouTube dual subtitles + translation tooltip + Telegram Mini App).
3. **v1.1 Backlog (After Friend Beta & CWS Launch):**
   - OpenRouter AI mode (user-provided free API key for slang/idiom explanations & mnemonics).
   - Paid/Pro features: Anki `.tsv` / JSON export, curated series phrase packs via Telegram Stars / `@Tribute`.
   - Monetization hooks inside `@lyazgin_esl_bot` (affiliate recommendations, sponsor slot on session-complete screen).
