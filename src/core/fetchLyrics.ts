import pkg from '../../package.json' with { type: 'json' };
import type { LyricsCache } from './cache.ts';
import { ProviderQuota, QuotaExhausted } from './quota.ts';
import { gluedLyrics, rankCandidates, scoreCandidate, THRESHOLD, typicalDuration } from './match.ts';
import { lrclib } from './providers/lrclib.ts';
import { embedded, sidecar } from './providers/local.ts';
import { musixmatch } from './providers/musixmatch.ts';
import { netease } from './providers/netease.ts';
import { asUntimed, keepsOut, reportFor, withoutWords } from './reports.ts';
import { overlayWords, wordTimed } from './words.ts';
import { latinCandidate, latinCandidates } from './script.ts';
import { formatRef, offsetApplies, offsetFor, sameCandidate, samePick, type CandidateRef, type TrackPrefs, type TrackPrefsRecord } from './prefs.ts';
import { networkDown, type Provider, type ProviderContext } from './providers/provider.ts';
import { musicMetadataReader } from './tags/musicMetadata.ts';
import type { FileTags, TagReader } from './tags/reader.ts';
import type { Candidate, LyricsResult, ProviderError, ScoredCandidate, TrackQuery } from './types.ts';
import { heldTimeout } from './throttle.ts';

// Lyrics for a track from every provider, each a fallback for the others. Local providers (an .lrc next to the
// file, the file's own tags) run first; when one of them has synced lyrics, those are the answer and nothing
// goes online unless `all` asks for every candidate. Online providers run in parallel, each with its own
// timeout, and a provider that fails or times out is reported in errors without holding up the rest. With a
// cache, an online provider's stored answer for the track stands in for asking it, and every answer it gives
// (found or not) is stored; `refresh` asks again and replaces what is stored. A provider that fails is reported, and
// what it found before, at any age, stands in.
//
// With prefs, the user's pick for the track is the answer, even under the threshold, as long as its provider is
// among those asked. Without `all` nothing else is asked: an online pick is the copy stored with it, a local
// one is read from its file again (an edited .lrc counts). With `all` every provider runs as usual and the
// pick goes first. A pick that is no longer there (its file gone) is reported in errors and the ranking
// stands. The offset for the candidate shown comes back as offsetMs (for a file's own
// lyrics, only while their times are those it was set against); the lyrics themselves are not shifted.
//
// Word times: when the lyrics shown (the best, or the pick) are synced without words, the providers that can give words
// (Provider.words) are asked too, if they were not already, and the words of the best candidate that has them are laid
// over the lines shown (src/core/words.ts; wordsFrom names it). The lines shown stay as they are, so a file's own
// lyrics, a pick and an offset keep their meaning. The lyrics without words come first through onPartial. `words: false`
// asks no one for them (sleeve tag, which keeps no word times); words already among the candidates are laid over anyway.
//
// A track the user marked (no right lyrics, or instrumental) has no answer: nothing is asked, the file's own lyrics
// included, since those may be the wrong ones. With `all` every provider runs, so there is something to pick from.
//
// onPartial hears the result so far whenever an online provider answers while others are still out, once
// something passes the threshold: a display can show it instead of waiting on a slow or retrying provider.
//
// Lyrics the user reported (src/core/reports.ts) are out of the ranking, listed with the rejected, and do not stop the
// online providers being asked. When nothing is left but lyrics whose times were reported, their words are shown untimed.
//
// Every candidate, a pick included, is held to Latin script before it is scored (src/core/script.ts): lines in
// another alphabet are dropped, and lyrics or tracks mostly in one are left out. The cache keeps what the
// provider said, so the rule applies to answers stored before it too.

// Musixmatch asks only with the user's key (src/core/providers/musixmatch.ts): without one it answers nothing
export const DEFAULT_PROVIDERS: Provider[] = [sidecar, embedded, lrclib, musixmatch, netease];
export const DEFAULT_TIMEOUT_MS = 10_000;

