import type { DemoMessage, DemoSong } from '../protocol/messages.ts';
import type { DemoControl, DisplayRequest } from '../daemon/server.ts';
import { Listeners } from '../players/types.ts';
import { presetOptions, stylesheetDefaults, type Preset } from '../presets/catalogue.ts';

// sleeve demo's tour: one preset after another, each for intervalMs, moved on or back by hand (the page's arrow keys,
// the terminal's) and paused. Each preset is applied whole, over nothing left from the one before (display's reset).
// The song it is shown over, the demo's own or what the system plays, is switched by useSong; quit ends the demo.

// What the tour needs of a preset
export type TourPreset = Pick<Preset, 'name' | 'description' | 'change'>;
export type DemoState = Omit<DemoMessage, 'type'>;

export interface TourOptions {
  intervalMs: number;
  start?: number;
  // Applies a preset's look: the daemon's display()
  apply: (request: DisplayRequest) => void;
  // Switches the song the looks are shown over; rejects when it cannot (the demo's song by default, always there)
  useSong?: (song: DemoSong) => Promise<void>;
  onQuit?: () => void;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export class DemoTour implements DemoControl {
  private presets: readonly TourPreset[];
  private options: string[][];
  private index: number;
  private paused = false;
  private shownSong: DemoSong = 'demo';
  // The last switch asked for, so two quick ones end on the second
  private switching: Promise<void> = Promise.resolve();
  private timer: unknown = null;
  private listeners = new Listeners<DemoState>();
  private intervalMs: number;
  private apply: TourOptions['apply'];
  private useSong: NonNullable<TourOptions['useSong']>;
  private onQuit: () => void;
  private setTimer: NonNullable<TourOptions['setTimer']>;
  private clearTimer: NonNullable<TourOptions['clearTimer']>;

  constructor(presets: readonly TourPreset[], { intervalMs, start = 0, apply, useSong, onQuit, setTimer, clearTimer }: TourOptions) {
    if (!presets.length) throw new Error('A tour needs a preset');
    this.presets = presets;
    const defaults = stylesheetDefaults();
    this.options = presets.map(preset => presetOptions(preset, defaults));
    this.index = ((start % presets.length) + presets.length) % presets.length;
    this.intervalMs = intervalMs;
    this.apply = apply;
    this.useSong = useSong ?? (() => Promise.resolve());
    this.onQuit = onQuit ?? (() => {});
    this.setTimer = setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer = clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }

  // Shows the first preset and starts the timer
  start(): void {
    this.show();
  }

  current(): DemoState {
    const preset = this.presets[this.index];
    return { index: this.index, count: this.presets.length, name: preset.name, description: preset.description, options: this.options[this.index], intervalMs: this.intervalMs, paused: this.paused, song: this.shownSong };
  }

  onChange(listener: (state: DemoState) => void): () => void {
    return this.listeners.add(listener);
  }

  // Moves by delta presets, wrapping around at either end; the next one comes a whole interval later
  step(delta: number): void {
    const count = this.presets.length;
    this.index = (((this.index + delta) % count) + count) % count;
    this.show();
  }

  pause(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.schedule();
    this.listeners.emit(this.current());
  }

  // Shows the looks over song from now on; the tour goes on where it was
  song(song: DemoSong): Promise<void> {
    const switched = this.switching.catch(() => {}).then(async () => {
      if (song === this.shownSong) return;
      await this.useSong(song);
      this.shownSong = song;
      this.listeners.emit(this.current());
    });
    this.switching = switched;
    return switched;
  }

  quit(): void {
    this.onQuit();
  }

  close(): void {
    this.cancel();
  }

  private show(): void {
    const { change } = this.presets[this.index];
    this.apply({ reset: true, ...change });
    this.schedule();
    this.listeners.emit(this.current());
  }

  private cancel(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.cancel();
    if (!this.paused) this.timer = this.setTimer(() => {
      this.timer = null;
      this.step(1);
    }, this.intervalMs);
  }
}
