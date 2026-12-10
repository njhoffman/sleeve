import type { DemoMessage } from '../protocol/messages.ts';
import type { DemoControl, DisplayRequest } from '../daemon/server.ts';
import { Listeners } from '../players/types.ts';
import { presetOptions, stylesheetDefaults, type DemoPreset } from './presets.ts';

// sleeve demo's tour: one preset after another, each for intervalMs, moved on or back by hand (the page's arrow keys,
// the terminal's) and paused. Each preset is applied whole, over nothing left from the one before (display's reset).

export type DemoState = Omit<DemoMessage, 'type'>;

export interface TourOptions {
  intervalMs: number;
  start?: number;
  // Applies a preset's look: the daemon's display()
  apply: (request: DisplayRequest) => void;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export class DemoTour implements DemoControl {
  private presets: readonly DemoPreset[];
  private options: string[][];
  private index: number;
  private paused = false;
  private timer: unknown = null;
  private listeners = new Listeners<DemoState>();
  private intervalMs: number;
  private apply: TourOptions['apply'];
  private setTimer: NonNullable<TourOptions['setTimer']>;
  private clearTimer: NonNullable<TourOptions['clearTimer']>;

  constructor(presets: readonly DemoPreset[], { intervalMs, start = 0, apply, setTimer, clearTimer }: TourOptions) {
    if (!presets.length) throw new Error('A tour needs a preset');
    this.presets = presets;
    const defaults = stylesheetDefaults();
    this.options = presets.map(preset => presetOptions(preset, defaults));
    this.index = ((start % presets.length) + presets.length) % presets.length;
    this.intervalMs = intervalMs;
    this.apply = apply;
    this.setTimer = setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer = clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }

  // Shows the first preset and starts the timer
  start(): void {
    this.show();
  }

  current(): DemoState {
    const preset = this.presets[this.index];
    return { index: this.index, count: this.presets.length, name: preset.name, description: preset.description, options: this.options[this.index], intervalMs: this.intervalMs, paused: this.paused };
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
