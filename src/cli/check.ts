import os from 'node:os';
import { formatRef } from '../core/prefs.ts';
import { DEFAULT_TIMEOUT_MS, fetchLyrics, type FetchOptions } from '../core/fetchLyrics.ts';
import type { ScoredCandidate } from '../core/types.ts';
import { type ListenOptions, listen, NotInstalled } from '../listen/ear.ts';
import { FEWEST_OTHERS, judge, median, OTHERS, type Verdict } from '../listen/judge.ts';
import { type Heard, type TimedLine, timedLines, wordsOf } from '../listen/letters.ts';
import { buildQuery, pickProviders } from './lyrics.ts';
import { describeCandidate, done, errStyle, formatOffset, type Io, outStyle, parseDuration, problem, warn } from './output.ts';
import type { TrackCommandOptions } from './prefs.ts';
import { openStores } from './stores.ts';
import { paint } from './style.ts';

// `sleeve check FILE`: listens to the song and says whether the lyrics shown are what is sung, when it is sure, and what
// to run when they are late, early or another song's. It changes nothing itself.

export interface CheckOptions extends TrackCommandOptions {
  json?: boolean;
}

export type Listen = (file: string, options: ListenOptions) => Promise<Heard>;

// Lyrics closer than this are called in time. What is heard can be most of a second off for a song (732 ms for one of 26 whose
// times were right), so a smaller difference says nothing.
export const IN_TIME_MS = 1000;
// The most lyrics listened for, those shown and the best of the others
const MOST_LYRICS = 8;
// Two texts are the same words when this share of the lines of one are in the other
const SAME_WORDS = 0.6;

export type Answer =
  // The lyrics shown are sung, and in time
  | { verdict: 'right'; lyrics: string; offsetMs: number }
  // They are sung, but at other times: the offset that puts them right
  | { verdict: 'offset'; lyrics: string; offsetMs: number; commands: string[] }
  // Others are sung
  | { verdict: 'other'; lyrics: string; offsetMs: number; commands: string[] }
  | { verdict: 'unknown'; reason: string };

interface Timed {
  candidate: ScoredCandidate;
  lines: TimedLine[];
}

// How much sooner a's lines are than b's, in ms, when they are the same words; else null
export function timesApart(a: TimedLine[], b: TimedLine[]): number | null {
  const times = new Map<string, number[]>();
  for (const line of b) times.set(line.words.join(''), [...times.get(line.words.join('')) ?? [], line.time]);
  const apart = a.flatMap(line => {
    const others = times.get(line.words.join(''));
    return others ? [others.map(time => time - line.time).reduce((near, each) => Math.abs(each) < Math.abs(near) ? each : near)] : [];
  });
  return apart.length >= a.length * SAME_WORDS ? median(apart) : null;
}

const quote = (text: string) => /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;

// To the nearest 50 ms: no answer is finer than that
const rounded = (ms: number) => Math.round(ms / 50) * 50;

// What was heard, against the lyrics shown (at the offset they are shown with) and then the others, best first
export function answerFor(shown: Timed | null, offsetMs: number, others: Timed[], judged: (timed: Timed) => Verdict | null, commandFor: (command: string, value: string) => string): Answer {
  const found = shown && judged(shown);
  if (shown && found) {
    const lyrics = formatRef(shown.candidate), ms = rounded(found.offsetMs);
    return Math.abs(found.offsetMs - offsetMs) <= IN_TIME_MS
      ? { verdict: 'right', lyrics, offsetMs }
      : { verdict: 'offset', lyrics, offsetMs: ms, commands: [commandFor('offset', String(ms))] };
  }
  const sung = others.flatMap(timed => {
    const verdict = judged(timed);
    return verdict ? [{ timed, verdict }] : [];
  });
  // The same words at the same times as lyrics that are sung: those shown are sung too
  for (const { timed, verdict } of shown ? sung : []) {
    const apart = timesApart(shown!.lines, timed.lines);
    if (apart !== null && Math.abs(verdict.offsetMs + apart - offsetMs) <= IN_TIME_MS) return { verdict: 'right', lyrics: formatRef(shown!.candidate), offsetMs };
  }
  const best = sung.find(({ verdict }) => Math.abs(verdict.offsetMs) <= IN_TIME_MS) ?? sung[0];
  if (!best) return { verdict: 'unknown', reason: 'None of the lyrics found could be made out well enough in the song' };
  const ref = formatRef(best.timed.candidate), late = Math.abs(best.verdict.offsetMs) > IN_TIME_MS, ms = late ? rounded(best.verdict.offsetMs) : 0;
  return { verdict: 'other', lyrics: ref, offsetMs: ms, commands: [commandFor('pick', quote(ref)), ...(late ? [commandFor('offset', String(ms))] : [])] };
}

