import type { LyricWord, Lyrics } from './types.ts';

// Word times from one source laid over another's lines: the lines shown keep their own text and times (a pick, an offset
// and reports are about them), and take the times of the matching words of the source, shifted by the difference in
// line start. Sources transcribe the same song a little differently ("Pulling the puzzles apart" against "Pullin' your
// puzzles apart", a backing "(ooh)" on one side only), so matching goes by word:
//
// - Words are equal without case, accents, apostrophes or hyphens, with "-in'" the same as "-ing", or one letter apart
//   when both have four or more.
// - Two lines match when most of their words do, in order (Dice share of at least MIN_LINE_SIMILARITY), and start no
//   more than MAX_SHIFT_MS apart. Lines are paired in order, as many as possible, then the most alike, then the closest.
// - A paired line's words take the times of the words they equal; the rest are spread evenly between the times on
//   either side (the line's start before the first, the next line's start after the last). Each word stays the line's
//   own text, up to the next word, so the words concatenated are the line's text. The source line's end, shifted the
//   same, becomes the line's end.
// - A time more than LATE_MS into the line after is of another line of the song: the sources split a verse differently, and
//   a line that repeats its words took some sung later. It is left out, as if its word had no pair, and the end with it.
//
// Fewer than half the sung lines paired means other lyrics or another version: then nothing is laid over.

// Whether a source's words can be trusted for its line: each has text and a time, the times never go back, the first is
// at most EARLY_MS before the line, and joined they are the line's text (spaces aside). Words that fail are dropped by
// the provider and the line keeps its own text: "I love you" with "love" untimed must not become "I you".
const EARLY_MS = 1000;

// Lyrics timed word by word: at least half their sung lines (those with text) have words. A few lines with words in
// lyrics otherwise timed by line (a lyricsfile or yrc whose words mostly did not fit) do not make them word-timed: they
// rank as line-timed, and words from another source are laid over the rest (overlayWords skips lines with words).
export const WORD_TIMED_SHARE = 0.5;

export function wordTimed(lyrics: Lyrics): boolean {
  const sung = lyrics.lines.filter(line => line.text.trim());
  return sung.length > 0 && sung.filter(line => line.words?.length).length >= sung.length * WORD_TIMED_SHARE;
}

export function wordsFit(line: { time: number; text: string }, words: Array<{ time: unknown; text: unknown }>): words is LyricWord[] {
  if (!words.length) return false;
  let last = line.time - EARLY_MS;
  for (const word of words) {
    if (typeof word.text !== 'string' || !word.text.trim() || typeof word.time !== 'number' || !Number.isFinite(word.time) || word.time < last) return false;
    last = word.time;
  }
  const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();
  return squeeze((words as LyricWord[]).map(word => word.text).join('')) === squeeze(line.text);
}

export const MAX_SHIFT_MS = 15_000;
export const MIN_LINE_SIMILARITY = 0.6;
const MIN_SHARE = 0.5;
const LATE_MS = 1000;
// A word after the last timed one, with no next line to end at, takes this long
const TAIL_WORD_MS = 400;

export function wordKey(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').replace(/ing$/, 'in');
}

function oneApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

export function sameWord(a: string, b: string): boolean {
  return a === b || (a.length >= 4 && b.length >= 4 && oneApart(a, b));
}

// The line's text split after each run of spaces: "Come up, to" is "Come ", "up, ", "to"
function pieces(text: string): string[] {
  return text.trim().split(/(?<=\s)(?=\S)/);
}

// The pairs of equal words, in order, as many as there can be: [index in a, index in b]
function wordPairs(a: string[], b: string[]): Array<[number, number]> {
  const best: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i][j] = a[i] && b[j] && sameWord(a[i], b[j]) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
    }
  }
  const out: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] && b[j] && sameWord(a[i], b[j]) && best[i][j] === best[i + 1][j + 1] + 1) out.push([i++, j++]);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return out;
}

type Target = { at: number; time: number; texts: string[]; keys: string[] };
type Source = { time: number; words: LyricWord[]; keys: string[]; end?: number };

function targets(lyrics: Lyrics): Target[] {
  return lyrics.lines.flatMap((line, at) => {
    if (line.time === null || line.words?.length) return [];
    const texts = pieces(line.text);
    const keys = texts.map(wordKey);
    return keys.some(Boolean) ? [{ at, time: line.time, texts, keys }] : [];
  });
}

