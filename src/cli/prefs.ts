import { DEFAULT_TIMEOUT_MS, fetchLyrics, type FetchOptions } from '../core/fetchLyrics.ts';
import { formatRef, offsetApplies, parseRef, sameCandidate, samePick, type TrackOffset, type TrackPrefs, type TrackPrefsRecord } from '../core/prefs.ts';
import type { Candidate, LyricsResult, TrackQuery } from '../core/types.ts';
import { buildQuery, describeCandidate, done, errStyle, formatOffset, parseDuration, pickProviders, problem, type Io } from './lyrics.ts';
import { paint } from './style.ts';
import { openStores } from './stores.ts';
import { UsageError } from './usage.ts';

// `sleeve pick` (show these lyrics for a track from now on) and `sleeve offset` (shift them in time). The track
// comes from a file or --artist and --title, as for `sleeve lyrics`; candidates are looked up the same way,
// through the cache, so a number from `sleeve lyrics --all` names the same candidate here.

export interface TrackCommandOptions {
  artist?: string;
  title?: string;
  album?: string;
  duration?: string;
  providers?: string;
  timeout?: string;
  reset?: boolean;
  none?: boolean;
  instrumental?: boolean;
  // sleeve offset: the player whose own offset to show or set (mpd, spotify); without it, the shared one
  player?: string;
}

const name = (query: TrackQuery) => `${query.artist} - ${query.title}`;

async function withTrack<T>(file: string | undefined, options: TrackCommandOptions, fetchOptions: FetchOptions,
  use: (query: TrackQuery, prefs: TrackPrefs, lookup: (all: boolean) => Promise<LyricsResult>) => Promise<T>): Promise<T> {
  const query = await buildQuery(file, options, fetchOptions.tags);
  const providers = pickProviders(options.providers);
  const timeoutMs = options.timeout ? parseDuration(options.timeout) : DEFAULT_TIMEOUT_MS;
  const { cache: _cache, prefs: _prefs, ...rest } = fetchOptions;
  const stores = openStores({ cache: true, prefs: true }, fetchOptions);
  const lookup = (all: boolean) => fetchLyrics(query, {
    ...rest, providers, timeoutMs, all, ...(stores.cache ? { cache: stores.cache } : {}), prefs: stores.prefs!
  });
  try {
    return await use(query, stores.prefs!, lookup);
  } finally {
    stores.close();
  }
}

// [file] <ref>, or [file] alone with --reset, --none or --instrumental
export async function pickCommand(args: string[], options: TrackCommandOptions, io: Io, fetchOptions: FetchOptions = {}): Promise<number> {
  const flags = [options.reset && '--reset', options.none && '--none', options.instrumental && '--instrumental'].filter(Boolean);
  if (flags.length > 1) throw new UsageError(`Give only one of ${flags.join(', ')}`);
  const wanted = flags.length ? 0 : 1;
  if (args.length < wanted || args.length > wanted + 1) {
    throw new UsageError(flags.length ? `Give at most a file with ${flags[0]}` : 'Give a candidate (provider:id, or a number from sleeve lyrics --all), after the file if there is one');
  }
  const file = args.length > wanted ? args[0] : undefined;
  const choice = flags.length ? undefined : args.at(-1)!;
  return withTrack(file, options, fetchOptions, async (query, prefs, lookup) => {
    if (options.none || options.instrumental) {
      prefs.setMark(query, options.none ? 'none' : 'instrumental');
      done(io, `Marked ${name(query)} as ${options.none ? 'having no correct lyrics' : 'instrumental'}; lyrics already in its file stay there`);
      return 0;
    }
    if (choice === undefined) {
      done(io, prefs.clearPick(query) ? `Removed the pick for ${name(query)}` : `No pick for ${name(query)}`);
      return 0;
    }
    const ref = /^\d+$/.test(choice) ? null : parseRef(choice);
    if (!ref && !/^\d+$/.test(choice)) throw new UsageError(`Invalid candidate: ${choice} (use provider:id, or a number from sleeve lyrics --all)`);
    const result = await lookup(true);
    const listed = [...result.candidates, ...result.rejected];
    const candidate = ref ? listed.find(item => sameCandidate(item, ref)) : listed[Number(choice) - 1];
    if (!candidate) {
      problem(io, `No candidate ${choice} for ${name(query)}; list them with sleeve lyrics --all`);
      for (const error of result.errors) io.err(paint(errStyle(io)).dim(`  ${error.provider} failed: ${error.message}`));
      return 1;
    }
    prefs.setPick(query, candidate);
    done(io, `Picked ${formatRef(candidate)} for ${name(query)}: ${describeCandidate(candidate)}`);
    return 0;
  });
}

