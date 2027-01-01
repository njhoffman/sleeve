import type { NowState } from '../now/state.ts';
import { lineAt, type CurrentLine } from '../now/lines.ts';
import { monotonic, positionAt } from '../players/clock.ts';
import { Listeners, type Playback } from '../players/types.ts';
import { ALL_INSTANCES, type DemoMessage, type DisplayChange, type Displays, type PlayerProblem, type ServerMessage, type WirePlayback } from './messages.ts';

// The daemon's session as a client sees it, rebuilt from the messages it sends: the same NowState, position and
// current line NowPlaying gives in-process, so a display does not care which one it reads. Free of Node imports,
// for the browser renderer as much as for `sleeve now`.

export interface MirrorClocks {
  // Epoch milliseconds, the clock the daemon stamps playback with
  wall?: () => number;
  // The clock positions run on locally (performance.now())
  monotonic?: () => number;
}

// A wire playback on the local monotonic clock. skew is how far the daemon's wall clock is ahead of this one (0 on the
// same machine), so a daemon elsewhere with its clock off still puts lines and words where they are sung.
export function fromWire(playback: WirePlayback, { wall = Date.now, monotonic: local = monotonic }: MirrorClocks = {}, skew = 0): Playback {
  const at = local() - (wall() + skew - playback.at);
  return { ...playback, at, changedAt: at };
}

export class SessionMirror {
  private state: NowState = { playback: null, query: null, result: null, loading: false, error: null };
  // The track the lyrics are of (playback.track.key): a new one's playback comes first
  lyricsKey: string | null = null;
  private problemList: PlayerProblem[] = [];
  private listeners = new Listeners<NowState>();
  private clocks: MirrorClocks;
  private displays: Displays = {};
  private kept: DisplayChange | null = null;
  // Bumped by every change to displays, for a page to notice
  displaysSeen = 0;
  // sleeve demo's tour, from its server's demo messages; null from sleeved, which runs none
  demo: DemoMessage | null = null;
  version: string | null = null;
  // From hello over the Unix socket: the WebSocket's token and the page's address with it (null: none wanted)
  token: string | null = null;
  page: string | null = null;
  protocol: number | null = null;
  // The daemon's wall clock less this one's, from hello (its own latency aside, a few ms on a network)
  skew = 0;

  constructor(clocks: MirrorClocks = {}) {
    this.clocks = clocks;
  }

  // The changes for a page naming this instance (null: none); managed: one that a program places and dresses
  displayFor(instance: string | null, managed = false): DisplayChange {
    const live = this.displays[ALL_INSTANCES];
    const kept = managed || live?.replace ? null : this.kept;
    const all = kept ? { ...kept, ...live, ...(kept.style || live?.style ? { style: { ...kept.style, ...live?.style } } : {}) } : live;
    const own = instance ? this.displays[instance] : undefined;
    // Style merges name by name, the instance's over every page's
    const style = all?.style || own?.style ? { style: { ...all?.style, ...own?.style } } : {};
    return { ...all, ...own, ...style };
  }

  // Applies a message; whether it changed the state
  apply(message: ServerMessage): boolean {
    switch (message.type) {
      case 'hello':
        this.version = message.version;
        this.token = message.token ?? null;
        this.page = message.page ?? null;
        // A daemon starting over has forgotten them
        if (Object.keys(this.displays).length || this.kept) {
          this.displays = {};
          this.kept = null;
          this.displaysSeen++;
        }
        this.demo = null;
        this.protocol = message.protocol;
        this.skew = typeof message.now === 'number' ? message.now - (this.clocks.wall ?? Date.now)() : 0;
        return false;
      case 'playback':
        this.state = { ...this.state, playback: message.playback ? fromWire(message.playback, this.clocks, this.skew) : null };
        break;
      case 'lyrics':
        this.lyricsKey = message.trackKey ?? null;
        this.state = { ...this.state, query: message.query, result: message.result, loading: message.loading, error: message.error };
        break;
      case 'offset': {
        if (!this.state.result) return false;
        const { offsetScope: _scope, ...result } = this.state.result;
        this.state = { ...this.state, result: { ...result, offsetMs: message.offsetMs, ...(message.offsetScope ? { offsetScope: message.offsetScope } : {}) } };
        break;
      }
      case 'players':
        this.problemList = message.problems;
        return false;
      case 'display':
        this.displays = message.displays;
        this.kept = message.kept ?? null;
        this.displaysSeen++;
        return false;
      case 'demo':
        this.demo = message;
        return false;
      default:
        return false;
    }
    this.listeners.emit(this.state);
    return true;
  }

  current(): NowState {
    return this.state;
  }

  problems(): PlayerProblem[] {
    return this.problemList;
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
}
