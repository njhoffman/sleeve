import { defaultDatabasePath, openShared, rankRows, rememberIds, SleeveDatabase, trackKey, trackMatch, type TrackRow } from './db.ts';
import { FILE_PROVIDERS } from './match.ts';
import { lineTimes, sameTimes, withoutPicked, wordsHash, type LyricsReport } from './reports.ts';
import type { CandidateRef } from './refs.ts';
import type { Candidate, ReportKind, TrackMark, TrackQuery } from './types.ts';

// What the user decided for a track: a pick (the candidate to show, whatever the ranking says) or a mark (no
// lyrics are right for it, or it is instrumental: nothing is shown or written, whatever is found), and a timing
// offset. They are kept until the user resets them; `sleeve cache clear` does not touch them.
//
// A pick is the candidate's provider and id plus a copy of the candidate, so it outlives the provider's
// stored answer and the provider dropping the record. The offset is set against one candidate (provider and
// id), since how far lyrics drift is a property of that candidate's timing against the audio; it applies
// only while that candidate is the one shown, and is kept otherwise. Setting an offset does not pick.
//
// An offset is kept per player (mpd, spotify, an MPRIS name) as well as shared: the same song plays through MPD from a
// file and through Spotify from another master, often of another length, so the two need different offsets. A
// player's own offset wins; a player without one uses the shared one (the offsets set before 0.75.0 are shared).
// Either kind applies only while the candidate it was set against is shown.
//
// A report says lyrics shown were wrong or mistimed (src/core/reports.ts); a track can have any number, kept with its row.
// Reporting the lyrics picked removes the pick, and picking reported lyrics removes the report.
//
// A file's own lyrics are named by their file, which says nothing of what is in it: they may be edited, written anew by
// `sleeve tag`, or moved. So an offset on them keeps the line times it was set against and applies only to those, wherever
// the file is now; a pick of them means whatever the file holds, edited or moved.
//
// Offsets are in milliseconds, positive to show lyrics later. (LRC's own [offset:] tag runs the other way.)
// Tracks match as db.ts defines: by ISRC or Spotify id first, else by names, the closest duration winning.

export { formatRef, parseRef, type CandidateRef } from './refs.ts';

export interface TrackOffset extends CandidateRef {
  ms: number;
  // When each line of a file's own lyrics started as the offset was set; absent for other lyrics, and for offsets set
  // before 0.110.5
  times?: number[];
}

export interface TrackPrefsRecord {
  // The picked candidate as it was when picked: unscored, without cachedAt
  pick: Candidate | null;
  // The shared offset, for every player without its own
  offset: TrackOffset | null;
  // Each player's own offset, by player name; absent with none
  players?: Record<string, TrackOffset>;
  updatedAt: number;
  mark?: TrackMark;
  reports?: LyricsReport[];
}

interface Row extends TrackRow {
  pick_candidate: string | null;
  mark: TrackMark | null;
  offset_ms: number | null;
  offset_provider: string | null;
  offset_id: string | null;
  offset_times: string | null;
  updated_at: number;
  reports: string | null;
  player_offsets: string | null;
}

// The offset for this player: its own, else the shared one; and which it is. null with neither.
export function offsetFor(record: TrackPrefsRecord | null | undefined, player: string | undefined): (TrackOffset & { shared: boolean }) | null {
  const own = player ? record?.players?.[player] : undefined;
  if (own) return { ...own, shared: false };
  return record?.offset ? { ...record.offset, shared: true } : null;
}

export function sameCandidate(candidate: { provider: string; id?: string }, ref: CandidateRef): boolean {
  return candidate.provider === ref.provider && candidate.id === ref.id;
}

// Whether the candidate is the one picked: the same record, or the file's own lyrics from the same place in it (the .lrc
// beside it, the same tag), edited or moved since
export function samePick(candidate: { provider: string; id?: string }, ref: CandidateRef): boolean {
  if (sameCandidate(candidate, ref)) return true;
  if (candidate.provider !== ref.provider || !FILE_PROVIDERS.includes(ref.provider)) return false;
  const tag = (id = '') => id.slice(id.lastIndexOf('#') + 1);
  return ref.provider === 'sidecar' || tag(candidate.id) === tag(ref.id);
}

// Whether the offset was set against these lyrics: the same record, or, for a file's own, the same line times
export function offsetApplies(candidate: Pick<Candidate, 'provider' | 'id' | 'lyrics'>, offset: TrackOffset): boolean {
  return offset.times ? samePick(candidate, offset) && sameTimes(offset.times, lineTimes(candidate.lyrics)) : sameCandidate(candidate, offset);
}

function refOf(candidate: Candidate): CandidateRef {
  if (!candidate.id) throw new Error(`${candidate.provider} gave this candidate no id, so it cannot be remembered`);
  return { provider: candidate.provider, id: candidate.id };
}

