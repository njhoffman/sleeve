import type { CandidateRef } from '../core/prefs.ts';
import { formatRef, parseRef } from '../core/prefs.ts';
import type { LyricsResult, ReportKind, TrackMark } from '../core/types.ts';
import { lineAt, type CurrentLine, type Tapped } from '../now/lines.ts';
import type { NowState } from '../now/state.ts';
import { monotonic, positionAt } from '../players/clock.ts';
import { Listeners, type SyncReading } from '../players/types.ts';
import { PROTOCOL_VERSION, type ClientCommand, type OffsetReply, type OffsetScope, type OffsetsReply, type ReportReply } from '../protocol/messages.ts';
import { DaemonClient } from './client.ts';
import type { DaemonSession } from './server.ts';

// sleeved's session for another server of this machine (sleeve demo, the gallery, the preset page): what it follows and
// has looked up, and every command passed on to it, so nothing is asked of a player or a provider twice. While sleeved is
// gone nothing plays, and it is tried again until close().

const RETRY_MS = 2000;
// For its greeting; later than that, the caller opens a session of its own
const GREETING_MS = 3000;

const NOTHING: NowState = { playback: null, query: null, result: null, loading: false, error: null };
type Unsent<T> = T extends unknown ? Omit<T, 'id'> : never;

export interface RemoteSessionOptions {
  socketPath?: string;
  retryMs?: number;
}

export class RemoteSession implements DaemonSession {
  private client: DaemonClient | null = null;
  private state: NowState = NOTHING;
  private listeners = new Listeners<NowState>();
  private options: RemoteSessionOptions;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  private constructor(options: RemoteSessionOptions) {
    this.options = options;
  }

  // null when no sleeved answers, or one that speaks another protocol
  static async open(options: RemoteSessionOptions = {}): Promise<RemoteSession | null> {
    const session = new RemoteSession(options);
    return await session.connect() ? session : null;
  }

  private async connect(): Promise<boolean> {
    const client = await DaemonClient.connect(this.options.socketPath, { greetingMs: GREETING_MS }).catch(() => null);
    if (!client) return false;
    if (this.closed || client.mirror.protocol !== PROTOCOL_VERSION) {
      client.close();
      return false;
    }
    this.client = client;
    client.onMessage(({ type }) => {
      if (type === 'playback' || type === 'lyrics' || type === 'offset') this.take();
    });
    client.onClose(() => {
      this.client = null;
      this.show(NOTHING);
      this.retryLater();
    });
    this.take();
    return true;
  }

  private retryLater(): void {
    if (this.closed) return;
    this.retry = setTimeout(() => void this.connect().then(open => { if (!open) this.retryLater(); }), this.options.retryMs ?? RETRY_MS);
    this.retry.unref();
  }

  // A new track's playback comes before its lyrics: until they do, the last track's are not its own
  private take(): void {
    if (!this.client) return;
    const { mirror } = this.client;
    const state = mirror.current(), key = state.playback?.track?.key ?? null;
    this.show(key === mirror.lyricsKey ? state : { ...NOTHING, playback: state.playback, loading: key !== null });
  }

  private show(state: NowState): void {
    this.state = state;
    this.listeners.emit(state);
  }

  // The reply's data; throws what sleeved says against it
  private async ask<T = unknown>(command: Unsent<ClientCommand>): Promise<T> {
    if (!this.client) throw new Error('sleeved is not running');
    const reply = await this.client.send(command);
    if (!reply.ok) throw new Error(reply.error ?? `sleeved refused ${command.type}`);
    return reply.data as T;
  }

  current(): NowState {
    return this.state;
  }

  onChange(listener: (state: NowState) => void): () => void {
    return this.listeners.add(listener);
  }

  position(now?: number): number {
    return this.state.playback ? positionAt(this.state.playback, now) : 0;
  }

  line(now?: number): CurrentLine {
    return lineAt(this.state.result, this.position(now));
  }

  async nudge(ms: number, scope?: OffsetScope): Promise<number> {
    return (await this.ask<OffsetReply>({ type: 'nudge', ms, ...(scope ? { scope } : {}) })).offsetMs;
  }

  async setOffset(ms: number, scope?: OffsetScope): Promise<number> {
    return (await this.ask<OffsetReply>({ type: 'offset', ms, ...(scope ? { scope } : {}) })).offsetMs;
  }

  async unoffset(scope?: OffsetScope): Promise<number> {
    return (await this.ask<OffsetReply>({ type: 'unoffset', ...(scope ? { scope } : {}) })).offsetMs;
  }

  offsetNow(): OffsetReply {
    const { result, playback } = this.state;
    return { offsetMs: result?.offsetMs ?? 0, scope: result?.offsetScope ?? null, player: playback?.player ?? null };
  }

  offsets(): Promise<OffsetsReply> {
    return this.ask({ type: 'offsets' });
  }

  tap(now: number = monotonic()): Promise<Tapped> {
    return this.ask({ type: 'tap', at: Math.round(Date.now() - (monotonic() - now)) });
  }

  async pick(ref: CandidateRef): Promise<CandidateRef> {
    return parseRef((await this.ask<{ ref: string }>({ type: 'pick', ref: formatRef(ref) })).ref) ?? ref;
  }

  async mark(mark: TrackMark): Promise<void> {
    await this.ask({ type: 'mark', mark });
  }

  async unpick(): Promise<boolean> {
    return (await this.ask<{ removed: boolean }>({ type: 'unpick' })).removed;
  }

  report(kind: ReportKind): Promise<ReportReply> {
    return this.ask({ type: 'report', kind });
  }

  async unreport(): Promise<boolean> {
    return (await this.ask<{ removed: boolean }>({ type: 'unreport' })).removed;
  }

  async seek(ms: number): Promise<number> {
    return (await this.ask<{ positionMs: number }>({ type: 'seek', ms })).positionMs;
  }

  probe(): Promise<SyncReading> {
    return this.ask({ type: 'sync' });
  }

  async refresh(): Promise<NowState> {
    await this.ask({ type: 'refresh' });
    return this.state;
  }

  candidates(): Promise<LyricsResult> {
    return this.ask({ type: 'candidates' });
  }

  close(): void {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    this.client?.close();
  }
}
