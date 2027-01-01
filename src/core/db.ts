import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeArtist, normalizeTitle } from './match.ts';
import type { TrackQuery } from './types.ts';

// sleeve's one database: online answers (cache.ts) and the user's per-track picks and timing offsets
// (prefs.ts) share it, and so do the files `sleeve tag` is to ask about again (retries.ts). This file opens it and
// owns the schema; each store keeps to its own tables.
//
// Schema 1: answers. Schema 2: track_prefs. Schema 3: isrc and spotify_id on both. Schema 4: tag_retries. Schema 6: track_prefs.mark. Schema 7: tag_fallbacks. Schema 8: track_prefs.reports. Schema 12: provider_calls and provider_blocks. Schema 17: fill_runs and fill_results (fillHistory.ts). Schema 18: provider_blocks by kind, provider_pace.

export const SCHEMA_VERSION = 23;

// A track is its normalized artist and title plus the duration asked with; rows match a query whose duration
// is within DURATION_WINDOW_MS of theirs, or when both have none. When the query carries IDs, a row with the
// same ISRC or Spotify id is the same track whatever its names and length (Spotify and the library file name a
// recording differently), and comes first; a row whose ISRC differs from the query's is a different recording
// even if the names match. Spotify ids do not rule a row out: one recording has several (album, single).
export const DURATION_WINDOW_MS = 2000;

export interface TrackKey {
  artist: string;
  title: string;
  duration: number | null;
  isrc: string | null;
  spotifyId: string | null;
}

// The columns a track row carries, for ranking the rows a query matches
export interface TrackRow {
  id: number;
  duration_ms: number | null;
  isrc: string | null;
  spotify_id: string | null;
}

// "US-RC1-76-07839" to "USRC17607839"; null for what is not an ISRC (country, registrant, year, designation)
export function normalizeIsrc(text: string | undefined): string | null {
  const isrc = (text ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc) ? isrc : null;
}

// A Spotify track id: 22 base-62 characters
export function normalizeSpotifyId(text: string | undefined): string | null {
  return text && /^[A-Za-z0-9]{22}$/.test(text) ? text : null;
}

export function trackKey(query: TrackQuery): TrackKey {
  return {
    artist: normalizeArtist(query.artist),
    title: normalizeTitle(query.title),
    duration: query.durationMs ?? null,
    isrc: normalizeIsrc(query.isrc),
    spotifyId: normalizeSpotifyId(query.spotifyId)
  };
}

// The WHERE clause and its parameters for rows of a table that belong to the track (rank them with rankRows). By
// ISRC or Spotify id at any length (picks and offsets: the user's, for the recording), or, with provider (answers),
// that provider's only, and only within DURATION_WINDOW_MS of the track as by names: what a provider answers depends on
// the length asked with, and another length is another master or edit. Every arm of the OR names the provider itself:
// beside the OR, SQLite uses an index for the provider alone and reads all its answers (184 ms of 23,000).
export function trackMatch(key: TrackKey, { provider }: { provider?: string } = {}): { where: string; params: Array<string | number> } {
  type Arm = { where: string; params: Array<string | number> };
  const names: Arm = key.duration === null
    ? { where: 'artist_key = ? AND title_key = ? AND duration_ms IS NULL', params: [key.artist, key.title] }
    : { where: 'artist_key = ? AND title_key = ? AND duration_ms BETWEEN ? AND ?', params: [key.artist, key.title, key.duration - DURATION_WINDOW_MS, key.duration + DURATION_WINDOW_MS] };
  if (key.isrc) {
    names.where += ' AND (isrc IS NULL OR isrc = ?)';
    names.params.push(key.isrc);
  }
  const sameLength: Arm = provider !== undefined && key.duration !== null
    ? { where: ' AND (duration_ms IS NULL OR duration_ms BETWEEN ? AND ?)', params: [key.duration - DURATION_WINDOW_MS, key.duration + DURATION_WINDOW_MS] }
    : { where: '', params: [] };
  const byId = (column: string, id: string | null): Arm[] => id ? [{ where: `${column} = ?${sameLength.where}`, params: [id, ...sameLength.params] }] : [];
  const arms = [...byId('isrc', key.isrc), ...byId('spotify_id', key.spotifyId), names];
  return eitherArm(arms, provider);
}

