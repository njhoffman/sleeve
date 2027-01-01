import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { formatRef, type TrackPrefs, type TrackPrefsRecord } from '../core/prefs.ts';
import { DEFAULT_TIMEOUT_MS, fetchLyrics, queryForFile, type FetchOptions } from '../core/fetchLyrics.ts';
import { type Answer, type SongChecks, VERDICTS } from '../core/songChecks.ts';
import { listMp3s } from '../core/tagger.ts';
import type { ScoredCandidate } from '../core/types.ts';
import { type ListenOptions, listen, NotInstalled } from '../listen/ear.ts';
import { FEWEST_OTHERS, judge, median, OTHERS, type Verdict } from '../listen/judge.ts';
import { type Heard, type TimedLine, timedLines, wordsOf } from '../listen/letters.ts';
import { buildQuery, pickProviders } from './lyrics.ts';
import { describeCandidate, done, errStyle, formatOffset, type Io, outStyle, parseDuration, problem, warn } from './output.ts';
import { playerNamed, type TrackCommandOptions } from './prefs.ts';
import { findDoubtful } from './review.ts';
import { openStores, type Stores } from './stores.ts';
import { paint } from './style.ts';
import { forBatch } from './tag.ts';
import { UsageError } from './usage.ts';

// `sleeve check FILE`: listens to the song and says whether the lyrics shown are what is sung, when it is sure, and what
// to run when they are late, early or another song's. It changes nothing itself. With several files or a directory it goes
// through those whose lyrics are in doubt or reported, one at a time; each answer is stored, so the next run goes on from there.

export interface CheckOptions extends TrackCommandOptions {
  json?: boolean;
  // Over several files
  all?: boolean;
  again?: boolean;
  limit?: string;
}

export type Listen = (file: string, options: ListenOptions) => Promise<Heard>;

// Lyrics closer than this are called in time. What is heard can be most of a second off for a song (732 ms for one of 26 whose
// times were right), so a smaller difference says nothing.
export const IN_TIME_MS = 1000;
// The most lyrics listened for, those shown and the best of the others
const MOST_LYRICS = 8;
// Two texts are the same words when this share of the words of one are in the other, in order, and their times can be
// compared when this many lines begin alike
const SAME_WORDS = 0.6;
const FEWEST_TIMES = 4;

interface Timed {
  candidate: ScoredCandidate;
  lines: TimedLine[];
}

