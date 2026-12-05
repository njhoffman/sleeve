import type { LyricLine, LyricsResult, ScoredCandidate } from '../core/types.ts';

// Which line of synced lyrics plays at a position, with the user's offset applied. Free of Node imports, so the
// daemon, the CLI and a browser client share it.

export interface CurrentLine {
  // -1 before the first line
  index: number;
  line: LyricLine | null;
  // When the line starts, the offset applied (ms)
  time: number | null;
}

// The line playing at positionMs, with lyrics shifted by the result's offsetMs (positive: later)
export function lineAt(result: LyricsResult | null, positionMs: number): CurrentLine {
  const lyrics = result?.best?.lyrics;
  if (!lyrics?.synced) return { index: -1, line: null, time: null };
  const offset = result!.offsetMs;
  let index = -1;
  for (let at = 0; at < lyrics.lines.length; at++) {
    if ((lyrics.lines[at].time ?? 0) + offset > positionMs) break;
    index = at;
  }
  return index < 0 ? { index, line: null, time: null } : { index, line: lyrics.lines[index], time: lyrics.lines[index].time! + offset };
}

// Where the line after the one playing at positionMs starts (ms into the track, offset applied); null after the
// last line or without synced lyrics
export function nextLineTime(result: LyricsResult | null, positionMs: number): number | null {
  const lyrics = result?.best?.lyrics;
  if (!lyrics?.synced) return null;
  const next = lyrics.lines[lineAt(result, positionMs).index + 1];
  return next ? next.time! + result!.offsetMs : null;
}

// Where the words' times come from, for showing: the provider of the lyrics shown when they are its own, the one lending
// them (wordsFrom), 'estimated' when synced lines are filled by word length (estimate), or null for whole lines
export function wordSource(candidate: ScoredCandidate, estimate = false): string | null {
  if (candidate.lyrics.lines.some(line => line.words?.length)) return candidate.wordsFrom?.provider ?? candidate.provider;
  return estimate && candidate.lyrics.synced && !candidate.lyrics.instrumental ? 'estimated' : null;
}

// How lyrics are timed: words (word times of their own or borrowed, on any line), lines, unsynced; null for nothing to
// time (instrumental, no lines). For the page's badge and `sleeve line --split`.
export type LyricsTiming = 'words' | 'lines' | 'unsynced';

export function lyricsTiming(candidate: ScoredCandidate | null | undefined): LyricsTiming | null {
  if (!candidate || candidate.lyrics.instrumental || !candidate.lyrics.lines.length) return null;
  if (!candidate.lyrics.synced) return 'unsynced';
  return candidate.lyrics.lines.some(line => line.words?.length) ? 'words' : 'lines';
}

// Word-by-word timing for the line playing. A line with its own word times (enhanced LRC) uses them; any other line
// can have them estimated: the line split at its spaces, its time spread over the words by their length. A line that
// says when it ends (`end`) ends its last word, or the estimate, there; otherwise ends are capped at MAX_MS_PER_CHAR per
// character, so a long gap before the next line (an instrumental break) does not stretch the last word or the estimate
// over it. Either way nothing runs past the next line's start.

export const MAX_MS_PER_CHAR = 250;
// A line's pace when nothing comes after it to time it by
const LAST_LINE_MS_PER_CHAR = 90;

// How an estimate spreads a line's time over its words (src/bench/words.ts measures shapes against real word times):
// at most msPerChar a letter for the whole line; each word's share by its letters or its syllables, plus `pause` (in
// the same units) after a word ending in punctuation, and the last word `lastHold` times its own share more.
export interface EstimateShape {
  msPerChar: number;
  weight: 'letters' | 'syllables';
  pause: number;
  lastHold: number;
}

// Measured 2026-12-04 on 500 LRCLIB records with word times (23,736 lines, `just bench-words`): the median error of a word's
// start fell from 248 ms (250 ms a letter, letters alone) to 202, p90 from 1221 to 946, words within 500 ms from 71% to 78%.
// Syllables did no better than letters.
export const ESTIMATE: EstimateShape = { msPerChar: 120, weight: 'letters', pause: 2, lastHold: 0.5 };

// Vowel groups, a silent final "e" left out: "yellow" 2, "time" 1 (a rough count: "lovely" is 3)
export function syllables(text: string): number {
  const word = text.toLowerCase().replace(/[^a-z]/g, '');
  const groups = word.replace(/(?<=[^aeiouy].*[^aeiouy])e$/, '').match(/[aeiouy]+/g)?.length ?? 0;
  return Math.max(1, groups);
}

// Each piece's share of the line, and the line's letters
function shares(texts: string[], shape: EstimateShape): number[] {
  return texts.map((text, at) => {
    const base = shape.weight === 'syllables' ? syllables(text) : letters(text);
    const paused = /[,;:.!?)\u2014-]\s*$/.test(text) ? shape.pause : 0;
    return base * (at === texts.length - 1 ? 1 + shape.lastHold : 1) + paused;
  });
}

export interface WordTiming {
  // The word with the space after it; the texts concatenated are the line's text
  text: string;
  // ms into the track, the offset applied
  start: number;
  end: number;
}

// The line's pieces for word highlighting: its own words, or else its text split after each run of spaces
export function wordTexts(line: LyricLine): string[] {
  if (line.words?.length) return line.words.map(word => word.text);
  return line.text.match(/\S+\s*/g) ?? [];
}

const letters = (text: string) => Math.max(1, text.replace(/\s/g, '').length);

