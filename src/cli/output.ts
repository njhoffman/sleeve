import { MAX_OFFSET_MS } from '../core/defaults.ts';
import { formatRef } from '../core/refs.ts';
import type { ScoredCandidate } from '../core/types.ts';
import { wordSource } from '../now/lines.ts';
import { gradientBar, paint, PLAIN, table, type Cell, type Paint, type StreamStyle } from './style.ts';
import { UsageError } from './usage.ts';

// What the commands share to read and print: where output goes, how candidates, times and offsets look and are given.
// Nothing here looks lyrics up or opens the database, so a command that only talks to sleeved (ctl, line) starts fast.

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  // What each stream can show; without them, plain
  styles?: { out: StreamStyle; err: StreamStyle };
  // Writes to the terminal with no newline, for a line redrawn in place
  live?: (text: string) => unknown;
}

export const outStyle = (io: Io) => io.styles?.out ?? PLAIN;
export const errStyle = (io: Io) => io.styles?.err ?? PLAIN;

// Something that went wrong without ending the command
export function warn(io: Io, text: string): void {
  const style = errStyle(io);
  io.err(style.rich ? `${paint(style).yellow('warning:')} ${text}` : text);
}

// What ended it, in a command's own words
export function problem(io: Io, text: string): void {
  const style = errStyle(io);
  io.err(style.rich ? `${paint(style).red('error:')} ${text}` : text);
}

// A command having done what was asked
export function done(io: Io, text: string): void {
  io.out(paint(outStyle(io)).green(text));
}

export const FORMATS = ['lrc', 'plain'];

// "177", "177.5" (seconds) or "2:57" to milliseconds
export function parseDuration(text: string): number {
  const clock = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(text.trim());
  const seconds = clock ? Number(clock[1]) * 60 + Number(clock[2]) : Number(text);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new UsageError(`Invalid duration: ${text} (use seconds, like 177, or m:ss, like 2:57)`);
  return Math.round(seconds * 1000);
}

export function clock(ms: number | undefined): string {
  if (!ms) return '?:??';
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// "+250ms", "-1200ms"
export function formatOffset(ms: number): string {
  return `${ms > 0 ? '+' : ''}${ms}ms`;
}

// estimate: lines without word times are filled by word length (sleeve now --estimate-words)
function candidateKind(candidate: ScoredCandidate, estimate = false): string {
  const { lyrics } = candidate;
  const kind = lyrics.instrumental ? 'instrumental' : `${lyrics.synced ? 'synced' : 'unsynced'}, ${lyrics.lines.length} line${lyrics.lines.length === 1 ? '' : 's'}`;
  const timed = wordSource(candidate, estimate);
  return `${kind}${timed === 'estimated' ? ', words estimated' : timed ? `, word timing${timed === candidate.provider ? '' : ` from ${timed}`}` : ''}`;
}

const candidateTrack = ({ track }: ScoredCandidate) => `${track.artist} - ${track.title}${track.album ? ` (${track.album})` : ''}`;

export function describeCandidate(candidate: ScoredCandidate, paints?: Paint, estimate = false): string {
  const { track } = candidate;
  const name = candidateTrack(candidate);
  const after = ` ${clock(track.durationMs)}, ${candidateKind(candidate, estimate)}, score ${candidate.score.toFixed(2)}${candidate.cachedAt ? ', cached' : ''}`;
  const reported = candidate.reported ? `, reported ${candidate.reported}` : '';
  if (!paints) return `${candidate.provider}: ${name}${after}${reported}`;
  return `${paints.cyan(`${candidate.provider}:`)} ${paints.bold(name)}${paints.dim(after)}${reported ? paints.red(reported) : ''}`;
}

const SCORE_BAR_WIDTH = 8;

// Candidates as a table for a terminal: a mark, the number and ref to pick them by, how well each matched, and the rest
export function candidateRows(list: ScoredCandidate[], style: StreamStyle, { shown, rejectedFrom = list.length, notes }: {
  shown?: ScoredCandidate | null; rejectedFrom?: number; notes?: (candidate: ScoredCandidate) => string;
} = {}): string[] {
  const paints = paint(style);
  const rows: Cell[][] = list.map((candidate, index) => {
    const rejected = index >= rejectedFrom;
    const quiet = (text: string): Cell => (rejected ? { text, style: paints.dim } : text);
    const facts = [rejected ? 'rejected' : '', candidateKind(candidate), candidate.cachedAt ? 'cached' : '', notes?.(candidate) ?? ''].filter(Boolean).join(', ');
    return [
      candidate === shown ? { text: '*', style: paints.green } : ' ',
      String(index + 1),
      { text: formatRef(candidate), style: rejected ? paints.dim : paints.cyan },
      `${gradientBar(candidate.score, SCORE_BAR_WIDTH, style.depth)} ${candidate.score.toFixed(2)}`,
      quiet(candidateTrack(candidate)),
      quiet(clock(candidate.track.durationMs)),
      { text: `${facts}${candidate.reported ? `${facts ? ', ' : ''}reported ${candidate.reported}` : ''}`, style: candidate.reported ? paints.red : paints.dim }
    ];
  });
  return table(rows, { right: [1, 5], flex: 4, columns: style.columns, gap: 2 });
}

// Milliseconds (250, -1200, 250ms) or seconds (2.5s, -1.2s, +2 s), as whole milliseconds
const OFFSET = /^([+-]?)(\d+(?:\.\d+)?)\s*(ms|s)?$/;

export function parseOffset(text: string): number {
  const match = OFFSET.exec(text.trim());
  const invalid = () => new UsageError(`Invalid offset: ${text} (milliseconds like 250 or -1200, or seconds like 2.5s)`);
  if (!match) throw invalid();
  const [, sign, number, unit] = match;
  const ms = unit === 's' ? Math.round(Number(number) * 1000) : Number(number);
  if (!Number.isInteger(ms)) throw invalid();
  if (ms > MAX_OFFSET_MS) throw new UsageError(`Offset too large: ${text} (at most ${MAX_OFFSET_MS / 60_000} minutes either way)`);
  return sign === '-' ? -ms : ms;
}

export const looksLikeOffset = (text: string) => OFFSET.test(text.trim());