// Once each: several sources often have the very same lyrics
function distinct(candidates: ScoredCandidate[]): Timed[] {
  const seen = new Set<string>();
  return candidates.filter(candidate => candidate.lyrics.synced && candidate.reported !== 'wrong')
    .map(candidate => ({ candidate, lines: timedLines(candidate.lyrics.lines) }))
    .filter(({ lines }) => {
      const key = JSON.stringify(lines);
      return lines.length > 0 && !seen.has(key) && seen.add(key);
    });
}

function progress(io: Io): (share: number) => void {
  const style = errStyle(io);
  // A line for each quarter; a terminal gets its first at once, as the song takes minutes
  if (style.tty) io.err(paint(style).dim('Listening to the song, which takes about half its length...'));
  let quarter = 0;
  return share => {
    const now = Math.floor(share * 4);
    if (now > quarter && now < 4) io.err(paint(style).dim(`  ${now * 25}% heard`));
    quarter = now;
  };
}

function printAnswer(answer: Answer, shown: Timed | null, others: Timed[], io: Io): void {
  if (answer.verdict === 'unknown') {
    io.out(`Cannot tell. ${answer.reason}`);
    return;
  }
  const { dim } = paint(outStyle(io));
  const candidate = [...(shown ? [shown] : []), ...others].find(timed => formatRef(timed.candidate) === answer.lyrics)!.candidate;
  if (answer.verdict === 'right') done(io, `The lyrics shown are what is sung, and in time (to within a second)`);
  else if (answer.verdict === 'offset') io.out(`The lyrics shown are what is sung, but not at these times: ${formatOffset(answer.offsetMs)} puts them right`);
  else io.out(`${shown ? 'The lyrics shown could not be made out in the song; these' : 'These'} are what is sung${answer.offsetMs ? `, at an offset of ${formatOffset(answer.offsetMs)}` : ''}`);
  io.out(dim(`  ${answer.lyrics}  ${describeCandidate(candidate)}`));
  if (answer.verdict === 'right') return;
  io.out('Nothing is changed. To use this:');
  for (const command of answer.commands) io.out(`  ${command}`);
}

// Resolves to the exit code: 0 with an answer, 1 when it cannot tell
export async function checkCommand(file: string, options: CheckOptions, io: Io, fetchOptions: FetchOptions = {}, hear: Listen = listen): Promise<number> {
  const query = await buildQuery(file, options, fetchOptions.tags);
  const providers = pickProviders(options.providers);
  const timeoutMs = options.timeout ? parseDuration(options.timeout) : DEFAULT_TIMEOUT_MS;
  const { cache: _cache, prefs: _prefs, ...rest } = fetchOptions;
  const stores = openStores({ cache: true, prefs: true }, fetchOptions);
  const finish = (answer: Answer, shown: Timed | null = null, others: Timed[] = []): number => {
    if (options.json) io.out(JSON.stringify(answer, null, 2));
    else printAnswer(answer, shown, others, io);
    return answer.verdict === 'unknown' ? 1 : 0;
  };
  try {
    const result = await fetchLyrics(query, { ...rest, providers, timeoutMs, all: true, cache: stores.cache!, prefs: stores.prefs! });
    for (const error of result.errors) warn(io, `${error.provider} failed: ${error.message}`);
    const shown = result.best ? distinct([result.best])[0] ?? null : null;
    const others = distinct([...(result.best ? [result.best] : []), ...result.candidates, ...result.rejected])
      .filter(timed => JSON.stringify(timed.lines) !== JSON.stringify(shown?.lines)).slice(0, MOST_LYRICS - 1);
    if (!shown && !others.length) return finish({ verdict: 'unknown', reason: 'No synced lyrics were found for it' });
    const texts = stores.cache!.otherSongs(query, OTHERS).map(lyrics => lyrics.lines.flatMap(line => wordsOf(line.text)));
    if (texts.length < FEWEST_OTHERS) {
      return finish({ verdict: 'unknown', reason: `It compares them with other songs' lyrics, and fewer than ${FEWEST_OTHERS} are stored yet (sleeve cache fill stores more)` });
    }
    // Listening uses half the cores for minutes: whatever else runs comes first
    if (hear === listen) os.setPriority(10);
    let heard: Heard;
    try {
      heard = await hear(file, { onProgress: progress(io) });
    } catch (error) {
      if (!(error instanceof NotInstalled)) throw error;
      problem(io, `${error.message}: sleeve check needs ffmpeg and what just listen-install installs, in sleeve's directory`);
      return 2;
    }
    const names = (['artist', 'title', 'album', 'duration', 'providers'] as const).flatMap(name => options[name] ? [`--${name}=${quote(options[name])}`] : []);
    const commandFor = (command: string, value: string) => ['sleeve', command, quote(file), value, ...names].join(' ');
    return finish(answerFor(shown, result.offsetMs, others, timed => judge(heard, timed.lines, texts), commandFor), shown, others);
  } finally {
    stores.close();
  }
}
