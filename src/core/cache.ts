import { DURATION_WINDOW_MS, defaultDatabasePath, eitherArm, normalizeIsrc, normalizeSpotifyId, openShared, rankRows, rememberIds, SleeveDatabase, trackKey, trackMatch, type TrackRow } from './db.ts';
import { artistAsKeyed, normalizeArtist, normalizeTitle, scoreCandidate, THRESHOLD } from './match.ts';
import { keepsOut, reportFor, type LyricsReport } from './reports.ts';
import { latinCandidates, latinLyrics } from './script.ts';
import type { Candidate, Lyrics, ScoredCandidate, TrackQuery } from './types.ts';

// What online providers answered, so the same track is not fetched again: the candidates a provider returned
// for a track (or that it had none), kept per provider. Candidates are stored unscored, so a change to the
// scoring applies to cached answers too. Failures (timeouts, 503s) are never stored. Local providers are not
// cached: they are cheap and their files can change.
//
// A track is matched as db.ts defines (its ISRC or Spotify id, else normalized names and a duration within
// DURATION_WINDOW_MS). Found answers (one candidate at least that could be shown: in the Latin script and scoring at
// THRESHOLD) are kept for FOUND_TTL_MS; "none" answers, and those whose every candidate is the wrong song, length or
// script, for NOT_FOUND_TTL_MS, after which the provider is asked again. Only expired answers without a candidate are pruned:
// one with any stays until its provider answers again, so lyrics from a service no longer paid for are kept, and so are
// those the scoring refuses, which a later version may take (reassess).

export { DURATION_WINDOW_MS, defaultDatabasePath };
export const FOUND_TTL_MS = 180 * 24 * 3600 * 1000;
export const NOT_FOUND_TTL_MS = 7 * 24 * 3600 * 1000;

export interface CachedAnswer {
  candidates: Candidate[];
  fetchedAt: number;
}

export interface CacheStats {
  file: string;
  answers: number;
  found: number;
  notFound: number;
  byProvider: Record<string, { found: number; notFound: number }>;
}

export interface ClearOptions {
  provider?: string;
  // Only the "none" answers, so those tracks are asked again
  notFoundOnly?: boolean;
  // Only the answers without a candidate past their time (NOT_FOUND_TTL_MS). Found answers past FOUND_TTL_MS stay: they are
  // asked for again when their provider can be asked, and stand in for it when it cannot (get's anyAge). So do the "none"
  // answers whose candidates the scoring refuses: passed over, and asked for again
  expiredOnly?: boolean;
}

interface Row extends TrackRow {
  candidates: string;
  fetched_at: number;
  found: number;
}

// The candidates that could be shown for the track: in the Latin script and scoring at THRESHOLD, best first
export function usableCandidates(query: TrackQuery, candidates: Candidate[]): ScoredCandidate[] {
  return latinCandidates(candidates).map(candidate => scoreCandidate(query, candidate)).filter(candidate => candidate.score >= THRESHOLD)
    .sort((a, b) => b.score - a.score);
}

interface KeyRow {
  artist_key: string;
  title_key: string;
  duration_ms: number | null;
  isrc: string | null;
  spotify_id: string | null;
  candidates: string;
}

// A stored row's track as a query, from its keys (the names normalized)
function keyQuery(row: KeyRow): TrackQuery {
  return {
    artist: row.artist_key, title: row.title_key, ...(row.duration_ms ? { durationMs: row.duration_ms } : {}),
    ...(row.isrc ? { isrc: row.isrc } : {}), ...(row.spotify_id ? { spotifyId: row.spotify_id } : {})
  };
}

// usableCandidates against a stored row, whose names are kept normalized: the candidates' names normalized the same
// way, so the comparison is like for like (a version in brackets is a word of the title on both sides)
function usableForKeys(row: KeyRow): ScoredCandidate[] {
  const candidates = JSON.parse(row.candidates) as Candidate[];
  const keyed = candidates.map(candidate => ({ ...candidate, track: { ...candidate.track, artist: artistAsKeyed(candidate.track.artist, row.artist_key), title: normalizeTitle(candidate.track.title) } }));
  return usableCandidates(keyQuery(row), keyed);
}

