import { DURATION_WINDOW_MS } from '../core/db.ts';
import { MAX_OFFSET_MS } from '../core/defaults.ts';
import { DEFAULT_PROVIDERS, fetchLyrics, queryForFile, type FetchOptions } from '../core/fetchLyrics.ts';
import type { TagReader } from '../core/tags/reader.ts';
import { formatRef, offsetApplies, offsetFor, sameCandidate, type CandidateRef, type TrackOffset } from '../core/prefs.ts';
import type { OffsetReply, OffsetScope, OffsetsReply, StoredOffset } from '../protocol/messages.ts';
import type { LyricsResult, ReportKind, ScoredCandidate, TrackMark, TrackQuery } from '../core/types.ts';
import { positionAt } from '../players/clock.ts';
import type { PlaybackSource } from '../players/hub.ts';
import type { MusicmanLibrary } from '../players/musicman.ts';
import { Listeners, type Playback, type PlayingTrack, type SyncReading } from '../players/types.ts';
import { lineAt, tapOffset, type CurrentLine, type Tapped } from './lines.ts';
import type { NowState } from './state.ts';

export { lineAt, nextLineTime, type CurrentLine } from './lines.ts';
export type { NowState } from './state.ts';

// Lyrics for whatever plays: follows the active playback, looks lyrics up once per track (the previous lookup
// is abandoned when the track changes first), and says which line is current, the user's offset included.
// What the daemon will serve; `sleeve now` prints it.
//
// The lyrics show as soon as one provider has them, without waiting on the others (onPartial), and a provider
// that failed (LRCLIB answers 503 for minutes when it is overloaded) is asked again after RETRY_DELAYS_MS while
// the track plays. A later answer replaces what is shown only as takeLater allows.

export const RETRY_DELAYS_MS = [20_000, 60_000, 180_000, 600_000];
// How far into a track a later answer may still replace synced lyrics shown: a share of its length, or a time
// when the length is unknown
const SWITCH_SHARE = 0.2;
const SWITCH_MS = 30_000;
// How often the stored picks, offsets and reports are looked at for changes by others: another sleeve window, a command
export const STORED_POLL_MS = 1000;


export interface SessionOptions extends Pick<FetchOptions, 'providers' | 'timeoutMs' | 'fetch' | 'cache' | 'prefs' | 'userAgent'> {
  library?: MusicmanLibrary | null;
  tags?: TagReader;
  lookup?: typeof fetchLyrics;
  // Look up the track the player has queued next once the current one is settled (default true)
  prefetch?: boolean;
  // When online providers failed, ask again after each of these pauses, while the track plays
  retryDelaysMs?: number[];
  storedPollMs?: number;
}

interface Answer {
  query: TrackQuery | null;
  result: LyricsResult | null;
  // What was stored about the track as the lookup began
  stored?: Stored;
}

// What the user decided about a track, as text to compare: its offsets, and the rest (a pick, a mark, the reports)
interface Stored {
  offsets: string;
  choices: string;
}

// A lookup started ahead for the track queued next, adopted when that track starts
interface Prefetch {
  key: string;
  abort: AbortController;
  answer: Promise<Answer>;
}

function fromPlayer(track: PlayingTrack, extra: Partial<TrackQuery> = {}): TrackQuery {
  return {
    artist: track.artist,
    title: track.title,
    ...(track.album ? { album: track.album } : {}),
    ...(track.durationMs ? { durationMs: track.durationMs } : {}),
    ...(track.spotifyId ? { spotifyId: track.spotifyId } : {}),
    ...(track.isrc ? { isrc: track.isrc } : {}),
    ...extra
  };
}

