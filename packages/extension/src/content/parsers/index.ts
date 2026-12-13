/** Subtitle format parsers */

import type { SubtitleCue, SubtitleTrack, WordTiming } from '../../shared/types';

/** Parse WebVTT format */
export function parseWebVTT(content: string, url?: string): SubtitleTrack {
  const cues: SubtitleCue[] = [];
  const lines = content.split('\n');
  let inCue = false;
  let currentCue: Partial<SubtitleCue> = {};
  let cueTextLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Skip WEBVTT header and comments
    if (line.startsWith('WEBVTT') || line.startsWith('NOTE') || line.startsWith('STYLE') || line.startsWith('REGION')) {
      continue;
    }

    // Empty line ends a cue
    if (!line) {
      if (inCue && currentCue.startTime !== undefined) {
        cues.push({
          startTime: currentCue.startTime!,
          endTime: currentCue.endTime!,
          text: cueTextLines.join('\n').trim(),
          words: currentCue.words,
        });
      }
      inCue = false;
      currentCue = {};
      cueTextLines = [];
      continue;
    }

    // Timecode line: "00:00:01.000 --> 00:00:04.000"
    if (line.includes('-->')) {
      if (inCue && currentCue.startTime !== undefined) {
        cues.push({
          startTime: currentCue.startTime!,
          endTime: currentCue.endTime!,
          text: cueTextLines.join('\n').trim(),
          words: currentCue.words,
        });
      }

      const [startStr, endStr] = line.split('-->').map(s => s.trim());
      currentCue = {
        startTime: parseVTTTime(startStr),
        endTime: parseVTTTime(endStr),
        words: parseVTTWords(cueTextLines.join('\n')),
      };
      cueTextLines = [];
      inCue = true;
      continue;
    }

    // Cue text
    if (inCue) {
      cueTextLines.push(line);
    }
  }

  // Don't forget last cue
  if (inCue && currentCue.startTime !== undefined) {
    cues.push({
      startTime: currentCue.startTime!,
      endTime: currentCue.endTime!,
      text: cueTextLines.join('\n').trim(),
      words: currentCue.words,
    });
  }

  return {
    id: `vtt-${url || 'inline'}-${Date.now()}`,
    language: 'en',
    kind: 'subtitles',
    cues,
    source: 'network-vtt',
    url,
  };
}

/** Parse VTT timestamp to seconds */
function parseVTTTime(timeStr: string): number {
  // Format: HH:MM:SS.mmm or MM:SS.mmm
  const parts = timeStr.split(':');
  let hours = 0, minutes = 0, seconds = 0;

  if (parts.length === 3) {
    hours = parseInt(parts[0], 10);
    minutes = parseInt(parts[1], 10);
    seconds = parseFloat(parts[2]);
  } else if (parts.length === 2) {
    minutes = parseInt(parts[0], 10);
    seconds = parseFloat(parts[1]);
  }

  return hours * 3600 + minutes * 60 + seconds;
}

/** Parse VTT word-level timing from <c> tags */
function parseVTTWords(text: string): WordTiming[] | undefined {
  // WebVTT can have word-level timing like:
  // <00:00:01.500><c>Hello</c><00:00:01.800><c>world</c>
  const wordTimings: WordTiming[] = [];
  const regex = /<(\d{2}:\d{2}:\d{2}\.\d{3})><c>([^<]+)<\/c>/g;
  let match;
  let index = 0;

  while ((match = regex.exec(text)) !== null) {
    const startTime = parseVTTTime(match[1]);
    const word = match[2].trim();
    if (word) {
      wordTimings.push({
        word,
        startTime,
        endTime: startTime + 0.5, // approximate
        index: index++,
      });
    }
  }

  return wordTimings.length > 0 ? wordTimings : undefined;
}