// The most found answers prunePaced reads between two turns of the event loop, the first time and at all, and how long
// that may take: lyrics, clocks and clients wait meanwhile
const PRUNE_FIRST = 5;
const PRUNE_BATCH = 200;
const PRUNE_TURN_MS = 15;

// The next batch, from how long the last one took: as many as fit PRUNE_TURN_MS, at most twice as many, at least one
export function nextBatch(size: number, tookMs: number, most = PRUNE_BATCH): number {
  const fits = tookMs > 0 ? Math.floor(size * PRUNE_TURN_MS / tookMs) : Infinity;
  return Math.max(1, Math.min(fits, size * 2, most));
}

// otherSongs: how many rows it may look at for each song wanted, and the fewest lines that make one worth comparing with
const OTHER_TRIES = 20;
const OTHER_LINES = 12;

export class LyricsCache {
  readonly file: string;
  // Shared with the other stores of sleeve.db (the provider quota)
  readonly database: SleeveDatabase;
  private owned: boolean;
  private now: () => number;

  // A path opens (and close() closes) the database there, ':memory:' for one that lasts as long as the
  // object; a SleeveDatabase is shared with the other stores and left open
  constructor(source: string | SleeveDatabase = defaultDatabasePath(), { now = Date.now }: { now?: () => number } = {}) {
    ({ database: this.database, owned: this.owned } = openShared(source));
    this.file = this.database.file;
    this.now = now;
  }

  private get db() {
    return this.database.db;
  }

  // Rows for the same provider and track, best match first, newest first among equals
  private matching(provider: string, query: TrackQuery): Row[] {
    const key = trackKey(query);
    const { where, params } = trackMatch(key, { provider });
    const sql = `SELECT id, duration_ms, isrc, spotify_id, candidates, fetched_at, found FROM answers WHERE ${where} ORDER BY fetched_at DESC`;
    return rankRows(this.db.prepare(sql).all(...params) as unknown as Row[], key);
  }

  // Synced lyrics of other artists' songs, one each, from all over the store and the same ones each time; for telling how
  // well a song's own lyrics fit it (src/listen/judge.ts)
  otherSongs(query: TrackQuery, count: number): Lyrics[] {
    const { artist } = trackKey(query);
    const { last } = this.db.prepare('SELECT MAX(id) AS last FROM answers').get() as { last: number | null };
    const next = this.db.prepare('SELECT id, artist_key, candidates FROM answers WHERE id >= ? AND found = 1 AND artist_key <> ? ORDER BY id LIMIT 1');
    const found = new Map<string, Lyrics>();
    const tries = count * OTHER_TRIES;
    for (let each = 0; last && each < tries && found.size < count; each++) {
      // Far apart first, then between those
      const row = next.get(Math.floor(((each * 0.618034) % 1) * last) + 1, artist) as { artist_key: string; candidates: string } | undefined;
      if (!row || found.has(row.artist_key)) continue;
      const lyrics = (JSON.parse(row.candidates) as Candidate[]).map(candidate => candidate.lyrics)
        .find(each => each.synced && each.lines.filter(line => line.text.trim()).length >= OTHER_LINES && latinLyrics(each));
      if (lyrics) found.set(row.artist_key, lyrics);
    }
    return [...found.values()];
  }