// The query for a track. A local file playing (MPD) is asked by its own tags and measured length. A Spotify
// track that musicman has in the library keeps Spotify's names and length, since Spotify's audio is what plays,
// and gets the file (for its lyrics and tags) only when the file's length is within the duration window of
// Spotify's: a different master would put local lyrics out of time. null when there is no artist or title.
export async function queryForPlayback(track: PlayingTrack, { library, tags }: Pick<SessionOptions, 'library' | 'tags'> = {}): Promise<TrackQuery | null> {
  if (track.file) {
    try {
      return await queryForFile(track.file, {}, tags);
    } catch {
      // No tags, or the file is not readable here: what the player says, still with the file for sidecars
      return track.artist && track.title ? fromPlayer(track, { path: track.file }) : null;
    }
  }
  if (!track.artist || !track.title) return null;
  const local = track.spotifyId && library ? library.fileFor(track.spotifyId) : null;
  const fits = local && (!local.durationMs || !track.durationMs || Math.abs(local.durationMs - track.durationMs) <= DURATION_WINDOW_MS);
  if (!local || !fits) return fromPlayer(track);
  const given = fromPlayer(track);
  try {
    // The file's ISRC and the like, under the player's names and length
    return { ...(await queryForFile(local.file, given, tags)), ...given, path: local.file };
  } catch {
    return { ...given, path: local.file };
  }
}

// Every candidate a result holds: the one shown (a pick may be under the threshold and in neither list), then
// the rest in the order `sleeve lyrics --all` numbers them
function listed(result: LyricsResult | null): ScoredCandidate[] {
  if (!result) return [];
  return [...(result.best ? [result.best] : []), ...result.candidates, ...result.rejected];
}

// The result to show when a later answer comes in for the track playing (another provider answering, a retry):
// the later one, unless synced lyrics are shown and the track is past its first fifth (30 s without a length),
// so lyrics never jump mid-song; then the lyrics shown stay, with the later candidates and errors. The offset
// shown stays with the lyrics shown.
export function takeLater(shown: LyricsResult | null, later: LyricsResult, positionMs: number, durationMs?: number): LyricsResult {
  if (!shown?.best) return later;
  const current = shown.best;
  // The same lyrics again (a pick included), perhaps with words laid over them since (src/core/words.ts): the newer copy
  if (later.best && later.best.provider === current.provider && later.best.id === current.id && later.pinned === shown.pinned) {
    return { ...later, offsetMs: shown.offsetMs };
  }
  if (shown.pinned) return shown;
  const keep = { ...later, best: current, offsetMs: shown.offsetMs };
  if (!later.best) return keep;
  const early = positionMs < (durationMs ? durationMs * SWITCH_SHARE : SWITCH_MS);
  return !current.lyrics.synced || early ? later : keep;
}

export class NowPlaying {
  private source: PlaybackSource;
  private options: SessionOptions;
  private state: NowState = { playback: null, query: null, result: null, loading: false, error: null };
  private key: string | null = null;
  // Bumped by every lookup started, so a lookup overtaken by a newer one (next track, refresh, pick) is dropped
  private generation = 0;
  private abort: AbortController | null = null;
  private loading: Promise<void> = Promise.resolve();
  private listeners = new Listeners<NowState>();
  private unsubscribe: (() => void) | null = null;
  private prefetched: Prefetch | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private storedTimer: ReturnType<typeof setInterval> | null = null;
  // What the lyrics shown were looked up with, and the store's count of changes when that was last compared (null: to be
  // compared again)
  private stored: Stored = { offsets: '', choices: '' };
  private storeSeen: number | null = null;

  constructor(source: PlaybackSource, options: SessionOptions = {}) {
    this.source = source;
    this.options = options;
  }

  start(): void {
    this.unsubscribe = this.source.onChange(playback => this.follow(playback));
    this.follow(this.source.active());
    if (!this.options.prefs) return;
    this.storedTimer = setInterval(() => {
      try {
        this.checkStored();
      } catch {
        // The database is busy: looked at again next time
      }
    }, this.options.storedPollMs ?? STORED_POLL_MS);
    // Never what keeps a process alive
    (this.storedTimer as { unref?: () => void }).unref?.();
  }

