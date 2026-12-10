/** Zero-cost Cloudflare Worker + D1 (SQLite) sync endpoint (100k writes/day, 5M reads/day free) */

export interface Env {
  DB: D1Database;
}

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

    return json({ error: 'Not found' }, 404);
  },
};