// Rows matching any of the arms, each of them the provider's own when one is given (see trackMatch)
export function eitherArm(arms: Array<{ where: string; params: Array<string | number> }>, provider?: string): { where: string; params: Array<string | number> } {
  const own = provider === undefined ? { where: '', params: [] } : { where: 'provider = ? AND ', params: [provider] };
  return { where: `(${arms.map(arm => `(${own.where}${arm.where})`).join(' OR ')})`, params: arms.flatMap(arm => [...own.params, ...arm.params]) };
}

// How a row matched: 0 by ISRC, 1 by Spotify id, 2 by names and length
export function matchedBy(row: TrackRow, key: TrackKey): number {
  if (key.isrc && row.isrc === key.isrc) return 0;
  if (key.spotifyId && row.spotify_id === key.spotifyId) return 1;
  return 2;
}

// Rows a query matched, best first: by ID before by text, then the closest duration (a stable sort keeps the
// caller's order among equals)
export function rankRows<T extends TrackRow>(rows: T[], key: TrackKey): T[] {
  const wanted = key.duration ?? 0;
  return [...rows].sort((a, b) => matchedBy(a, key) - matchedBy(b, key)
    || Math.abs((a.duration_ms ?? 0) - wanted) - Math.abs((b.duration_ms ?? 0) - wanted));
}

// Fills in the IDs a row lacks from the query that matched it, so a row stored by names alone (everything
// before schema 3) is found by ID from then on
export function rememberIds(database: SleeveDatabase, table: 'answers' | 'track_prefs', row: TrackRow, key: TrackKey): void {
  const isrc = !row.isrc && key.isrc ? key.isrc : null;
  const spotifyId = !row.spotify_id && key.spotifyId ? key.spotifyId : null;
  if (!isrc && !spotifyId) return;
  database.db.prepare(`UPDATE ${table} SET isrc = COALESCE(isrc, ?), spotify_id = COALESCE(spotify_id, ?) WHERE id = ?`).run(isrc, spotifyId, row.id);
}

// $XDG_DATA_HOME/sleeve/sleeve.db: data, not cache, since it holds the user's picks and timing offsets
export function defaultDatabasePath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'sleeve', 'sleeve.db');
}