export interface FetchOptions {
  providers?: Provider[];
  // Per provider, in milliseconds
  timeoutMs?: number;
  // Ask every provider, even after a local file gave synced lyrics
  all?: boolean;
  fetch?: typeof fetch;
  tags?: TagReader;
  userAgent?: string;
  signal?: AbortSignal;
  cache?: LyricsCache;
  // Ask online providers even when the cache has their answer, and store the new one
  refresh?: boolean;
  // The user's picks and offsets
  prefs?: TrackPrefs;
  // The result so far, each time an online provider answers before the last one (see above)
  onPartial?: (result: LyricsResult) => void;
  // Ask the providers with word times when the lyrics shown have none (default true; see above)
  words?: boolean;
  // The player playing the track (mpd, spotify): its own offset wins over the shared one (prefs.ts)
  player?: string;
  // Told what each provider asked said (from the cache or anew), as it answers; and of each left out by its daily limit.
  // A provider not told of was not asked (the file's own lyrics sufficed, a pick, no API key).
  onAnswer?: (answer: ProviderAnswer) => void;
}

export const USER_AGENT = `sleeve/${pkg.version} (https://github.com/njhoffman/sleeve)`;

// One read per file for every provider that asks
function memoized(reader: TagReader): TagReader {
  const reads = new Map<string, Promise<FileTags>>();
  return {
    read(file: string) {
      if (!reads.has(file)) reads.set(file, reader.read(file));
      return reads.get(file)!;
    }
  };
}

