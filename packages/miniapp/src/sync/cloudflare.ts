/** Zero-cost Cloudflare Worker + KV 6-digit sync for Telegram Mini App */

import type { SavedWord } from '../types';
import { mergeDictionaries } from './gist';

export const DEFAULT_SYNC_WORKER_URL = 'https://esl-sync-worker.paltsemvnebo.workers.dev';

function normalizeBaseUrl(customUrl?: string): string {
  return (customUrl || DEFAULT_SYNC_WORKER_URL).trim().replace(/\/+$/, '');
}

export async function pullFromCloudflare(
  code: string,
  workerUrl?: string
): Promise<SavedWord[]> {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Введите 6-значный код из расширения');
  }

  const res = await fetch(`${normalizeBaseUrl(workerUrl)}/sync/${cleanCode}`);
  if (!res.ok) {
    if (res.status === 404) throw new Error('Код не найден. Нажмите «Получить код» в расширении.');
    throw new Error(`Ошибка сервера синка: ${res.status}`);
  }
  const data = (await res.json()) as { words?: SavedWord[] };
  return Array.isArray(data.words) ? data.words : [];
}

export async function syncWithCloudflare(
  code: string,
  localWords: SavedWord[],
  workerUrl?: string
): Promise<{ code: string; words: SavedWord[] }> {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Введите 6-значный код из расширения');
  }

  // Pull first if local is empty, or PUT merged
  const remoteWords = await pullFromCloudflare(cleanCode, workerUrl).catch(() => []);
  const merged = mergeDictionaries(localWords, remoteWords);

  const res = await fetch(`${normalizeBaseUrl(workerUrl)}/sync/${cleanCode}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ words: merged }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Ошибка синка: ${res.status}`);
  }

  const data = (await res.json()) as { code: string; words: SavedWord[] };
  return data;
}

export async function updateReminderSubscription(params: {
  chatId: number;
  localHour: number;
  enabled: boolean;
  streak: number;
  dueCount: number;
  workerUrl?: string;
}): Promise<void> {
  const tzOffsetMinutes = new Date().getTimezoneOffset(); // e.g. -420 for UTC+7
  const hourUtc = ((params.localHour + Math.round(tzOffsetMinutes / 60)) % 24 + 24) % 24;

  const res = await fetch(`${normalizeBaseUrl(params.workerUrl)}/reminders/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chatId: params.chatId,
      hourUtc,
      timezoneOffset: tzOffsetMinutes,
      enabled: params.enabled,
      streak: params.streak,
      dueCount: params.dueCount,
    }),
  });

  if (!res.ok) {
    throw new Error('Не удалось сохранить напоминание');
  }
}