const MIGRATIONS: Record<number, string> = {
  1: `
    CREATE TABLE answers (
      id INTEGER PRIMARY KEY,
      provider TEXT NOT NULL,
      artist_key TEXT NOT NULL,
      title_key TEXT NOT NULL,
      duration_ms INTEGER,
      found INTEGER NOT NULL,
      candidates TEXT NOT NULL,
      fetched_at INTEGER NOT NULL
    );
    CREATE INDEX answers_track ON answers (provider, artist_key, title_key);
  `,
  2: `
    CREATE TABLE track_prefs (
      id INTEGER PRIMARY KEY,
      artist_key TEXT NOT NULL,
      title_key TEXT NOT NULL,
      duration_ms INTEGER,
      pick_provider TEXT,
      pick_id TEXT,
      pick_candidate TEXT,
      offset_ms INTEGER,
      offset_provider TEXT,
      offset_id TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX track_prefs_track ON track_prefs (artist_key, title_key);
  `,
  3: `
    ALTER TABLE answers ADD COLUMN isrc TEXT;
    ALTER TABLE answers ADD COLUMN spotify_id TEXT;
    ALTER TABLE track_prefs ADD COLUMN isrc TEXT;
    ALTER TABLE track_prefs ADD COLUMN spotify_id TEXT;
    CREATE INDEX answers_isrc ON answers (provider, isrc);
    CREATE INDEX answers_spotify ON answers (provider, spotify_id);
    CREATE INDEX track_prefs_isrc ON track_prefs (isrc);
    CREATE INDEX track_prefs_spotify ON track_prefs (spotify_id);
  `,
  4: `
    CREATE TABLE tag_retries (
      path TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL,
      next_at INTEGER NOT NULL,
      error TEXT NOT NULL
    );
  `,
  // When each file was first deferred; files deferred before are counted from the upgrade
  5: `
    ALTER TABLE tag_retries ADD COLUMN first_at INTEGER NOT NULL DEFAULT 0;
    UPDATE tag_retries SET first_at = unixepoch('now') * 1000;
  `,
  6: `
    ALTER TABLE track_prefs ADD COLUMN mark TEXT;
  `,
  7: `
    CREATE TABLE tag_fallbacks (
      path TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      waited_for TEXT NOT NULL,
      text_hash TEXT NOT NULL,
      written_at INTEGER NOT NULL
    );
  `,
  8: `
    ALTER TABLE track_prefs ADD COLUMN reports TEXT;
  `,
  // 0.59.0 reads LRCLIB's word times (its lyricsfile): its answers stored before have none, and would be kept for
  // months, so they are asked for again as each track comes up. Picks, offsets and reports are kept.
  9: `
    DELETE FROM answers WHERE provider = 'lrclib';
  `,
  // 0.62.0 keeps when each word-timed line ends (`end`): answers with word times stored before have no ends, so they
  // are asked for again as each track comes up. Answers without words lose nothing and stay.
  10: `
    DELETE FROM answers WHERE provider IN ('lrclib', 'musixmatch') AND candidates LIKE '%"words":[{%';
  `,
  // Before 0.62.1 a lookup without a Musixmatch key was stored as Musixmatch having nothing, kept a week: those, and the
  // real misses with them, are asked again.
  11: `
    DELETE FROM answers WHERE provider = 'musixmatch' AND found = 0;
  `,
  // Calls sent to online providers per UTC day and kind, and providers left out until a time (quota.ts)
  12: `
    CREATE TABLE IF NOT EXISTS provider_calls (
      day TEXT NOT NULL,
      provider TEXT NOT NULL,
      kind TEXT NOT NULL,
      calls INTEGER NOT NULL,
      PRIMARY KEY (day, provider, kind)
    );
    CREATE TABLE IF NOT EXISTS provider_blocks (
      provider TEXT PRIMARY KEY,
      until INTEGER NOT NULL,
      reason TEXT NOT NULL
    );
  `,
  // Before 0.67.1 a richsync line without an end added a break line timed NaN, stored as null, read as current for the
  // rest of the song: Musixmatch's answers with such a line are asked again.
  13: `
    DELETE FROM answers WHERE provider = 'musixmatch' AND candidates LIKE '%"synced":true%' AND candidates LIKE '%"time":null%';
  `,
  // 0.75.0: an offset per player for a track (prefs.ts), as JSON; the offset_* columns stay, as the offset shared by
  // every player without one of its own
  14: `
    ALTER TABLE track_prefs ADD COLUMN player_offsets TEXT;
  `,
  // 0.88.0 reads NetEase's word times (yrc): the lyrics it found before have none, and its LRC's line times are further
  // off, so they are asked for again as each track comes up. Its misses stay (yrc comes only with lyrics), and so do
  // picks, offsets and reports.
  15: `
    DELETE FROM answers WHERE provider = 'netease' AND found = 1;
  `,
  // 0.90.0 marks the breaks in NetEase's word-timed lyrics (yrc has no blank lines): those found since 0.88.0 have
  // none, so the last line before a break stays lit through it. Asked for again as 15 did.
  16: `
    DELETE FROM answers WHERE provider = 'netease' AND found = 1;
  `,
  // Each run of sleeve cache fill, and what it found for each file, to follow the sources over time
  17: `
    CREATE TABLE IF NOT EXISTS fill_runs (
      id INTEGER PRIMARY KEY,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      version TEXT NOT NULL,
      providers TEXT NOT NULL,
      paths TEXT NOT NULL,
      planned INTEGER NOT NULL,
      limited INTEGER NOT NULL,
      ended TEXT
    );
    CREATE TABLE IF NOT EXISTS fill_results (
      run_id INTEGER NOT NULL,
      path TEXT NOT NULL,
      status TEXT NOT NULL,
      provider TEXT,
      words_from TEXT,
      answers TEXT NOT NULL,
      PRIMARY KEY (run_id, path)
    );
  `,
  // Blocks by kind of call as well as for all of a provider's (kind ''); a block of the lyrics calls before kept its
  // reason only. When each provider may be sent its next call, for every process (ProviderQuota.pace).
  18: `
    CREATE TABLE provider_blocks_by_kind (
      provider TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT '',
      until INTEGER NOT NULL,
      reason TEXT NOT NULL,
      PRIMARY KEY (provider, kind)
    );
    INSERT INTO provider_blocks_by_kind (provider, kind, until, reason)
      SELECT provider, CASE WHEN reason LIKE '% lyrics calls is used up' THEN 'lyrics' ELSE '' END, until, reason FROM provider_blocks;
    DROP TABLE provider_blocks;
    ALTER TABLE provider_blocks_by_kind RENAME TO provider_blocks;
    CREATE TABLE IF NOT EXISTS provider_pace (
      provider TEXT PRIMARY KEY,
      next_at INTEGER NOT NULL
    );
  `,
  // What the cache did last, by key: the sleeve version whose scoring last reassessed the found answers
  // (LyricsCache.prunePaced), so a start does not read every answer again
  19: `
    CREATE TABLE IF NOT EXISTS cache_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `,
  // LRCLIB's found answers without synced lyrics, stored when a synced record beside them was not looked at (before
  // 0.110.4): aged past FOUND_TTL_MS (180 days), so they are asked for again and still stand in when that fails
  20: `
    UPDATE answers SET fetched_at = MIN(fetched_at, CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 180 * 86400000 - 1)
      WHERE provider = 'lrclib' AND found = 1 AND candidates NOT LIKE '%"synced":true%';
  `,
  // The line times a shared offset on a file's own lyrics was set against (prefs.ts, offsetApplies); a player's own are
  // in player_offsets
  21: 'ALTER TABLE track_prefs ADD COLUMN offset_times TEXT;',
  // What the user thinks of a preset with the styles chosen for it ('' for its own; src/presets/ratings.ts)
  22: `
    CREATE TABLE IF NOT EXISTS preset_ratings (
      preset TEXT NOT NULL,
      styles TEXT NOT NULL DEFAULT '',
      rating INTEGER NOT NULL,
      rated_at INTEGER NOT NULL,
      PRIMARY KEY (preset, styles)
    );
  `,
  // What sleeve check said about each file (src/core/songChecks.ts)
  23: `
    CREATE TABLE IF NOT EXISTS song_checks (
      path TEXT PRIMARY KEY,
      key TEXT NOT NULL,
      answer TEXT NOT NULL,
      checked_at INTEGER NOT NULL
    );
  `
};