function message(error: unknown, signal: AbortSignal): string {
  if (signal.aborted && signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError') return 'timed out';
  return error instanceof Error ? error.message : String(error);
}

// One provider's part in a lookup: the candidates it gave (scored; none when it found nothing), or that it failed (offline:
// for want of a network), or that its daily limit left it out
export type ProviderAnswer =
  | { provider: string; candidates: ScoredCandidate[] }
  | { provider: string; failed: true; offline: boolean }
  | { provider: string; limited: true };

// Why an online provider cannot be asked in this lookup: no API key (unavailable) or its daily limit used up (limited)
type NotAsked = 'unavailable' | 'limited';

type RunOptions = Required<Pick<FetchOptions, 'timeoutMs' | 'fetch' | 'userAgent'>> & {
  tags: TagReader; signal?: AbortSignal; cache?: LyricsCache; refresh?: boolean; quota?: ProviderQuota; words?: boolean;
  onAnswer?: (answer: ProviderAnswer) => void;
  // The providers that cannot be asked: only their stored answers are read
  notAsked?: Map<string, NotAsked>;
};

// A cache that cannot be read or written is reported once per lookup and otherwise ignored
function cached(provider: Provider, query: TrackQuery, options: RunOptions, errors: ProviderError[]): Candidate[] | null {
  if (!options.cache || provider.local || options.refresh) return null;
  try {
    const answer = options.cache.get(provider.name, query);
    return answer ? answer.candidates.map(candidate => ({ ...candidate, cachedAt: answer.fetchedAt })) : null;
  } catch (error) {
    errors.push({ provider: 'cache', message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

// For a provider that cannot be asked, or failed when it was: its stored answer, a found one at any age (what it once had beats nothing), even
// with refresh
function storedOnly(provider: Provider, query: TrackQuery, options: RunOptions, errors: ProviderError[]): Candidate[] | null {
  if (!options.cache) return null;
  try {
    const answer = options.cache.get(provider.name, query, { anyAge: true });
    return answer ? answer.candidates.map(candidate => ({ ...candidate, cachedAt: answer.fetchedAt })) : null;
  } catch (error) {
    errors.push({ provider: 'cache', message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

// Thrown by ask() for a provider that cannot be asked and has nothing stored
class NothingStored extends Error {
  why: NotAsked;

  constructor(why: NotAsked) {
    super(why);
    this.why = why;
  }
}

function store(provider: Provider, query: TrackQuery, candidates: Candidate[], options: RunOptions, errors: ProviderError[]): void {
  if (!options.cache || provider.local) return;
  try {
    options.cache.put(provider.name, query, candidates);
  } catch (error) {
    errors.push({ provider: 'cache', message: error instanceof Error ? error.message : String(error) });
  }
}

function readPrefs(prefs: TrackPrefs | undefined, query: TrackQuery, errors: ProviderError[]): TrackPrefsRecord | null {
  if (!prefs) return null;
  try {
    return prefs.get(query);
  } catch (error) {
    errors.push({ provider: 'prefs', message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

// Without a duration in the query, the candidates scored again against the one most of them share
function byTypicalDuration(query: TrackQuery, candidates: ScoredCandidate[]): ScoredCandidate[] {
  if (query.durationMs) return candidates;
  const typical = typicalDuration(candidates);
  return typical === undefined ? candidates : candidates.map(candidate => scoreCandidate(query, candidate, typical));
}

// The candidates with the pinned one first, wherever the ranking put it, and the offset for whichever is shown
function finish(candidates: ScoredCandidate[], rejected: ScoredCandidate[], pinned: ScoredCandidate | null, record: (TrackPrefsRecord & { offset: { shared?: boolean } | null }) | null, errors: ProviderError[]): LyricsResult {
  // The first of the rejected that passed but for its times, when nothing else is left to show
  const mistimed = candidates.length || pinned ? undefined : rejected.find(candidate => candidate.reported === 'mistimed' && candidate.score >= THRESHOLD);
  const ref = pinned ? { provider: pinned.provider, id: pinned.id ?? '' } : null;
  const others = (candidate: ScoredCandidate) => !ref || !sameCandidate(candidate, ref);
  const ranked = pinned ? [pinned, ...candidates.filter(others)] : candidates;
  const best = ranked[0] ?? (mistimed ? asUntimed(mistimed) : null);
  const applies = Boolean(record?.offset && best && offsetApplies(best, record.offset));
  return {
    best, candidates: ranked, rejected: rejected.filter(others), errors, pinned: Boolean(pinned), offsetMs: applies ? record!.offset!.ms : 0,
    ...(applies ? { offsetScope: record!.offset!.shared === false ? 'player' as const : 'shared' as const } : {})
  };
}

const hasWords = (candidate: ScoredCandidate) => wordTimed(candidate.lyrics);

// The lyrics shown with the words of the first of sources (best first) whose words fit them, or as they are
function withWords(shown: ScoredCandidate, sources: ScoredCandidate[]): ScoredCandidate {
  // Lyrics whose word times were reported borrow none either
  if (!shown.lyrics.synced || hasWords(shown) || shown.reported === 'words') return shown;
  for (const source of sources) {
    if (source === shown || sameCandidate(source, { provider: shown.provider, id: shown.id ?? '' }) || !hasWords(source)) continue;
    const lyrics = overlayWords(shown.lyrics, source.lyrics);
    if (lyrics) return { ...shown, lyrics, wordsFrom: { provider: source.provider, ...(source.id !== undefined ? { id: source.id } : {}) } };
  }
  return shown;
}

// Every provider in parallel; progress hears the candidates and errors so far after each one that answers
// while others are still out
type Progress = (candidates: ScoredCandidate[], errors: ProviderError[]) => void;

async function run(providers: Provider[], query: TrackQuery, options: RunOptions, progress?: Progress) {
  const errors: ProviderError[] = [];
  const answered: ScoredCandidate[] = [];
  // The providers that failed, whatever their stored answers stood in with
  const fellBack = new Set<string>();
  let pending = providers.length;
  const results = await Promise.all(providers.map(async provider => {
    const before = errors.length;
    let limited = false;
    let silent = false;
    const candidates = await ask(provider).catch((error: unknown) => {
      // No key and nothing stored: neither asked nor reported, as if not among the providers
      if (error instanceof NothingStored && error.why === 'unavailable') silent = true;
      else if (!(error instanceof QuotaExhausted) && !(error instanceof NothingStored)) throw error;
      else limited = true;
      return [];
    });
    const scored = candidates.map(candidate => scoreCandidate(query, candidate));
    if (options.onAnswer && !silent) {
      const failure = errors.slice(before).find(error => error.provider === provider.name);
      options.onAnswer(limited ? { provider: provider.name, limited: true }
        : failure && (!scored.length || fellBack.has(provider.name)) ? { provider: provider.name, failed: true, offline: Boolean(failure.offline) }
        : { provider: provider.name, candidates: scored });
    }
    answered.push(...scored);
    if (--pending > 0) progress?.([...answered], [...errors]);
    return candidates;
  }));
  return { candidates: results.flat().map(candidate => scoreCandidate(query, candidate)), errors };

  async function ask(provider: Provider): Promise<Candidate[]> {
    const why = options.notAsked?.get(provider.name);
    if (why) {
      const kept = storedOnly(provider, query, options, errors);
      if (kept) return latinCandidates(kept);
      throw new NothingStored(why);
    }
    const stored = cached(provider, query, options, errors);
    if (stored) return latinCandidates(stored);
    // Stands still while the provider's requests wait their turn at a throttled fetch (a fill's or a tag run's)
    const timeout = heldTimeout(options.timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout.signal, options.signal]) : timeout.signal;
    timeout.hold(signal);
    let partial = false;
    const context: ProviderContext = {
      fetch: options.fetch, signal, userAgent: options.userAgent, tags: options.tags, ...(options.quota ? { quota: options.quota } : {}),
      ...(options.words === false ? { words: false } : {}),
      timeLeft: timeout.left,
      partial: (error?: unknown) => {
        partial = true;
        if (error !== undefined) errors.push({ provider: provider.name, message: message(error, signal), ...(networkDown(error) ? { offline: true } : {}) });
      }
    };
    try {
      const candidates = await Promise.race([
        provider.search(query, context),
        // A provider that ignores its signal still ends its turn at the timeout
        new Promise<never>((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      ]);
      if (!partial) store(provider, query, candidates, options, errors);
      return latinCandidates(candidates);
    } catch (error) {
      // What it once answered stands in, past its time too: a plan that ended, no network, a refresh that failed
      const kept = storedOnly(provider, query, options, errors);
      // A daily limit reached in this lookup: left out from here on as below, not a failure to ask about again (run()
      // takes it as nothing found)
      if (error instanceof QuotaExhausted) {
        if (!kept) throw error;
        return latinCandidates(kept);
      }
      errors.push({ provider: provider.name, message: message(error, signal), ...(networkDown(error) ? { offline: true } : {}) });
      fellBack.add(provider.name);
      return latinCandidates(kept ?? []);
    }
  }
}

// The quota kept in the cache's database, one per cache
const quotas = new WeakMap<LyricsCache, ProviderQuota>();
export function quotaOf(cache: LyricsCache | undefined): ProviderQuota | undefined {
  if (!cache) return undefined;
  let quota = quotas.get(cache);
  if (!quota) quotas.set(cache, quota = new ProviderQuota(cache.database));
  return quota;
}

// Whether the quota leaves a provider out now; a database that cannot be read leaves it in
function blocked(quota: ProviderQuota | undefined, provider: Provider): boolean {
  if (!quota || provider.local) return false;
  try {
    return quota.blocked(provider.name, 'lyrics') !== null;
  } catch {
    return false;
  }
}

export async function fetchLyrics(query: TrackQuery, options: FetchOptions = {}): Promise<LyricsResult> {
  // A provider that cannot be asked now (no API key, its daily limit used up) is not asked, so nothing it would answer is
  // stored as "none" and the lookup is not taken as failed. With a cache its stored answers still count, a found one at
  // any age (storedOnly), so lyrics from a service no longer paid for stay; without one it is left out.
  const quota = quotaOf(options.cache);
  const listed = options.providers ?? DEFAULT_PROVIDERS;
  const notAsked = new Map<string, NotAsked>();
  for (const provider of listed) {
    if (provider.local) continue;
    if (provider.unavailable?.()) notAsked.set(provider.name, 'unavailable');
    else if (blocked(quota, provider)) notAsked.set(provider.name, 'limited');
  }
  const providers = options.cache ? listed : listed.filter(provider => !notAsked.has(provider.name));
  if (!options.cache) {
    for (const provider of listed) if (notAsked.get(provider.name) === 'limited') options.onAnswer?.({ provider: provider.name, limited: true });
  }
  const settings: RunOptions = {
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    fetch: options.fetch ?? globalThis.fetch,
    userAgent: options.userAgent ?? USER_AGENT,
    tags: memoized(options.tags ?? musicMetadataReader),
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.cache ? { cache: options.cache } : {}),
    ...(quota ? { quota } : {}),
    ...(options.words === false ? { words: false } : {}),
    ...(options.refresh ? { refresh: true } : {}),
    ...(notAsked.size && options.cache ? { notAsked } : {}),
    // Each provider's candidates as ranking sees them: the user's reports applied, and scored against the typical length
    // when the query has none (a reported record is not what the provider "had")
    ...(options.onAnswer ? {
      onAnswer: (answer: ProviderAnswer) => options.onAnswer!('candidates' in answer
        ? { provider: answer.provider, candidates: byTypicalDuration(query, answer.candidates).map(flagged) }
        : answer)
    } : {})
  };
  const errors: ProviderError[] = [];
  const prefsRecord = readPrefs(options.prefs, query, errors);
  // The offset that counts here: the player's own, else the shared one
  const applied = offsetFor(prefsRecord, options.player);
  const record = prefsRecord ? { ...prefsRecord, offset: applied } : null;
  const mark = record?.mark;
  if (mark && !options.all) return { best: null, candidates: [], rejected: [], errors, pinned: true, offsetMs: 0, marked: mark };
  const stored = record?.pick ?? null;
  // A pick in another alphabet is no pick
  const pick = stored ? latinCandidate(stored) : null;
  const pickedProvider = pick ? providers.find(provider => provider.name === pick.provider) : undefined;
  const ref: CandidateRef | null = pick && pickedProvider ? { provider: pick.provider, id: pick.id ?? '' } : null;
  const gone = () => errors.push({ provider: 'prefs', message: `picked ${formatRef(pick!)} is no longer there; ranking as usual` });
  const onFile = new Set(providers.filter(provider => provider.local).map(provider => provider.name));
  const reports = record?.reports ?? [];
  const flagged = (candidate: ScoredCandidate): ScoredCandidate => {
    const kind = reportFor(candidate, reports, onFile.has(candidate.provider));
    return kind === 'words' ? withoutWords(candidate) : kind ? { ...candidate, reported: kind } : candidate;
  };
  const passes = (candidate: ScoredCandidate) => candidate.score >= THRESHOLD && !keepsOut(candidate.reported);
  // The providers to ask for words for lyrics shown without them, of those not asked already
  const wordProviders = (shown: ScoredCandidate | undefined, asked: Provider[]) =>
    options.words !== false && shown?.lyrics.synced && !hasWords(shown) && shown.reported !== 'words'
      ? providers.filter(provider => provider.words && !provider.local && !asked.includes(provider))
      : [];
  const wordSources = async (shown: ScoredCandidate, asked: Provider[]) => {
    const wanted = wordProviders(shown, asked);
    if (!wanted.length) return [];
    const found = await run(wanted, query, settings);
    errors.push(...found.errors);
    return rankCandidates(found.candidates.map(flagged).filter(passes));
  };

  if (ref && !options.all) {
    let pinned: ScoredCandidate | null;
    if (pickedProvider!.local) {
      const read = await run([pickedProvider!], query, settings);
      errors.push(...read.errors);
      pinned = read.candidates.find(candidate => samePick(candidate, ref)) ?? null;
    } else {
      pinned = scoreCandidate(query, pick!);
    }
    if (pinned) {
      if (wordProviders(pinned, []).length) options.onPartial?.(finish([], [], pinned, record, [...errors]));
      const sources = await wordSources(pinned, []);
      // The picked record itself, answered again with word times (a pick stored before its provider gave them): shown
      // as it is now, and stored as the pick's snapshot, the pick and its offset kept
      const fresh = pickedProvider!.local ? undefined : sources.find(source => sameCandidate(source, ref) && hasWords(source));
      if (fresh) {
        try {
          options.prefs?.setPick(query, fresh);
        } catch (error) {
          errors.push({ provider: 'prefs', message: error instanceof Error ? error.message : String(error) });
        }
        return finish([], [], fresh, record, errors);
      }
      return finish([], [], withWords(pinned, sources), record, errors);
    }
    gone();
  }

  const local = await run(providers.filter(provider => provider.local), query, settings);
  // Words run together in the file are worth asking for better ones; offline they are still shown
  const haveSynced = local.candidates.map(flagged).some(candidate => passes(candidate) && candidate.lyrics.synced && !gluedLyrics(candidate.lyrics));
  const partial: Progress | undefined = options.onPartial && !options.all
    ? (answered, answeredErrors) => {
      const known = byTypicalDuration(query, [...local.candidates, ...answered]).map(flagged);
      const passing = rankCandidates(known.filter(passes));
      if (!passing.length) return;
      options.onPartial!(finish(passing, rankCandidates(known.filter(candidate => !passes(candidate))), null, record,
        [...errors, ...local.errors, ...answeredErrors]));
    }
    : undefined;
  let online: { candidates: ScoredCandidate[]; errors: ProviderError[] } = { candidates: [], errors: [] };
  // Candidates asked only for their words: they lend them to the lyrics shown and are not ranked themselves
  let lenders: ScoredCandidate[] = [];
  if (haveSynced && !options.all) {
    // The file's lyrics answer; only the providers with word times are asked, when those lyrics have none
    const shown = rankCandidates(byTypicalDuration(query, local.candidates).map(flagged).filter(passes))[0];
    const wanted = wordProviders(shown, []);
    if (wanted.length && options.onPartial) {
      const known = byTypicalDuration(query, local.candidates).map(flagged);
      options.onPartial(finish(rankCandidates(known.filter(passes)), rankCandidates(known.filter(candidate => !passes(candidate))), null, record,
        [...errors, ...local.errors]));
    }
    if (wanted.length) {
      const found = await run(wanted, query, settings);
      errors.push(...found.errors);
      lenders = rankCandidates(byTypicalDuration(query, found.candidates).map(flagged).filter(passes));
    }
  } else {
    online = await run(providers.filter(provider => !provider.local), query, settings, partial);
  }
  const all = byTypicalDuration(query, [...local.candidates, ...online.candidates]).map(flagged);
  errors.push(...local.errors, ...online.errors);
  let pinned: ScoredCandidate | null = null;
  if (ref && options.all) {
    pinned = all.find(candidate => samePick(candidate, ref)) ?? (pickedProvider!.local ? null : scoreCandidate(query, pick!));
    if (!pinned) gone();
  }
  let candidates = rankCandidates(all.filter(passes));
  // The lyrics the user tuned an offset on stay first while they pass: a better-ranked newcomer (word times, a closer
  // score) would show at offset 0 without a word. Their words, when others have them, are laid over them below.
  const tuned = record?.offset && !pinned ? candidates.find(candidate => offsetApplies(candidate, record.offset!)) : undefined;
  if (tuned) candidates = [tuned, ...candidates.filter(candidate => candidate !== tuned)];
  const rejected = rankCandidates(all.filter(candidate => !passes(candidate)));
  // The words of any candidate that has them, over the lyrics shown when those have none
  if (pinned) pinned = withWords(pinned, [...candidates, ...lenders]);
  else if (candidates[0]) candidates = [withWords(candidates[0], [...candidates, ...lenders]), ...candidates.slice(1)];
  const result = finish(candidates, rejected, pinned, record, errors);
  return mark ? { ...result, best: null, pinned: true, offsetMs: 0, marked: mark } : result;
}

// A query for a local file from its tags, with what the caller already knows taking precedence. The
// duration is the audio's own, since synced lyrics must fit what plays; Spotify's comes second.
export async function queryForFile(file: string, given: Partial<TrackQuery> = {}, tags: TagReader = musicMetadataReader): Promise<TrackQuery> {
  const read = await tags.read(file);
  const artist = given.artist ?? read.artist;
  const title = given.title ?? read.title;
  if (!artist || !title) throw new Error(`${file} has no artist or title tag; pass --artist and --title`);
  const durationMs = given.durationMs ?? read.durationMs ?? read.spotifyDurationMs;
  const album = given.album ?? read.album;
  const isrc = given.isrc ?? read.isrc;
  const spotifyId = given.spotifyId ?? read.spotifyId;
  const musicbrainzId = given.musicbrainzId ?? read.musicbrainzId;
  return {
    artist, title, path: file,
    ...(album ? { album } : {}),
    ...(durationMs ? { durationMs } : {}),
    ...(isrc ? { isrc } : {}),
    ...(spotifyId ? { spotifyId } : {}),
    ...(musicbrainzId ? { musicbrainzId } : {})
  };
}
