import { fileURLToPath } from 'node:url';
import { monotonic, positionAt } from './clock.ts';
import { Listeners, settle, type Playback, type PlaybackState, type Player, type PlayingTrack, type SyncSample } from './types.ts';

// A resync this close to the running clock is jitter, not a change: the clock is left as it is
const SNAP_MS = 30;

// An MPRIS player (Spotify by default) on the session bus. Properties come in once and then as
// PropertiesChanged; the position, which MPRIS does not signal, is read again on every change of state or
// track, on Seeked, and every resyncMs while playing, and runs on in between (clock.ts). The player coming and
// going (Spotify started or quit) is followed through the bus name's owner.
//
// A name with wildcards (`firefox*`, for org.mpris.MediaPlayer2.firefox.instance_1_88, whose suffix changes every run)
// follows one matching player at a time: the newest to appear, and when it goes, the newest of those left. It is named
// without its wildcards (firefox), for its playback and its latency in config.json.
//
// The bus is behind MprisBus, so tests need no D-Bus; mprisDbus.ts is the real one.

export const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
// Names that are not players of their own: playerctld proxies the others, and mpd's MPRIS bridge would show
// MPD twice next to the direct client
export const NOT_PLAYERS = ['playerctld', 'mpd'];

// The pattern of a name with wildcards (* any run of characters, ? one), matched against the part of the bus name
// after MPRIS_PREFIX; null for a plain name
export function mprisPattern(identity: string): RegExp | null {
  if (!/[*?]/.test(identity)) return null;
  const source = identity.split('').map(char => char === '*' ? '.*' : char === '?' ? '.' : char.replace(/[\\^$.|+()[\]{}]/g, '\\$&')).join('');
  return new RegExp(`^${source}$`);
}

// What a player with this identity is called: a pattern without its wildcards and the dots before them
export function mprisPlayerName(identity: string): string {
  return mprisPattern(identity) ? identity.replace(/[.*?]+$/, '').replace(/[*?]/g, '') || identity : identity;
}

// Property values as plain JavaScript: variants unwrapped, 64-bit integers as numbers
export type Properties = Record<string, unknown>;

export interface MprisProxy {
  // org.mpris.MediaPlayer2.Player's properties
  properties(): Promise<Properties>;
  // In microseconds
  position(): Promise<number>;
  // SetPosition: in the track with this mpris:trackid, in microseconds
  setPosition(trackId: string, positionUs: number): Promise<void>;
  onChanged(listener: (changed: Properties) => void): void;
  onSeeked(listener: (positionUs: number) => void): void;
  close(): void;
}

export interface MprisBus {
  // Calls listener with whether the name has an owner each time that changes; resolves to whether it has one now
  watchName(name: string, listener: (owned: boolean) => void): Promise<boolean>;
  // Calls listener with each MPRIS bus name (MPRIS_PREFIX and the rest) that comes or goes; resolves to those there now
  watchNames(listener: (name: string, owned: boolean) => void): Promise<string[]>;
  open(name: string): Promise<MprisProxy>;
  close(): void;
}

export interface MprisPlayerOptions {
  now?: () => number;
  // How often to read the position again while playing; 0 never
  resyncMs?: number;
  // Wait after a new track before reading the position again, since players report a new track in pieces
  settleMs?: number;
  // What plays after a track (MPRIS has no queue; for Spotify, musicman's spotifyNext), given as playback.next: asked
  // once the track has played nextDelayMs (a track skipped past is not asked about), once more after nextRetryMs when
  // that gave nothing or failed, and again nextEndMs before the end, as the queue may have changed
  next?: (track: PlayingTrack) => Promise<PlayingTrack | null>;
  nextDelayMs?: number;
  nextRetryMs?: number;
  nextEndMs?: number;
  // After an attach that failed (the player not answering yet as it starts), how long before trying again while it
  // is still there
  attachRetryMs?: number;
  // Not running is no problem (problem())
  optional?: boolean;
}