  private readStored(query: TrackQuery | null): Stored {
    const { offset = null, players = null, pick = null, mark = null, reports = null } = (query && this.options.prefs?.get(query)) || {};
    return { offsets: JSON.stringify([offset, players]), choices: JSON.stringify([pick, mark, reports]) };
  }

  // Takes up what others (the demo, the gallery, a command) stored about the track since: another offset is applied at once, for a
  // pick, a mark or a report the track is looked up again. Whether it is being looked up again
  private checkStored(): boolean {
    const { query, result, loading, playback } = this.state;
    const prefs = this.options.prefs;
    if (!prefs || !query || loading || !playback?.track) return false;
    const seen = prefs.changes();
    if (seen === this.storeSeen) return false;
    const before = this.stored;
    this.stored = this.readStored(query);
    this.storeSeen = seen;
    if (this.stored.choices !== before.choices) {
      this.loading = this.load(playback.track);
      return true;
    }
    if (this.stored.offsets === before.offsets || !result?.best) return false;
    const applied = this.applied(result.best);
    if (applied.offsetMs === result.offsetMs && applied.offsetScope === result.offsetScope) return false;
    this.state = { ...this.state, result: { ...withoutScope(result), ...applied } };
    this.listeners.emit(this.state);
    return false;
  }

  current(): NowState {
    return this.state;
  }

  onChange(listener: (state: NowState) => void): () => void {
    return this.listeners.add(listener);
  }

  // Resolves once the lookup for the current track has finished
  async settled(): Promise<NowState> {
    let pending: Promise<void>;
    do {
      pending = this.loading;
      await pending;
    } while (pending !== this.loading);
    return this.state;
  }

  position(now?: number): number {
    return this.state.playback ? positionAt(this.state.playback, now) : 0;
  }

  line(now?: number): CurrentLine {
    return lineAt(this.state.result, this.position(now));
  }

  private follow(playback: Playback | null): void {
    const key = playback?.track ? `${playback.player}:${playback.track.key}` : null;
    const timed = !!this.state.playback?.track?.durationMs;
    this.state = { ...this.state, playback };
    // A length that came after the title (some MPRIS players) tells versions apart: looked up again with it
    if (key === this.key && playback?.track?.durationMs && !timed && !this.state.query?.durationMs) {
      this.loading = this.load(playback.track, { requery: true });
      return;
    }
    if (key === this.key) {
      this.prefetchNext();
      this.listeners.emit(this.state);
      return;
    }
    this.key = key;
    this.abort?.abort();
    this.abort = null;
    if (!playback?.track) {
      this.generation++;
      this.clearRetry();
      this.state = { playback, query: null, result: null, loading: false, error: null };
      this.listeners.emit(this.state);
      return;
    }
    this.loading = this.load(playback.track, { fresh: true });
  }

  // Looks the track up. A new track (fresh) starts from nothing; a reload of the same track (refresh, a pick)
  // keeps showing what it had until the new answer is in.
  // The playing player goes with every lookup, for its own offset
  private lookupOptions() {
    const { library: _library, lookup = fetchLyrics, prefetch: _prefetch, ...rest } = this.options;
    const player = this.state.playback?.player;
    return { lookup, fetchOptions: { ...rest, ...(player ? { player } : {}) } };
  }

