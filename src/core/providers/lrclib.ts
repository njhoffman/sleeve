import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { parseLrc } from '../lrc.ts';
import type { Candidate, LyricLine, Lyrics, TrackQuery } from '../types.ts';
import { plainTitle } from '../match.ts';
import { wordsFit } from '../words.ts';
import { heldTimeout, holdsLike } from '../throttle.ts';
import { ProviderHttpError, type Provider, type ProviderContext, type RateLimit } from './provider.ts';

// LRCLIB (https://lrclib.net): free, keyless, synced LRC. /api/get matches artist, title, album and a
// duration within about 2 seconds, and answers 404 when it has nothing; /api/search returns up to 20 records
// by artist and title. A get hit is the best candidate, so search runs when get misses or when no duration is known
// (get needs one), and, since get answers with one record (often an old one) and word-synced records come only from
// search, when get's record has no word times: search's word-synced records join it, and when get's is not synced at all
// (plain lyrics, or marked instrumental) its synced ones too; scoring (match.ts) keeps those of the wrong length out. When both find nothing, search runs
// once more without the title's suffixes that name the same recording (plainTitle; it found 4 of this library's 18 such
// misses, 2026-12-31). The extra search for better copies failing leaves get's answer as it was. The service answers 503 "ServerOverloaded" under load, mostly for
// lookups it has not cached, so a 503 or 429 is retried once after a short pause, or after its Retry-After, which
// also keeps every other request back until it has run out. Overloads often last minutes;
// sleeved asks again later (src/now/session.ts) rather than holding the lookup up here.
//
// Its rate limit (https://lrclib.net/docs, "Rate Limiting") is about 90 requests a minute per IP for a client
// that names itself in its User-Agent, and it asks batch clients to send requests one at a time with a pause
// between them: rateLimit keeps a library run to about 85 a minute. A registered client-side application
// (https://lrclib.net/developers) names itself with the public Lrclib-App-Id header and gets about 180 a minute; the
// pace stays the same with one, so its allowance is headroom, since 429s came even at 85 a minute.

const BASE = 'https://lrclib.net/api';
const RETRIES = 1;
const RETRY_DELAY_MS = 1000;
// Kept back from the lookup's time when searching for word-synced copies, for the record in hand to get back in time
const SEARCH_MARGIN_MS = 1000;
// A hold with no more than this left is waited out rather than failed: a 503's Retry-After is usually 1 s, and
// failing every lookup during it would defer a run's files by the dozen without asking. Half the provider timeout.
export const MAX_HOLD_WAIT_MS = 5000;
export const LRCLIB_RATE_LIMIT: RateLimit = { host: 'lrclib.net', gapMs: 700, serial: true };

// Where the application's id is kept, for sleeved and the commands alike
export function lrclibAppIdFile(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'sleeve', 'lrclib-app-id');
}

// The id from the file's first line; null without one
export function readLrclibAppId(file: string = lrclibAppIdFile()): string | null {
  try {
    return readFileSync(file, 'utf8').split('\n')[0].trim() || null;
  } catch {
    return null;
  }
}

// One LRCLIB record, as /api/get and /api/search return it
export interface LrclibRecord {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string | null;
  // Seconds
  duration?: number | null;
  instrumental?: boolean;
  hasWordSync?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
  // YAML (version '1.0'): metadata, then lines of text, start_ms and end_ms, each with words of text (its space after
  // it kept) and start_ms, in ms from the start of the song. Words only when hasWordSync
  lyricsfile?: string | null;
}

const isMs = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

