import net from 'node:net';
import path from 'node:path';
import { monotonic, positionAt } from './clock.ts';
import { Listeners, settle, type Playback, type PlaybackState, type Player, type PlayingTrack, type SyncSample } from './types.ts';

// MPD through its own protocol: one connection that reads `status`, `currentsong` and the next song, then waits
// in `idle` for the next change (play, pause, seek, a new song). MPD reports elapsed time exactly, so the
// position needs no polling. A dropped connection is retried with growing waits, and reported as no playback.
// A link that dies without closing (a remote MPD's host gone, a VPN or Wi-Fi change) would leave idle waiting for
// good, so idle is ended with noidle every so often, and MPD not answering within ANSWER_MS ends the connection: a
// dead link is noticed within IDLE_CHECK_MS + ANSWER_MS. MPD not greeting within ANSWER_MS ends a connect.

export interface MpdAddress {
  host: string;
  port: number;
  // A Unix socket instead of host and port
  socket?: string;
  password?: string;
  // How long MPD may take to greet, or to answer a command (tests shorten it)
  answerMs?: number;
}

export interface MpdPlayerOptions extends MpdAddress {
  // MPD's music_directory, to turn MPD's relative paths into files
  musicDirectory?: string;
  now?: () => number;
  // Waits before reconnecting, the last one repeating
  retryMs?: number[];
  // How long idle waits before checking the link
  idleCheckMs?: number;
}

export const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];
export const ANSWER_MS = 10_000;
export const IDLE_CHECK_MS = 30_000;
// A status answered within this tells where the song is well enough; a slower one is asked again, STATUS_TRIES in all
export const STATUS_MS = 50;
const STATUS_TRIES = 3;

type Fields = Map<string, string>;

// One protocol connection: commands answered in order, each reply ending in OK or ACK
// The path Node connects to: MPD's "@name" (an abstract socket, Linux) is "\0name" to Node
export function socketPath(socket: string): string {
  return socket.startsWith('@') ? `\0${socket.slice(1)}` : socket;
}

export class MpdConnection {
  readonly version: Promise<string>;
  readonly closed: Promise<void>;
  private socket: net.Socket;
  private buffer = '';
  private pairs: Array<[string, string]> = [];
  private waiting: Array<{ resolve: (pairs: Array<[string, string]>) => void; reject: (error: Error) => void; timed: boolean }> = [];
  private greet: { resolve: (version: string) => void; reject: (error: Error) => void } | null = null;
  private failure: Error | null = null;
  private answerMs: number;
  // Running while MPD owes a greeting or an answer: it ends the connection
  private silence: NodeJS.Timeout | null = null;

  constructor(socket: net.Socket, answerMs = ANSWER_MS) {
    this.socket = socket;
    this.answerMs = answerMs;
    this.version = new Promise((resolve, reject) => { this.greet = { resolve, reject }; });
    this.awaitAnswer('greet');
    // Unhandled when a caller never awaits it; failures reach commands as well
    this.version.catch(() => {});
    socket.setEncoding('utf8');
    socket.on('data', chunk => this.receive(String(chunk)));
    socket.on('error', error => this.fail(error));
    this.closed = new Promise(resolve => socket.once('close', () => {
      this.fail(new Error('MPD closed the connection'));
      resolve();
    }));
  }

  // A connection on its way: its version resolves once MPD greets it (close() ends it before that too)
  static connect(address: MpdAddress): MpdConnection {
    const socket = address.socket ? net.connect({ path: socketPath(address.socket) }) : net.connect({ host: address.host, port: address.port });
    return new MpdConnection(socket, address.answerMs);
  }

  static open(address: MpdAddress): Promise<MpdConnection> {
    const connection = MpdConnection.connect(address);
    return connection.version.then(() => connection);
  }