// The candidate as a provider gave it, without what scoring and the cache added
function snapshot(candidate: Candidate): Candidate {
  const { provider, id, track, lyrics, exact } = candidate;
  return { provider, ...(id ? { id } : {}), track, lyrics, ...(exact ? { exact } : {}) };
}

const reportsColumn = (reports: LyricsReport[]) => reports.length ? JSON.stringify(reports) : null;

export class TrackPrefs {
  readonly file: string;
  private database: SleeveDatabase;
  private owned: boolean;
  private now: () => number;

  // As LyricsCache: a path opens and owns the database, a SleeveDatabase is shared
  constructor(source: string | SleeveDatabase = defaultDatabasePath(), { now = Date.now }: { now?: () => number } = {}) {
    ({ database: this.database, owned: this.owned } = openShared(source));
    this.file = this.database.file;
    this.now = now;
  }

  private get db() {
    return this.database.db;
  }

  // A number that changes once another connection, another process's too, has written to the database; its own writes leave it
  changes(): number {
    return (this.db.prepare('PRAGMA data_version').get() as { data_version: number }).data_version;
  }

  // The track's rows, best first. There can be two: one stored without an ISRC, and one by the ISRC the file got later.
  private rows(query: TrackQuery): Row[] {
    const key = trackKey(query);
    const { where, params } = trackMatch(key);
    const rows = this.db.prepare(`SELECT id, duration_ms, isrc, spotify_id, pick_candidate, mark, offset_ms, offset_provider, offset_id, offset_times, updated_at, reports, player_offsets FROM track_prefs WHERE ${where}`)
      .all(...params) as unknown as Row[];
    const ranked = rankRows(rows, key);
    if (ranked[0]) rememberIds(this.database, 'track_prefs', ranked[0], key);
    return ranked;
  }

  // What the rows say together: each thing (a pick or a mark, the offset, the players' offsets, the reports) from the
  // best row that has it
  private row(query: TrackQuery): Row | null {
    const rows = this.rows(query);
    if (rows.length < 2) return rows[0] ?? null;
    const first = (has: (row: Row) => boolean) => rows.find(has) ?? rows[0];
    const decided = first(row => row.pick_candidate !== null || row.mark !== null);
    const { offset_ms, offset_provider, offset_id, offset_times } = first(row => row.offset_ms !== null);
    return {
      ...rows[0], pick_candidate: decided.pick_candidate, mark: decided.mark, offset_ms, offset_provider, offset_id, offset_times,
      player_offsets: first(row => row.player_offsets !== null).player_offsets, reports: first(row => row.reports !== null).reports,
      updated_at: Math.max(...rows.map(row => row.updated_at))
    };
  }

  get(query: TrackQuery): TrackPrefsRecord | null {
    const row = this.row(query);
    if (!row) return null;
    return {
      pick: row.pick_candidate ? JSON.parse(row.pick_candidate) as Candidate : null,
      offset: row.offset_ms !== null && row.offset_provider && row.offset_id
        ? { ms: row.offset_ms, provider: row.offset_provider, id: row.offset_id, ...(row.offset_times ? { times: JSON.parse(row.offset_times) as number[] } : {}) }
        : null,
      updatedAt: row.updated_at,
      ...(row.player_offsets ? { players: JSON.parse(row.player_offsets) as Record<string, TrackOffset> } : {}),
      ...(row.mark ? { mark: row.mark } : {}),
      ...(row.reports ? { reports: JSON.parse(row.reports) as LyricsReport[] } : {})
    };
  }