  // The provider's own id for the track found last, by Spotify id, ISRC or names at any length, however old (an id stays
  // the track's): its best candidate that could be shown, scored against the stored track, and not reported wrong or
  // mistimed by reportsOf (the user's reports for that track). null when no stored answer has one.
  knownId(provider: string, track: { spotifyId?: string; isrc?: string; artist?: string; title?: string }, reportsOf: (query: TrackQuery) => LyricsReport[] = () => []): string | null {
    const arms: Array<{ where: string; params: string[] }> = [];
    const spotifyId = normalizeSpotifyId(track.spotifyId);
    const isrc = normalizeIsrc(track.isrc);
    if (spotifyId) arms.push({ where: 'spotify_id = ?', params: [spotifyId] });
    if (isrc) arms.push({ where: 'isrc = ?', params: [isrc] });
    if (track.artist && track.title) arms.push({ where: 'artist_key = ? AND title_key = ?', params: [normalizeArtist(track.artist), normalizeTitle(track.title)] });
    if (!arms.length) return null;
    const { where, params } = eitherArm(arms, provider);
    const rows = this.db.prepare(`SELECT artist_key, title_key, duration_ms, isrc, spotify_id, candidates FROM answers WHERE found = 1 AND ${where} ORDER BY fetched_at DESC`)
      .all(...params) as unknown as KeyRow[];
    for (const row of rows) {
      const reports = reportsOf(keyQuery(row));
      const best = usableForKeys(row).find(candidate => candidate.id && !keepsOut(reportFor(candidate, reports, false)));
      if (best) return best.id!;
    }
    return null;
  }

  // The provider's stored answer for the track, or null when there is none or it is too old. anyAge takes a found
  // answer past its time too (still not a "none" one), for a provider that cannot be asked again (no key, its daily
  // limit): what it once had beats nothing.
  get(provider: string, query: TrackQuery, { anyAge = false }: { anyAge?: boolean } = {}): CachedAnswer | null {
    // An answer past its time may be kept: it does not stand in the way of another that matches and is not
    const inTime = (row: Row) => this.now() - row.fetched_at <= (row.found ? (anyAge ? Infinity : FOUND_TTL_MS) : NOT_FOUND_TTL_MS);
    const row = this.matching(provider, query).find(inTime);
    if (!row) return null;
    rememberIds(this.database, 'answers', row, trackKey(query));
    return { candidates: JSON.parse(row.candidates) as Candidate[], fetchedAt: row.fetched_at };
  }

