/** Natural English pronunciation: pre-cached studio audio (Dictionary API) + Google Neural TTS + smart fallback */

const audioUrlCache = new Map<string, string | null>();
let activeAudio: HTMLAudioElement | null = null;

function cleanWord(text: string): string {
  return text.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function getGoogleTtsUrl(text: string): string {
  return `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en&q=${encodeURIComponent(
    text.slice(0, 200)
  )}`;
}

function getYoudaoUsUrl(text: string): string {
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text.slice(0, 200))}&type=2`;
}

/** Prefetch studio human MP3 for single words so tap-to-play is synchronous on iOS */
export async function prefetchWordAudio(text: string): Promise<void> {
  const cleaned = cleanWord(text).toLowerCase();
  if (!cleaned || /\s/.test(cleaned) || audioUrlCache.has(cleaned)) return;

  audioUrlCache.set(cleaned, null); // Mark in-flight
  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleaned)}`);
    if (!res.ok) return;
    const data = (await res.json()) as Array<{
      phonetics?: Array<{ audio?: string }>;
    }>;
    const phonetics = data?.[0]?.phonetics || [];
    const usAudio = phonetics.find((p) => p.audio && p.audio.includes('-us.'))?.audio;
    const anyAudio = phonetics.find((p) => p.audio && p.audio.startsWith('http'))?.audio;
    const chosen = usAudio || anyAudio || null;
    if (chosen) {
      audioUrlCache.set(cleaned, chosen);
    }
  } catch {
    // Ignore network errors
  }
}

function speakWithWebSpeech(text: string): void {
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.rate = 0.95;
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => v.lang.startsWith('en') && /natural|google us|samantha|daniel|karen/i.test(v.name)) ||
      voices.find((v) => v.lang.startsWith('en-US')) ||
      voices.find((v) => v.lang.startsWith('en'));
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
  } catch {}
}

export function speakEnglish(text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;

  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }

  const singleKey = cleanWord(trimmed).toLowerCase();
  const cachedStudioUrl = !/\s/.test(singleKey) ? audioUrlCache.get(singleKey) : null;
  const primaryUrl = cachedStudioUrl || getGoogleTtsUrl(trimmed);
  const secondaryUrl = getYoudaoUsUrl(trimmed);

  try {
    const audio = new Audio(primaryUrl);
    (audio as any).referrerPolicy = 'no-referrer';
    activeAudio = audio;
    audio.onerror = () => {
      const nextUrl = primaryUrl === getGoogleTtsUrl(trimmed) ? secondaryUrl : getGoogleTtsUrl(trimmed);
      const fallbackAudio = new Audio(nextUrl);
      (fallbackAudio as any).referrerPolicy = 'no-referrer';
      activeAudio = fallbackAudio;
      fallbackAudio.onerror = () => speakWithWebSpeech(trimmed);
      fallbackAudio.play().catch(() => speakWithWebSpeech(trimmed));
    };
    audio.play().catch(() => speakWithWebSpeech(trimmed));
  } catch {
    speakWithWebSpeech(trimmed);
  }
}