export class SleeveDatabase {
  readonly file: string;
  readonly db: DatabaseSync;

  // file ':memory:' for a database that lasts as long as the object (tests)
  constructor(file: string = defaultDatabasePath()) {
    this.file = file;
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    // The wait first: turning a new file to WAL takes a lock, which another process opening it too may hold
    this.db.exec('PRAGMA busy_timeout = 5000');
    if (file !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL');
    this.migrate();
  }

  private version(): number {
    return (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  }

  // Another process may be migrating the same file (sleeved restarting while `sleeve tag` starts): each step takes the
  // write lock first (BEGIN IMMEDIATE, waiting up to busy_timeout) and reads the version again inside it, so a step the
  // other process already made is not made twice
  private migrate(): void {
    const seen = this.version();
    if (seen > SCHEMA_VERSION) throw new Error(`${this.file} is from a newer sleeve (schema ${seen}); upgrade sleeve`);
    while (this.version() < SCHEMA_VERSION) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const version = this.version();
        if (version < SCHEMA_VERSION) this.db.exec(`${MIGRATIONS[version + 1]}\nPRAGMA user_version = ${version + 1};`);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  transaction<T>(work: () => T): T {
    // The write lock from the start (waiting up to busy_timeout): deferred, a transaction that reads then writes fails
    // at once (SQLITE_BUSY_SNAPSHOT) when another process commits in between, which no wait cures
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}

// A store opened on a path owns its database and closes it; one handed a SleeveDatabase shares it
export function openShared(source: string | SleeveDatabase): { database: SleeveDatabase; owned: boolean } {
  return typeof source === 'string' ? { database: new SleeveDatabase(source), owned: true } : { database: source, owned: false };
}
