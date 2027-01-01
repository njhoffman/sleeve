import type { PlaybackSource } from '../players/hub.ts';
import { monotonic as clock } from '../players/clock.ts';
import { Listeners, type Playback, type PlayingTrack } from '../players/types.ts';

// sleeve demo's player: plays its song silently, from the start again when it ends, and seeks where the page asks

export const DEMO_PLAYER = 'demo';

// How fast a held song goes: still playing to everyone that shows it, and a minute of it is 60 ms of the song
const HELD_RATE = 0.001;

export interface DemoPlayerOptions {
  monotonic?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export class DemoPlayer implements PlaybackSource {
  private track: PlayingTrack;
  private playback: Playback;
  private listeners = new Listeners<Playback | null>();
  private timer: unknown = null;
  private monotonic: () => number;
  private setTimer: NonNullable<DemoPlayerOptions['setTimer']>;
  private clearTimer: NonNullable<DemoPlayerOptions['clearTimer']>;

  constructor(track: PlayingTrack, { monotonic = clock, setTimer, clearTimer }: DemoPlayerOptions = {}) {
    if (!track.durationMs) throw new Error('The demo song needs a length');
    this.track = track;
    this.monotonic = monotonic;
    this.setTimer = setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer = clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
    this.playback = this.at(0);
  }

  private at(positionMs: number, rate = 1): Playback {
    const now = this.monotonic();
    return { player: DEMO_PLAYER, state: 'playing', track: this.track, positionMs, at: now, rate, changedAt: now };
  }

  // Plays from the start, and again each time the song ends
  start(): void {
    this.play(0);
  }

  active(): Playback | null {
    return this.playback;
  }

  onChange(listener: (active: Playback | null) => void): () => void {
    return this.listeners.add(listener);
  }

  async seek(positionMs: number): Promise<void> {
    this.play(Math.max(0, Math.min(positionMs, this.track.durationMs! - 1)));
  }

  // All but still at positionMs until the next seek, for pictures of one moment however long they take. Not paused, which
  // looks can show in their own way
  hold(positionMs: number): void {
    this.close();
    this.playback = this.at(Math.max(0, Math.min(positionMs, this.track.durationMs! - 1)), HELD_RATE);
    this.listeners.emit(this.playback);
  }

  close(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private play(positionMs: number): void {
    this.close();
    this.playback = this.at(positionMs);
    this.listeners.emit(this.playback);
    this.timer = this.setTimer(() => this.play(0), this.track.durationMs! - positionMs);
  }
}