// Attaches tried in a row before waiting for the player to come again
const ATTACH_TRIES = 5;
// What plays after a track, and the asking for it
interface Following {
  key: string;
  next: PlayingTrack | null;
  asking: boolean;
  // The first answer gave nothing, and the second asking is yet to come
  retryDue: boolean;
  // When it was last asked, by the player's clock; null before the first time
  askedAt: number | null;
  timer: NodeJS.Timeout | null;
}

// ISRCs of tracks the queue gave as next, kept for when they start
const QUEUED_ISRCS = 8;

const STATES: Record<string, PlaybackState> = { Playing: 'playing', Paused: 'paused', Stopped: 'stopped' };

// The Spotify id in a track URL or MPRIS track id: open.spotify.com/track/ID, /com/spotify/track/ID
export function spotifyIdOf(text: unknown): string | undefined {
  const match = /track[/:]([A-Za-z0-9]{22})\b/.exec(typeof text === 'string' ? text : '');
  return match?.[1];
}

function text(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.filter(item => typeof item === 'string' && item).join(', ') || undefined;
  return typeof value === 'string' && value ? value : undefined;
}

// The spec's id for no track, which a player may send for every one
export const NO_TRACK = '/org/mpris/MediaPlayer2/TrackList/NoTrack';

// The track in a player's metadata. Its key is mpris:trackid, which names a track for Spotify and most players; for
// none (NoTrack, or no id), or when the player has sent one id for different songs (trustId false), the url with the
// artist and title (keyedByFields): internet radio and one-page web players keep one url for every song.
export function trackFromMetadata(metadata: unknown, trustId = true): PlayingTrack | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const fields = metadata as Record<string, unknown>;
  const title = text(fields['xesam:title']);
  const url = text(fields['xesam:url']);
  const id = text(fields['mpris:trackid']);
  if (!title && !url) return null;
  const artist = text(fields['xesam:artist']) ?? text(fields['xesam:albumArtist']) ?? '';
  const album = text(fields['xesam:album']);
  const length = Number(fields['mpris:length']);
  const durationMs = Number.isFinite(length) && length > 0 ? Math.round(length / 1000) : undefined;
  const spotifyId = spotifyIdOf(url) ?? spotifyIdOf(id);
  const artUrl = text(fields['mpris:artUrl']);
  let file: string | undefined;
  if (url?.startsWith('file://')) {
    try { file = fileURLToPath(url); } catch { file = undefined; }
  }
  return {
    key: keyedByFields(metadata, trustId) ? fieldsKey(url, artist, title) : id!,
    artist,
    title: title ?? url!,
    ...(album ? { album } : {}),
    ...(durationMs ? { durationMs } : {}),
    ...(file ? { file } : {}),
    ...(artUrl && /^(https|file):\/\//.test(artUrl) ? { artUrl } : {}),
    ...(spotifyId ? { spotifyId } : {})
  };
}

// A local file's url names its song; any other url (a stream, a web page) is kept with the artist and title
function fieldsKey(url: string | undefined, artist: string, title: string | undefined): string {
  if (url?.startsWith('file://')) return url;
  return [url, [artist, title].filter(Boolean).join(' - ')].filter(Boolean).join(' ');
}

// Whether the track's key comes from its url, artist and title rather than its mpris:trackid
export function keyedByFields(metadata: unknown, trustId = true): boolean {
  const id = metadata && typeof metadata === 'object' ? text((metadata as Record<string, unknown>)['mpris:trackid']) : undefined;
  return !trustId || !id || id === NO_TRACK;
}

// Whether two metadata name different songs by one mpris:trackid (NoTrack aside): another url, title or artist
export function sameIdOtherSong(before: unknown, after: unknown): boolean {
  const field = (metadata: unknown, name: string) => metadata && typeof metadata === 'object' ? text((metadata as Record<string, unknown>)[name]) : undefined;
  const id = field(after, 'mpris:trackid');
  if (!id || id === NO_TRACK || id !== field(before, 'mpris:trackid')) return false;
  return ['xesam:url', 'xesam:title', 'xesam:artist'].some(name => field(before, name) !== field(after, name));
}

