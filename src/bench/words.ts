import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseLrc } from '../core/lrc.ts';
import { wordSyncedLines } from '../core/providers/lrclib.ts';
import type { LyricLine } from '../core/types.ts';
import { ESTIMATE, wordTimings, type EstimateShape } from '../now/lines.ts';

// How far `?words=estimate` puts each word from where it is sung: LRCLIB records with word times (their JSON, as
// /api/get/{id} gives them, one file each, in the folder given) are the truth. Each line keeps its own time and its
// next line's, its words are taken away and estimated, and every word's estimated start is compared with its real one.
// Only the shapes are compared, not the lines' times, so one source's line timing does not count against the estimate.
// The records are lyrics and stay out of the repository (they live in ~/.cache/sleeve/word-truth/records).
//
//   just bench-words [folder] [--grid]
//
// Without --grid only the default shape (ESTIMATE) and a few named ones are measured; with it, a grid of shapes, best
// first by median error.

type Sample = { line: LyricLine; next: number | null; truth: number[] };

// The start of each word between spaces: syllables ("Hel", "lo ") are one word, at the first one's time
function truthStarts(line: LyricLine): number[] {
  const starts: number[] = [];
  let open = true;
  for (const word of line.words ?? []) {
    if (open) starts.push(word.time);
    open = /\s$/.test(word.text);
  }
  return starts;
}

export function samples(records: unknown[]): Sample[] {
  const out: Sample[] = [];
  for (const record of records as Array<{ lyricsfile?: string; syncedLyrics?: string }>) {
    if (!record.lyricsfile) continue;
    const lines = wordSyncedLines(record.lyricsfile, record.syncedLyrics ? parseLrc(record.syncedLyrics).lines : []);
    if (!lines) continue;
    lines.forEach((line, at) => {
      if (!line.words?.length || line.time === null) return;
      const truth = truthStarts(line);
      const bare: LyricLine = { time: line.time, text: line.text };
      if (wordTimings(bare, 0, null).length !== truth.length) return;
      const next = lines.slice(at + 1).find(other => other.time !== null)?.time ?? null;
      out.push({ line: bare, next, truth });
    });
  }
  return out;
}

export interface Score {
  words: number;
  median: number;
  p75: number;
  p90: number;
  within100: number;
  within250: number;
  within500: number;
}

export function score(set: Sample[], shape: EstimateShape): Score {
  const errors: number[] = [];
  for (const sample of set) {
    const guess = wordTimings(sample.line, 0, sample.next, shape);
    // The first word starts with the line in every shape: only the rest tell shapes apart
    sample.truth.forEach((real, at) => { if (at > 0) errors.push(Math.abs(guess[at].start - real)); });
  }
  errors.sort((a, b) => a - b);
  const at = (share: number) => errors[Math.min(errors.length - 1, Math.floor(errors.length * share))] ?? 0;
  const within = (ms: number) => errors.filter(error => error <= ms).length / Math.max(1, errors.length);
  return { words: errors.length, median: at(0.5), p75: at(0.75), p90: at(0.9), within100: within(100), within250: within(250), within500: within(500) };
}

function label(shape: EstimateShape): string {
  return `${shape.weight} ${shape.msPerChar}ms pause ${shape.pause} hold ${shape.lastHold}`;
}

function row(name: string, result: Score): string {
  const share = (value: number) => `${Math.round(value * 100)}%`.padStart(4);
  return `${name.padEnd(42)} median ${String(Math.round(result.median)).padStart(5)}  p75 ${String(Math.round(result.p75)).padStart(5)}  p90 ${String(Math.round(result.p90)).padStart(5)}  <=100 ${share(result.within100)}  <=250 ${share(result.within250)}  <=500 ${share(result.within500)}`;
}

function grid(): EstimateShape[] {
  const out: EstimateShape[] = [];
  for (const weight of ['letters', 'syllables'] as const) {
    for (const msPerChar of [60, 80, 100, 120, 150, 200, 250, 400]) {
      for (const pause of weight === 'letters' ? [0, 2, 4, 8] : [0, 0.5, 1, 2]) {
        for (const lastHold of [0, 0.5, 1, 2]) out.push({ weight, msPerChar, pause, lastHold });
      }
    }
  }
  return out;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const folder = args.find(arg => !arg.startsWith('--')) ?? path.join(process.env.HOME ?? '', '.cache/sleeve/word-truth/records');
  const files = readdirSync(folder).filter(name => name.endsWith('.json'));
  const set = samples(files.map(name => JSON.parse(readFileSync(path.join(folder, name), 'utf8')) as unknown));
  console.log(`${files.length} records, ${set.length} lines with word times`);
  if (args.includes('--grid')) {
    const results = grid().map(shape => ({ shape, result: score(set, shape) })).sort((a, b) => a.result.median - b.result.median || a.result.p90 - b.result.p90);
    console.log(row(`default: ${label(ESTIMATE)}`, score(set, ESTIMATE)));
    for (const { shape, result } of results.slice(0, 15)) console.log(row(label(shape), result));
  } else {
    console.log(row(`default: ${label(ESTIMATE)}`, score(set, ESTIMATE)));
  }
}