  // Looks the track up. A new track (fresh) starts from nothing, from its prefetched lookup when there is one; a
  // reload of the same track (refresh, a pick, requery: what the player says of it changed) keeps showing what it had
  // until the new answer is in.
  private async load(track: PlayingTrack, { fresh = false, refresh = false, requery = false }: { fresh?: boolean; refresh?: boolean; requery?: boolean } = {}): Promise<void> {
    this.abort?.abort();
    this.clearRetry();
    const adopted = fresh && this.prefetched?.key === this.key ? this.prefetched : null;
    if (adopted) this.prefetched = null;
    const abort = adopted?.abort ?? new AbortController();
    this.abort = abort;
    const generation = ++this.generation;
    const stale = () => this.generation !== generation;
    this.state = fresh
      ? { ...this.state, query: null, result: null, loading: true, error: null }
      : { ...this.state, loading: true, error: null };
    this.listeners.emit(this.state);
    try {
      // A prefetch that failed, or found nothing because providers failed, is asked again now
      const answer = adopted ? await adopted.answer.catch(() => null) : null;
      if (stale()) return;
      const usable = answer && !(answer.result && !answer.result.best && answer.result.errors.length);
      this.storeSeen = null;
      if (usable) {
        this.stored = answer.stored ?? this.readStored(answer.query);
        this.state = { ...this.state, query: answer.query, result: answer.result };
      } else {
        const query = fresh || requery || !this.state.query ? await queryForPlayback(track, this.options) : this.state.query;
        if (stale()) return;
        this.state = { ...this.state, query };
        this.stored = this.readStored(query);
        if (query) {
          const { lookup, fetchOptions } = this.lookupOptions();
          // What the first providers found shows while the rest are still out
          let partial = false;
          const onPartial = (result: LyricsResult) => {
            if (stale()) return;
            this.state = { ...this.state, result: partial ? this.later(result) : result };
            partial = true;
            this.listeners.emit(this.state);
          };
          const result = await lookup(query, { ...fetchOptions, signal: abort.signal, onPartial, ...(refresh ? { refresh } : {}) });
          if (stale()) return;
          this.state = { ...this.state, result: partial ? this.later(result) : result };
        }
      }
    } catch (error) {
      if (stale()) return;
      this.state = { ...this.state, error: error instanceof Error ? error.message : String(error) };
    }
    this.state = { ...this.state, loading: false };
    this.prefetchNext();
    this.listeners.emit(this.state);
    this.scheduleRetry(generation, 0);
  }

  private later(result: LyricsResult): LyricsResult {
    return takeLater(this.state.result, result, this.position(), this.state.playback?.track?.durationMs);
  }