  // MPD owes an answer from now: none within answerMs ends the connection
  private awaitAnswer(what: 'greet' | 'answer'): void {
    if (this.silence) return;
    this.silence = setTimeout(() => {
      this.silence = null;
      this.socket.destroy(new Error(what === 'greet' ? `MPD did not answer within ${this.answerMs / 1000} s` : `MPD stopped answering (nothing for ${this.answerMs / 1000} s)`));
    }, this.answerMs);
  }

  private answered(): void {
    if (this.silence) clearTimeout(this.silence);
    this.silence = null;
  }

  private receive(chunk: string): void {
    this.buffer += chunk;
    let end: number;
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 1);
      this.line(line);
    }
  }

  private line(line: string): void {
    this.answered();
    if (this.greet) {
      const greet = this.greet;
      this.greet = null;
      if (line.startsWith('OK MPD ')) greet.resolve(line.slice(7));
      else {
        greet.reject(new Error(`Not an MPD server: ${line}`));
        this.socket.destroy();
      }
      return;
    }
    if (line === 'OK' || line.startsWith('ACK ')) {
      const pairs = this.pairs;
      this.pairs = [];
      const waiter = this.waiting.shift();
      if (line === 'OK') waiter?.resolve(pairs);
      else waiter?.reject(new Error(`MPD: ${line.slice(4)}`));
      if (this.waiting.some(each => each.timed)) this.awaitAnswer('answer');
      return;
    }
    // A reply going on: more of it is owed
    if (this.waiting[0]?.timed) this.awaitAnswer('answer');
    const colon = line.indexOf(': ');
    this.pairs.push(colon < 0 ? [line, ''] : [line.slice(0, colon), line.slice(colon + 2)]);
  }

  private fail(error: Error): void {
    this.answered();
    this.failure ??= error;
    this.greet?.reject(error);
    this.greet = null;
    for (const waiter of this.waiting.splice(0)) waiter.reject(error);
  }

  // timed: answered within answerMs, or the connection ends (all but idle, which waits for MPD to have news)
  command(text: string, timed = true): Promise<Array<[string, string]>> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject, timed });
      this.socket.write(`${text}\n`);
      if (timed) this.awaitAnswer('answer');
    });
  }

  // idle until MPD has news (the subsystems that changed) or checkMs pass, when noidle ends it with none: MPD must
  // answer that as any command, so a dead link shows within checkMs + answerMs
  async idle(subsystems: string, checkMs: number): Promise<string[]> {
    const reply = this.command(`idle ${subsystems}`, false);
    const check = setTimeout(() => {
      if (this.failure) return;
      this.waiting[0].timed = true;
      this.socket.write('noidle\n');
      this.awaitAnswer('answer');
    }, checkMs);
    try {
      return (await reply).filter(([key]) => key === 'changed').map(([, value]) => value);
    } finally {
      clearTimeout(check);
    }
  }

  // The reply's fields; for repeated keys the first one
  async fields(text: string): Promise<Fields> {
    const fields: Fields = new Map();
    for (const [key, value] of await this.command(text)) if (!fields.has(key)) fields.set(key, value);
    return fields;
  }

  close(): void {
    this.answered();
    this.socket.destroy();
  }
}

export function quoteArgument(text: string): string {
  return `"${text.replace(/[\\"]/g, '\\$&')}"`;
}

// player: play, pause, seek, a new song; playlist and options: what plays next (queue edits, random, single)
export const IDLE = 'player playlist options';

const STATES: Record<string, PlaybackState> = { play: 'playing', pause: 'paused', stop: 'stopped' };

function seconds(value: string | undefined): number | undefined {
  const number = Number(value);
  return value !== undefined && Number.isFinite(number) && number > 0 ? Math.round(number * 1000) : undefined;
}

export const isStream = (file: string): boolean => /^[a-z][a-z0-9+.-]*:\/\//i.test(file);