// The lines of a word-synced lyricsfile, each with its words and its text made of them; null when it has no words or is
// not that shape. synced (the record's LRC) gives the blank lines that end a line before a break: kept where they fall
// after the last word of the line before them.
export function wordSyncedLines(lyricsfile: string, synced: LyricLine[] = []): LyricLine[] | null {
  let document: unknown;
  try {
    document = parseYaml(lyricsfile);
  } catch {
    return null;
  }
  const items = (document as { lines?: unknown } | null)?.lines;
  if (!Array.isArray(items)) return null;
  const lines: LyricLine[] = [];
  for (const item of items) {
    const { text, start_ms: start, end_ms: end, words } = (item ?? {}) as Record<string, unknown>;
    if (!isMs(start)) return null;
    const pieces = Array.isArray(words)
      ? words.map(word => (word ?? {}) as Record<string, unknown>)
        .map(word => ({ time: isMs(word.start_ms) ? word.start_ms : NaN, text: word.text === undefined || word.text === null ? '' : String(word.text) }))
      : [];
    const joined = pieces.map(word => word.text).join('').trimEnd();
    // The line's own text, or the words' when it has none; words that do not make it up, or lack a time, are dropped
    const own = typeof text === 'string' ? text : text === undefined || text === null ? joined : String(text);
    if (pieces.length && wordsFit({ time: start, text: own }, pieces)) {
      pieces[pieces.length - 1].text = pieces[pieces.length - 1].text.trimEnd();
      lines.push({ time: start, text: joined, words: pieces, ...(isMs(end) && end >= pieces[pieces.length - 1].time ? { end } : {}) });
    } else {
      lines.push({ time: start, text: own.trim() });
    }
  }
  if (!lines.some(line => line.words)) return null;
  // In time order (a stable sort keeps lines at the same time as given): lineAt and the blanks below expect it
  lines.sort((a, b) => a.time! - b.time!);
  const sungUntil = (line: LyricLine) => line.words?.at(-1)?.time ?? line.time!;
  for (const blank of synced.filter(line => line.time !== null && !line.text.trim())) {
    const at = lines.findIndex(line => line.time! > blank.time!);
    const before = at === -1 ? lines.at(-1) : lines[at - 1];
    if (before && (before.text === '' || blank.time! <= sungUntil(before))) continue;
    lines.splice(at === -1 ? lines.length : at, 0, { time: blank.time, text: '' });
  }
  return lines;
}

function lyricsOf(record: LrclibRecord): Lyrics | null {
  if (record.syncedLyrics?.trim()) {
    const lyrics = parseLrc(record.syncedLyrics);
    const worded = record.hasWordSync && record.lyricsfile ? wordSyncedLines(record.lyricsfile, lyrics.lines) : null;
    return worded ? { synced: true, instrumental: false, lines: worded } : { ...lyrics, instrumental: false };
  }
  if (record.plainLyrics?.trim()) {
    return { synced: false, instrumental: false, lines: record.plainLyrics.split(/\r?\n/).map(text => ({ time: null, text: text.trim() })) };
  }
  if (record.instrumental) return { synced: false, instrumental: true, lines: [] };
  return null;
}

export function toCandidate(record: LrclibRecord): Candidate | null {
  const lyrics = lyricsOf(record);
  if (!lyrics) return null;
  return {
    provider: 'lrclib',
    id: String(record.id),
    track: {
      artist: record.artistName,
      title: record.trackName,
      ...(record.albumName ? { album: record.albumName } : {}),
      ...(record.duration ? { durationMs: Math.round(record.duration * 1000) } : {})
    },
    lyrics
  };
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const abort = () => {
    clearTimeout(timer);
    reject(signal.reason);
  };
  const timer = setTimeout(() => {
    signal.removeEventListener('abort', abort);
    resolve();
  }, ms);
  signal.addEventListener('abort', abort, { once: true });
});

