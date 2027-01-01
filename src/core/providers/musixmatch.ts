import { readFileSync, statSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';
import { readConfig } from '../config.ts';
import { parseLrc } from '../lrc.ts';
import type { Candidate, LyricLine, LyricWord, Lyrics, MatchedTrack, TrackQuery } from '../types.ts';
import { QuotaExhausted } from '../quota.ts';
import { wordsFit } from '../words.ts';
import { ProviderHttpError, type Provider, type ProviderContext, type RateLimit } from './provider.ts';

// Musixmatch's official API (https://developer.musixmatch.com), with the user's own key: word times (richsync) on the
// plans that include them, else synced lines (subtitles), else the words alone. matcher.track.get finds the track, by
// ISRC when the file has one, else by artist and title; then one request fetches the best lyrics it has. Without a key
// the provider has nothing to say, so it stays out of every lookup. Errors come as HTTP 200 with their own status
// (header.status_code): 404 is "none", 401 a bad key, 402 the usage limit reached, 403 what the plan does not include.
//
// Every call is counted in sleeve.db (context.quota) against the plan's daily limits: calls in all, and lyrics calls
// (lyrics, subtitles, richsync; matcher calls are not lyrics calls). At the limit of all calls, or on Musixmatch's own
// 402, the provider is left out until the next UTC day; at the lyrics calls' limit, only its lyrics calls (and so its
// lookups) are. A 429 is sent again once after a pause; a second leaves it out for PAUSE_429_MS. The limits are Grow's unless config.json gives others.

const BASE = 'https://api.musixmatch.com/ws/1.1';
export const MUSIXMATCH_RATE_LIMIT: RateLimit = { host: 'api.musixmatch.com', gapMs: 300, serial: true };
// A gap this long between one line's end and the next line's start gets a blank line, so a break shows as one, as the
// blank lines of LRC do; shorter ones are a breath between lines
export const BREAK_MS = 4000;

export interface MusixmatchLimits {
  dailyCalls: number;
  dailyLyricsCalls: number;
  // The share of each limit left for others (sleeve musixmatch leaves the lookups theirs: LOOKUPS_SHARE)
  keep?: number;
}

// What sleeve musixmatch leaves the lyrics lookups of each daily limit: a quarter (500 of Grow's 2,000 lyrics calls)
export const LOOKUPS_SHARE = 0.25;
// A 429 is Musixmatch asking for a slower pace: the call is sent again once after this long (or its Retry-After, up to
// RETRY_MAX_MS); a second one leaves Musixmatch out for PAUSE_429_MS, not the day
const RETRY_MS = 2000;
const RETRY_MAX_MS = 10_000;
export const PAUSE_429_MS = 15 * 60_000;

// The Grow plan's (checked 2026-12-04): 20,000 calls a day, 2,000 of them for lyrics
export const MUSIXMATCH_DAILY: MusixmatchLimits = { dailyCalls: 20_000, dailyLyricsCalls: 2000 };

export function configuredLimits(): MusixmatchLimits {
  return { ...MUSIXMATCH_DAILY, ...readConfig().config.musixmatch };
}

// Where the key is kept, for sleeved (a service, without the user's shell environment) and the commands alike
export function musixmatchKeyFile(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'sleeve', 'musixmatch-api-key');
}

// The key as readMusixmatchKey gives it, the file read again only when it changes (sleeved runs for days; a key added,
// replaced or removed after it started counts at the next lookup)
export function watchedMusixmatchKey(env: NodeJS.ProcessEnv = process.env, file: string = musixmatchKeyFile(env)): () => string | null {
  let seen: { stamp: string; key: string | null } | null = null;
  return () => {
    if (env.MUSIXMATCH_API_KEY?.trim()) return env.MUSIXMATCH_API_KEY.trim();
    let stamp = 'none';
    try {
      const stat = statSync(file);
      stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    } catch {
      // No file: no key
    }
    if (seen?.stamp !== stamp) seen = { stamp, key: stamp === 'none' ? null : readMusixmatchKey(env, file) };
    return seen.key;
  };
}

// MUSIXMATCH_API_KEY when set, else the file's first line; null without either
export function readMusixmatchKey(env: NodeJS.ProcessEnv = process.env, file: string = musixmatchKeyFile(env)): string | null {
  const fromEnv = env.MUSIXMATCH_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    return readFileSync(file, 'utf8').split('\n')[0].trim() || null;
  } catch {
    return null;
  }
}

export interface MusixmatchTrack {
  track_id: number;
  track_name: string;
  artist_name: string;
  album_name?: string | null;
  // Seconds
  track_length?: number | null;
  instrumental?: number;
  has_lyrics?: number;
  has_subtitles?: number;
  has_richsync?: number;
}