// The song as a track: MPD's tags, the file under the music directory (not for streams). A stream (internet radio) is
// one file for every song it plays, so its key is the file and the song's title (from its ICY metadata), and a title
// without an artist, as stations send them, is split at " - " into artist and title.
export function trackOf(song: Fields, musicDirectory: string | undefined): PlayingTrack | null {
  const file = song.get('file');
  if (!file) return null;
  const stream = isStream(file);
  const local = stream ? undefined : path.isAbsolute(file) ? file : musicDirectory ? path.join(musicDirectory, file) : undefined;
  const album = song.get('Album');
  const durationMs = seconds(song.get('duration') ?? song.get('Time'));
  const given = song.get('Title');
  const split = stream && given && !song.get('Artist') ? /^(.+?)\s+[-–—]\s+(.+)$/.exec(given) : null;
  return {
    key: stream && given ? `${file} ${given}` : file,
    artist: split?.[1].trim() ?? song.get('Artist') ?? song.get('AlbumArtist') ?? '',
    title: split?.[2].trim() ?? given ?? (stream ? file : path.basename(file, path.extname(file))),
    ...(album ? { album } : {}),
    ...(durationMs ? { durationMs } : {}),
    ...(local ? { file: local } : {})
  };
}

export class MpdPlayer implements Player {
  readonly name = 'mpd';
  private options: MpdPlayerOptions;
  private now: () => number;
  private playback: Playback | null = null;
  private listeners = new Listeners<Playback | null>();
  private first = settle();
  private connection: MpdConnection | null = null;
  private stopped = false;
  private running: Promise<void> | null = null;
  // A stream's song and MPD's elapsed when it started: elapsed runs from the stream's start, the song's position from its own
  private streamSong: { key: string; elapsedMs: number } | null = null;
  private pause: { timer: NodeJS.Timeout; resolve: () => void } | null = null;
  private lastProblem: string | null = null;

  constructor(options: MpdPlayerOptions) {
    this.options = options;
    this.now = options.now ?? monotonic;
  }

  start(): void {
    this.running ??= this.run();
  }

  ready(): Promise<void> {
    return this.first.promise;
  }

  current(): Playback | null {
    return this.playback;
  }

  problem(): string | null {
    return this.lastProblem;
  }

  onChange(listener: (playback: Playback | null) => void): () => void {
    return this.listeners.add(listener);
  }

  private async run(): Promise<void> {
    const retry = this.options.retryMs ?? RETRY_MS;
    let failures = 0;
    while (!this.stopped) {
      try {
        // Held from the start, so close() ends a connect still waiting for MPD
        const connection = MpdConnection.connect(this.options);
        this.connection = connection;
        await connection.version;
        if (this.stopped) break;
        if (this.options.password) await connection.command(`password ${quoteArgument(this.options.password)}`);
        failures = 0;
        this.lastProblem = null;
        await this.refresh(connection);
        this.first.resolve();
        while (!this.stopped) {
          const changed = await connection.idle(IDLE, this.options.idleCheckMs ?? IDLE_CHECK_MS);
          if (changed.length) await this.refresh(connection);
        }
      } catch (error) {
        if (this.stopped) break;
        this.lastProblem = error instanceof Error ? error.message : String(error);
        this.update(null);
        this.first.resolve();
        await this.wait(retry[Math.min(failures, retry.length - 1)]);
        failures++;
      } finally {
        this.connection?.close();
        this.connection = null;
      }
    }
  }

  private wait(ms: number): Promise<void> {
    return new Promise(resolve => {
      this.pause = { timer: setTimeout(() => { this.pause = null; resolve(); }, ms), resolve };
    });
  }

  // status, and when its elapsed time was so: the middle of the round trip, not after the requests that follow it (2 more
  // to a remote MPD). MPD is not asked again while the song plays, so a reply handled late (sleeve busy, a slow link)
  // would put the whole song off: it is asked again, and the quickest answer counts.
  private async timedStatus(connection: MpdConnection): Promise<{ status: Fields; at: number }> {
    let best: { status: Fields; at: number; tookMs: number } | null = null;
    for (let tries = 0; tries < STATUS_TRIES; tries++) {
      const asked = this.now();
      const status = await connection.fields('status');
      const tookMs = this.now() - asked;
      if (!best || tookMs < best.tookMs) best = { status, at: asked + tookMs / 2, tookMs };
      if (tookMs <= STATUS_MS || status.get('state') !== 'play') break;
    }
    return best!;
  }

