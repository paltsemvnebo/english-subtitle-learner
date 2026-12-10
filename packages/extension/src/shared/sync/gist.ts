/** Client-side GitHub Gist sync (zero-backend, user-owned private Gist) */

import type { SavedWord } from '../types';

const GIST_FILENAME = 'esl-dictionary.json';
const GIST_DESCRIPTION = 'English Subtitle Learner — Personal Dictionary Sync';
const GITHUB_API = 'https://api.github.com';

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
}

export async function findExistingGist(token: string): Promise<string | null> {
  const res = await fetch(`${GITHUB_API}/gists?per_page=30`, {
    headers: headers(token),
  });
  if (!res.ok) {
    throw new Error(`GitHub Gist list failed: ${res.status}`);
  }
  const gists = (await res.json()) as Array<{ id: string; files?: Record<string, unknown> }>;
  const match = gists.find((g) => g.files && GIST_FILENAME in g.files);
  return match ? match.id : null;
}

export async function createPrivateGist(token: string, words: SavedWord[]): Promise<string> {
  const res = await fetch(`${GITHUB_API}/gists`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(words, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`Create Gist failed: ${res.status} ${err.message || ''}`.trim());
  }
  const data = (await res.json()) as { id: string };
  return data.id;
}

export async function pullFromGist(token: string, gistId: string): Promise<SavedWord[]> {
  const res = await fetch(`${GITHUB_API}/gists/${gistId}`, {
    headers: headers(token),
  });
  if (!res.ok) {
    throw new Error(`Pull Gist failed: ${res.status}`);
  }
  const data = (await res.json()) as {
    files?: Record<string, { content?: string; raw_url?: string }>;
  };
  const file = data.files?.[GIST_FILENAME];
  if (!file) return [];

  let content = file.content || '';
  if (!content && file.raw_url) {
    const rawRes = await fetch(file.raw_url);
    content = await rawRes.text();
  }
  if (!content.trim()) return [];
  const parsed = JSON.parse(content);
  return Array.isArray(parsed) ? parsed : [];
}

export async function pushToGist(token: string, gistId: string, words: SavedWord[]): Promise<void> {
  const res = await fetch(`${GITHUB_API}/gists/${gistId}`, {
    method: 'PATCH',
    headers: headers(token),
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(words, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Push Gist failed: ${res.status}`);
  }
}

export function mergeDictionaries(local: SavedWord[], remote: SavedWord[]): SavedWord[] {
  const map = new Map<string, SavedWord>();

  const makeKey = (w: SavedWord) =>
    `${w.word.toLowerCase()}::${(w.context?.sentence || '').slice(0, 60).toLowerCase()}`;

  for (const w of [...remote, ...local]) {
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

export async function syncWithGist(
  token: string,
  gistId: string | undefined,
  localWords: SavedWord[]
): Promise<{ gistId: string; words: SavedWord[] }> {
  let targetGistId = gistId?.trim() || (await findExistingGist(token)) || undefined;

  if (!targetGistId) {
    targetGistId = await createPrivateGist(token, localWords);
    return { gistId: targetGistId, words: localWords };
  }

  const remoteWords = await pullFromGist(token, targetGistId);
  const merged = mergeDictionaries(localWords, remoteWords);
  await pushToGist(token, targetGistId, merged);
  return { gistId: targetGistId, words: merged };
}