// One line of a richsync body: its start and end in seconds, its text, and its pieces (each word, and each run of spaces
// or punctuation between them) with their start as an offset in seconds from the line's
export interface RichsyncLine {
  ts: number;
  te: number;
  x: string;
  l: Array<{ c: string; o: number }>;
}

export function trackOf(track: MusixmatchTrack): MatchedTrack {
  return {
    artist: track.artist_name,
    title: track.track_name,
    ...(track.album_name ? { album: track.album_name } : {}),
    ...(track.track_length ? { durationMs: track.track_length * 1000 } : {})
  };
}

// Richsync lines as lyrics with word times. A piece with no letters or digits (the spaces, punctuation, the parts of
// "don", "'", "t" between the letters) joins the word before it, or the next when it leads ("(" before "ooh"); a piece
// that follows another without a space joins it too, so a word is what was sung between spaces. The words concatenated
// are the line's text; the line ends at its `te`; a blank line marks each gap of BREAK_MS or more.
const isSeconds = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

// A body line as richsync should give it, or null: ts a time; te, x and pieces whatever they are, checked as used
function richsyncLine(item: unknown): RichsyncLine | null {
  const line = (item ?? {}) as Partial<Record<keyof RichsyncLine, unknown>>;
  if (!isSeconds(line.ts)) return null;
  const pieces = Array.isArray(line.l) ? line.l.map(piece => (piece ?? {}) as Record<string, unknown>) : [];
  // A piece without its text or offset: the line's words cannot be trusted, so it keeps its own text
  const whole = pieces.every(piece => typeof piece.c === 'string' && typeof piece.o === 'number' && Number.isFinite(piece.o));
  return {
    ts: line.ts, te: isSeconds(line.te) ? line.te : NaN,
    x: typeof line.x === 'string' ? line.x : whole ? pieces.map(piece => piece.c as string).join('') : '',
    l: whole ? pieces as RichsyncLine['l'] : []
  };
}

// The lines of a richsync body, in time order, or null when it is not one (a line without a start): the caller falls
// back to the synced lines then. A line without a usable end gets no end and no break after it.
export function richsyncLines(items: unknown[]): LyricLine[] | null {
  const body: RichsyncLine[] = [];
  for (const item of items) {
    const line = richsyncLine(item);
    if (!line) return null;
    body.push(line);
  }
  body.sort((a, b) => a.ts - b.ts);
  const lines: LyricLine[] = [];
  body.forEach((line, at) => {
    const start = Math.round(line.ts * 1000);
    const words: LyricWord[] = [];
    let lead = '';
    for (const piece of line.l) {
      const spoken = /[\p{L}\p{N}]/u.test(piece.c);
      const last = words[words.length - 1];
      if (!spoken && !last) lead += piece.c.trimStart();
      else if (!spoken || (last && !/\s$/.test(last.text))) last.text += piece.c;
      else {
        words.push({ time: Math.round((line.ts + piece.o) * 1000), text: lead + piece.c });
        lead = '';
      }
    }
    if (wordsFit({ time: start, text: line.x }, words)) {
      words[words.length - 1].text = words[words.length - 1].text.trimEnd();
      const end = Math.round(line.te * 1000);
      lines.push({ time: start, text: words.map(word => word.text).join(''), words, ...(Number.isFinite(end) && end >= words[words.length - 1].time ? { end } : {}) });
    } else {
      lines.push({ time: start, text: line.x.trim() });
    }
    const next = body[at + 1];
    if (Number.isFinite(line.te) && (!next || (next.ts - line.te) * 1000 >= BREAK_MS)) lines.push({ time: Math.round(line.te * 1000), text: '' });
  });
  return lines;
}

type Message = { header: { status_code: number; hint?: string }; body?: unknown };

// The methods counted against the plan's lyrics calls. track.lyrics.analysis.get is counted with them until Musixmatch
// says otherwise (its terms do not say; sleeve musixmatch asks it).
export const LYRICS_METHODS: ReadonlySet<string> = new Set(['track.lyrics.get', 'track.subtitle.get', 'track.richsync.get', 'track.lyrics.translation.get',
  'track.subtitle.translation.get', 'matcher.lyrics.get', 'matcher.subtitle.get', 'track.lyrics.analysis.get']);

// How a call is counted in sleeve.db: lyrics (against both limits), matcher, or catalogue (track, artist, album and charts;
// against the calls in all)
export function callKind(method: string): 'lyrics' | 'matcher' | 'catalogue' {
  return LYRICS_METHODS.has(method) ? 'lyrics' : method === 'matcher.track.get' ? 'matcher' : 'catalogue';
}