  private async refresh(connection: MpdConnection): Promise<void> {
    const { status, at: now } = await this.timedStatus(connection);
    const state = STATES[status.get('state') ?? ''] ?? 'stopped';
    const song = state === 'stopped' ? new Map<string, string>() : await connection.fields('currentsong');
    const track = trackOf(song, this.options.musicDirectory);
    const durationMs = seconds(status.get('duration'));
    // MPD chooses the next song ahead (random included); none when it will stop after this one
    const nextId = status.get('nextsongid');
    // An ACK here (the song removed in between) leaves the connection usable: the next song is just unknown
    const next = state !== 'stopped' && nextId && /^\d+$/.test(nextId)
      ? trackOf(await connection.fields(`playlistid ${nextId}`).catch(() => new Map<string, string>()), this.options.musicDirectory)
      : null;
    const previous = this.playback;
    const changed = !previous || previous.state !== state || previous.track?.key !== track?.key;
    const elapsedMs = Math.round(Number(status.get('elapsed') ?? 0) * 1000);
    this.update({
      player: this.name,
      state,
      track: track && durationMs ? { ...track, durationMs } : track,
      positionMs: elapsedMs - this.streamOffset(song, track, elapsedMs),
      at: now,
      rate: 1,
      changedAt: changed ? now : previous.changedAt,
      next
    });
  }

  // Where the song playing started in MPD's elapsed time: 0 but for a stream's songs after its first
  private streamOffset(song: Fields, track: PlayingTrack | null, elapsedMs: number): number {
    if (!track || !isStream(song.get('file') ?? '')) {
      this.streamSong = null;
      return 0;
    }
    if (this.streamSong?.key !== track.key) this.streamSong = { key: track.key, elapsedMs: this.streamSong && elapsedMs >= this.streamSong.elapsedMs ? elapsedMs : 0 };
    return this.streamSong.elapsedMs;
  }

  // On a connection of its own, since the other sits in idle, where any command but noidle ends it. MPD's idle
  // then reports the move, so the position comes as any other change.
  async seek(positionMs: number): Promise<void> {
    const connection = await MpdConnection.open(this.options);
    try {
      if (this.options.password) await connection.command(`password ${quoteArgument(this.options.password)}`);
      await connection.command(`seekcur ${(positionMs / 1000).toFixed(3)}`);
    } finally {
      connection.close();
    }
  }

  // On a connection of its own, as seek: status timed, then the song checked to be the one the clock runs for
  async probe(): Promise<SyncSample | null> {
    if (this.playback?.state !== 'playing') return null;
    const connection = await MpdConnection.open(this.options);
    try {
      if (this.options.password) await connection.command(`password ${quoteArgument(this.options.password)}`);
      const asked = this.now();
      const status = await connection.fields('status');
      const answered = this.now();
      const playback = this.playback;
      if (status.get('state') !== 'play' || playback?.state !== 'playing') return null;
      if (trackOf(await connection.fields('currentsong'), this.options.musicDirectory)?.key !== playback.track?.key) return null;
      const at = (asked + answered) / 2;
      const streamSong = this.streamSong;
      const offset = streamSong && streamSong.key === playback.track?.key ? streamSong.elapsedMs : 0;
      return { errorMs: Math.round(Number(status.get('elapsed') ?? 0) * 1000 - offset - positionAt(playback, at)), roundTripMs: Math.round(answered - asked) };
    } finally {
      connection.close();
    }
  }

  private update(playback: Playback | null): void {
    if (playback === null && this.playback === null) return;
    this.playback = playback;
    this.listeners.emit(playback);
  }

  async close(): Promise<void> {
    this.stopped = true;
    this.connection?.close();
    if (this.pause) {
      clearTimeout(this.pause.timer);
      this.pause.resolve();
    }
    this.first.resolve();
    await this.running;
  }
}