  // The online providers that failed in the lookup shown (local ones and the cache are not worth asking again)
  private failedOnline(result: LyricsResult): string[] {
    const online = new Set((this.options.providers ?? DEFAULT_PROVIDERS).filter(provider => !provider.local).map(provider => provider.name));
    return result.errors.map(error => error.provider).filter(name => online.has(name));
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  // Asks again, after the attempt-th pause, when online providers failed and nothing picked is shown. A plain
  // lookup does it: the providers that answered come from the cache, those that failed have nothing stored.
  private scheduleRetry(generation: number, attempt: number): void {
    this.clearRetry();
    const { query, result } = this.state;
    const delays = this.options.retryDelaysMs ?? RETRY_DELAYS_MS;
    if (this.generation !== generation || !query || !result || result.pinned || attempt >= delays.length) return;
    if (!this.failedOnline(result).length) return;
    this.retryTimer = setTimeout(() => void this.retry(generation, attempt), delays[attempt]);
    // Never what keeps a process (sleeve now --once) alive
    (this.retryTimer as { unref?: () => void }).unref?.();
  }

  private async retry(generation: number, attempt: number): Promise<void> {
    this.retryTimer = null;
    const query = this.state.query;
    if (this.generation !== generation || !query) return;
    const abort = new AbortController();
    this.abort = abort;
    const { lookup, fetchOptions } = this.lookupOptions();
    try {
      const result = await lookup(query, { ...fetchOptions, signal: abort.signal });
      if (this.generation !== generation) return;
      this.state = { ...this.state, result: this.later(result) };
      this.listeners.emit(this.state);
    } catch {
      // Asked again at the next pause
      if (this.generation !== generation) return;
    }
    this.scheduleRetry(generation, attempt + 1);
  }

  // Whether a lookup is waiting to ask failed providers again
  retrying(): boolean {
    return this.retryTimer !== null;
  }

  // Starts the lookup for the track queued next, once the current one is settled; drops one for a track that is no
  // longer next. Errors stay in the prefetch, for load to deal with.
  private prefetchNext(): void {
    if (this.options.prefetch === false) return;
    const playback = this.state.playback;
    const next = playback?.next;
    const key = playback && next ? `${playback.player}:${next.key}` : null;
    const wanted = key !== this.key ? key : null;
    if (this.prefetched && this.prefetched.key !== wanted) {
      this.prefetched.abort.abort();
      this.prefetched = null;
    }
    if (!wanted || !next || this.prefetched || this.state.loading) return;
    const abort = new AbortController();
    const answer = (async (): Promise<Answer> => {
      const query = await queryForPlayback(next, this.options);
      abort.signal.throwIfAborted();
      if (!query) return { query: null, result: null };
      const stored = this.readStored(query);
      const { lookup, fetchOptions } = this.lookupOptions();
      return { query, stored, result: await lookup(query, { ...fetchOptions, signal: abort.signal }) };
    })();
    answer.catch(() => {});
    this.prefetched = { key: wanted, abort, answer };
  }

  // The key of the track whose lookup runs ahead, if any
  prefetching(): string | null {
    return this.prefetched?.key ?? null;
  }

  // Looks the current track up again, asking online providers instead of their stored answers
  async refresh(): Promise<NowState> {
    const track = this.state.playback?.track;
    if (!track) throw new Error('Nothing playing');
    this.loading = this.load(track, { refresh: true });
    return this.settled();
  }

  // Every provider's candidates for the current track, those under the threshold too, without changing what is
  // shown
  async candidates(): Promise<LyricsResult> {
    const query = this.state.query;
    if (!query) throw new Error(this.state.playback?.track ? 'The track has no artist and title to look up' : 'Nothing playing');
    const { lookup, fetchOptions } = this.lookupOptions();
    return lookup(query, { ...fetchOptions, all: true });
  }

  // Shows this candidate for the current track from now on (saved as `sleeve pick` saves it) and looks the track
  // up again so it is shown. The candidate is one of those shown, else one every provider is asked for.
  async pick(ref: CandidateRef): Promise<ScoredCandidate> {
    const prefs = this.requirePrefs();
    const { query, result } = this.state;
    if (!query) throw new Error(this.state.playback?.track ? 'The track has no artist and title to look up' : 'Nothing playing');
    const key = this.key;
    // Not the untimed words shown for lyrics whose times were reported: the pick is of the lyrics themselves
    const whole = (item: ScoredCandidate) => sameCandidate(item, ref) && !(item.reported === 'mistimed' && !item.lyrics.synced);
    let candidate = listed(result).find(whole);
    if (!candidate) candidate = listed(await this.candidates()).find(whole);
    if (this.key !== key) throw new Error('The track changed before the pick was made');
    if (!candidate) throw new Error(`No candidate ${formatRef(ref)} for ${query.artist} - ${query.title}`);
    prefs.setPick(query, candidate);
    await this.reload();
    return candidate;
  }

  // Shows nothing for the current track from now on (saved as `sleeve pick --none` saves it)
  async mark(mark: TrackMark): Promise<void> {
    const prefs = this.requirePrefs();
    const query = this.state.query;
    if (!query) throw new Error(this.state.playback?.track ? 'The track has no artist and title to look up' : 'Nothing playing');
    prefs.setMark(query, mark);
    await this.reload();
  }

  // Remembers that the lyrics shown are wrong or mistimed, for good, and shows what is next best (or, for words, the same
  // lyrics without their word times); the lyrics reported and what
  // shows now. Files are left as they are (`sleeve tag --fix-reported`).
  async report(kind: ReportKind): Promise<{ reported: ScoredCandidate; next: ScoredCandidate | null }> {
    const prefs = this.requirePrefs();
    const { query, result, loading } = this.state;
    if (!query) throw new Error(this.state.playback?.track ? 'The track has no artist and title to look up' : 'Nothing playing');
    const reported = result?.best;
    if (!reported) throw new Error(loading ? 'Still looking up lyrics' : 'No lyrics shown');
    if (kind === 'mistimed' && !reported.lyrics.synced) throw new Error('These lyrics have no times');
    if (kind === 'words' && !reported.lyrics.lines.some(line => line.words?.length)) throw new Error('These lyrics have no word times');
    prefs.addReport(query, kind, reported);
    await this.reload();
    return { reported, next: this.state.result?.best ?? null };
  }

  // Forgets what was reported about the current track, so the ranking may choose those lyrics again; whether anything was
  async unreport(): Promise<boolean> {
    const prefs = this.requirePrefs();
    const query = this.state.query;
    if (!query) throw new Error('Nothing playing');
    const had = prefs.clearReports(query);
    if (had) await this.reload();
    return had;
  }

  // Forgets the pick or mark for the current track, so the ranking decides again; whether there was one
  async unpick(): Promise<boolean> {
    const prefs = this.requirePrefs();
    const query = this.state.query;
    if (!query) throw new Error('Nothing playing');
    const had = prefs.clearPick(query);
    if (had) await this.reload();
    return had;
  }

  // The active player's position read now against the running clock, for `sleeve ctl sync`
  async probe(): Promise<SyncReading> {
    if (!this.source.probe) throw new Error('These players cannot be read again');
    return this.source.probe();
  }

  // Moves playback to positionMs in the track playing, kept within the track; where it asked to go. The position
  // comes back from the player as a change.
  async seek(positionMs: number): Promise<number> {
    const track = this.state.playback?.track;
    if (!track) throw new Error('Nothing playing');
    if (!this.source.seek) throw new Error('These players cannot seek');
    const target = Math.max(0, track.durationMs ? Math.min(positionMs, track.durationMs) : positionMs);
    await this.source.seek(target);
    return target;
  }

  // Moves the lyrics shown by deltaMs (positive: later) from the offset applied now and remembers it for the track, for
  // the playing player alone or shared (see setOffset); the new offset, or null when there are no lyrics to move
  nudge(deltaMs: number, scope: OffsetScope = 'player'): number | null {
    if (this.checkStored()) return null;
    const offsetMs = this.state.result?.best ? this.state.result.offsetMs + deltaMs : null;
    return offsetMs === null ? null : this.setOffset(offsetMs, scope);
  }

  // Tap to sync (tapOffset): the offset that puts the line or word start nearest the position at `now` (monotonic) there,
  // set and remembered as setOffset does; null without lyrics or a start near enough
  tap(now?: number): Tapped | null {
    if (this.checkStored()) return null;
    const tapped = tapOffset(this.state.result, this.position(now));
    if (!tapped || this.setOffset(tapped.offsetMs) === null) return null;
    return tapped;
  }

  // The player playing, whose own offsets are kept; null with none
  private playerName(): string | null {
    return this.state.playback?.player ?? null;
  }

  // Sets the offset for the lyrics shown and remembers it for the track: the playing player's own (the default), or
  // the one shared by every player without its own. 0 removes a shared one, and a player's own unless it has to stand
  // against a shared one. The offset applied after, or null when there are no lyrics to move. Setting the shared
  // offset changes nothing shown while the player has its own.
  setOffset(offsetMs: number, scope: OffsetScope = 'player'): number | null {
    if (!Number.isInteger(offsetMs)) throw new Error(`Offset must be whole milliseconds: ${offsetMs}`);
    if (Math.abs(offsetMs) > MAX_OFFSET_MS) throw new Error(`Offset too large: ${offsetMs} ms (at most ${MAX_OFFSET_MS / 60_000} minutes either way)`);
    if (this.checkStored()) return null;
    const { query, result } = this.state;
    if (!query || !result?.best) return null;
    const prefs = this.options.prefs;
    const player = scope === 'player' ? this.playerName() ?? '' : '';
    let applied: Pick<LyricsResult, 'offsetMs' | 'offsetScope'> = { offsetMs, ...(offsetMs ? { offsetScope: player ? 'player' as const : 'shared' as const } : {}) };
    if (prefs) {
      const shared = prefs.get(query)?.offset;
      const against = shared && offsetApplies(result.best, shared);
      if (offsetMs === 0 && !(player && against)) prefs.clearOffset(query, player);
      else prefs.setOffset(query, offsetMs, result.best, player);
      applied = this.applied(result.best);
      this.storeSeen = null;
    }
    this.state = { ...this.state, result: { ...withoutScope(result), ...applied } };
    this.listeners.emit(this.state);
    return applied.offsetMs;
  }

  // Forgets the playing player's own offset, which falls back to the shared one, or the shared one; the offset applied
  // after, or null without lyrics
  unoffset(scope: OffsetScope = 'player'): number | null {
    const { query, result } = this.state;
    if (!query || !result?.best) return null;
    const prefs = this.requirePrefs();
    const player = scope === 'player' ? this.playerName() ?? '' : '';
    prefs.clearOffset(query, player);
    this.storeSeen = null;
    const applied = this.applied(result.best);
    this.state = { ...this.state, result: { ...withoutScope(result), ...applied } };
    this.listeners.emit(this.state);
    return applied.offsetMs;
  }

  // The stored offset that applies to these lyrics for the playing player, as fetchLyrics finds it
  private applied(best: ScoredCandidate): Pick<LyricsResult, 'offsetMs' | 'offsetScope'> {
    const query = this.state.query;
    const found = query ? offsetFor(this.options.prefs?.get(query), this.playerName() ?? undefined) : null;
    if (!found || !offsetApplies(best, found)) return { offsetMs: 0 };
    return { offsetMs: found.ms, offsetScope: found.shared ? 'shared' : 'player' };
  }

  // The offset applied now, and whose
  offsetNow(): OffsetReply {
    const result = this.state.result;
    return { offsetMs: result?.offsetMs ?? 0, scope: result?.offsetScope ?? null, player: this.playerName() };
  }

  // Every offset stored for the track playing, each saying whether it is set against the lyrics shown
  offsets(): OffsetsReply {
    const query = this.state.query;
    if (!query) throw new Error(this.state.playback?.track ? 'The track has no artist and title to look up' : 'Nothing playing');
    const record = this.requirePrefs().get(query);
    const best = this.state.result?.best;
    const stored = (offset: TrackOffset): StoredOffset => ({ ms: offset.ms, ref: formatRef(offset), applies: Boolean(best && offsetApplies(best, offset)) });
    const players = Object.fromEntries(Object.entries(record?.players ?? {}).map(([name, offset]) => [name, stored(offset)]));
    return { ...this.offsetNow(), track: { artist: query.artist, title: query.title }, shared: record?.offset ? stored(record.offset) : null, players };
  }

  private async reload(): Promise<void> {
    const track = this.state.playback?.track;
    if (!track) return;
    this.loading = this.load(track);
    await this.settled();
  }

  private requirePrefs() {
    if (!this.options.prefs) throw new Error('Picks are off (--no-prefs)');
    return this.options.prefs;
  }

  close(): void {
    this.generation++;
    this.clearRetry();
    if (this.storedTimer) clearInterval(this.storedTimer);
    this.unsubscribe?.();
    this.abort?.abort();
    this.prefetched?.abort.abort();
    this.prefetched = null;
  }
}

// The result without its offset's scope, for one to be set again
function withoutScope(result: LyricsResult): LyricsResult {
  const { offsetScope: _scope, ...rest } = result;
  return rest;
}