/** Parse SRT format */
export function parseSRT(content: string, url?: string): SubtitleTrack {
  const cues: SubtitleCue[] = [];
  const blocks = content.trim().split(/\n\s*\n/);

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length < 2) continue;

    // Line 0: index (skip)
    // Line 1: timecode
    const timecodeLine = lines[1].trim();
    const [startStr, endStr] = timecodeLine.split('-->').map(s => s.trim());
    if (!startStr || !endStr) continue;

    // Lines 2+: text
    const text = lines.slice(2).join('\n').trim();

    cues.push({
      startTime: parseSRTTime(startStr),
      endTime: parseSRTTime(endStr),
      text,
    });
  }

  return {
    id: `srt-${url || 'inline'}-${Date.now()}`,
    language: 'en',
    kind: 'subtitles',
    cues,
    source: 'network-srt',
    url,
  };
}

/** Parse SRT timestamp to seconds */
function parseSRTTime(timeStr: string): number {
  // Format: HH:MM:SS,mmm
  const [timePart, msPart] = timeStr.split(',');
  const [hours, minutes, seconds] = timePart.split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds + (parseInt(msPart, 10) / 1000);
}

/** Parse ASS/SSA format */
export function parseASS(content: string, url?: string): SubtitleTrack {
  const cues: SubtitleCue[] = [];
  const lines = content.split('\n');
  let inEvents = false;
  let formatLine: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('[Events]')) {
      inEvents = true;
      continue;
    }

    if (inEvents && trimmed.startsWith('Format:')) {
      formatLine = trimmed.slice(7).split(',').map(s => s.trim().toLowerCase());
      continue;
    }

    if (inEvents && trimmed.startsWith('Dialogue:')) {
      const parts = trimmed.slice(9).split(',');
      if (parts.length < formatLine.length) continue;

      const getField = (name: string) => {
        const idx = formatLine.indexOf(name);
        return idx >= 0 ? parts[idx] : '';
      };

      const startTime = parseASSTime(getField('start'));
      const endTime = parseASSTime(getField('end'));
      const text = getField('text').replace(/\\N/g, '\n').replace(/{\\.*?}/g, '');

      cues.push({
        startTime,
        endTime,
        text,
      });
    }
  }

  return {
    id: `ass-${url || 'inline'}-${Date.now()}`,
    language: 'en',
    kind: 'subtitles',
    cues,
    source: 'network-ass',
    url,
  };
}

/** Parse ASS timestamp to seconds */
function parseASSTime(timeStr: string): number {
  // Format: H:MM:SS.cc (centiseconds)
  const parts = timeStr.split(':');
  const hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1], 10);
  const [seconds, centiseconds] = parts[2].split('.');
  return hours * 3600 + minutes * 60 + parseInt(seconds, 10) + parseInt(centiseconds, 10) / 100;
}

/** Parse JSON subtitle formats (various proprietary formats) */
export function parseJSON(content: string, url?: string): SubtitleTrack | null {
  try {
    const data = JSON.parse(content);

    // Common patterns:
    // 1. Array of {start, end, text}
    if (Array.isArray(data)) {
      const cues: SubtitleCue[] = data
        .filter(item => item.start !== undefined && item.end !== undefined && item.text !== undefined)
        .map(item => ({
          startTime: typeof item.start === 'number' ? item.start : parseFloat(item.start),
          endTime: typeof item.end === 'number' ? item.end : parseFloat(item.end),
          text: String(item.text),
        }));
      if (cues.length > 0) {
        return {
          id: `json-${url || 'inline'}-${Date.now()}`,
          language: 'en',
          kind: 'subtitles',
          cues,
          source: 'network-json',
          url,
        };
      }
    }

    // 2. YouTube-style: {events: [{tStartMs, dDurationMs, segs: [{utf8}]}]}
    if (data.events && Array.isArray(data.events)) {
      const cues: SubtitleCue[] = data.events
        .filter((e: any) => e.segs && Array.isArray(e.segs))
        .map((e: any) => ({
          startTime: (e.tStartMs || 0) / 1000,
          endTime: (e.tStartMs || 0) / 1000 + (e.dDurationMs || 0) / 1000,
          text: e.segs.map((s: any) => s.utf8 || '').join(''),
        }));
      if (cues.length > 0) {
        return {
          id: `json-youtube-${url || 'inline'}-${Date.now()}`,
          language: 'en',
          kind: 'subtitles',
          cues,
          source: 'network-json',
          url,
        };
      }
    }

    // 3. Netflix-style: {tracks: [{cues: [...]}]}
    if (data.tracks && Array.isArray(data.tracks)) {
      for (const track of data.tracks) {
        if (track.cues && Array.isArray(track.cues)) {
          const cues: SubtitleCue[] = track.cues.map((c: any) => ({
            startTime: c.startTime || c.start || 0,
            endTime: c.endTime || c.end || 0,
            text: c.text || c.payload || '',
          }));
          if (cues.length > 0) {
            return {
              id: `json-netflix-${url || 'inline'}-${Date.now()}`,
              language: track.language || 'en',
              kind: 'subtitles',
              cues,
              source: 'network-json',
              url,
            };
          }
        }
      }
    }

    return null;
  } catch {
    return null;
  }
}