// The body of a call, or null for 404; throws on any other status, with what it means, and QuotaExhausted at a daily limit
// Every process's calls are spaced by MUSIXMATCH_RATE_LIMIT's gap through sleeve.db (quota.pace), as one process's are by
// its throttled fetch.
export async function musixmatchCall(method: string, params: Record<string, string>, key: string, context: Pick<ProviderContext, 'fetch' | 'signal' | 'userAgent' | 'quota'>, limits: MusixmatchLimits): Promise<Record<string, unknown> | null> {
  const kind = callKind(method);
  const send = async () => {
    // Blocked calls take no turn; the rest are counted once their turn comes, so a lookup that ends while it waits counts none
    const block = context.quota?.blocked('musixmatch', kind);
    const turn = block ? 0 : context.quota?.pace('musixmatch', MUSIXMATCH_RATE_LIMIT.gapMs) ?? 0;
    if (turn > 0) await delay(turn, undefined, { signal: context.signal });
    context.quota?.take('musixmatch', kind, { total: limits.dailyCalls, ...(kind === 'lyrics' ? { kind: limits.dailyLyricsCalls } : {}), ...(limits.keep ? { keep: limits.keep } : {}) });
    return context.fetch(`${BASE}/${method}?${new URLSearchParams({ ...params, apikey: key })}`, {
      headers: { 'User-Agent': context.userAgent, Accept: 'application/json' }, signal: context.signal
    });
  };
  const limited = (status: number) => {
    const reason = `Musixmatch answered ${status}: the plan's daily limit is reached`;
    return context.quota?.exhaust('musixmatch', reason) ?? new ProviderHttpError('Musixmatch', status, 'the plan\'s daily limit is reached');
  };
  let response = await send();
  if (response.status === 429) {
    const after = Number(response.headers.get('Retry-After')) * 1000;
    await delay(Math.min(after > 0 ? after : RETRY_MS, RETRY_MAX_MS), undefined, { signal: context.signal });
    response = await send();
  }
  if (response.status === 429) {
    const reason = 'Musixmatch answered 429 twice: asked too fast';
    throw context.quota?.exhaust('musixmatch', reason, { forMs: PAUSE_429_MS }) ?? new ProviderHttpError('Musixmatch', 429, 'asked too fast');
  }
  if (!response.ok) throw new ProviderHttpError('Musixmatch', response.status, (await response.text().catch(() => '')).slice(0, 200));
  const { message } = await response.json() as { message: Message };
  const status = message.header.status_code;
  if (status === 404) return null;
  if (status === 402) throw limited(402);
  if (status !== 200) {
    const meaning = status === 401 ? 'the API key was refused' : status === 403 ? `${method} is not in the plan` : message.header.hint ?? '';
    throw new ProviderHttpError('Musixmatch', status, meaning);
  }
  return (message.body ?? {}) as Record<string, unknown>;
}

// matcher.track.get by ISRC: its body, or null when it has no track for it. Its matcher answers some well-formed ISRCs
// with a 400 and no hint (seen 2026-12-08 on GBBKS0700113, 57 of the first 500 files of a library): as for a 404, none.
export async function matchIsrc(isrc: string, key: string, context: Pick<ProviderContext, 'fetch' | 'signal' | 'userAgent' | 'quota'>, limits: MusixmatchLimits): Promise<Record<string, unknown> | null> {
  return musixmatchCall('matcher.track.get', { track_isrc: isrc }, key, context, limits).catch((error: unknown) => {
    if (error instanceof ProviderHttpError && error.status === 400) return null;
    throw error;
  });
}

// Restricted plans cut lyrics_body to about 30% and end it with "...", this notice and a tracking number: such a body is an
// excerpt, not the lyrics (null). Plans with full lyrics (Grow, checked 2026-12-04) send the words alone.
const EXCERPT = /^\*+\s*This Lyrics is NOT for Commercial use\s*\*+$/im;

export function plainLines(body: string): LyricLine[] | null {
  if (EXCERPT.test(body)) return null;
  const lines = body.split(/\r?\n/).map(line => ({ time: null, text: line.trim() }));
  while (lines.length && !lines[lines.length - 1].text) lines.pop();
  return lines.length ? lines : null;
}

const refusedByPlan = (error: unknown) => error instanceof ProviderHttpError && error.status === 403;