export class MprisPlayer implements Player {
  readonly name: string;
  private bus: MprisBus;
  private now: () => number;
  private resyncMs: number;
  private settleMs: number;
  private proxy: MprisProxy | null = null;
  // Whether the player sent one mpris:trackid for different songs: its keys come from the songs then (trackFromMetadata)
  private idRepeats = false;
  // A name with wildcards: its pattern, the matching bus names there now (oldest first), and the one followed
  private identity: string;
  private pattern: RegExp | null;
  private present: string[] = [];
  // A plain name: whether it has an owner now (the player is running)
  private owned = false;
  private attachRetryMs: number;
  private optional: boolean;
  // Attaches failed in a row; the retries stop at ATTACH_TRIES, and start again with the next change of owner
  private attachFailures = 0;
  // A wildcard's matches that failed to attach, passed over for the others until they come again
  private failing = new Set<string>();
  private attachedTo: string | null = null;
  private attaching: Promise<void> | null = null;
  private props: Properties = {};
  private position = { ms: 0, at: 0 };
  private playback: Playback | null = null;
  // A song told apart by its fields (keyedByFields) may come in pieces (the title, then the artist): the track shown
  // before it is held until the metadata has not changed for settleMs, so one song is one track
  private holding: { track: PlayingTrack | null; timer: ReturnType<typeof setTimeout> } | null = null;
  private listeners = new Listeners<Playback | null>();
  private first = settle();
  private timers = new Set<NodeJS.Timeout>();
  private resyncTimer: NodeJS.Timeout | null = null;
  private lastProblem: string | null = null;
  private closed = false;
  private nextOf: MprisPlayerOptions['next'];
  private nextDelayMs: number;
  private nextRetryMs: number;
  private nextEndMs: number;
  // The track next is asked for, and the answer once it came
  private following: Following | null = null;
  private queuedIsrcs = new Map<string, string>();

  // identity: the part of the bus name after org.mpris.MediaPlayer2. ('spotify')
  constructor(bus: MprisBus, identity: string, options: MprisPlayerOptions = {}) {
    this.bus = bus;
    this.nextOf = options.next;
    this.nextDelayMs = options.nextDelayMs ?? 1000;
    this.nextRetryMs = options.nextRetryMs ?? 10_000;
    this.nextEndMs = options.nextEndMs ?? 30_000;
    this.identity = identity;
    this.pattern = mprisPattern(identity);
    this.name = mprisPlayerName(identity);
    this.now = options.now ?? monotonic;
    this.resyncMs = options.resyncMs ?? 5000;
    this.settleMs = options.settleMs ?? 400;
    this.attachRetryMs = options.attachRetryMs ?? 2000;
    this.optional = options.optional ?? false;
  }

  start(): void {
    void this.watch();
  }

  ready(): Promise<void> {
    return this.first.promise;
  }

  current(): Playback | null {
    return this.playback;
  }

  problem(): string | null {
    return this.optional && this.lastProblem === this.notRunning() ? null : this.lastProblem;
  }

  onChange(listener: (playback: Playback | null) => void): () => void {
    return this.listeners.add(listener);
  }

  private notRunning(): string {
    return this.pattern ? `no ${this.identity} is running` : `${this.name} is not running`;
  }

  // The bus name to follow: the plain one, or the newest matching the pattern
  // A wildcard's newest match that has not failed to attach, else its newest; a plain name's own
  private target(): string | null {
    if (!this.pattern) return MPRIS_PREFIX + this.name;
    return this.present.filter(name => !this.failing.has(name)).at(-1) ?? this.present.at(-1) ?? null;
  }

  private matches(busName: string): boolean {
    const rest = busName.startsWith(MPRIS_PREFIX) ? busName.slice(MPRIS_PREFIX.length) : null;
    return rest !== null && !NOT_PLAYERS.includes(rest.split('.')[0]) && this.pattern!.test(rest);
  }

  private async watch(): Promise<void> {
    if (this.pattern) return this.watchPattern();
    try {
      const owned = await this.bus.watchName(MPRIS_PREFIX + this.name, now => {
        this.owned = now;
        this.attachFailures = 0;
        if (now) void this.attach();
        else this.detach(`${this.name} is not running`);
      });
      this.owned ||= owned;
      if (owned) await this.attach();
      else this.lastProblem = `${this.name} is not running`;
    } catch (error) {
      this.lastProblem = error instanceof Error ? error.message : String(error);
    } finally {
      this.first.resolve();
    }
  }

