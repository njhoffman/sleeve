import type { NowState } from '../now/state.ts';
import type { DemoSong } from '../protocol/messages.ts';

// Which song the looks show over while nobody has chosen one: what the system plays, once it plays and has synced lyrics,
// else the demo's own, which has a time for every word.

// How long what played may pause, or a new track go without lyrics, before the demo's song takes over
export const GRACE_MS = 5000;

export interface FollowedSession {
  current(): NowState;
  onChange(listener: (state: NowState) => void): () => void;
}

// 'maybe': not now, but it may be back in a moment (paused, stopped, or its lyrics still being looked up)
export function fitToShow(state: NowState): 'yes' | 'maybe' | 'no' {
  if (!state.playback?.track || state.playback.state !== 'playing') return 'maybe';
  const lyrics = state.result?.best?.lyrics;
  if (lyrics?.synced && lyrics.lines.length) return 'yes';
  return state.loading ? 'maybe' : 'no';
}

export interface SongFollowerOptions {
  onSong: (song: DemoSong) => void;
  graceMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export class SongFollower {
  // Resolves once it is known what to start over: nothing plays, or the lookup for what does is done
  readonly decided: Promise<void>;
  private decide!: () => void;
  private song: DemoSong = 'demo';
  private timer: unknown = null;
  private unsubscribe: () => void;
  private options: SongFollowerOptions;

  constructor(session: FollowedSession, options: SongFollowerOptions) {
    this.options = options;
    this.decided = new Promise(resolve => { this.decide = resolve; });
    this.unsubscribe = session.onChange(state => this.follow(state));
    this.follow(session.current());
  }

  close(): void {
    this.unsubscribe();
    this.cancel();
    this.decide();
  }

  private follow(state: NowState): void {
    const fit = fitToShow(state);
    if (fit === 'maybe') {
      if (this.song === 'playing') this.timer ??= (this.options.setTimer ?? ((run, ms) => setTimeout(run, ms)))(() => this.show('demo'), this.options.graceMs ?? GRACE_MS);
    } else this.show(fit === 'yes' ? 'playing' : 'demo');
    if (fit !== 'maybe' || !state.loading) this.decide();
  }

  private show(song: DemoSong): void {
    this.cancel();
    if (song === this.song) return;
    this.song = song;
    this.options.onSong(song);
  }

  private cancel(): void {
    if (this.timer !== null) (this.options.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }
}