// The best lyrics the track has: word times, else synced lines, else the words. A method the plan refuses (403)
// falls through to the next and is not asked again by this process (refused); a richsync body that does not parse
// falls through too. When nothing is found and something was refused, the refusal is thrown, so the lookup is not
// stored as "none" and is asked again once the plan allows it.
async function lyricsFor(track: MusixmatchTrack, key: string, context: ProviderContext, refused: Set<string>, limits: MusixmatchLimits): Promise<Lyrics | null> {
  const id = { track_id: String(track.track_id) };
  if (track.instrumental) return { synced: false, instrumental: true, lines: [] };
  let refusal: unknown = null;
  const ask = async (method: string, params: Record<string, string>) => {
    if (refused.has(method)) {
      refusal ??= new ProviderHttpError('Musixmatch', 403, `${method} is not in the plan`);
      return null;
    }
    try {
      return await musixmatchCall(method, params, key, context, limits);
    } catch (error) {
      if (!refusedByPlan(error)) throw error;
      refused.add(method);
      refusal = error;
      return null;
    }
  };
  if (track.has_richsync) {
    const body = await ask('track.richsync.get', id);
    const text = (body?.richsync as { richsync_body?: string } | undefined)?.richsync_body;
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // Not richsync as it should be: the synced lines below
    }
    if (Array.isArray(parsed)) {
      const lines = richsyncLines(parsed);
      if (lines?.some(line => line.text)) return { synced: true, instrumental: false, lines };
    }
  }
  if (track.has_subtitles) {
    const body = await ask('track.subtitle.get', { ...id, subtitle_format: 'lrc' });
    const text = (body?.subtitle as { subtitle_body?: string } | undefined)?.subtitle_body;
    if (text?.trim()) return { ...parseLrc(text), instrumental: false };
  }
  if (track.has_lyrics) {
    const body = await ask('track.lyrics.get', id);
    const text = (body?.lyrics as { lyrics_body?: string } | undefined)?.lyrics_body;
    const lines = text?.trim() ? plainLines(text) : null;
    if (lines) return { synced: false, instrumental: false, lines };
  }
  if (refusal) throw refusal;
  return null;
}

// key gives the key at each lookup (by default from the env or the key file, read again when it changes); without one
// the provider is unavailable, so it is left out rather than answering "none". limits gives the daily limits at each
// lookup (by default Grow's, or config.json's).
export function createMusixmatch({ key, limits = configuredLimits }: { key?: () => string | null; limits?: () => MusixmatchLimits } = {}): Provider {
  // Made at the first lookup, so importing the provider touches no file
  let read = key;
  const apiKey = () => (read ??= watchedMusixmatchKey())();
  const refused = new Set<string>();
  return {
    name: 'musixmatch',
    local: false,
    words: true,
    rateLimit: MUSIXMATCH_RATE_LIMIT,
    unavailable: () => apiKey() ? null : `musixmatch has no API key: set MUSIXMATCH_API_KEY or put one in ${musixmatchKeyFile()}`,

    async search(query: TrackQuery, context: ProviderContext): Promise<Candidate[]> {
      const secret = apiKey();
      if (!secret) return [];
      // Its lyrics calls left out (their daily limit used up): no match asked for, whose lyrics could not be
      const lyricsBlock = context.quota?.blocked('musixmatch', 'lyrics');
      if (lyricsBlock) throw new QuotaExhausted('musixmatch', lyricsBlock.until, lyricsBlock.reason);
      const daily = limits();
      let asked: number | undefined;
      // By ISRC first: the same recording, so exact (its length or names may differ from the file's, as another
      // edition's do); when that track has no lyrics, by artist and title
      if (query.isrc) {
        // An ISRC the matcher has nothing for, or refuses (matchIsrc), is looked for by name
        const byIsrc = await matchIsrc(query.isrc, secret, context, daily);
        const track = byIsrc?.track as MusixmatchTrack | undefined;
        const lyrics = track ? await lyricsFor(track, secret, context, refused, daily) : null;
        if (track && lyrics) return [{ provider: 'musixmatch', id: String(track.track_id), track: trackOf(track), lyrics, exact: true }];
        if (track) asked = track.track_id;
      }
      const track = (await musixmatchCall('matcher.track.get', { q_artist: query.artist, q_track: query.title }, secret, context, daily))?.track as MusixmatchTrack | undefined;
      // The name finding the track the ISRC did, whose lyrics were just asked for: no more calls against the daily limit
      if (!track || track.track_id === asked) return [];
      const lyrics = await lyricsFor(track, secret, context, refused, daily);
      return lyrics ? [{ provider: 'musixmatch', id: String(track.track_id), track: trackOf(track), lyrics }] : [];
    }
  };
}

export const musixmatch = createMusixmatch();
