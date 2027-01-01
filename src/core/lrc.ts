import { MAX_OFFSET_MS } from './defaults.ts';
import type { LyricLine, LyricWord, Lyrics } from './types.ts';

// LRC lyrics: lines like "[01:23.45]text", several timestamps per line allowed ("[00:10.00][01:10.00]Chorus"),
// enhanced LRC word times inside a line ("[00:10.00]<00:10.00>One <00:10.50>two"), and an [offset:+/-ms] tag
// that shifts every time (positive makes the lyrics appear sooner, as the format defines; one over MAX_OFFSET_MS is ignored). Other ID tags
// ([ar:], [ti:], [length:] ...) are skipped. Text without any timestamp makes the lyrics unsynced.

const TIME = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const TAG = /^\[([a-z#]+):(.*)\]$/i;

function toMs(minutes: string, seconds: string, fraction: string | undefined): number {
  // ".5" is half a second and ".05" five hundredths, so the fraction is scaled by its length
  const ms = fraction === undefined ? 0 : Math.round(Number(fraction) * 10 ** (3 - fraction.length));
  return Number(minutes) * 60_000 + Number(seconds) * 1000 + ms;
}

// A line's enhanced word times. Each word keeps the space that follows it (one, however much there was), so
// syllables ("<00:10.00>Hel<00:10.20>lo") join back into "Hello" and the words concatenated are the line's text.
// Text before the first word time starts at the line's own time. A last time with no text after it (enhanced LRC's
// closing "<mm:ss.xx>") is when the line ends.
function parseWords(text: string, lineTime: number, offset: number): { text: string; words?: LyricWord[]; end?: number } {
  const marks = [...text.matchAll(WORD)];
  if (!marks.length) return { text: text.trim() };
  const pieces: { time: number; text: string }[] = [];
  const lead = text.slice(0, marks[0].index);
  if (lead.trim()) pieces.push({ time: lineTime, text: lead });
  marks.forEach((mark, index) => {
    const start = mark.index + mark[0].length;
    const end = marks[index + 1]?.index ?? text.length;
    pieces.push({ time: Math.max(0, toMs(mark[1], mark[2], mark[3]) - offset), text: text.slice(start, end) });
  });
  const words: LyricWord[] = [];
  for (const piece of pieces) {
    const body = piece.text.replace(/\s+/g, ' ');
    // Space before a word belongs to the word before it
    if (body.startsWith(' ') && words.length && !words[words.length - 1].text.endsWith(' ')) words[words.length - 1].text += ' ';
    const word = body.trimStart();
    if (word) words.push({ time: piece.time, text: word });
  }
  if (!words.length) return { text: '' };
  words[words.length - 1].text = words[words.length - 1].text.trimEnd();
  const last = marks[marks.length - 1];
  const closing = marks.length > 1 && !text.slice(last.index + last[0].length).trim();
  const end = closing ? pieces[pieces.length - 1].time : undefined;
  return { text: words.map(word => word.text).join(''), words, ...(end !== undefined && end >= words[words.length - 1].time ? { end } : {}) };
}

export function parseLrc(source: string): Lyrics {
  let offset = 0;
  const timed: LyricLine[] = [];
  const plain: LyricLine[] = [];
  for (const raw of source.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const tag = TAG.exec(line);
    if (tag && !/^\d/.test(tag[1])) {
      if (tag[1].toLowerCase() === 'offset' && /^[+-]?\d+$/.test(tag[2].trim()) && Math.abs(Number(tag[2].trim())) <= MAX_OFFSET_MS) offset = Number(tag[2].trim());
      continue;
    }
    // The run of timestamps the line starts with (space between them allowed): one in the text ("meet me at
    // [10:30]") is text
    const stamps: RegExpExecArray[] = [];
    for (const stamp of line.matchAll(TIME)) {
      const after = stamps.length ? stamps[stamps.length - 1].index + stamps[stamps.length - 1][0].length : 0;
      if (line.slice(after, stamp.index).trim()) break;
      stamps.push(stamp);
    }
    if (!stamps.length || stamps[0].index !== 0) {
      plain.push({ time: null, text: line });
      continue;
    }
    const last = stamps[stamps.length - 1];
    const rest = line.slice(last.index + last[0].length);
    // A repeated line has word times for one of its stamps, the one nearest its first word; the others get them shifted
    const times = stamps.map(each => toMs(each[1], each[2], each[3]));
    const word = [...rest.matchAll(WORD)][0];
    const sung = word ? toMs(word[1], word[2], word[3]) : 0;
    const own = times.reduce((best, each) => (Math.abs(each - sung) < Math.abs(best - sung) ? each : best));
    for (const each of times) {
      const time = Math.max(0, each - offset);
      timed.push({ time, ...parseWords(rest, time, offset - (each - own)) });
    }
  }
  if (!timed.length) return { synced: false, instrumental: false, lines: plain };
  timed.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  return { synced: true, instrumental: false, lines: timed };
}

// Whether text has LRC timestamps at the start of a line, as lyrics stored in an unsynced tag often do
export function looksLikeLrc(text: string): boolean {
  return /^\s*\[\d{1,3}:\d{1,2}([.:]\d{1,3})?\]/m.test(text);
}

function stamp(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  const hundredths = Math.floor((ms % 1000) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

// LRC text for lyrics: timed lines with enhanced word times when known (unless words is false, for players that
// would show the word tags as text), or the plain text when unsynced
export function formatLrc(lyrics: Lyrics, { words = true }: { words?: boolean } = {}): string {
  return lyrics.lines.map(line => {
    if (line.time === null) return line.text;
    const timed = words && line.words?.length;
    const body = timed ? line.words!.map(word => `<${stamp(word.time)}>${word.text}`).join('') + (line.end !== undefined ? `<${stamp(line.end)}>` : '') : line.text;
    return `[${stamp(line.time)}]${body}`;
  }).join('\n');
}

// Lyrics as plain text, one line each
export function plainText(lyrics: Lyrics): string {
  return lyrics.lines.map(line => line.text).join('\n');
}
