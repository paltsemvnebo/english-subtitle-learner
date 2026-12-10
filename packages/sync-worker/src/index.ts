/** Zero-cost Cloudflare Worker + KV sync endpoint for English Subtitle Learner */

export interface Env {
  ESL_DICT_KV: KVNamespace;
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

const TTL_SECONDS = 180 * 24 * 60 * 60; // 180 days, refreshed on each sync
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB limit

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
  const num = Math.floor(100000 + Math.random() * 900000);
  return String(num);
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

  return Array.from(map.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    // POST /sync/create -> generate unique 6-digit code and store initial words
    if (request.method === 'POST' && path === '/sync/create') {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) {
        return json({ error: 'Payload too large' }, 413);
      }

      let words: SyncWord[] = [];
      if (raw.trim()) {
        try {
          const body = JSON.parse(raw);
          if (Array.isArray(body.words)) words = body.words;
        } catch {
          return json({ error: 'Invalid JSON' }, 400);
        }
      }

      let code = '';
      for (let i = 0; i < 8; i++) {
        const candidate = generateSixDigitCode();
        const exists = await env.ESL_DICT_KV.get(`sync:${candidate}`);
        if (!exists) {
          code = candidate;
          break;
        }
      }

      if (!code) {
        return json({ error: 'Failed to allocate code' }, 503);
      }

      const record = { words, updatedAt: Date.now() };
      await env.ESL_DICT_KV.put(`sync:${code}`, JSON.stringify(record), {
        expirationTtl: TTL_SECONDS,
      });

      return json({ code, ...record }, 201);
    }

    // GET / PUT /sync/:code
    const match = path.match(/^\/sync\/(\d{6})$/);
    if (match) {
      const code = match[1];
      const kvKey = `sync:${code}`;

      if (request.method === 'GET') {
        const stored = await env.ESL_DICT_KV.get(kvKey);
        if (!stored) {
          return json({ error: 'Sync code not found' }, 404);
        }
        return new Response(stored, {
          status: 200,
          headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
        });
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

        const storedRaw = await env.ESL_DICT_KV.get(kvKey);
        let remoteWords: SyncWord[] = [];
        if (storedRaw) {
          try {
            const parsed = JSON.parse(storedRaw);
            if (Array.isArray(parsed.words)) remoteWords = parsed.words;
          } catch {}
        }

        const merged = mergeDictionaries(localWords, remoteWords);
        const record = { words: merged, updatedAt: Date.now() };
        await env.ESL_DICT_KV.put(kvKey, JSON.stringify(record), {
          expirationTtl: TTL_SECONDS,
        });

        return json({ code, ...record }, 200);
      }
    }

    return json({ error: 'Not found' }, 404);
  },
};