// The source's lines with words, each word its spoken part: a piece of punctuation alone (richsync's ",") is left out
function sources(lyrics: Lyrics): Source[] {
  return lyrics.lines.flatMap(line => {
    const words = (line.words ?? []).filter(word => wordKey(word.text));
    return line.time !== null && words.length ? [{ time: line.time, words, keys: words.map(word => wordKey(word.text)), ...(line.end !== undefined ? { end: line.end } : {}) }] : [];
  });
}

function similarity(target: Target, source: Source): number {
  const spoken = target.keys.filter(Boolean).length;
  return (2 * wordPairs(target.keys, source.keys).length) / (spoken + source.keys.length);
}

// The lines paired in order: the most pairs, then the most alike, then the closest in time
function linePairs(mine: Target[], theirs: Source[]): Array<[Target, Source]> {
  const weight = (a: Target, b: Source) => {
    const apart = Math.abs(a.time - b.time);
    if (apart > MAX_SHIFT_MS) return 0;
    const alike = similarity(a, b);
    return alike >= MIN_LINE_SIMILARITY ? 1e9 + Math.round(alike * 1e6) * 10 - apart : 0;
  };
  const weights = mine.map(a => theirs.map(b => weight(a, b)));
  const best: number[][] = Array.from({ length: mine.length + 1 }, () => new Array<number>(theirs.length + 1).fill(0));
  for (let i = mine.length - 1; i >= 0; i--) {
    for (let j = theirs.length - 1; j >= 0; j--) {
      const both = weights[i][j];
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], both ? both + best[i + 1][j + 1] : 0);
    }
  }
  const out: Array<[Target, Source]> = [];
  for (let i = 0, j = 0; i < mine.length && j < theirs.length;) {
    const both = weights[i][j];
    if (both && best[i][j] === both + best[i + 1][j + 1]) out.push([mine[i++], theirs[j++]]);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return out;
}

// Every word's time: its pair's where it has one, the rest spread evenly between the times on either side; stray when a
// pair's time was another line's
function wordTimes(target: Target, source: Source, end: number | null): { times: number[]; stray: boolean } {
  const shift = target.time - source.time;
  const known: Array<number | null> = target.texts.map(() => null);
  for (const [i, j] of wordPairs(target.keys, source.keys)) known[i] = source.words[j].time + shift;
  const stray = end !== null && known.some(time => time !== null && time > end + LATE_MS);
  if (stray) known.forEach((time, at) => { if (time !== null && time > end + LATE_MS) known[at] = null; });
  const times: number[] = [];
  for (let i = 0; i < known.length;) {
    if (known[i] !== null) {
      times.push(Math.max(known[i]!, times.at(-1) ?? target.time));
      i++;
      continue;
    }
    let next = i;
    while (next < known.length && known[next] === null) next++;
    const from = times.at(-1) ?? target.time;
    const count = next - i;
    const to = next < known.length ? Math.max(from, known[next]!) : Math.max(from, end ?? from + (count + 1) * TAIL_WORD_MS);
    // The first word of a line without a time of its own starts with the line
    const first = times.length === 0;
    for (let k = 0; k < count; k++) times.push(Math.round(first ? from + ((to - from) * k) / count : from + ((to - from) * (k + 1)) / (count + 1)));
    i = next;
  }
  return { times, stray };
}

// The target with the source's word times on every line that pairs, or null when none does (or too few)
export function overlayWords(target: Lyrics, source: Lyrics): Lyrics | null {
  if (!target.synced) return null;
  const mine = targets(target);
  const theirs = sources(source);
  if (!mine.length || !theirs.length) return null;
  const sung = target.lines.filter(line => line.time !== null && wordKey(line.text)).length;
  const paired = linePairs(mine, theirs);
  if (paired.length < sung * MIN_SHARE) return null;
  const out = [...target.lines];
  for (const [line, from] of paired) {
    const end = target.lines.slice(line.at + 1).find(next => next.time !== null)?.time ?? null;
    const { times, stray } = wordTimes(line, from, end);
    const ends = from.end !== undefined && !stray ? from.end + line.time - from.time : undefined;
    out[line.at] = {
      ...target.lines[line.at], text: target.lines[line.at].text.trim(), words: line.texts.map((text, at) => ({ time: times[at], text })),
      ...(ends !== undefined && ends >= times[times.length - 1] ? { end: ends } : {})
    };
  }
  return { ...target, lines: out };
}
