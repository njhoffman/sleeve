import { lstatSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { connect, createServer as createNetServer, isIP, type Server as NetServer, type Socket } from 'node:net';
import path from 'node:path';
import pkg from '../../package.json' with { type: 'json' };
import { formatRef, parseRef, type CandidateRef } from '../core/prefs.ts';
import type { ReportKind, ScoredCandidate } from '../core/types.ts';
import type { NowPlaying } from '../now/session.ts';
import type { NowState } from '../now/state.ts';
import { nextLineTime } from '../now/lines.ts';
import { monotonic, unheardPositionAt } from '../players/clock.ts';
import type { LatencyControl } from '../players/hub.ts';
import type { Playback } from '../players/types.ts';
import {
  ALL_INSTANCES, describeReport, parseCommand, parseCoverColors, PROTOCOL_VERSION, TAP_MAX_AGE_MS, type ClientCommand, type CoverMessage, type DemoMessage, type DemoSong, type DisplayChange, type DisplayCommand, type DisplayMessage, type Displays, type LyricsMessage,
  type LatencyReply, type PageLook, type PlayerProblem, type ReplyMessage, type ReportReply, type ServerMessage, type TapReply, type WireLine, type WirePlayback
} from '../protocol/messages.ts';
import { DEFAULT_HOST, DEFAULT_PORT, defaultSocketPath, WEBSOCKET_PATH } from './paths.ts';

// The cover colors a page sampled (serveCoverColors), beside the cover itself at /art/current
const COVER_COLORS_PATH = '/art/colors';
import { CoverArt } from './art.ts';
import { ArtistArt } from './artist.ts';
import { requestUrl, StaticFiles } from './static.ts';
import { tokenMatches } from './token.ts';
import { CLOSE, handshakeProblem, refuseUpgrade, upgrade, type WebSocketOptions } from './websocket.ts';

// sleeved: one NowPlaying session served to any number of clients, over a WebSocket on localhost (browsers,
// Electron) and a Unix socket carrying one JSON message per line (scripts, `sleeve now`). Each client is sent
// hello, then the playback, lyrics and players messages, then every change as it happens; see
// src/protocol/messages.ts and docs/protocol.md.

// What is asked of a NowPlaying, or of sleeved's from another process (remoteSession.ts), which answers later and a pick or a
// report with its refs alone
type Later<K extends keyof NowPlaying> = { [M in K]: NowPlaying[M] extends (...args: infer A) => infer R ? (...args: A) => R | Promise<Awaited<R>> : never };
export type DaemonSession = Pick<NowPlaying, 'current' | 'onChange' | 'line' | 'position'>
  & Later<'nudge' | 'setOffset' | 'unoffset' | 'offsetNow' | 'offsets' | 'tap' | 'mark' | 'unpick' | 'unreport' | 'seek' | 'refresh' | 'candidates' | 'probe'>
  & { pick(ref: CandidateRef): Promise<CandidateRef | ScoredCandidate>; report(kind: ReportKind): Promise<ReportReply | Awaited<ReturnType<NowPlaying['report']>>> }
  & Partial<Pick<NowPlaying, 'prefetching'>>;

export interface DaemonOptions {
  // The look kept over restarts (keptLook.ts) and how to keep another, or none; without it none is
  keptLook?: { look: DisplayChange | null; save: (look: DisplayChange | null) => void };
  // The version hello gives (package.json's); tests stand in an upgrade with another
  version?: string;
  host?: string;
  // 0 picks a free port; null leaves the WebSocket out
  port?: number | null;
  // null leaves the Unix socket out
  socketPath?: string | null;
  // Origins allowed besides localhost pages and file://; '*' allows any
  allowOrigins?: string[];
  // What a WebSocket client gives as ?token= to connect (src/daemon/token.ts), said in hello over the Unix socket only;
  // left out, any client that passes the Origin check connects
  token?: string | null;
  websocket?: WebSocketOptions;
  // The renderer's files, served at /; null leaves them out
  renderer?: StaticFiles | null;
  // The cover of the track playing, at /art/current (src/daemon/art.ts); left out with the renderer
  art?: CoverArt;
  // The playing artist's pictures, at /art/artist (src/daemon/artist.ts); null leaves them out
  artist?: ArtistArt | null;
  // Where player problems are read from, checked on every change and every few seconds
  problems?: () => PlayerProblem[];
  // The players' output latency (the hub), and where a change to it is kept (config.json); without one, latency is refused
  latency?: LatencyControl;
  saveLatency?: (player: string, ms: number) => void;
  log?: (text: string) => void;
  wall?: () => number;
  monotonic?: () => number;
  // sleeve demo's tour of looks (src/demo/tour.ts): sent to clients as demo messages, moved by the demo command
  demo?: DemoControl;
  // More that the server answers, before the renderer's files (the preset page, src/presets/web.ts); false for what is not its
  pages?: { serve(request: IncomingMessage, response: ServerResponse): Promise<boolean> };
}

// A tour of looks the daemon reports and lets clients move; it changes the look itself through display()
export interface DemoControl {
  current(): Omit<DemoMessage, 'type'>;
  onChange(listener: (demo: Omit<DemoMessage, 'type'>) => void): () => void;
  step(delta: number): void;
  pause(paused: boolean): void;
  // Shows the looks over the demo's song or what the system plays; rejects when that cannot be had (no players)
  song(song: DemoSong): Promise<void>;
  quit(): void;
}

// A display change as display() takes it: a display command without its type and id
export type DisplayRequest = Omit<DisplayCommand, 'type' | 'id'>;

interface Client {
  id: number;
  label: string;
  lines: boolean;
  // Lyrics messages without the other candidates (subscribe lyrics: best)
  bestOnly: boolean;
  lastLine: string | null;
  // How a page says it looks; null for any other client
  look: PageLook | null;
  send(message: ServerMessage): void;
  close(): void;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const MAX_LINE_BYTES = 1 << 20;
// The longest setTimeout waits (2^31 - 1 ms, 24.8 days)
const MAX_TIMER_MS = 2 ** 31 - 1;
const MAX_BUFFERED_BYTES = 8 << 20;
const PROBLEM_CHECK_MS = 5000;
// sun_path holds 108 bytes on Linux, the terminating NUL included
const MAX_SOCKET_PATH = 107;

// Whether a browser page from this Origin may connect. Pages on other sites must not: they could nudge and pick
// for the user, and DNS rebinding makes "it only listens on localhost" no defense on its own.
// host is the request's Host, already passed by hostAllowed: a page from that same host and port is one sleeved served
// (on the LAN with --host 0.0.0.0, say), while a site elsewhere sends its own origin, and one rebinding a name of its
// own to here never gets past hostAllowed.
export function originAllowed(origin: string | undefined, allowed: string[] = [], host?: string): boolean {
  if (origin === undefined) return true;
  if (allowed.includes('*') || allowed.includes(origin)) return true;
  if (origin === 'file://') return true;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (LOCAL_HOSTS.has(url.hostname)) return true;
    return host !== undefined && url.host === new URL(`${url.protocol}//${host}`).host;
  } catch {
    return false;
  }
}

export function trackKey(playback: Playback | null): string | null {
  return playback?.track ? `${playback.player}:${playback.track.key}` : null;
}

// Whether a request's Host names sleeved as only a local page or a forwarded port would: localhost, an IP address (any
// port, for SSH forwards), or the host sleeved was told to listen on. A site using DNS rebinding sends its own domain
// name, so it cannot read the page, /user.css or the cover through a name that points here.
export function hostAllowed(host: string | undefined, listening: string = DEFAULT_HOST): boolean {
  if (!host) return false;
  let name: string;
  try {
    name = new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
  const bare = name.replace(/^\[|\]$/g, '');
  if (bare === 'localhost' || name.endsWith('.localhost') || isIP(bare)) return true;
  return bare.toLowerCase() === listening.replace(/^\[|\]$/g, '').toLowerCase();
}

// Why a directory the socket lives in cannot be trusted, or null: it (or a link to it) must belong to this user or root,
// and others may write to it only when it is sticky (/tmp), so nobody else can put their own socket there
export function untrustedDirectory(directory: string, uid: number = process.getuid?.() ?? -1): string | null {
  if (uid < 0) return null;
  let link;
  try {
    link = lstatSync(directory);
  } catch {
    return null;
  }
  for (const stats of link.isSymbolicLink() ? [link, statSync(directory)] : [link]) {
    if (stats.uid !== uid && stats.uid !== 0) return `${directory} belongs to another user (uid ${stats.uid})`;
    if (!stats.isSymbolicLink() && stats.mode & 0o022 && !(stats.mode & 0o1000)) return `${directory} can be written by other users`;
  }
  return null;
}

export class SleeveDaemon {
  private session: DaemonSession;
  private options: DaemonOptions;
  private clients = new Set<Client>();
  private nextId = 1;
  private displays: Displays = {};
  // The look applied to every page before this sleeved started
  private kept: DisplayChange | null;
  // The playing track's cover colors, as the first page to sample them sent them (coverColors); dropped on a track change
  private coverColors: CoverMessage | null = null;
  // The artUrl they were sampled under: a cover the player names later, or anew, is sampled again
  private coverColorsArt: string | undefined = undefined;
  private last: NowState;
  private lastProblems = '[]';
  private lastPrefetch: string | null = null;
  private lineTimer: NodeJS.Timeout | null = null;
  private problemTimer: NodeJS.Timeout | null = null;
  private unsubscribe: (() => void) | null = null;
  private unsubscribeDemo: (() => void) | null = null;
  private http: HttpServer | null = null;
  private unix: NetServer | null = null;
  private sockets = new Set<Socket>();
  // Addresses refused /art/ for want of the token, so the log says each once
  private artRefusedFrom = new Set<string>();
  private wall: () => number;
  private monotonic: () => number;
  port: number | null = null;
  socketPath: string | null = null;

  constructor(session: DaemonSession, options: DaemonOptions = {}) {
    this.session = session;
    this.options = options;
    this.kept = options.keptLook?.look ?? null;
    this.last = session.current();
    this.wall = options.wall ?? Date.now;
    this.monotonic = options.monotonic ?? monotonic;
  }

  // Serves another session from now on (sleeve demo: its own song or what the system plays); every client gets its state
  // as a change, a new track's playback and lyrics
  useSession(session: DaemonSession): void {
    if (session === this.session) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.session = session;
    if (this.http || this.unix) this.unsubscribe = session.onChange(state => this.changed(state));
    this.changed(session.current());
  }

  private log(text: string): void {
    this.options.log?.(text);
  }

  async listen(): Promise<void> {
    this.unsubscribe = this.session.onChange(state => this.changed(state));
    this.unsubscribeDemo = this.options.demo?.onChange(demo => this.broadcast({ type: 'demo', ...demo })) ?? null;
    this.last = this.session.current();
    if (this.last.playback?.track) this.logTrack(this.last);
    this.lastProblems = JSON.stringify(this.problems());
    this.problemTimer = setInterval(() => this.checkProblems(), PROBLEM_CHECK_MS);
    this.problemTimer.unref();
    try {
      // The port first: a second sleeved on it fails there, before it can take the first one's socket away
      if (this.options.port !== null) await this.listenWebSocket();
      if (this.options.socketPath !== null) await this.listenUnix(this.options.socketPath ?? defaultSocketPath());
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  // Messages

  private problems(): PlayerProblem[] {
    return this.options.problems?.() ?? [];
  }

  private wirePlayback(playback: Playback | null): WirePlayback | null {
    if (!playback) return null;
    return {
      player: playback.player,
      state: playback.state,
      track: playback.track,
      positionMs: Math.round(unheardPositionAt(playback, this.monotonic())),
      at: this.wall(),
      rate: playback.rate
    };
  }

  private lyricsMessage(state: NowState): LyricsMessage {
    return { type: 'lyrics', key: trackKey(state.playback), trackKey: state.playback?.track?.key ?? null, query: state.query, loading: state.loading, error: state.error, result: state.result };
  }

  // The lyrics message to each client as it asked for it: whole, or with only the best (made once, when asked for)
  private sendLyrics(state: NowState, clients: Iterable<Client>): void {
    const message = this.lyricsMessage(state);
    let lighter: LyricsMessage | null = null;
    const light = () => lighter ??= { ...message, result: message.result && { ...message.result, candidates: [], rejected: [] } };
    for (const client of clients) client.send(client.bestOnly ? light() : message);
  }

  private currentLine(now: number = this.monotonic()): WireLine {
    const line = this.session.line(now);
    return { index: line.index, text: line.line?.text ?? null, timeMs: line.time };
  }

  private snapshot(client: Client): void {
    const state = this.session.current();
    client.send({ type: 'playback', playback: this.wirePlayback(state.playback) });
    this.sendLyrics(state, [client]);
    if (Object.keys(this.displays).length || this.kept) client.send(this.displayMessage());
    if (this.coverColors) client.send(this.coverColors);
    if (this.options.demo) client.send({ type: 'demo', ...this.options.demo.current() });
    client.send({ type: 'players', problems: this.problems() });
    if (client.lines) this.sendLine(client, true);
  }

  private broadcast(message: ServerMessage): void {
    for (const client of this.clients) client.send(message);
  }

  // What changed since the last state: the playback, the lookup, or only the offset
  private changed(state: NowState): void {
    const last = this.last;
    this.last = state;
    if (state.playback !== last.playback) this.broadcast({ type: 'playback', playback: this.wirePlayback(state.playback) });
    const sameTrack = trackKey(state.playback) === trackKey(last.playback);
    if (this.coverColors && (this.coverColors.key !== state.playback?.track?.key || this.coverColorsArt !== state.playback?.track?.artUrl)) this.coverColors = null;
    const sameLookup = sameTrack && state.query === last.query && state.loading === last.loading && state.error === last.error;
    if (!sameLookup || state.result !== last.result) {
      const before = last.result, after = state.result;
      const offsetOnly = sameLookup && before && after && before.best === after.best && before.candidates === after.candidates
        && before.rejected === after.rejected && before.errors === after.errors && before.pinned === after.pinned;
      if (offsetOnly) this.broadcast({ type: 'offset', offsetMs: after.offsetMs, ...(after.offsetScope ? { offsetScope: after.offsetScope } : {}) });
      else this.sendLyrics(state, this.clients);
      if (!sameTrack) this.logTrack(state);
    }
    if (!state.loading && last.loading && sameTrack) this.logLookup(state);
    // A provider that failed answering on a later try
    else if (!state.loading && !last.loading && sameTrack && last.result && state.result?.best !== last.result.best) this.logLookup(state);
    const prefetch = this.session.prefetching?.() ?? null;
    if (prefetch !== this.lastPrefetch) {
      this.lastPrefetch = prefetch;
      if (prefetch) this.log(`prefetch: ${prefetch}`);
    }
    this.checkProblems();
    this.scheduleLines();
  }

  private logTrack(state: NowState): void {
    const track = state.playback?.track;
    this.log(track ? `track: ${track.artist ? `${track.artist} - ` : ''}${track.title} [${state.playback!.player}]` : 'track: nothing playing');
  }

  private logLookup(state: NowState): void {
    const best = state.result?.best;
    if (state.error) this.log(`lyrics: lookup failed: ${state.error}`);
    else if (!state.query) this.log('lyrics: no artist or title to look up');
    else this.log(best ? `lyrics: ${formatRef(best)}${best.lyrics.synced ? ', synced' : ''}${state.result!.pinned ? ', pinned' : ''}` : 'lyrics: none found');
  }

  private checkProblems(): void {
    const problems = this.problems();
    const text = JSON.stringify(problems);
    if (text === this.lastProblems) return;
    this.lastProblems = text;
    this.broadcast({ type: 'players', problems });
  }

  // Lines, for subscribers: sent when the line playing changes, by a timer set for the next line's start rather
  // than a poll

  private sendLine(client: Client, always = false, now?: number): void {
    const line = this.currentLine(now);
    const playback = this.session.current().playback;
    const key = trackKey(playback);
    const id = `${key}#${line.index}#${line.timeMs}`;
    if (!always && id === client.lastLine) return;
    client.lastLine = id;
    client.send({ type: 'line', key, trackKey: playback?.track?.key ?? null, line });
  }

  private scheduleLines(): void {
    if (this.lineTimer) clearTimeout(this.lineTimer);
    this.lineTimer = null;
    const subscribers = [...this.clients].filter(client => client.lines);
    if (!subscribers.length) return;
    // One reading of the clock for the line sent and the next one's timer: a line coming due between two would be
    // neither sent nor waited for
    const now = this.monotonic();
    for (const client of subscribers) this.sendLine(client, false, now);
    const state = this.session.current();
    const playback = state.playback;
    // On while a lookup runs too: a new track's clears the lines, and a refresh, pick or report keeps showing its own
    if (!playback || playback.state !== 'playing' || playback.rate <= 0) return;
    const position = this.session.position(now);
    const next = nextLineTime(state.result, position);
    if (next === null) return;
    // setTimeout fires at once when asked for more than it can hold: waited for in parts
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, Math.ceil((next - position) / playback.rate)));
    this.lineTimer = setTimeout(() => this.scheduleLines(), delay);
  }

  // Commands

  private async run(client: Client, command: ClientCommand): Promise<Omit<ReplyMessage, 'type' | 'id' | 'ok'>> {
    switch (command.type) {
      case 'nudge':
      case 'offset':
      case 'unoffset': {
        const offsetMs = command.type === 'nudge' ? await this.session.nudge(command.ms, command.scope)
          : command.type === 'offset' ? await this.session.setOffset(command.ms, command.scope) : await this.session.unoffset(command.scope);
        if (offsetMs === null) throw new Error(this.session.current().loading ? 'Still looking up lyrics' : 'No lyrics to move');
        return { data: await this.session.offsetNow() };
      }
      case 'offsets':
        return { data: await this.session.offsets() };
      case 'pick': {
        const ref = parseRef(command.ref);
        if (!ref) throw new Error(`Invalid candidate: ${command.ref} (use provider:id)`);
        const candidate = await this.session.pick(ref);
        this.log(`pick: ${formatRef(candidate)}`);
        return { data: { ref: formatRef(candidate) } };
      }
      case 'mark':
        await this.session.mark(command.mark);
        this.log(`mark: ${command.mark}`);
        return { data: { mark: command.mark } };
      case 'unpick': {
        const removed = await this.session.unpick();
        if (removed) this.log('pick: removed');
        return { data: { removed } };
      }
      case 'report': {
        const done = await this.session.report(command.kind);
        const data: ReportReply = 'ref' in done ? done : {
          kind: command.kind, ref: formatRef(done.reported), next: done.next ? formatRef(done.next) : null,
          untimed: Boolean(done.next && done.next.reported === 'mistimed' && !done.next.lyrics.synced)
        };
        this.log(`report: ${describeReport(data)}`);
        return { data };
      }
      case 'unreport': {
        const removed = await this.session.unreport();
        if (removed) this.log('report: forgotten');
        return { data: { removed } };
      }
      case 'seek':
        return { data: { positionMs: await this.session.seek(command.ms) } };
      case 'sync':
        return { data: await this.session.probe() };
      case 'tap': {
        // The press as a monotonic time: a client's at (its clock moved to ours) stands for when it was pressed, before
        // a command took its time to start and connect
        const age = command.at !== undefined ? this.wall() - command.at : 0;
        if (age > TAP_MAX_AGE_MS) throw new Error('That tap is too old');
        const tapped = await this.session.tap(this.monotonic() - Math.max(0, age));
        if (!tapped) {
          const { result, loading } = this.session.current();
          throw new Error(loading ? 'Still looking up lyrics' : !result?.best ? 'No lyrics to move' : !result.best.lyrics.synced ? 'These lyrics have no times' : 'No line starts near here');
        }
        this.log(`tap: offset ${tapped.offsetMs} ms`);
        const data: TapReply = tapped;
        return { data };
      }
      case 'latency': {
        const control = this.options.latency;
        if (!control) throw new Error('This sleeved has no players to set a latency for');
        const player = command.player ?? control.activePlayer();
        if (!player) throw new Error('Nothing playing: name a player');
        const before = control.latency(player);
        const latencyMs = command.ms ?? (command.nudge !== undefined ? Math.max(0, before + command.nudge) : before);
        if (latencyMs !== before) {
          this.options.saveLatency?.(player, latencyMs);
          control.setLatency(player, latencyMs);
          this.log(`latency: ${player} ${latencyMs} ms`);
        }
        const data: LatencyReply = { player, latencyMs };
        return { data };
      }
      case 'display': {
        const { type: _type, id: _id, ...request } = command;
        return { data: { displays: this.display(request) } };
      }
      case 'look': {
        const { type: _type, id: _id, ...look } = command;
        client.look = look;
        return {};
      }
      case 'looks':
        return { data: [...this.clients].flatMap(each => each.look ?? []) };
      case 'demo': {
        const demo = this.options.demo;
        if (!demo) throw new Error('No demo runs here: start one with sleeve demo');
        if (command.paused !== undefined) demo.pause(command.paused);
        if (command.step) demo.step(command.step);
        if (command.song) await demo.song(command.song);
        const data = demo.current();
        if (command.quit) demo.quit();
        return { data };
      }
      case 'refresh':
        await this.session.refresh();
        return {};
      case 'candidates':
        return { data: await this.session.candidates() };
      case 'state':
        this.snapshot(client);
        return {};
      case 'ping':
        return {};
      case 'subscribe':
        if (command.lyrics !== undefined) client.bestOnly = command.lyrics === 'best';
        if (command.lines !== undefined) {
          client.lines = command.lines;
          client.lastLine = null;
          this.scheduleLines();
        }
        return {};
      case 'coverColors': {
        // Only for the track playing, and only the first page's: every page samples the same cover
        if (command.key !== this.session.current().playback?.track?.key) throw new Error('Not the track playing');
        if (this.coverColors?.key === command.key) return {};
        this.coverColors = { type: 'cover', key: command.key, colors: parseCoverColors(command.colors)! };
        this.coverColorsArt = this.session.current().playback?.track?.artUrl;
        this.broadcast(this.coverColors);
        return {};
      }
    }
  }

  private displayMessage(): DisplayMessage {
    return { type: 'display', displays: this.displays, ...(this.kept ? { kept: this.kept } : {}) };
  }

  // Changes how one instance's page looks, or every page's without one, and tells every client; the displays now in force
  display({ instance = ALL_INSTANCES, preset, position, align, direction, words, wordEase, wordEffects, lyricsArea, nowArea, background, lyricsBackground, style, visible, reset, replace, keep }: DisplayRequest): Displays {
    const change: DisplayChange = { ...(preset ? { preset } : {}), ...(position ? { position } : {}), ...(align ? { align } : {}), ...(direction ? { direction } : {}), ...(words ? { words } : {}), ...(wordEase ? { wordEase } : {}), ...(wordEffects ? { wordEffects } : {}), ...(lyricsArea ? { lyricsArea } : {}), ...(nowArea ? { nowArea } : {}), ...(background ? { background } : {}), ...(lyricsBackground ? { lyricsBackground } : {}), ...(visible === undefined ? {} : { visible }), ...(replace ? { replace: true } : {}) };
    const displays = { ...this.displays };
    // Without an instance, a reset forgets every page's changes
    if (reset && instance === ALL_INSTANCES) for (const name of Object.keys(displays)) delete displays[name];
    if (reset) delete displays[instance];
    // A replacing change stands alone, not over the instance's earlier one
    if (replace) delete displays[instance];
    if (Object.keys(change).length) displays[instance] = { ...displays[instance], ...change };
    // Style merges name by name over the last change's, an empty value removing a name
    if (style && Object.keys(style).length) {
      const merged = { ...displays[instance]?.style, ...style };
      for (const [name, value] of Object.entries(merged)) if (!value) delete merged[name];
      displays[instance] = { ...displays[instance], style: merged };
    }
    this.displays = displays;
    // A new look for every page, or a reset of them all, ends the one kept
    if (instance === ALL_INSTANCES && (reset || keep)) {
      this.kept = null;
      try {
        this.options.keptLook?.save(keep ? displays[instance] : null);
      } catch (error) {
        this.log(`cannot keep the look over a restart: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    this.broadcast(this.displayMessage());
    return displays;
  }

  private async receive(client: Client, text: string): Promise<void> {
    const parsed = parseCommand(text);
    if ('error' in parsed) {
      client.send({ type: 'reply', ...(parsed.id !== undefined ? { id: parsed.id } : {}), ok: false, error: parsed.error });
      return;
    }
    const { command } = parsed;
    const id = command.id !== undefined ? { id: command.id } : {};
    try {
      const reply = await this.run(client, command);
      client.send({ type: 'reply', ...id, ok: true, ...reply });
    } catch (error) {
      client.send({ type: 'reply', ...id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  private add(label: string, send: (text: string) => void, close: () => void, { trusted = false }: { trusted?: boolean } = {}): Client {
    const client: Client = {
      id: this.nextId++, label, lines: false, bestOnly: false, lastLine: null, look: null,
      send: message => send(JSON.stringify(message)),
      close
    };
    this.clients.add(client);
    this.log(`client ${client.id} connected: ${label}`);
    // Only a client of the Unix socket, which only the user can reach, is told the WebSocket's token and the page
    const page = trusted ? this.pageAccess() : {};
    client.send({ type: 'hello', protocol: PROTOCOL_VERSION, version: this.options.version ?? pkg.version, now: this.wall(), ...page });
    this.snapshot(client);
    return client;
  }

  private remove(client: Client): void {
    if (!this.clients.delete(client)) return;
    this.log(`client ${client.id} left`);
    if (client.lines) this.scheduleLines();
  }

  // The token and the page's address with it, while the WebSocket listens and wants one
  private pageAccess(): { token?: string; page?: string } {
    const token = this.options.token;
    if (!token || this.port === null || !this.http) return {};
    return { token, page: pageAddress(this.options.host ?? DEFAULT_HOST, this.port, token) };
  }

  // A request under /art/ without the token, while sleeved wants one: 401, said once in the log per address and run
  private refusedArt(request: IncomingMessage, response: ServerResponse): boolean {
    const token = this.options.token;
    const url = requestUrl(request);
    if (!token || !url || !url.pathname.startsWith('/art/') || tokenMatches(url.searchParams.get('token'), token)) return false;
    const from = request.socket.remoteAddress ?? 'an unknown address';
    if (!this.artRefusedFrom.has(from)) {
      this.artRefusedFrom.add(from);
      this.log(`refused ${url.pathname} from ${from} without the token`);
    }
    response.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('sleeved wants its token: ?token= as for the WebSocket (sleeve ctl page)\n');
    return true;
  }

  // GET /art/colors?key=<playback.track.key>: the cover colors a page sampled for the track playing, as JSON; 404 for
  // another track, or before a page has sent them
  private serveCoverColors(request: IncomingMessage, response: ServerResponse): boolean {
    const url = requestUrl(request);
    if (!url || url.pathname !== COVER_COLORS_PATH || (request.method !== 'GET' && request.method !== 'HEAD')) return false;
    const key = this.session.current().playback?.track?.key;
    if (!key || url.searchParams.get('key') !== key) {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('not the track playing\n');
      return true;
    }
    if (this.coverColors?.key !== key) {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('no colors yet\n');
      return true;
    }
    const body = JSON.stringify(this.coverColors.colors);
    response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' });
    response.end(request.method === 'HEAD' ? undefined : body);
    return true;
  }

  // Transports

  private async listenWebSocket(): Promise<void> {
    const files = this.options.renderer === null ? null : this.options.renderer ?? new StaticFiles();
    const art = files ? this.options.art ?? new CoverArt() : null;
    const artist = files && this.options.artist !== null ? this.options.artist ?? new ArtistArt() : null;
    const answer = async (request: IncomingMessage, response: ServerResponse) => {
      if (!hostAllowed(request.headers.host, this.options.host)) {
        response.writeHead(421, { 'Content-Type': 'text/plain' }).end('sleeved answers to localhost and IP addresses only\n');
        return;
      }
      if (!requestUrl(request)) {
        response.writeHead(400, { 'Content-Type': 'text/plain' }).end('not a request target sleeved can read\n');
        return;
      }
      if (this.options.pages && await this.options.pages.serve(request, response)) return;
      if (files && await files.serve(request, response)) return;
      // The cover and its colors tell what plays: only to a client with the token, as the WebSocket
      if (this.refusedArt(request, response)) return;
      if (art && await art.serve(request, response, this.session.current().playback)) return;
      if (artist && await artist.serve(request, response, this.session.current().playback)) return;
      if (files && this.serveCoverColors(request, response)) return;
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end(`sleeved ${pkg.version}: the renderer is at /, the WebSocket at ${WEBSOCKET_PATH}\n`);
    };
    // Whatever a request runs into ends with it: thrown from this async handler it would be an unhandled rejection,
    // which ends sleeved
    const server = createHttpServer((request, response) => {
      answer(request, response).catch((error: unknown) => {
        this.log(`failed to answer ${request.method} ${request.url}: ${error instanceof Error ? error.message : String(error)}`);
        if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'text/plain' }).end('sleeved failed to answer\n');
        else response.destroy();
      });
    });
    const accept = (request: IncomingMessage, socket: Socket, head: Buffer) => {
      const url = requestUrl(request);
      if (!url) return refuseUpgrade(socket, 400, 'Bad Request');
      if (url.pathname !== WEBSOCKET_PATH) return refuseUpgrade(socket, 404, 'Not Found');
      if (!hostAllowed(request.headers.host, this.options.host)) return refuseUpgrade(socket, 421, 'Misdirected Request');
      const problem = handshakeProblem(request);
      if (problem) return refuseUpgrade(socket, 400, 'Bad Request');
      const origin = request.headers.origin;
      if (!originAllowed(origin, this.options.allowOrigins, request.headers.host)) {
        this.log(`refused a WebSocket from ${origin}`);
        return refuseUpgrade(socket, 403, 'Forbidden');
      }
      const token = this.options.token;
      if (token && !tokenMatches(url.searchParams.get('token'), token)) {
        this.log(`refused a WebSocket${origin ? ` from ${origin}` : ''} without the token`);
        return refuseUpgrade(socket, 401, 'Unauthorized');
      }
      const connection = upgrade(request, socket, head, this.options.websocket);
      const client = this.add(`WebSocket${origin ? ` from ${origin}` : ''}`, text => connection.send(text), () => connection.close(CLOSE.goingAway, 'sleeved stopping'));
      connection.onMessage(text => void this.receive(client, text));
      connection.onClose(() => this.remove(client));
    };
    // As for requests: a throw from an event listener would end sleeved, so it ends the connection instead
    server.on('upgrade', (request: IncomingMessage, socket: Socket, head: Buffer) => {
      // Kept from here on, a refused one too, so close() can end it
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('error', () => socket.destroy());
      try {
        accept(request, socket, head);
      } catch (error) {
        this.log(`failed to upgrade ${requestUrl(request)?.pathname ?? 'a request'}: ${error instanceof Error ? error.message : String(error)}`);
        socket.destroy();
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.options.port ?? DEFAULT_PORT, this.options.host ?? DEFAULT_HOST, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.http = server;
    const address = server.address();
    this.port = typeof address === 'object' && address ? address.port : null;
    const base = `${this.options.host ?? DEFAULT_HOST}:${this.port}`;
    this.log(`listening on ws://${base}${WEBSOCKET_PATH}${files ? `, renderer at http://${base}/` : ''}`);
  }

  private async listenUnix(socketPath: string): Promise<void> {
    if (Buffer.byteLength(socketPath) > MAX_SOCKET_PATH) {
      throw new Error(`Socket path too long for a Unix socket (${Buffer.byteLength(socketPath)} bytes, at most ${MAX_SOCKET_PATH}): ${socketPath}`);
    }
    mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o700 });
    // mkdir takes a directory that is already there: in /tmp another user may have made it, to answer for sleeved
    const unsafe = untrustedDirectory(path.dirname(socketPath)) ?? untrustedDirectory(path.dirname(path.dirname(socketPath)));
    if (unsafe) throw new Error(`Not listening on ${socketPath}: ${unsafe}`);
    if (await answers(socketPath)) throw new Error(`sleeved is already running (${socketPath})`);
    rmSync(socketPath, { force: true });
    const server = createNetServer(socket => this.acceptUnix(socket));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.unix = server;
    this.socketPath = socketPath;
    this.log(`listening on ${socketPath}`);
  }

  private acceptUnix(socket: Socket): void {
    this.sockets.add(socket);
    let pending = '';
    const send = (text: string) => {
      if (socket.destroyed) return;
      if (socket.writableLength > MAX_BUFFERED_BYTES) socket.destroy();
      else socket.write(`${text}\n`);
    };
    const client = this.add('Unix socket', send, () => socket.end(), { trusted: true });
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      pending += chunk;
      let newline: number;
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline).trim();
        pending = pending.slice(newline + 1);
        if (line) void this.receive(client, line);
      }
      if (pending.length > MAX_LINE_BYTES) {
        client.send({ type: 'reply', ok: false, error: 'Line too long' });
        socket.end();
      }
    });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      this.sockets.delete(socket);
      this.remove(client);
    });
  }

  async close(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeDemo?.();
    this.unsubscribeDemo = null;
    if (this.lineTimer) clearTimeout(this.lineTimer);
    if (this.problemTimer) clearInterval(this.problemTimer);
    for (const client of [...this.clients]) client.close();
    this.clients.clear();
    const closing: Promise<void>[] = [];
    for (const server of [this.http, this.unix]) {
      if (server) closing.push(new Promise(resolve => server.close(() => resolve())));
    }
    // Clients that do not finish the close handshake promptly are cut off, and so are HTTP connections still open (one
    // that sent nothing would hold the close for good)
    const http = this.http;
    setTimeout(() => {
      for (const socket of this.sockets) socket.destroy();
      http?.closeAllConnections();
    }, 200).unref();
    await Promise.all(closing);
    // Node removed the Unix socket's file as its server stopped listening; the path may be a successor's by now
    this.http = this.unix = null;
  }
}

// The page's address on a sleeved listening on host and port, with the token in its fragment, which a browser never
// sends: a wildcard address is reached at localhost
export function pageAddress(host: string, port: number, token: string): string {
  const bare = host.replace(/^\[|\]$/g, '');
  const name = bare === '0.0.0.0' || bare === '' ? '127.0.0.1' : bare === '::' ? '[::1]' : isIP(bare) === 6 ? `[${bare}]` : bare;
  return `http://${name}:${port}/#token=${token}`;
}

// Whether something answers on the Unix socket at socketPath
export function answers(socketPath: string, timeoutMs = 500): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect(socketPath);
    const done = (value: boolean) => {
      socket.destroy();
      resolve(value);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(timeoutMs, () => done(false));
  });
}
