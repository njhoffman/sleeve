import { alignWords } from './align.ts';
import { FRAME_MS, type Heard, lettersIn, type TimedLine } from './letters.ts';

// Whether a song sings these lyrics, and how far off their times are. Only a sure answer counts: the text is heard better than
// other songs' texts of the same length at the same times, and enough of its lines agree on how far off they are. Measured on
// 2027-01-01 (TODO.md): no other song's lyrics passed in 130 tries, while about three in ten right ones do not.

// The lyrics are looked for 30 s at a time, each part with 3 s to spare either way, so a text cannot drift over a gap
const PART_MS = 30_000;
const SPARE_MS = 3000;
// A line agrees when its own offset is this near the median, and this share has to
const NEAR_MS = 400;
const NEAR_SHARE = 0.35;
// Lyrics far off are found from a start nearer to where they belong; the sure answers have to agree
const STARTS = [0, -700, 700, -1500, 1500, -3000, 3000];
const AGREE_MS = 500;
// The other songs' texts to beat, every one, and the fewest that say anything
export const OTHERS = 7;
export const FEWEST_OTHERS = 5;
const FEWEST_LINES = 4;

export interface Verdict {
  // How much later the lines are sung than written, in ms (negative: sooner), as `sleeve offset` takes it
  offsetMs: number;
  // The share of the lines that agree on it
  agreeing: number;
}

export const median = (values: number[]): number => {
  const sorted = values.toSorted((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

interface Fit {
  score: number;
  offsets: number[];
}

function fit(heard: Heard, lines: TimedLine[]): Fit | null {
  let weighed = 0, counted = 0;
  const offsets: number[] = [];
  const end = Math.max(...lines.map(line => line.time));
  for (let start = 0; start <= end; start += PART_MS) {
    const part = lines.filter(line => line.time >= start && line.time < start + PART_MS);
    if (!part.length) continue;
    const from = Math.floor(Math.max(0, start - SPARE_MS) / FRAME_MS);
    const words = alignWords(heard, from, Math.floor((start + PART_MS + SPARE_MS) / FRAME_MS), part.flatMap(line => line.words));
    if (!words) continue;
    weighed += words.reduce((sum, word) => sum + word.score, 0) / words.length * part.length;
    counted += part.length;
    let first = 0;
    for (const line of part) {
      offsets.push((from + words[first].start) * FRAME_MS - line.time);
      first += line.words.length;
    }
  }
  return counted ? { score: weighed / counted, offsets } : null;
}

// Another song's words in these lines' places, as many letters to each
function inPlaceOf(lines: TimedLine[], words: string[]): TimedLine[] {
  let next = 0;
  return lines.map(line => {
    const wanted = lettersIn(line.words), taken: string[] = [];
    for (let letters = 0; letters < wanted; next++) {
      const word = words[next % words.length];
      taken.push(word);
      letters += word.length;
    }
    return { time: line.time, words: taken };
  });
}

function beatsAll(heard: Heard, lines: TimedLine[], score: number, texts: string[][]): boolean {
  let beaten = 0;
  for (const words of texts) {
    const other = fit(heard, inPlaceOf(lines, words));
    if (!other) continue;
    if (other.score >= score) return false;
    beaten++;
  }
  return beaten >= FEWEST_OTHERS;
}

// The verdict on lyrics, or null: cannot tell. others: the words of other songs.
export function judge(heard: Heard, lyrics: TimedLine[], others: string[][]): Verdict | null {
  const texts = others.filter(words => words.length).slice(0, OTHERS);
  if (texts.length < FEWEST_OTHERS) return null;
  const sure: Verdict[] = [];
  for (const moved of STARTS) {
    const lines = lyrics.map(line => ({ ...line, time: line.time + moved })).filter(line => line.time >= 0 && line.time < heard.frames * FRAME_MS);
    if (lines.length < FEWEST_LINES) continue;
    const found = fit(heard, lines);
    if (!found) continue;
    const middle = median(found.offsets);
    const agreeing = found.offsets.filter(offset => Math.abs(offset - middle) < NEAR_MS).length / found.offsets.length;
    if (agreeing < NEAR_SHARE) continue;
    if (!beatsAll(heard, lines, found.score, texts)) continue;
    sure.push({ offsetMs: middle + moved, agreeing });
  }
  const offsets = sure.map(each => each.offsetMs);
  if (!sure.length || Math.max(...offsets) - Math.min(...offsets) > AGREE_MS) return null;
  return { offsetMs: Math.round(median(offsets)), agreeing: Math.max(...sure.map(each => each.agreeing)) };
}