// "250", "+250", "-1200", "250ms" to milliseconds
// Milliseconds (250, -1200, 250ms) or seconds (2.5s, -1.2s, +2 s), as whole milliseconds
const OFFSET = /^([+-]?)(\d+(?:\.\d+)?)\s*(ms|s)?$/;

export function parseOffset(text: string): number {
  const match = OFFSET.exec(text.trim());
  const invalid = () => new UsageError(`Invalid offset: ${text} (milliseconds like 250 or -1200, or seconds like 2.5s)`);
  if (!match) throw invalid();
  const [, sign, number, unit] = match;
  const ms = unit === 's' ? Math.round(Number(number) * 1000) : Number(number);
  if (!Number.isInteger(ms)) throw invalid();
  return sign === '-' ? -ms : ms;
}

const looksLikeOffset = (text: string) => OFFSET.test(text.trim());

// Every offset stored for the track, a line each: the shared one, then each player's own
function describeOffsets(record: TrackPrefsRecord | null, best: Candidate, track: string): string[] {
  const line = (who: string, offset: TrackOffset) => `${who} offset ${formatOffset(offset.ms)} for ${formatRef(offset)}${offsetApplies(best, offset)
    ? ` (${track})` : samePick(best, offset) ? ', whose times have changed since; not applied' : `, which is not the lyrics shown now (${formatRef(best)}); not applied`}`;
  return [
    ...(record?.offset ? [line('Shared', record.offset)] : []),
    ...Object.entries(record?.players ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([player, offset]) => line(player, offset))
  ];
}

// [file] [ms]: sets the offset, or shows them without ms; --reset removes it. 0 removes it too. --player NAME is that
// player's own offset (mpd, spotify), else the one shared by every player without its own.
export async function offsetCommand(args: string[], options: TrackCommandOptions, io: Io, fetchOptions: FetchOptions = {}): Promise<number> {
  if (args.length > 2) throw new UsageError('Give a file and an offset in milliseconds');
  const value = args.length && looksLikeOffset(args.at(-1)!) ? args.at(-1)! : undefined;
  const files = value === undefined ? args : args.slice(0, -1);
  if (files.length > 1) throw new UsageError(`Invalid offset: ${args.at(-1)} (milliseconds like 250 or -1200, or seconds like 2.5s)`);
  const player = options.player?.trim() ?? '';
  if (options.player !== undefined && !/^[A-Za-z][\w.-]*$/.test(player)) throw new UsageError(`Invalid player: ${options.player} (a name like mpd or spotify)`);
  const whose = player ? `${player}'s offset` : 'the shared offset';
  if (options.reset && value !== undefined) throw new UsageError('Give an offset or --reset, not both');
  const ms = value === undefined ? undefined : parseOffset(value);
  return withTrack(files[0], options, fetchOptions, async (query, prefs, lookup) => {
    if (options.reset || (ms === 0 && !player)) {
      done(io, prefs.clearOffset(query, player) ? `Removed ${whose} for ${name(query)}` : `No ${player ? `${player} offset` : 'shared offset'} for ${name(query)}`);
      return 0;
    }
    const result = await lookup(false);
    if (!result.best) {
      problem(io, `No lyrics found for ${name(query)}, so nothing to offset`);
      return 1;
    }
    if (ms !== undefined) {
      // A player's 0 is kept only against a shared offset, which it stands in for
      const shared = prefs.get(query)?.offset;
      if (ms === 0 && !(shared && offsetApplies(result.best, shared))) prefs.clearOffset(query, player);
      else prefs.setOffset(query, ms, result.best, player);
      done(io, `Offset ${formatOffset(ms)}${player ? ` for ${player}` : ', shared,'} on ${formatRef(result.best)} (${name(query)})`);
      return 0;
    }
    const lines = describeOffsets(prefs.get(query), result.best, name(query));
    if (!lines.length) io.out(`No offset for ${name(query)}`);
    else for (const line of lines) io.out(line);
    return 0;
  });
}
