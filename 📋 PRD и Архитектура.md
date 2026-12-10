# English Subtitle Extension — PRD и Архитектура

> **Статус проекта (11.12.2026):** ✅ **v1.0.x готов к Chrome Web Store и Reels-продвижению!** Shadow DOM изоляция плеера, iOS Glass Popup (QR + OpenRouter `✨ Сленг`), и геймифицированный Mini App (4 режима, XP/уровни/сердечки/цель дня) задеплоены в `main`.
> - **Руководство для ИИ-агентов:** [[AGENTS]]
> - **Задачи и Backlog:** [[📋 Задачи]]
> - **Репозиторий:** https://github.com/paltsemvnebo/english-subtitle-learner
> - **Telegram Mini App (GitHub Pages):** https://paltsemvnebo.github.io/english-subtitle-learner/
> - **Privacy Policy:** https://paltsemvnebo.github.io/english-subtitle-learner/privacy.html
> - **Sync Backend (Cloudflare Worker + D1):** https://esl-sync-worker.paltsemvnebo.workers.dev
> - **Telegram-бот:** `@lyazgin_esl_bot` (https://t.me/lyazgin_esl_bot)
> - **Рынок и монетизация:** [[💰 Монетизация и Анализ рынка]] (оценка актуальности **82/100**)
> - **Архитектурный принцип:** Zero-Cost Serverless — расширение и Mini App работают на стороне клиента, а синхронизация, авторизация через бота и напоминания работают на бесплатном тире Cloudflare Workers + D1.

## 🎯 Проблема
На популярных сайтах для просмотра сериалов (LordSerials, HDRezka, KinoGo, Seasonvar, и др.) субтитры:
- В нестандартных форматах (зашифрованные, в canvas, кастомные WebVTT в shadow DOM, кастомные плееры)
- Недоступны для обычных расширений (нет доступа к DOM субтитров)
- YouTube — исключение (стандартные треки + API)

**Целевые сайты (примеры):**
- `lordserials.fan` — LordSerials
- `hdrezka.film`, `hello-rezka.tv` — HDRezka / зеркала
- `kinogo-films.org`, `kinogo-films.vip` — KinoGo
- `seasonvar.ru` — Seasonvar

## 💡 Решение: **100% Client-Side, Zero-Cost, Privacy-First**

Chrome Extension (MV3) + Telegram Mini App — **без бэкенда, без серверов, без затрат**:

1. **Extension** — извлекает субтитры, показывает перевод, сохраняет слова в **IndexedDB** (локально)
2. **OpenRouter** — пользователь вставляет свой **бесплатный API ключ**, выбирает бесплатную модель (Llama 3.1, Gemma 2, Qwen 2.5, и т.д.)
3. **Telegram Mini App** — Tinder-like карточки для изучения слов (FSRS/SM-2), работает офлайн, данные в **localStorage/IndexedDB** или **Telegram Cloud Storage**
4. **Экспорт/Импорт** — JSON/CSV/Anki для переноса между устройствами
5. **Никаких серверов** — всё считается на устройстве пользователя

---

## 🏗 Архитектура (Client-Only)

```
┌─────────────────────────────────────────────────────────────┐
│                    CHROME EXTENSION (MV3)                   │
├─────────────────────────────────────────────────────────────┤
│  Content Script (world: "MAIN")                             │
│  ├── SubtitleDetector — поиск субтитров в DOM/Shadow DOM    │
│  ├── NetworkInterceptor — перехват .vtt/.srt/.ass/.json    │
│  ├── OCR Fallback (Tesseract.js) — если субтитры в canvas   │
│  ├── Overlay UI — tooltip с переводом, кнопка "+ Словарь"   │
│  └── Message Bridge → Background                            │
├─────────────────────────────────────────────────────────────┤
│  Background (Service Worker)                                │
│  ├── Dictionary API (IndexedDB via idb)                     │
│  ├── Translation Engine                                     │
│  │   ├── OpenRouter (user API key, free models)             │
│  │   ├── LibreTranslate (public instances, no key)          │
│  │   ├── Google Translate (unofficial, no key)              │
│  │   └── Local fallback (dictionary API)                    │
│  ├── Site Adapters — LordSerials, HDRezka, KinoGo, Seasonvar│
│  ├── AI Features (via OpenRouter)                           │
│  │   ├── Word definitions + examples                        │
│  │   ├── Context-aware translation                          │
│  │   ├── Grammar explanations                               │
│  │   └── Personalized mnemonics                             │
│  └── Sync Engine (Export/Import JSON, Telegram Cloud)       │
├─────────────────────────────────────────────────────────────┤
│  Popup / Options                                            │
│  ├── Словарь, поиск, статистика                             │
│  ├── Настройки: OpenRouter key, модель, провайдер перевода  │
│  ├── Экспорт/Импорт словаря                                 │
│  └── Кнопка «Открыть в Telegram Mini App» (deep link)       │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼ (Deep Link + Data Export)
┌─────────────────────────────────────────────────────────────┐
│              TELEGRAM MINI APP (React + Vite)               │
├─────────────────────────────────────────────────────────────┤
│  • Tinder-like карточки слов (свайп: знаю / не знаю)        │
│  • FSRS / SM-2 алгоритм интервальных повторений             │
│  • Контекст: предложение, скриншот кадра, серия/сезон       │
│  • AI-фичи (через тот же OpenRouter ключ):                  │
│    - Генерация примеров использования                       │
│    - Мнемоники для запоминания                              │
│    - Разбор грамматики                                      │
│  • Статистика: стрик, изучено, скорость                     │
│  • Данные в IndexedDB / Telegram Cloud Storage              │
│  • Полностью офлайн после первой загрузки                   │
│  • PWA — можно установить на домашний экран                 │
└─────────────────────────────────────────────────────────────┘
```

---

## 🔑 Ключевые принципы

| Принцип | Реализация |
|---------|------------|
| **Zero Cost** | Нет серверов, нет БД, нет хостинга. Только Chrome Web Store + GitHub Pages для Mini App |
| **Privacy First** | Все данные локально. OpenRouter ключ хранится в `chrome.storage.sync` (зашифрован) |
| **User-Owned AI** | Пользователь сам создаёт ключ на openrouter.ai → бесплатные модели (Llama 3.1 8B, Gemma 2 9B, Qwen 2.5 7B) |
| **Offline-First** | Расширение работает без интернета (кроме перевода). Mini App кэширует всё |
| **Portable Data** | Экспорт/Импорт JSON → легко перенести на другой браузер/устройство |
| **Community-Driven** | Site adapters открыты — 누구나 может добавить свой сайт |

---

## 🔑 Ключевые технические вызовы и решения

| Вызов | Решение |
|-------|---------|
| Субтитры в Shadow DOM / закрытом DOM | `world: "MAIN"` + `element.shadowRoot` traversal |
| Зашифрованные сегменты (m3u8 + AES-128) | Перехват ключей через `webRequest` / `declarativeNetRequest` + расшифровка в WASM |
| Субтитры рендерятся в `<canvas>` | Tesseract.js (WASM) — тяжёлое, но работает; кэшируем результат |
| Разные форматы (VTT, SRT, ASS, TTML, JSON-проприетарные) | Парсеры на каждый формат → единая внутренняя модель `SubtitleCue[]` |
| Сайты блокируют content scripts | `run_at: "document_start"` + `match_about_blank: true` + декларативные правила |
| CORS на запрос переводов | Прокси через background (fetch с `credentials: "omit"`) или локальные модели |

---

## 🎯 MVP Scope (v0.1)

1. **Content Script** — находит `<track>` / `.vtt` в сети / текст в DOM
2. **Overlay** — клик на слово → перевод (Google Translate API / LibreTranslate)
3. **Словарь** — IndexedDB (idb), экспорт JSON/CSV
4. **Поддержка 4 основных сайта** — LordSerials, HDRezka, KinoGo, Seasonvar (через site adapters)
5. **Popup** — список слов, настройки

---

## 🚀 Актуальный Roadmap и Идеи по улучшению

| Версия | Статус | Функционал |
|--------|--------|------------|
| **v0.1 Beta** | ✅ Готово | MV3 расширение (`MAIN` + `ISOLATED` bridge, `all_frames: true`), YouTube + стриминги (HLS/PlayerJS/iframe), кликабельный `SubtitleBar`, перевод через Google Translate, локальный словарь в Popup, экспорт JSON |
| **v0.2 Beta** | ✅ Готово | Telegram Mini App (`packages/miniapp`) с Tinder-карточками и SM-2, `Telegram.WebApp.CloudStorage`, автодеплой на GitHub Pages, бот `@lyazgin_esl_bot`, двусторонний авто-синк через приватный GitHub Gist пользователя |
| **v0.3 (Следующий шаг)** | 📋 В плане | Полировка просмотра: скрытие родных субтитров плеера, перевод всей фразы целиком, озвучка в тултипе (`speechSynthesis`), горячие клавиши, Anki-экспорт (`.tsv`) |
| **v0.4** | 💡 Идея | OpenRouter AI-режим (пользовательский бесплатный ключ): контекстный перевод сленга/идиом, грамматический разбор фразы, персонализированные мнемоники |
| **v1.0** | 💡 Идея | Публикация в Chrome Web Store, онбординг по созданию Gist-токена прямо в Popup, подсветка выученных слов зелёным прямо в субтитрах |

### 💡 Конкретные идеи по улучшению (следующий спринт)
1. **Скрытие дублирующихся субтитров плеера:** когда включён наш `SubtitleBar`, автоматически прятать родные `.ytp-caption-window-container` / `.vjs-text-track-display`, чтобы текст не двоился.
2. **Кнопка «Перевести всю фразу» + озвучка:** в тултипе рядом со словом добавить кнопку `🔊` (`window.speechSynthesis`) и кнопку перевода всего предложения целиком (полезно для фразовых глаголов и идиом).
3. **Умная работа с несколькими словами (фразовые глаголы):** возможность выделить мышкой 2–3 слова прямо в строке субтитров (например, `give up` или `figure out`) и перевести как единое выражение.
4. **Горячие клавиши при просмотре:** `←` / `→` для перемотки на предыдущую/следующую реплику субтитров, `S` — быстро сохранить текущее слово.
5. **Облегчение онбординга для других пользователей:** добавить в Popup пошаговую мини-инструкцию (или QR-код / одноразовый перенос через буфер) для тех, кто не хочет создавать GitHub-токен.
6. **Статистика и стрик в Mini App:** счётчик повторений за день, стрик дней подряд и фильтр карточек по конкретному сериалу/источнику.

---

## 💰 Монетизация (позже)

- **Freemium**: базовый перевод бесплатно, DeepL / офлайн / статистика / Anki-sync — подписка ~$2-3/мес
- **Donations**: Boosty, Telegram Stars, Ko-fi, GitHub Sponsors
- **B2B**: API для языковых школ / платформ

---

## 🛠 Технологический стек

| Слой | Инструменты |
|------|-------------|
| Extension | TypeScript, Vite (CRXJS), React (Popup/Options), Tailwind |
| Content Script | Vanilla TS (лёгкий), без React — только overlay |
| OCR | Tesseract.js (WASM), языковая модель `eng` |
| Translations | LibreTranslate (self-hosted бесплатно), DeepL API (платный), Google (неофициально) |
| Storage | IndexedDB (idb), опционально Supabase / PocketBase (бесплатный тир) |
| Backend | FastAPI + SQLite (MVP) → PostgreSQL |
| Bot | aiogram 3 (Python) / grammY (TS) |
| Deploy | Extension: Chrome Web Store; Backend: Railway / Fly.io / VPS; Bot: тот же бэкенд |

---

## 📁 Структура репозитория (monorepo)

```
english-subtitle-extension/
├── packages/
│   ├── extension/          # Chrome Extension (Vite + CRXJS)
│   │   ├── src/
│   │   │   ├── background/
│   │   │   ├── content/
│   │   │   │   ├── detectors/      # Site-specific subtitle detectors
│   │   │   │   ├── parsers/        # VTT, SRT, ASS, JSON parsers
│   │   │   │   ├── ocr/            # Tesseract wrapper
│   │   │   │   ├── overlay/        # Tooltip UI
│   │   │   │   └── index.ts
│   │   │   ├── popup/
│   │   │   ├── options/
│   │   │   ├── shared/             # Types, utils, translation providers
│   │   │   └── manifest.ts
│   │   └── package.json
│   ├── backend/            # FastAPI (опционально для MVP)
│   │   ├── app/
│   │   │   ├── api/
│   │   │   ├── models/
│   │   │   ├── services/
│   │   │   └── main.py
│   │   └── pyproject.toml
│   └── bot/                # Telegram Bot
│       ├── src/
│       │   ├── handlers/
│       │   ├── services/
│       │   └── main.ts
│       └── package.json
├── turbo.json              # Turborepo config
├── package.json
└── README.md
```

---

## 🎬 Следующие шаги

1. **Инициализировать monorepo** (pnpm + Turborepo)
2. **Создать extension scaffold** (Vite + CRXJS + TypeScript)
3. **Написать базовый детектор субтитров** для YouTube (тест) + Кинопоиск
4. **Сделать Overlay UI** — tooltip при клике на слово
5. **Подключить переводчик** (LibreTranslate для начала)
6. **IndexedDB словарь** + Popup
7. **Тестировать на реальных сайтах** → дорабатывать site adapters

---

## 🎯 Целевые сайты — детальный анализ

| Сайт | Плеер | Субтитры | Сложность |
|------|-------|----------|-----------|
| **LordSerials** | Uppod / custom | Отдельные `.vtt` файлы, загружаются через JS | 🟢 Низкая |
| **HDRezka** | Uppod / custom | Встроены в плеер, JSON/VTT, иногда зашифрованы | 🟡 Средняя |
| **KinoGo** | Uppod / custom | Отдельные файлы, стандартные форматы | 🟢 Низкая |
| **Seasonvar** | Uppod / custom | Встроены, часто в плейлисте m3u8 | 🟡 Средняя |

**Общие паттерны:**
- Почти все используют **Uppod** или его форки
- Субтитры часто подгружаются отдельным запросом (`.vtt`, `.json`, `.srt`)
- Можно перехватывать через `performance.getEntries()` или `webRequest`
- Часто есть выбор дорожки: "Оригинал" + "Субтитры"

---

## 🤖 AI Features через OpenRouter (Client-Side)

Пользователь вставляет **свой бесплатный API ключ** от OpenRouter → доступ к десяткам бесплатных моделей.

### Рекомендуемые бесплатные модели (2024):
| Модель | Параметры | Сильные стороны |
|--------|-----------|-----------------|
| `meta-llama/llama-3.1-8b-instruct:free` | 8B | Общий интеллект, код, рассуждения |
| `google/gemma-2-9b-it:free` | 9B | Качество следования инструкциям |
| `qwen/qwen-2.5-7b-instruct:free` | 7B | Многоязычность, структура |
| `microsoft/phi-3-mini-128k-instruct:free` | 3.8B | Очень быстрая, длинный контекст |
| `meta-llama/llama-3.2-3b-instruct:free` | 3B | Ультра-быстрая, для простых задач |

### AI-функции в расширении:
1. **Умный перевод** — контекстный, с учетом идиом, сленга
2. **Определения + примеры** — генерация 2-3 примеров использования слова
3. **Мнемоники** — ассоциации для запоминания (визуальные, звуковые)
4. **Грамматический разбор** — почему тут это время, какой конструкция
5. **Персонализированные подсказки** — на основе ошибок пользователя

### AI-функции в Mini App:
1. **Генерация карточек** — автоматические примеры, синонимы, антонимы
2. **Адаптивные мнемоники** — под стиль обучения пользователя
3. **Диалоговые упражнения** — практика слова в контексте
4. **Объяснение ошибок** — почему «I been» неправильно, а «I've been» правильно

---

## 📱 Telegram Mini App — UX Концепция

### Tinder-like карточки (Swipe Cards):
```
┌─────────────────────────────────┐
│  🎯  Сессия: 12/20 карточек     │
├─────────────────────────────────┤
│                                 │
│     "subtle"                    │
│     /ˈsʌtl/                     │
│                                 │
│  ════════════════════════════   │
│                                 │
│  "The difference is subtle."    │
│  (Разница едва заметна.)        │
│                                 │
│  📺 Better Call Saul S3E07      │
│  42:13                          │
│                                 │
├─────────────────────────────────┤
│  👈 Не знаю        Знаю 👉       │
│  (свайп влево)     (свайп вправо)│
└─────────────────────────────────┘
```

### Детальный просмотр (tap карточки):
- **Переводы** (основной + альтернативы)
- **Определения** (AI-generated)
- **Примеры** (из сериала + AI-generated)
- **Мнемоника** (AI-generated)
- **Грамматика** (AI-generated)
- **Аудио** (Web Speech API / ElevenLabs free tier)
- **Скриншот кадра** (если сохранён)

### Статистика и геймификация:
- 🔥 **Streak** — дни подряд
- 📊 **График изученных слов**
- ⚡ **Скорость** (карточек/мин)
- 🏆 **Достижения** (первые 100, неделя без пропусков, и т.д.)

---

## 📝 Заметки и идеи

- **Site Adapters** — каждый сайт = отдельный модуль, загружается динамически по `location.hostname`
- **OpenRouter Key Management** — хранить в `chrome.storage.sync` с шифрованием (PBKDF2 + AES-GCM)
- **Mini App Deployment** — GitHub Pages (бесплатно) + Custom Domain (опционально)
- **Telegram Cloud Storage** — для синка словаря между устройствами без сервера
- **PWA** — Mini App можно установить как приложение
- **Community Adapters** — GitHub Discussions / Issues для запросов новых сайтов
- **Subtitle fingerprinting** — хеш субтитров → можно подгружать готовые переводы/аннотации из комьюнити
- **Контекст** — сохранять не просто слово, а: таймкод, URL, скриншот кадра (Canvas API), сезон/эпизод (парсим из URL/страницы)
- **Privacy-first** — всё локально по умолчанию, синк только по явному согласию
- **Open Source** — MIT, комьюнити добавит адаптеры под свои сайты

---

## 🔗 Полезные ссылки для разработки

- [Chrome Extensions MV3 Docs](https://developer.chrome.com/docs/extensions/)
- [CRXJS Vite Plugin](https://crxjs.dev/) — HMR для расширений
- [Tesseract.js](https://tesseract.projectnaptha.com/)
- [LibreTranslate](https://libretranslate.com/) — бесплатный self-hosted переводчик
- [WebVTT Parser](https://github.com/mozilla/vtt.js)
- [FSRS Algorithm](https://github.com/open-spaced-repetition/fsrs) — для бота
- [Manifest V3 Migration](https://developer.chrome.com/docs/extensions/mv3/intro/mv3-migration/)