/** Zero-cost Cloudflare Worker + D1 (SQLite) sync endpoint (100k writes/day, 5M reads/day free) */

export interface Env {
  DB: D1Database;
  BOT_TOKEN?: string;
}

const MINIAPP_URL = 'https://paltsemvnebo.github.io/english-subtitle-learner/';

interface SyncWord {
  id: string;
  word: string;
  translation: string;
  context?: {
    sentence?: string;
    timestamp?: number;
    pageUrl?: string;
    mediaInfo?: { title?: string; source?: string };
  };
  createdAt?: number;
  updatedAt?: number;
  srsData?: {
    reps?: number;
    [key: string]: unknown;
  };
}

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB per request
const MAX_WORDS_PER_BUCKET = 5000;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS,
    },
  });
}

function generateSixDigitCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function mergeDictionaries(local: SyncWord[], remote: SyncWord[]): SyncWord[] {
  const map = new Map<string, SyncWord>();
  const makeKey = (w: SyncWord) =>
    `${(w.word || '').toLowerCase()}::${(w.context?.sentence || '').slice(0, 60).toLowerCase()}`;

  for (const w of [...remote, ...local]) {
    if (!w || !w.word) continue;
    const key = makeKey(w);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, w);
    } else {
      const winner = (w.updatedAt || 0) >= (existing.updatedAt || 0) ? w : existing;
      const other = winner === w ? existing : w;
      const bestSrs =
        (winner.srsData?.reps || 0) >= (other.srsData?.reps || 0)
          ? winner.srsData || other.srsData
          : other.srsData;
      map.set(key, { ...winner, srsData: bestSrs });
    }
  }

  return Array.from(map.values())
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, MAX_WORDS_PER_BUCKET);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    // POST /sync/create -> generate unique 6-digit code and store initial words in D1
    if (request.method === 'POST' && path === '/sync/create') {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) {
        return json({ error: 'Payload too large' }, 413);
      }

      let words: SyncWord[] = [];
      if (raw.trim()) {
        try {
          const body = JSON.parse(raw);
          if (Array.isArray(body.words)) words = body.words.slice(0, MAX_WORDS_PER_BUCKET);
        } catch {
          return json({ error: 'Invalid JSON' }, 400);
        }
      }

      let code = '';
      for (let i = 0; i < 8; i++) {
        const candidate = generateSixDigitCode();
        const existing = await env.DB.prepare('SELECT code FROM sync_buckets WHERE code = ?')
          .bind(candidate)
          .first<{ code: string }>();
        if (!existing) {
          code = candidate;
          break;
        }
      }

      if (!code) {
        return json({ error: 'Failed to allocate code' }, 503);
      }

      const updatedAt = Date.now();
      await env.DB.prepare(
        'INSERT INTO sync_buckets (code, words_json, updated_at) VALUES (?, ?, ?)'
      )
        .bind(code, JSON.stringify(words), updatedAt)
        .run();

      return json({ code, words, updatedAt }, 201);
    }

    // GET / PUT /sync/:code
    const match = path.match(/^\/sync\/(\d{6})$/);
    if (match) {
      const code = match[1];

      if (request.method === 'GET') {
        const row = await env.DB.prepare(
          'SELECT words_json, updated_at FROM sync_buckets WHERE code = ?'
        )
          .bind(code)
          .first<{ words_json: string; updated_at: number }>();

        if (!row) {
          return json({ error: 'Sync code not found' }, 404);
        }

        let words: SyncWord[] = [];
        try {
          words = JSON.parse(row.words_json);
        } catch {}

        return json({ code, words, updatedAt: row.updated_at }, 200);
      }

      if (request.method === 'PUT') {
        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) {
          return json({ error: 'Payload too large' }, 413);
        }

        let localWords: SyncWord[] = [];
        try {
          const body = JSON.parse(raw);
          if (!Array.isArray(body.words)) {
            return json({ error: 'Expected words array' }, 400);
          }
          localWords = body.words;
        } catch {
          return json({ error: 'Invalid JSON' }, 400);
        }

        const row = await env.DB.prepare(
          'SELECT words_json FROM sync_buckets WHERE code = ?'
        )
          .bind(code)
          .first<{ words_json: string }>();

        let remoteWords: SyncWord[] = [];
        if (row?.words_json) {
          try {
            const parsed = JSON.parse(row.words_json);
            if (Array.isArray(parsed)) remoteWords = parsed;
          } catch {}
        }

        const merged = mergeDictionaries(localWords, remoteWords);
        const updatedAt = Date.now();

        await env.DB.prepare(
          `INSERT INTO sync_buckets (code, words_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(code) DO UPDATE SET
             words_json = excluded.words_json,
             updated_at = excluded.updated_at`
        )
          .bind(code, JSON.stringify(merged), updatedAt)
          .run();

        return json({ code, words: merged, updatedAt }, 200);
      }
    }

    // POST /reminders/subscribe -> register or update daily Telegram reminder
    if (request.method === 'POST' && path === '/reminders/subscribe') {
      try {
        const body = (await request.json()) as {
          chatId?: number;
          hourUtc?: number;
          timezoneOffset?: number;
          enabled?: boolean;
          streak?: number;
          dueCount?: number;
        };
        if (!body.chatId || typeof body.hourUtc !== 'number') {
          return json({ error: 'chatId and hourUtc required' }, 400);
        }
        const hourUtc = ((Math.floor(body.hourUtc) % 24) + 24) % 24;
        const enabled = body.enabled !== false ? 1 : 0;
        const tzOffset = Math.floor(body.timezoneOffset || 0);
        const streak = Math.max(0, Math.floor(body.streak || 0));
        const dueCount = Math.max(0, Math.floor(body.dueCount || 0));
        const updatedAt = Date.now();

        await env.DB.prepare(
          `INSERT INTO reminders (chat_id, hour_utc, timezone_offset, enabled, streak, due_count, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(chat_id) DO UPDATE SET
             hour_utc = excluded.hour_utc,
             timezone_offset = excluded.timezone_offset,
             enabled = excluded.enabled,
             streak = excluded.streak,
             due_count = excluded.due_count,
             updated_at = excluded.updated_at`
        )
          .bind(body.chatId, hourUtc, tzOffset, enabled, streak, dueCount, updatedAt)
          .run();

        return json({ ok: true, chatId: body.chatId, hourUtc, enabled: !!enabled }, 200);
      } catch {
        return json({ error: 'Invalid reminder payload' }, 400);
      }
    }

    // GET /reminders/:chatId
    const remMatch = path.match(/^\/reminders\/(\d+)$/);
    if (request.method === 'GET' && remMatch) {
      const chatId = Number(remMatch[1]);
      const row = await env.DB.prepare(
        'SELECT chat_id, hour_utc, timezone_offset, enabled, streak, due_count FROM reminders WHERE chat_id = ?'
      )
        .bind(chatId)
        .first();
      if (!row) return json({ enabled: false }, 200);
      return json(row, 200);
    }

    return json({ error: 'Not found' }, 404);
  },

  async scheduled(event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    if (!env.BOT_TOKEN) {
      console.warn('BOT_TOKEN secret not set; skipping reminder cron');
      return;
    }

    const now = new Date(event.scheduledTime || Date.now());
    const currentHourUtc = now.getUTCHours();
    const todayUtc = now.toISOString().slice(0, 10);

    const { results } = await env.DB.prepare(
      `SELECT chat_id, streak, due_count
       FROM reminders
       WHERE enabled = 1 AND hour_utc = ? AND (last_sent_date IS NULL OR last_sent_date != ?)
       LIMIT 500`
    )
      .bind(currentHourUtc, todayUtc)
      .all<{ chat_id: number; streak: number; due_count: number }>();

    if (!results || results.length === 0) return;

    for (const row of results) {
      const dueLabel = row.due_count > 0 ? `${row.due_count} слов ждут повторения` : 'пора освежить слова из сериалов';
      const streakLine = row.streak > 0 ? `\n🔥 Твой стрик: ${row.streak} дн. — не дай ему сгореть!` : '';
      const text = `🎬 Время 2-минутной тренировки!\nСегодня ${dueLabel}.${streakLine}`;

      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: row.chat_id,
            text,
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: row.due_count > 0 ? `🃏 Повторить ${row.due_count} слов` : '🃏 Открыть карточки',
                    web_app: { url: MINIAPP_URL },
                  },
                ],
              ],
            },
          }),
        });

        if (tgRes.ok) {
          await env.DB.prepare('UPDATE reminders SET last_sent_date = ? WHERE chat_id = ?')
            .bind(todayUtc, row.chat_id)
            .run();
        }
      } catch (err) {
        console.error('Failed to send reminder to', row.chat_id, err);
      }
    }
  },
};