  // Writes the columns for the track's row, creating it when missing and removing it once nothing is left in it
  private update(query: TrackQuery, columns: Record<string, string | number | null>): boolean {
    return this.database.transaction(() => {
      const [existing, ...others] = this.rows(query);
      if (!existing) {
        if (Object.values(columns).every(value => value === null)) return false;
        const { artist, title, duration, isrc, spotifyId } = trackKey(query);
        const names = ['artist_key', 'title_key', 'duration_ms', 'isrc', 'spotify_id', ...Object.keys(columns), 'updated_at'];
        this.db.prepare(`INSERT INTO track_prefs (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
          .run(artist, title, duration, isrc, spotifyId, ...Object.values(columns), this.now());
        return true;
      }
      const assignments = Object.keys(columns).map(name => `${name} = ?`).join(', ');
      this.db.prepare(`UPDATE track_prefs SET ${assignments}, updated_at = ? WHERE id = ?`).run(...Object.values(columns), this.now(), existing.id);
      // The best row has the say now: what the others held of these columns would come back once it is cleared
      const emptied = Object.keys(columns).map(name => `${name} = NULL`).join(', ');
      for (const other of others) this.db.prepare(`UPDATE track_prefs SET ${emptied} WHERE id = ?`).run(other.id);
      for (const { id } of [existing, ...others]) {
        this.db.prepare('DELETE FROM track_prefs WHERE id = ? AND pick_candidate IS NULL AND mark IS NULL AND offset_ms IS NULL AND player_offsets IS NULL AND reports IS NULL').run(id);
      }
      return true;
    });
  }

  // Shows this candidate for the track from now on
  setPick(query: TrackQuery, candidate: Candidate): void {
    const ref = refOf(candidate);
    const reports = this.get(query)?.reports;
    this.update(query, {
      pick_provider: ref.provider, pick_id: ref.id, pick_candidate: JSON.stringify(snapshot(candidate)), mark: null,
      ...(reports ? { reports: reportsColumn(withoutPicked(reports, candidate)) } : {})
    });
  }

  // Shows nothing for the track from now on, in place of any pick
  setMark(query: TrackQuery, mark: TrackMark): void {
    this.update(query, { pick_provider: null, pick_id: null, pick_candidate: null, mark });
  }

  // Back to the ranking; returns whether there was a pick or a mark
  clearPick(query: TrackQuery): boolean {
    const record = this.get(query);
    if (!record?.pick && !record?.mark) return false;
    return this.update(query, { pick_provider: null, pick_id: null, pick_candidate: null, mark: null });
  }

  // How many tracks are marked: a run over the library looks each file's track up only when some are
  markCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS count FROM track_prefs WHERE mark IS NOT NULL').get() as { count: number }).count;
  }

  // Remembers what the user said about these lyrics, once per kind; a pick of them goes
  addReport(query: TrackQuery, kind: ReportKind, candidate: Candidate): void {
    const record = this.get(query);
    const { provider, id, lyrics } = candidate;
    const report: LyricsReport = {
      kind, provider, ...(id ? { id } : {}), artist: query.artist, title: query.title, ...(query.path ? { path: query.path } : {}),
      words: wordsHash(lyrics), times: lineTimes(lyrics), reportedAt: this.now()
    };
    const others = (record?.reports ?? []).filter(item => item.kind !== kind || item.provider !== provider || item.id !== id);
    const picked = record?.pick && id && sameCandidate(record.pick, { provider, id });
    this.update(query, { reports: reportsColumn([...others, report]), ...(picked ? { pick_provider: null, pick_id: null, pick_candidate: null } : {}) });
  }

  // Forgets what was reported about the track; whether anything was
  clearReports(query: TrackQuery): boolean {
    if (!this.get(query)?.reports) return false;
    return this.update(query, { reports: null });
  }

  // How many tracks have reports
  reportCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS count FROM track_prefs WHERE reports IS NOT NULL').get() as { count: number }).count;
  }

  // Every report, the latest first
  allReports(): LyricsReport[] {
    const rows = this.db.prepare('SELECT reports FROM track_prefs WHERE reports IS NOT NULL').all() as unknown as Array<{ reports: string }>;
    return rows.flatMap(row => JSON.parse(row.reports) as LyricsReport[]).sort((a, b) => b.reportedAt - a.reportedAt);
  }

  // Forgets every report; how many tracks had some
  clearAllReports(): number {
    const count = this.reportCount();
    this.database.transaction(() => {
      this.db.prepare('UPDATE track_prefs SET reports = NULL WHERE reports IS NOT NULL').run();
      this.db.prepare('DELETE FROM track_prefs WHERE pick_candidate IS NULL AND mark IS NULL AND offset_ms IS NULL AND player_offsets IS NULL AND reports IS NULL').run();
    });
    return count;
  }

  // Shifts the candidate's lyrics by ms (positive: later) whenever it is the one shown for the track: for this player
  // alone, or shared by every player without its own when player is '' (or left out). 0 is kept for a player, since
  // it may stand against a shared offset.
  setOffset(query: TrackQuery, ms: number, candidate: Candidate, player = ''): void {
    if (!Number.isInteger(ms)) throw new Error(`Offset must be whole milliseconds: ${ms}`);
    const ref = refOf(candidate);
    const starts = FILE_PROVIDERS.includes(ref.provider) ? lineTimes(candidate.lyrics) : [];
    const times = starts.length ? { times: starts } : {};
    if (!player) {
      this.update(query, { offset_ms: ms, offset_provider: ref.provider, offset_id: ref.id, offset_times: starts.length ? JSON.stringify(starts) : null });
      return;
    }
    const players = { ...this.get(query)?.players, [player]: { ms, provider: ref.provider, id: ref.id, ...times } };
    this.update(query, { player_offsets: JSON.stringify(players) });
  }

  // Forgets the player's own offset (it falls back to the shared one), or the shared one for ''; whether there was one
  clearOffset(query: TrackQuery, player = ''): boolean {
    const record = this.get(query);
    if (!player) {
      if (!record?.offset) return false;
      return this.update(query, { offset_ms: null, offset_provider: null, offset_id: null, offset_times: null });
    }
    if (!record?.players?.[player]) return false;
    const { [player]: _gone, ...rest } = record.players;
    return this.update(query, { player_offsets: Object.keys(rest).length ? JSON.stringify(rest) : null });
  }

  close(): void {
    if (this.owned) this.database.close();
  }
}
