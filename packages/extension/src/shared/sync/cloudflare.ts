/** Zero-cost Cloudflare Worker + KV 6-digit sync client */

import type { SavedWord } from '../types';

export const DEFAULT_SYNC_WORKER_URL = 'https://esl-sync-worker.paltsemvnebo.workers.dev';

function normalizeBaseUrl(customUrl?: string): string {
  const base = (customUrl || DEFAULT_SYNC_WORKER_URL).trim().replace(/\/+$/, '');
  return base;
}

export async function createSyncCode(
  words: SavedWord[],
  workerUrl?: string
): Promise<{ code: string; words: SavedWord[] }> {
  const res = await fetch(`${normalizeBaseUrl(workerUrl)}/sync/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ words }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Sync worker error: ${res.status}`);
  }

  const data = (await res.json()) as { code: string; words: SavedWord[] };
  return data;
}

export async function syncWithCloudflare(
  code: string,
  localWords: SavedWord[],
  workerUrl?: string
): Promise<{ code: string; words: SavedWord[] }> {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Код синхронизации должен состоять из 6 цифр');
  }

  const res = await fetch(`${normalizeBaseUrl(workerUrl)}/sync/${cleanCode}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ words: localWords }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Sync failed: ${res.status}`);
  }

  const data = (await res.json()) as { code: string; words: SavedWord[] };
  return data;
}
