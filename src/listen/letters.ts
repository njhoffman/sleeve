import type { LyricLine } from '../core/types.ts';

// What the model hears (MMS's forced aligner): a letter, or none (the blank, 0), every 20 ms. STAR is no letter of its own: it
// stands for anything at all, at no cost, and takes what is sung before and after the text looked for.

export const FRAME_MS = 20;
// The model's numbers for a to z, which it does not count in order
const NUMBERS: Record<string, number> = {
  a: 4, i: 5, e: 6, n: 7, o: 8, u: 9, t: 10, s: 11, r: 12, m: 13, k: 14, l: 15, d: 16, g: 17, h: 18, y: 19, b: 20, p: 21,
  w: 22, c: 23, v: 24, j: 25, z: 26, f: 27, q: 29, x: 30
};
export const BLANK = 0;
export const CLASSES = 31;
export const STAR = 31;

// The log probability of each class, CLASSES to a frame
export interface Heard {
  frames: number;
  scores: Float32Array;
}

export const numberOf = (letter: string): number => NUMBERS[letter];

// A line as the model could hear it: words of a to z, without accents, apostrophes or digits
export function wordsOf(text: string): string[] {
  return text.normalize('NFKD').toLowerCase().replace(/\([^)]*\d[^)]*\)/g, ' ').replace(/['’‘`\p{M}]/gu, '')
    .replace(/[^a-z]+/g, ' ').split(' ').filter(Boolean);
}

export interface TimedLine {
  time: number;
  words: string[];
}

// The lines that can be looked for: timed ones with words, and no credits ("Lyrics by: ...")
export function timedLines(lines: LyricLine[]): TimedLine[] {
  return lines.filter(line => line.time !== null && !/[:：]/.test(line.text))
    .map(line => ({ time: line.time!, words: wordsOf(line.text) })).filter(line => line.words.length > 0);
}

export const lettersIn = (words: string[]): number => words.reduce((sum, word) => sum + word.length, 0);