/** Detect non-dialogue tracks (seek-bar thumbnail sprites #xywh=, bare image/URL cues, metadata) */
export function isNonDialogueTrack(track: SubtitleTrack): boolean {
  if (track.kind === 'metadata' || track.kind === 'chapters' || track.kind === 'descriptions') {
    return true;
  }
  const sample = track.cues
    .map((c) => c.text.trim())
    .filter(Boolean)
    .slice(0, 15);
  if (sample.length === 0) return true;

  let nonDialogueCount = 0;
  for (const text of sample) {
    if (
      /#xywh=\d+,\d+/i.test(text) ||
      /\.(?:jpe?g|png|webp|gif|bmp|svg)(?:$|\?|#)/i.test(text) ||
      /^https?:\/\/\S+$/i.test(text) ||
      /^data:image\//i.test(text)
    ) {
      nonDialogueCount++;
    }
  }

  return nonDialogueCount / sample.length >= 0.5;
}

/** Auto-detect format and parse */
export function parseSubtitles(content: string, url?: string): SubtitleTrack | null {
  const trimmed = content.trim();
  let track: SubtitleTrack | null = null;

  // WebVTT
  if (trimmed.startsWith('WEBVTT')) {
    track = parseWebVTT(content, url);
  } else if (/^\d+\s*$/.test(trimmed.split('\n')[0])) {
    // SRT (starts with number)
    track = parseSRT(content, url);
  } else if (trimmed.startsWith('[Script Info]') || trimmed.startsWith('[V4+ Styles]')) {
    // ASS/SSA
    track = parseASS(content, url);
  } else if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    // JSON
    track = parseJSON(content, url);
  } else if (
    trimmed.startsWith('<') &&
    (trimmed.includes('<transcript') || trimmed.includes('<text ') || trimmed.includes('<timedtext') || trimmed.includes('<p '))
  ) {
    // XML timedtext (YouTube <transcript><text> or srv3 <timedtext><body><p t="..." d="...">)
    track = parseTimedTextXML(content, url);
  }

  if (track && isNonDialogueTrack(track)) {
    return null;
  }
  return track;
}

/** Parse YouTube XML timedtext (srv1/srv2/srv3) */
export function parseTimedTextXML(content: string, url?: string): SubtitleTrack | null {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(content, 'text/xml');
    const cues: SubtitleCue[] = [];

    // Format 1: <transcript><text start="1.2" dur="3.4">...</text></transcript>
    const textNodes = doc.querySelectorAll('text');
    textNodes.forEach((node) => {
      const start = parseFloat(node.getAttribute('start') || '0');
      const dur = parseFloat(node.getAttribute('dur') || '2');
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (text) {
        cues.push({ startTime: start, endTime: start + dur, text });
      }
    });

    // Format 2: srv3 <timedtext format="3"><body><p t="1200" d="3400"><s>...</s></p></body></timedtext>
    if (cues.length === 0) {
      const pNodes = doc.querySelectorAll('p');
      pNodes.forEach((node) => {
        const tMs = parseFloat(node.getAttribute('t') || '0');
        const dMs = parseFloat(node.getAttribute('d') || '2000');
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (text) {
          cues.push({ startTime: tMs / 1000, endTime: (tMs + dMs) / 1000, text });
        }
      });
    }

    if (cues.length === 0) return null;
    return {
      id: `xml-${url || 'inline'}-${Date.now()}`,
      language: 'en',
      kind: 'subtitles',
      cues,
      source: 'network-json',
      url,
    };
  } catch {
    return null;
  }
}