// How much later b's lines are than a's, in ms, when they are the same words; else null. However each splits its lines: the
// words are matched in order (their longest common subsequence), and the times taken where both begin a line.
export function timesApart(a: TimedLine[], b: TimedLine[]): number | null {
  const wordsIn = (lines: TimedLine[]) => lines.flatMap(line => line.words.map((word, index) => ({ word, time: index ? null : line.time })));
  const one = wordsIn(a), two = wordsIn(b), width = two.length + 1;
  // The most words in common from each pair of places on
  const common = new Uint16Array((one.length + 1) * width);
  for (let i = one.length - 1; i >= 0; i--) {
    for (let j = two.length - 1; j >= 0; j--) {
      common[i * width + j] = one[i].word === two[j].word ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  if (!one.length || common[0] < one.length * SAME_WORDS) return null;
  const apart: number[] = [];
  for (let i = 0, j = 0; i < one.length && j < two.length;) {
    if (one[i].word === two[j].word) {
      if (one[i].time !== null && two[j].time !== null) apart.push(two[j].time! - one[i].time!);
      i++;
      j++;
    } else if (common[(i + 1) * width + j] >= common[i * width + j + 1]) i++;
    else j++;
  }
  return apart.length >= FEWEST_TIMES ? median(apart) : null;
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

// The player whose offset counts when none is named: the one with an offset of its own for the track, which wins over the
// shared one there. With several, MPD, which plays files
export function playerOf(record: TrackPrefsRecord | null): string | undefined {
  const players = Object.keys(record?.players ?? {}).sort();
  return players.includes('mpd') ? 'mpd' : players[0];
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

function printAnswer(answer: Answer, shown: Timed | null, others: Timed[], player: string | undefined, io: Io): void {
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
  if (player) io.out(dim(`  Checked with ${player}'s offset, as ${player} shows them`));
  if (answer.verdict === 'right') return;
  io.out('Nothing is changed. To use this:');
  for (const command of answer.commands) io.out(`  ${command}`);
}

// The rules a stored answer was made by: a change to them (align.ts, judge.ts, what answerFor says) is another number here,
// and every file is listened to again when asked about
const RULES = 1;

interface Ready {
  player: string | undefined;
  shown: Timed | null;
  others: Timed[];
  offsetMs: number;
  texts: string[][];
  commandFor: (command: string, value: string) => string;
  // All that the answer depends on
  key: string;
  // Why there is nothing to listen for
  cannot: string | null;
}

// Everything but the listening
async function ready(file: string, options: CheckOptions, io: Io, fetchOptions: FetchOptions, stores: Stores): Promise<Ready> {
  const query = await buildQuery(file, options, fetchOptions.tags);
  const providers = pickProviders(options.providers);
  const timeoutMs = options.timeout ? parseDuration(options.timeout) : DEFAULT_TIMEOUT_MS;
  const { cache: _cache, prefs: _prefs, ...rest } = fetchOptions;
  const player = playerNamed(options.player) || playerOf(stores.prefs!.get(query));
  const lookup = (all: boolean) => fetchLyrics(query, { ...rest, providers, timeoutMs, all, ...(player ? { player } : {}), cache: stores.cache!, prefs: stores.prefs! });
  // What is shown, as a display looks it up: a file's own lyrics come before better ones online, which asking everyone ranks first
  const result = await lookup(false);
  const every = await lookup(true);
  for (const error of every.errors) warn(io, `${error.provider} failed: ${error.message}`);
  const shown = result.best ? distinct([result.best])[0] ?? null : null;
  const others = distinct([...every.candidates, ...every.rejected])
    .filter(timed => JSON.stringify(timed.lines) !== JSON.stringify(shown?.lines)).slice(0, MOST_LYRICS - 1);
  const texts = stores.cache!.otherSongs(query, OTHERS).map(lyrics => lyrics.lines.flatMap(line => wordsOf(line.text)));
  const names = (['artist', 'title', 'album', 'duration', 'providers'] as const).flatMap(name => options[name] ? [`--${name}=${quote(options[name])}`] : []);
  const { size, mtimeMs } = await stat(file);
  return {
    player, shown, others, offsetMs: result.offsetMs, texts,
    commandFor: (command, value) => ['sleeve', command, quote(file), value, ...(player && command === 'offset' ? [`--player=${player}`] : []), ...names].join(' '),
    key: createHash('sha256').update(JSON.stringify([RULES, size, mtimeMs, player ?? null, result.offsetMs, [shown, ...others].map(each => each && [formatRef(each.candidate), each.lines])])).digest('hex').slice(0, 24),
    cannot: !shown && !others.length ? 'No synced lyrics were found for it'
      : texts.length < FEWEST_OTHERS ? `It compares them with other songs' lyrics, and fewer than ${FEWEST_OTHERS} are stored yet (sleeve cache fill stores more)` : null
  };
}

// Listens, and stores the answer; throws NotInstalled when something it needs is missing
async function answered(file: string, { shown, others, offsetMs, texts, commandFor, key }: Ready, checks: SongChecks, hear: Listen, onProgress?: (share: number) => void): Promise<Answer> {
  // Listening uses half the cores for minutes: whatever else runs comes first
  if (hear === listen) os.setPriority(10);
  const heard = await hear(file, onProgress ? { onProgress } : {});
  const answer = answerFor(shown, offsetMs, others, timed => judge(heard, timed.lines, texts), commandFor);
  checks.put(file, key, answer);
  return answer;
}

function notInstalled(error: unknown, io: Io): number {
  if (!(error instanceof NotInstalled)) throw error;
  problem(io, `${error.message}: sleeve check needs ffmpeg and what just listen-install installs, in sleeve's directory`);
  return 2;
}

export type CheckDeps = FetchOptions & { checks?: SongChecks };

// Resolves to the exit code: 0 with an answer, 1 when it cannot tell
export async function checkCommand(file: string, options: CheckOptions, io: Io, deps: CheckDeps = {}, hear: Listen = listen): Promise<number> {
  const { checks: _checks, ...fetchOptions } = deps;
  const stores = openStores({ cache: true, prefs: true, checks: true }, deps);
  try {
    const song = await ready(file, options, io, fetchOptions, stores);
    const answer: Answer = song.cannot ? { verdict: 'unknown', reason: song.cannot } : await answered(file, song, stores.checks!, hear, progress(io));
    if (options.json) io.out(JSON.stringify(song.player ? { ...answer, player: song.player } : answer, null, 2));
    else printAnswer(answer, song.shown, song.others, song.player, io);
    return answer.verdict === 'unknown' ? 1 : 0;
  } catch (error) {
    return notInstalled(error, io);
  } finally {
    stores.close();
  }
}

// The files whose lyrics were reported. A report says which file played, or only the track (Spotify's): then the files with
// its title in their name are asked for their tags
async function reportedFiles(files: string[], prefs: TrackPrefs, tags: FetchOptions['tags']): Promise<string[]> {
  const reports = prefs.allReports();
  const paths = new Set(reports.flatMap(report => report.path ? [path.resolve(report.path)] : []));
  const titles = reports.filter(report => !report.path).map(report => report.title.toLowerCase());
  const found: string[] = [];
  for (const file of files) {
    if (paths.has(path.resolve(file))) found.push(file);
    else if (titles.some(title => path.basename(file).toLowerCase().includes(title))) {
      const query = await queryForFile(file, {}, tags).catch(() => null);
      if (query && prefs.get(query)?.reports) found.push(file);
    }
  }
  return found;
}

const SAID: Record<Answer['verdict'], string> = { right: 'right', offset: 'at other times', other: 'other lyrics sung', unknown: 'cannot tell' };

// Several files, or directories: those in doubt or reported (all: every one), each listened to once. Resolves to the exit
// code: 0, or 1 when a file failed
export async function checkManyCommand(paths: string[], options: CheckOptions, io: Io, deps: CheckDeps = {}, hear: Listen = listen): Promise<number> {
  const one = (['artist', 'title', 'album', 'duration'] as const).find(name => options[name] !== undefined);
  if (one) throw new UsageError(`--${one} is for a single file`);
  if (options.limit !== undefined && !/^[1-9]\d*$/.test(options.limit)) throw new UsageError(`Invalid --limit: ${options.limit} (a whole number, 1 or more)`);
  const limit = options.limit === undefined ? Infinity : Number(options.limit);
  const { checks: _checks, ...fetchOptions } = deps;
  const stores = openStores({ cache: true, prefs: true, checks: true }, deps);
  const tally = Object.fromEntries(VERDICTS.map(verdict => [verdict, 0])) as Record<Answer['verdict'], number>;
  let before = 0, failed = 0, left = 0, heardNow = 0;
  const style = outStyle(io), { dim, green, yellow } = paint(style);
  try {
    const files = await listMp3s(paths);
    let wanted = files;
    if (!options.all) {
      const reported = await reportedFiles(files, stores.prefs!, deps.tags);
      const doubtful = await findDoubtful(files, io, forBatch(pickProviders(options.providers)!), deps, stores);
      wanted = [...new Set([...reported, ...doubtful.map(report => report.file)])];
    }
    if (!wanted.length) {
      if (!options.json) io.out(files.length ? 'Nothing doubtful or reported here (--all listens to every file)' : 'No mp3 files here');
      return 0;
    }
    io.err(`${wanted.length} file${wanted.length === 1 ? '' : 's'} to check, at about half a song's length each; stop when you like, the next run goes on from there`);
    for (const file of wanted) {
      if (heardNow >= limit) {
        left++;
        continue;
      }
      let answer: Answer | null;
      try {
        const song = await ready(file, options, io, fetchOptions, stores);
        answer = options.again ? null : stores.checks!.get(file, song.key);
        if (answer) before++;
        else if (song.cannot) answer = { verdict: 'unknown', reason: song.cannot };
        else {
          answer = await answered(file, song, stores.checks!, hear);
          heardNow++;
        }
      } catch (error) {
        if (error instanceof NotInstalled) return notInstalled(error, io);
        failed++;
        warn(io, `${file}: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      tally[answer.verdict]++;
      if (options.json) {
        io.out(JSON.stringify({ file, ...answer }));
        continue;
      }
      const color = answer.verdict === 'right' ? green : answer.verdict === 'unknown' ? dim : yellow;
      io.out(`${color(SAID[answer.verdict].padEnd(17))}  ${file}`);
      if ('commands' in answer) for (const command of answer.commands) io.out(`    ${command}`);
    }
    io.err([...VERDICTS.filter(verdict => tally[verdict]).map(verdict => `${tally[verdict]} ${SAID[verdict]}`), ...(before ? [`${before} of them known from before`] : []), ...(failed ? [`${failed} failed`] : []), ...(left ? [`${left} left by --limit`] : [])].join(' · '));
    return failed ? 1 : 0;
  } finally {
    stores.close();
  }
}

// One file is checked whatever its lyrics; several, or a directory, by checkManyCommand
export async function checkPathsCommand(paths: string[], options: CheckOptions, io: Io): Promise<number> {
  const single = paths.length === 1 && !(await stat(paths[0]).catch(() => null))?.isDirectory();
  if (!single) return checkManyCommand(paths, options, io);
  const many = (['all', 'again', 'limit'] as const).find(name => options[name] !== undefined);
  if (many) throw new UsageError(`--${many} goes with several files or a directory`);
  return checkCommand(paths[0], options, io);
}
