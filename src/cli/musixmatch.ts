import { LyricsCache } from '../core/cache.ts';
import { quotaOf, USER_AGENT } from '../core/fetchLyrics.ts';
import { scoreCandidate, THRESHOLD } from '../core/match.ts';
import { TrackPrefs } from '../core/prefs.ts';
import { configuredLimits, LOOKUPS_SHARE, matchIsrc, MUSIXMATCH_RATE_LIMIT, musixmatchCall, readMusixmatchKey, trackOf, type MusixmatchLimits, type MusixmatchTrack } from '../core/providers/musixmatch.ts';
import { ProviderHttpError } from '../core/providers/provider.ts';
import { QuotaExhausted } from '../core/quota.ts';
import { throttledFetch } from '../core/throttle.ts';
import { parseDuration, type Io } from './lyrics.ts';
import { UsageError } from './usage.ts';

// `sleeve musixmatch METHOD key=value...`: one of Musixmatch's catalogue methods (tracks, artists, albums, charts) or
// track.lyrics.analysis.get, asked with the user's key, its body printed as JSON (null when Musixmatch has nothing), for
// musicman, which keeps the metadata (its docs/09-contract.md). sleeve stays the only program that calls Musixmatch, so
// every call is paced and counted against the plan's daily limits with the lookups' own (sleeve.db). Lyrics and their
// translations are not asked here: they come through the lookups.
//
// --for names the track for the methods that take a track_id, by its Spotify id or ISRC, and --artist and --title by its
// names, beside --for or alone. The id sleeve stored when it found the track's lyrics is used when there is one that
// fits the track (scored as a lookup scores it, and not reported wrong or mistimed), else matcher.track.get finds it: by
// ISRC (the same recording), then by names, its answer taken only when it scores at THRESHOLD. A Spotify id alone
// cannot be matched.

export const MUSIXMATCH_METHODS = [
  'matcher.track.get', 'track.get', 'track.search', 'track.lyrics.analysis.get',
  'artist.get', 'artist.search', 'artist.albums.get', 'artist.related.get',
  'album.get', 'album.tracks.get',
  'chart.artists.get', 'chart.tracks.get', 'music.genres.get'
] as const;
// Each method as sleeve musixmatch --help lists it
export const MUSIXMATCH_METHOD_HELP: Record<typeof MUSIXMATCH_METHODS[number], string> = {
  'matcher.track.get': 'the track that best matches q_track and q_artist',
  'track.get': 'a track by track_id, or by --for, or --artist and --title',
  'track.search': 'tracks matching a search',
  'track.lyrics.analysis.get': 'the analysis of a track\'s lyrics, by track_id, --for, or --artist and --title',
  'artist.get': 'an artist by artist_id',
  'artist.search': 'artists matching a search',
  'artist.albums.get': 'an artist\'s albums',
  'artist.related.get': 'artists related to one',
  'album.get': 'an album by album_id',
  'album.tracks.get': 'an album\'s tracks',
  'chart.artists.get': 'the top artists of a chart',
  'chart.tracks.get': 'the top tracks of a chart',
  'music.genres.get': 'every music genre'
};
// The methods that take a track_id, which --for supplies
export const TRACK_METHODS: readonly string[] = ['track.get', 'track.lyrics.analysis.get'];

// Exit statuses besides 0 (done, a body or null), 1 (failed) and 2 (usage), so a run over a library can tell what to do
export const EXIT_NO_KEY = 4;
export const EXIT_NOT_IN_PLAN = 5;
export const EXIT_DAILY_LIMIT = 6;

const DEFAULT_TIMEOUT_MS = 20_000;

export interface MusixmatchOptions {
  for?: string;
  artist?: string;
  title?: string;
  timeout?: string;
}

type TrackNamed = { spotifyId?: string; isrc?: string; artist?: string; title?: string };

const PLACEHOLDER = { synced: false, instrumental: false, lines: [] };

export interface MusixmatchDeps {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  // sleeve.db, for the stored ids and the daily counts; the default one unless given
  cache?: LyricsCache;
  limits?: MusixmatchLimits;
}

// key=value pairs as Musixmatch's parameters; never apikey, which is sleeve's to give
export function parseParams(pairs: readonly string[]): Record<string, string> {
  const params: Record<string, string> = {};
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    const name = at > 0 ? pair.slice(0, at) : '';
    if (!/^[a-z][a-z_]*$/.test(name)) throw new UsageError(`Not a parameter: ${pair} (give name=value, e.g. artist_id=118)`);
    if (name === 'apikey') throw new UsageError('apikey is sleeve\'s to give: leave it out');
    params[name] = pair.slice(at + 1);
  }
  return params;
}

// What --for names: spotify:ID or isrc:CODE
export function parseFor(text: string): { spotifyId: string } | { isrc: string } {
  const match = /^(spotify|isrc):(.+)$/.exec(text.trim());
  if (match?.[1] === 'spotify' && /^[A-Za-z0-9]{22}$/.test(match[2])) return { spotifyId: match[2] };
  if (match?.[1] === 'isrc') {
    const isrc = match[2].replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) return { isrc };
  }
  throw new UsageError(`--for takes spotify:ID (22 characters) or isrc:CODE (12), not ${text}`);
}