  private async watchPattern(): Promise<void> {
    try {
      const names = await this.bus.watchNames((busName, owned) => {
        if (!this.matches(busName)) return;
        this.attachFailures = 0;
        this.failing.delete(busName);
        this.present = this.present.filter(name => name !== busName);
        if (owned) {
          this.present.push(busName);
          void this.attach();
        } else if (this.attachedTo === busName) {
          this.detach(this.notRunning());
          void this.attach();
        }
      });
      // Names heard while asking are the newest
      this.present = [...names.filter(name => this.matches(name) && !this.present.includes(name)), ...this.present];
      if (this.present.length) await this.attach();
      else this.lastProblem = this.notRunning();
    } catch (error) {
      this.lastProblem = error instanceof Error ? error.message : String(error);
    } finally {
      this.first.resolve();
    }
  }

  private attach(): Promise<void> {
    const target = this.target();
    if (this.proxy || this.closed || !target) return Promise.resolve();
    // Gone while it was asked about (detach ran, or a newer proxy is in): what detach set stands, and a wildcard tries the
    // next player, since its own attach joined this one while it was pending
    let stale = false;
    this.attaching ??= (async () => {
      let proxy: MprisProxy | null = null;
      try {
        proxy = await this.bus.open(target);
        if (this.closed) {
          proxy.close();
          return;
        }
        this.proxy = proxy;
        this.attachedTo = target;
        // Each instance shows for itself whether its ids name songs
        this.idRepeats = false;
        proxy.onChanged(changed => this.changed(changed));
        proxy.onSeeked(positionUs => this.moved(positionUs));
        const props = await proxy.properties();
        if (this.proxy !== proxy) {
          stale = true;
          return;
        }
        this.props = props;
        this.lastProblem = null;
        this.attachFailures = 0;
        this.failing.delete(target);
        this.moved(Number(this.props.Position ?? 0));
        if (this.resyncMs > 0) this.resyncTimer = setInterval(() => { if (this.playback?.state === 'playing') void this.resync(); }, this.resyncMs);
      } catch (error) {
        if (proxy && this.proxy !== proxy) {
          stale = true;
          return;
        }
        this.lastProblem = error instanceof Error ? error.message : String(error);
        this.proxy?.close();
        this.proxy = null;
        if (this.pattern) this.failing.add(target);
        // Still there (a player answering nothing while it starts): try again in a while, as no change of owner will
        // say to; each wait twice the last, and none after ATTACH_TRIES, for a player that never answers
        const there = () => !this.closed && (this.pattern ? this.present.length > 0 : this.owned);
        if (there() && ++this.attachFailures < ATTACH_TRIES) {
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            // Gone meanwhile: its going said so already, and the bus would only say it is unknown
            if (there()) void this.attach();
          }, this.attachRetryMs * 2 ** (this.attachFailures - 1));
          this.timers.add(timer);
        }
      } finally {
        this.attaching = null;
        // Gone and back while it was asked about: its own attach joined this one, so one more for what is there now
        if (stale && (this.pattern || this.owned)) void this.attach();
      }
    })();
    return this.attaching;
  }

  private detach(problem: string): void {
    this.proxy?.close();
    this.proxy = null;
    this.attachedTo = null;
    this.props = {};
    if (this.holding) {
      clearTimeout(this.holding.timer);
      this.timers.delete(this.holding.timer);
      this.holding = null;
    }
    if (this.resyncTimer) clearInterval(this.resyncTimer);
    this.resyncTimer = null;
    this.lastProblem = problem;
    if (this.playback) {
      this.playback = null;
      this.listeners.emit(null);
    }
  }

  // The track in the metadata, with the ISRC the queue gave for it when it was next (MPRIS names none)
  private trackOf(metadata: unknown): PlayingTrack | null {
    const track = trackFromMetadata(metadata, !this.idRepeats);
    const isrc = track && !track.isrc ? this.queuedIsrcs.get(track.key) : undefined;
    return track && isrc ? { ...track, isrc } : track;
  }

  private changed(changed: Properties): void {
    if ('Metadata' in changed && sameIdOtherSong(this.props.Metadata, changed.Metadata)) this.idRepeats = true;
    const newTrack = 'Metadata' in changed && this.trackOf(changed.Metadata)?.key !== this.trackOf(this.props.Metadata)?.key;
    if (newTrack && this.settleMs > 0 && this.playback?.track && keyedByFields(changed.Metadata, !this.idRepeats)) this.hold();
    Object.assign(this.props, changed);
    if (!('PlaybackStatus' in changed || 'Metadata' in changed || 'Rate' in changed)) {
      this.emit();
      return;
    }
    // A new track starts at 0 until the player says otherwise. On a pause, resume or rate change of the same track the
    // position is where the state before put it, now: the last sample may be seconds old, and the new state or rate
    // would otherwise apply to all the time since it (a whole pause added on resume) until the resync answers, or for
    // good when it fails
    if (newTrack) this.position = { ms: 0, at: this.now() };
    else if (('PlaybackStatus' in changed || 'Rate' in changed) && this.playback) {
      const now = this.now();
      this.position = { ms: Math.round(positionAt(this.playback, now)), at: now };
    }
    this.emit();
    void this.resync();
    if (newTrack && this.settleMs > 0) {
      const timer = setTimeout(() => { this.timers.delete(timer); void this.resync(); }, this.settleMs);
      this.timers.add(timer);
    }
  }

  // Holds the track shown, or holds it longer, until the metadata settles; then the new song starts at 0
  private hold(): void {
    const track = this.holding ? this.holding.track : this.playback?.track ?? null;
    if (this.holding) {
      clearTimeout(this.holding.timer);
      this.timers.delete(this.holding.timer);
    }
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.holding = null;
      this.position = { ms: 0, at: this.now() };
      this.emit();
      void this.resync();
    }, this.settleMs);
    this.timers.add(timer);
    this.holding = { track, timer };
  }

  private moved(positionUs: number, at: number = this.now()): void {
    this.position = { ms: Math.round(positionUs / 1000), at };
    this.emit();
  }

  private async resync(): Promise<void> {
    const proxy = this.proxy;
    if (!proxy) return;
    try {
      // The position is as of somewhere in the round trip: its middle is the best guess
      const asked = this.now();
      const positionUs = await proxy.position();
      if (proxy !== this.proxy) return;
      const at = Math.round((asked + this.now()) / 2);
      // Within SNAP_MS of where the clock already is: left alone, so fills do not stutter by the D-Bus latency
      const playing = this.playback?.state === 'playing' && this.playback.track?.key === this.trackOf(this.props.Metadata)?.key;
      if (playing && Math.abs(positionAt(this.playback!, at) - positionUs / 1000) < SNAP_MS) return;
      this.moved(positionUs, at);
    } catch {
      // A player between tracks may refuse; the next change or resync reads it again
    }
  }

  private emit(): void {
    if (!this.proxy) return;
    const state = STATES[String(this.props.PlaybackStatus)] ?? 'stopped';
    const track = state === 'stopped' ? null : this.holding ? this.holding.track : this.trackOf(this.props.Metadata);
    const rate = Number(this.props.Rate ?? 1);
    const previous = this.playback;
    const changed = !previous || previous.state !== state || previous.track?.key !== track?.key;
    const playback: Playback = {
      player: this.name,
      state,
      track,
      positionMs: this.position.ms,
      at: this.position.at,
      rate: Number.isFinite(rate) && rate > 0 ? rate : 1,
      changedAt: changed ? this.now() : previous.changedAt,
      ...(track && this.following?.key === track.key && this.following.next ? { next: this.following.next } : {})
    };
    // A change to nothing a playback holds (Volume, CanSeek, a shuffle) sends nothing: sleeved would pass an identical
    // playback to every client and plan the lines again
    if (previous && JSON.stringify(previous) === JSON.stringify(playback)) return;
    this.playback = playback;
    this.listeners.emit(this.playback);
    if (track) this.askNext(track);
  }

  // Plans when to ask what plays after the track, on every change to the playback (MprisPlayerOptions.next)
  private askNext(track: PlayingTrack): void {
    if (!this.nextOf) return;
    if (this.following?.key !== track.key) {
      this.cancelNext();
      const following: Following = { key: track.key, next: null, asking: false, retryDue: false, askedAt: null, timer: null };
      this.following = following;
      this.askLater(following, this.nextDelayMs);
    } else if (this.following.askedAt !== null && !this.following.asking && !this.following.retryDue) {
      this.askNearEnd(this.following);
    }
  }

  private cancelNext(): void {
    if (this.following?.timer) clearTimeout(this.following.timer);
    if (this.following) this.following.timer = null;
  }

  private askLater(following: Following, ms: number): void {
    if (following.timer) clearTimeout(following.timer);
    following.timer = setTimeout(() => {
      following.timer = null;
      if (this.following !== following || this.closed) return;
      // Stopped, or the player gone: asked when the track is back
      if (this.playback?.track?.key !== following.key) this.following = null;
      else void this.fetchNext(following, this.playback.track);
    }, ms);
  }

  // Once more nextEndMs before the end, while it plays and unless it was asked about as lately as that
  private askNearEnd(following: Following): void {
    if (following.timer) clearTimeout(following.timer);
    following.timer = null;
    const playback = this.playback;
    const durationMs = playback?.track?.durationMs;
    if (!playback || playback.state !== 'playing' || !durationMs || following.askedAt === null) return;
    const now = this.now();
    const left = (durationMs - positionAt(playback, now)) / playback.rate;
    const wait = Math.max(0, left - this.nextEndMs);
    if (left > 0 && now + wait - following.askedAt >= this.nextEndMs) this.askLater(following, wait);
  }

  private async fetchNext(following: Following, track: PlayingTrack): Promise<void> {
    const again = following.askedAt !== null;
    following.asking = true;
    following.askedAt = this.now();
    // Failing is as knowing nothing: what was known stays
    const next = await this.nextOf!(track).catch(() => null);
    following.asking = false;
    if (this.following !== following || this.closed) return;
    if (next) this.tookNext(following, next);
    following.retryDue = !next && !again;
    if (!following.retryDue) this.askNearEnd(following);
    else this.askLater(following, this.nextRetryMs);
  }

  private tookNext(following: Following, next: PlayingTrack): void {
    if (next.isrc) {
      this.queuedIsrcs.set(next.key, next.isrc);
      // The last few: a track skipped past is not coming back soon
      for (const key of [...this.queuedIsrcs.keys()].slice(0, -QUEUED_ISRCS)) this.queuedIsrcs.delete(key);
    }
    const same = JSON.stringify(following.next) === JSON.stringify(next);
    following.next = next;
    if (same || this.playback?.track?.key !== following.key) return;
    this.playback = { ...this.playback, next };
    this.listeners.emit(this.playback);
  }

  // Players signal Seeked, and not all of them do it reliably, so the position is also read back
  async seek(positionMs: number): Promise<void> {
    const trackId = text((this.props.Metadata as Record<string, unknown> | undefined)?.['mpris:trackid']);
    if (!this.proxy || !trackId) throw new Error(`${this.name} has no track to seek in`);
    if (this.props.CanSeek === false) throw new Error(`${this.name} cannot seek in this track`);
    await this.proxy.setPosition(trackId, Math.round(positionMs * 1000));
    await this.resync();
  }

  // Position read once, against the running clock; the clock is left as it is (the next resync moves it)
  async probe(): Promise<SyncSample | null> {
    const proxy = this.proxy;
    if (!proxy || this.playback?.state !== 'playing') return null;
    const asked = this.now();
    const positionUs = await proxy.position();
    const answered = this.now();
    const playback = this.playback;
    if (proxy !== this.proxy || playback?.state !== 'playing' || playback.track?.key !== this.trackOf(this.props.Metadata)?.key) return null;
    return { errorMs: Math.round(positionUs / 1000 - positionAt(playback, (asked + answered) / 2)), roundTripMs: Math.round(answered - asked) };
  }

  async close(): Promise<void> {
    this.closed = true;
    this.cancelNext();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.detach('closed');
    this.first.resolve();
  }
}