  // Stores what the provider answered, replacing what it answered before for the same track
  put(provider: string, query: TrackQuery, candidates: Candidate[]): void {
    const { artist, title, duration, isrc, spotifyId } = trackKey(query);
    const replaced = this.matching(provider, query).map(row => row.id);
    const remove = this.db.prepare('DELETE FROM answers WHERE id = ?');
    const insert = this.db.prepare('INSERT INTO answers (provider, artist_key, title_key, duration_ms, isrc, spotify_id, found, candidates, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    this.database.transaction(() => {
      for (const id of replaced) remove.run(id);
      insert.run(provider, artist, title, duration, isrc, spotifyId, usableCandidates(query, candidates).length ? 1 : 0, JSON.stringify(candidates), this.now());
    });
  }

  // Found answers none of whose candidates could be shown now (the scoring changed, or they were stored before 0.99.0, when
  // any candidate counted) become "none" answers, asked for again NOT_FOUND_TTL_MS from when they were fetched, and "none"
  // answers with a candidate that could be shown now become found ones; returns how many changed
  reassess(): number {
    let count = 0;
    for (let after: number | null = 0; after !== null;) ({ after, count } = this.reassessBatch(after, Infinity, count));
    return count;
  }

  // The answers with candidates and ids past after, at most limit of them: each found if one could be shown, else "none".
  // Returns the last id read (null once none is left) and count plus how many changed.
  private reassessBatch(after: number, limit: number, count: number): { after: number | null; count: number } {
    const sql = `SELECT id, artist_key, title_key, duration_ms, isrc, spotify_id, candidates, found FROM answers WHERE candidates <> '[]' AND id > ? ORDER BY id${Number.isFinite(limit) ? ' LIMIT ?' : ''}`;
    const rows = this.db.prepare(sql).all(...(Number.isFinite(limit) ? [after, limit] : [after])) as unknown as Array<KeyRow & { id: number; found: number }>;
    const changed = rows.map(({ id, found, ...row }) => ({ id, was: found, found: usableForKeys(row).length ? 1 : 0 })).filter(({ was, found }) => was !== found);
    if (changed.length) {
      const update = this.db.prepare('UPDATE answers SET found = ? WHERE id = ?');
      this.database.transaction(() => {
        for (const { id, found } of changed) update.run(found, id);
      });
    }
    const last = rows.at(-1)?.id;
    return { after: last !== undefined && rows.length >= limit ? last : null, count: count + changed.length };
  }

  // The sleeve version whose scoring last reassessed the answers, or null
  assessedBy(): string | null {
    return (this.db.prepare("SELECT value FROM cache_state WHERE key = 'assessed_by'").get() as { value: string } | undefined)?.value ?? null;
  }

  // prune for sleeved, which listens first: the answers are reassessed only when the scoring may have changed (a
  // sleeve version other than the one that did it last; every answer's candidates are read, hundreds of megabytes
  // on a large cache), a few rows at a time, batch at most, with the event loop given back between batches. Stops, pruning nothing,
  // once stopped() says so (sleeved stopping). Resolves to how many were pruned.
  async prunePaced(version: string, { batch = PRUNE_BATCH, stopped = () => false }: { batch?: number; stopped?: () => boolean } = {}): Promise<number> {
    if (this.assessedBy() !== version) {
      let size = Math.min(PRUNE_FIRST, batch);
      for (let after: number | null = 0, count = 0; after !== null;) {
        if (stopped()) return 0;
        const began = performance.now();
        ({ after, count } = this.reassessBatch(after, size, count));
        size = nextBatch(size, performance.now() - began, batch);
        await new Promise(resolve => setImmediate(resolve));
      }
      if (stopped()) return 0;
      this.db.prepare("INSERT INTO cache_state (key, value) VALUES ('assessed_by', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(version);
    }
    return this.removeExpired();
  }

  stats(): CacheStats {
    this.reassess();
    const rows = this.db.prepare('SELECT provider, found, COUNT(*) AS count FROM answers GROUP BY provider, found').all() as Array<{ provider: string; found: number; count: number }>;
    const byProvider: CacheStats['byProvider'] = {};
    let found = 0;
    let notFound = 0;
    for (const row of rows) {
      byProvider[row.provider] ??= { found: 0, notFound: 0 };
      if (row.found) {
        byProvider[row.provider].found += row.count;
        found += row.count;
      } else {
        byProvider[row.provider].notFound += row.count;
        notFound += row.count;
      }
    }
    return { file: this.file, answers: found + notFound, found, notFound, byProvider };
  }

  // Removes stored answers; returns how many
  clear({ provider, notFoundOnly = false, expiredOnly = false }: ClearOptions = {}): number {
    const now = this.now();
    const conditions = [
      ...(provider ? ['provider = ?'] : []),
      ...(notFoundOnly ? ['found = 0'] : []),
      ...(expiredOnly ? ["found = 0 AND candidates = '[]' AND fetched_at < ?"] : [])
    ];
    const params = [...(provider ? [provider] : []), ...(expiredOnly ? [now - NOT_FOUND_TTL_MS] : [])];
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    const result = this.db.prepare(`DELETE FROM answers${where}`).run(...params);
    return Number(result.changes);
  }

  // Removes the answers without a candidate past their time (the rest stay, see ClearOptions), as sleeved does when it starts, and gives
  // the write-ahead log's pages back to the file; returns how many
  prune(): number {
    this.reassess();
    return this.removeExpired();
  }

  private removeExpired(): number {
    const removed = this.clear({ expiredOnly: true });
    if (removed && this.file !== ':memory:') {
      try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* another process is writing: the next checkpoint will */ }
    }
    return removed;
  }

  close(): void {
    if (this.owned) this.database.close();
  }
}