// The failure on stderr as JSON, for a program to log: the method, Musixmatch's status (or the HTTP one; null for none),
// what it means, and until when a daily limit holds
function failure(io: Io, method: string, error: unknown): number {
  const status = error instanceof ProviderHttpError ? error.status : null;
  const exhausted = error instanceof QuotaExhausted;
  const message = error instanceof Error ? error.message : String(error);
  io.err(JSON.stringify({ method, status, error: message, ...(exhausted ? { until: new Date(error.until).toISOString() } : {}) }));
  if (exhausted || status === 402 || status === 429) return EXIT_DAILY_LIMIT;
  if (status === 403) return EXIT_NOT_IN_PLAN;
  return 1;
}

// matcher.track.get's answer for the track, by ISRC, else by names when it scores at THRESHOLD against them; null for none
async function matched(track: TrackNamed, key: string, context: Parameters<typeof musixmatchCall>[3], limits: MusixmatchLimits): Promise<Record<string, unknown> | null> {
  if (track.isrc) {
    const byIsrc = await matchIsrc(track.isrc, key, context, limits);
    if (byIsrc?.track) return byIsrc;
  }
  if (!track.artist || !track.title) return null;
  const byNames = await musixmatchCall('matcher.track.get', { q_artist: track.artist, q_track: track.title }, key, context, limits);
  const found = byNames?.track as MusixmatchTrack | undefined;
  if (!found) return null;
  const scored = scoreCandidate({ artist: track.artist, title: track.title }, { provider: 'musixmatch', id: String(found.track_id), track: trackOf(found), lyrics: PLACEHOLDER });
  return scored.score >= THRESHOLD ? byNames : null;
}

export async function musixmatchCommand(method: string, pairs: readonly string[], options: MusixmatchOptions, io: Io, deps: MusixmatchDeps = {}): Promise<number> {
  if (!(MUSIXMATCH_METHODS as readonly string[]).includes(method)) throw new UsageError(`Not a method sleeve asks: ${method} (one of ${MUSIXMATCH_METHODS.join(', ')})`);
  const params = parseParams(pairs);
  const names = options.artist !== undefined || options.title !== undefined;
  if (names && !(options.artist?.trim() && options.title?.trim())) throw new UsageError('Give --artist and --title together');
  const track: TrackNamed | null = options.for || names
    ? { ...(options.for ? parseFor(options.for) : {}), ...(names ? { artist: options.artist!.trim(), title: options.title!.trim() } : {}) }
    : null;
  if (track && !TRACK_METHODS.includes(method)) throw new UsageError(`--for, --artist and --title are for ${TRACK_METHODS.join(' and ')}, which take a track_id`);
  if (track && (params.track_id || params.commontrack_id)) throw new UsageError('Give the track by --for or by track_id, not both');
  const timeoutMs = options.timeout ? parseDuration(options.timeout) : DEFAULT_TIMEOUT_MS;

  const key = readMusixmatchKey(deps.env);
  if (!key) {
    io.err(JSON.stringify({ method, status: null, error: 'No Musixmatch API key: set MUSIXMATCH_API_KEY or put it in $XDG_CONFIG_HOME/sleeve/musixmatch-api-key' }));
    return EXIT_NO_KEY;
  }
  const cache = deps.cache ?? new LyricsCache();
  const quota = quotaOf(cache);
  const context = {
    fetch: throttledFetch(deps.fetch ?? globalThis.fetch, { gapMs: 0, limits: [MUSIXMATCH_RATE_LIMIT] }),
    signal: AbortSignal.timeout(timeoutMs),
    userAgent: USER_AGENT,
    ...(quota ? { quota } : {})
  };
  // Stops short of the lookups' share of each limit, so a run over a library leaves the lyrics on screen
  const limits = { keep: LOOKUPS_SHARE, ...(deps.limits ?? configuredLimits()) };
  let asked = method;
  try {
    if (track) {
      const prefs = new TrackPrefs(cache.database);
      let id = cache.knownId('musixmatch', track, query => prefs.get(query)?.reports ?? []);
      if (!id) {
        if (!track.isrc && !track.artist) {
          io.err(JSON.stringify({ method, status: null, error: `No Musixmatch track stored for spotify:${track.spotifyId} that fits it, and the matcher takes no Spotify id: give isrc:CODE or --artist and --title` }));
          return 1;
        }
        asked = 'matcher.track.get';
        const found = await matched(track, key, context, limits);
        if (!found) {
          io.out('null');
          return 0;
        }
        // The matcher's answer is track.get's: no second call for it
        if (method === 'track.get') {
          io.out(JSON.stringify(found));
          return 0;
        }
        id = String((found.track as MusixmatchTrack).track_id);
      }
      params.track_id = id;
    }
    asked = method;
    const body = await musixmatchCall(method, params, key, context, limits);
    io.out(JSON.stringify(body));
    return 0;
  } catch (error) {
    return failure(io, asked, error);
  } finally {
    if (!deps.cache) cache.close();
  }
}