// Retry-After in milliseconds: seconds, or an HTTP date; null when missing or unreadable
export function retryAfterMs(value: string | null, now: number): number | null {
  if (!value?.trim()) return null;
  if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

export class LrclibHeldError extends Error {
  until: number;

  constructor(until: number) {
    super(`LRCLIB asked to wait until ${new Date(until).toLocaleTimeString()} (Retry-After); not asked`);
    this.until = until;
  }
}

interface Retry {
  retries: number;
  retryDelayMs: number;
}

interface Clock {
  now: () => number;
  random: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

// Until when LRCLIB asked not to be sent anything (its Retry-After), for every lookup through one provider
interface Hold {
  until: number;
}

// The parsed JSON of a GET, or null for 404; retries 429 and 503, throws on other failures. A Retry-After on
// either is honored, as LRCLIB's docs require: nothing is sent until it has run out (plus up to 30% jitter, so
// throttled clients do not come back all at once), and a retry waits at least that long. A lookup made during a
// hold waits for its end when that is at most MAX_HOLD_WAIT_MS away, and fails without asking otherwise.
async function request(endpoint: string, params: Record<string, string>, context: ProviderContext, retry: Retry, clock: Clock, hold: Hold, appId: string | null): Promise<unknown> {
  const url = `${BASE}${endpoint}?${new URLSearchParams(params)}`;
  const headers = { 'User-Agent': context.userAgent, Accept: 'application/json', ...(appId ? { 'Lrclib-App-Id': appId } : {}) };
  for (let attempt = 0; ; attempt++) {
    const left = hold.until - clock.now();
    if (left > MAX_HOLD_WAIT_MS) throw new LrclibHeldError(hold.until);
    if (left > 0) await clock.sleep(left, context.signal);
    const response = await context.fetch(url, { headers, signal: context.signal });
    if (response.status === 404) return null;
    if (response.ok) return response.json();
    if (response.status === 503 || response.status === 429) {
      const asked = retryAfterMs(response.headers.get('Retry-After'), clock.now());
      const holdMs = asked === null ? 0 : Math.ceil(asked * (1 + 0.3 * clock.random()));
      if (holdMs) hold.until = Math.max(hold.until, clock.now() + holdMs);
      if (attempt < retry.retries) {
        await clock.sleep(Math.max(holdMs, retry.retryDelayMs * (attempt + 1)), context.signal);
        continue;
      }
    }
    const body = await response.text().catch(() => '');
    let detail = body.slice(0, 200);
    try {
      detail = (JSON.parse(body) as { message?: string }).message ?? detail;
    } catch {
      // not JSON: the start of the body
    }
    throw new ProviderHttpError('LRCLIB', response.status, detail);
  }
}

// Retries wait retryDelayMs, then twice that, and so on, or longer when LRCLIB says how long
export function createLrclib({ retries = RETRIES, retryDelayMs = RETRY_DELAY_MS, now = Date.now, random = Math.random, sleep = wait, appId = readLrclibAppId }: Partial<Retry & Clock> & { appId?: () => string | null } = {}): Provider {
  // Read at the first lookup, so importing the provider touches no file
  let id: string | null | undefined;
  const application = () => (id === undefined ? (id = appId()) : id);
  const retry = { retries, retryDelayMs };
  const clock = { now, random, sleep };
  const hold: Hold = { until: 0 };
  return {
    name: 'lrclib',
    local: false,
    words: true,
    rateLimit: LRCLIB_RATE_LIMIT,

    async search(query: TrackQuery, context: ProviderContext): Promise<Candidate[]> {
      if (query.durationMs) {
        const record = await request('/get', {
          artist_name: query.artist,
          track_name: query.title,
          ...(query.album ? { album_name: query.album } : {}),
          duration: String(Math.round(query.durationMs / 1000))
        }, context, retry, clock, hold, application()) as LrclibRecord | null;
        const candidate = record && toCandidate(record);
        // Its own words parsed (not just flagged): nothing to search for
        if (candidate && candidate.lyrics.lines.some(line => line.words?.length)) return [candidate];
        // Synced, and word times not wanted (sleeve tag): no search, and the answer is not kept for lookups that want them
        if (candidate?.lyrics.synced && context.words === false) {
          context.partial?.();
          return [candidate];
        }
        if (candidate) {
          // The search for better copies only adds to the record in hand: it gets what is left of the lookup's
          // time less a margin, so a slow one ends in time to return the record rather than lose it with the timeout
          const left = context.timeLeft ? context.timeLeft() - SEARCH_MARGIN_MS : Infinity;
          if (left <= 0) {
            context.partial?.(new Error('no time left to search for better copies'));
            return [candidate];
          }
          // Held as the lookup's is while the request waits its turn behind other files' (throttle.ts)
          const own = Number.isFinite(left) ? heldTimeout(left).signal : null;
          const bounded = own ? AbortSignal.any([context.signal, own]) : context.signal;
          if (own) holdsLike(bounded, context.signal, own);
          try {
            const records = await request('/search', { artist_name: query.artist, track_name: query.title }, { ...context, signal: bounded }, retry, clock, hold, application()) as LrclibRecord[] | null;
            const better = (records ?? []).filter(other => other.id !== record.id).map(toCandidate)
              .filter((other): other is Candidate => other !== null && other.lyrics.synced && (!candidate.lyrics.synced || other.lyrics.lines.some(line => line.words?.length)));
            return [candidate, ...better];
          } catch (error) {
            if (context.signal.aborted) throw error;
            // get's answer, not stored: the better records are asked for again next time
            context.partial?.(error);
            return [candidate];
          }
        }
      }
      const found = async (title: string) => {
        const records = await request('/search', { artist_name: query.artist, track_name: title }, context, retry, clock, hold, application()) as LrclibRecord[] | null;
        return (records ?? []).map(toCandidate).filter((candidate): candidate is Candidate => candidate !== null);
      };
      const candidates = await found(query.title);
      // Nothing under the title as it is: once more without "- 2024 Remaster", "(feat. X)" and the like
      const plain = plainTitle(query.title);
      return candidates.length || !plain || plain === query.title ? candidates : found(plain);
    }
  };
}

export const lrclib = createLrclib();