// When each piece of wordTexts(line) starts and ends, with the offset applied; nextLineTime is where the line after it
// starts (offset applied, as nextLineTime() gives it), or null after the last line. [] for a line without a time.
export function wordTimings(line: LyricLine, offsetMs: number, nextLineTime: number | null, shape: EstimateShape = ESTIMATE): WordTiming[] {
  if (line.time === null) return [];
  const lineStart = line.time + offsetMs;
  const texts = wordTexts(line);
  const limit = nextLineTime ?? Infinity;
  const lineEnd = line.end !== undefined ? Math.min(limit, line.end + offsetMs) : undefined;
  if (line.words?.length) {
    // Never earlier than the line or the word before it, so odd times still fill left to right
    const starts: number[] = [];
    line.words.forEach((word, at) => starts.push(Math.max(word.time + offsetMs, at ? starts[at - 1] : lineStart)));
    return texts.map((text, at) => {
      const start = starts[at];
      const end = at + 1 < starts.length ? starts[at + 1] : lineEnd ?? Math.min(limit, start + letters(text) * MAX_MS_PER_CHAR);
      return { text, start, end: Math.max(start, end) };
    });
  }
  const count = texts.reduce((sum, text) => sum + letters(text), 0);
  const span = lineEnd !== undefined
    ? Math.max(0, lineEnd - lineStart)
    : nextLineTime === null
      ? count * LAST_LINE_MS_PER_CHAR
      : Math.min(Math.max(0, nextLineTime - lineStart), count * shape.msPerChar);
  const weights = shares(texts, shape);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let done = 0;
  return texts.map((text, at) => {
    const start = lineStart + span * done / total;
    done += weights[at];
    return { text, start, end: lineStart + span * done / total };
  });
}

// The word being sung at positionMs, from the line's own word times (never estimated): the last one started, kept
// through the gap after it until the next word or line, trimmed. null when the line playing has no word times; '' before
// its first word.
export function wordAt(result: LyricsResult | null, positionMs: number): string | null {
  const current = lineAt(result, positionMs);
  if (!current.line?.words?.length) return null;
  const timings = wordTimings(current.line, result!.offsetMs, nextLineTime(result, positionMs));
  const started = timings.filter(timing => timing.start <= positionMs);
  return started.length ? started.at(-1)!.text.trim() : '';
}

// The line playing at positionMs split where singing has got to: sung, the words already started, and rest, those still
// to come, so sung + rest is the line. Only by the line's own word times: a line without them is all rest, as is the
// time before its first word. null with no line playing.
export function splitAt(result: LyricsResult | null, positionMs: number): { sung: string; rest: string } | null {
  const current = lineAt(result, positionMs);
  if (!current.line?.text.trim()) return null;
  if (!current.line.words?.length) return { sung: '', rest: current.line.text };
  const timings = wordTimings(current.line, result!.offsetMs, nextLineTime(result, positionMs));
  const started = timings.filter(timing => timing.start <= positionMs).length;
  return { sung: timings.slice(0, started).map(timing => timing.text).join(''), rest: timings.slice(started).map(timing => timing.text).join('') };
}

// Every word of synced lyrics as the page fills it: start and end (ms, the offset applied), its line (an index into
// the lyrics' lines), whether its times are the source's own or estimated, and the word itself, trimmed. Lines with no
// text have no words. [] without synced lyrics.
export interface WordRow {
  start: number;
  end: number;
  line: number;
  timing: 'source' | 'estimate';
  text: string;
}

export function wordRows(result: LyricsResult | null, shape: EstimateShape = ESTIMATE): WordRow[] {
  const lyrics = result?.best?.lyrics;
  if (!lyrics?.synced) return [];
  const offset = result!.offsetMs;
  return lyrics.lines.flatMap((line, index) => {
    if (line.time === null || !line.text.trim()) return [];
    const next = lyrics.lines.slice(index + 1).find(other => other.time !== null);
    const timing = line.words?.length ? 'source' as const : 'estimate' as const;
    return wordTimings(line, offset, next ? next.time! + offset : null, shape)
      .filter(word => word.text.trim())
      .map(word => ({ start: Math.round(word.start), end: Math.round(word.end), line: index, timing, text: word.text.trim() }));
  });
}

// Tap to sync: pressed as a line or word starts in the song, the start shown nearest positionMs (the offset applied) is
// taken as the one meant, and the offset that puts it there is the answer. Lines with word times offer their words'
// starts, the rest their own. null without synced lyrics, or with no start within TAP_WINDOW_MS.
export const TAP_WINDOW_MS = 10_000;

export interface Tapped {
  offsetMs: number;
  // The line taken, and the word when it was one
  line: string;
  word?: string;
}

export function tapOffset(result: LyricsResult | null, positionMs: number, windowMs = TAP_WINDOW_MS): Tapped | null {
  const lyrics = result?.best?.lyrics;
  if (!lyrics?.synced) return null;
  const offset = result!.offsetMs;
  let nearest: { time: number; line: string; word?: string; distance: number } | null = null;
  for (const line of lyrics.lines) {
    if (line.time === null || !line.text.trim()) continue;
    const starts = line.words?.length ? line.words.map(word => ({ time: word.time, word: word.text.trim() })) : [{ time: line.time }];
    for (const start of starts) {
      const distance = Math.abs(start.time + offset - positionMs);
      if (!nearest || distance < nearest.distance) nearest = { ...start, line: line.text.trim(), distance };
    }
  }
  if (!nearest || nearest.distance > windowMs) return null;
  return { offsetMs: Math.round(positionMs - nearest.time), line: nearest.line, ...(nearest.word ? { word: nearest.word } : {}) };
}

// How much of a word is sung at positionMs: 0 before it starts, 1 once it ends
export function wordFill(word: WordTiming, positionMs: number): number {
  if (positionMs >= word.end) return 1;
  if (positionMs < word.start) return 0;
  return (positionMs - word.start) / (word.end - word.start);
}
