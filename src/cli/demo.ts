import type { Readable } from 'node:stream';
import { DemoStage, type PlayingSession } from '../demo/stage.ts';
import { DemoTour, type DemoState } from '../demo/tour.ts';
import { findPreset, presetOptions, stylesheetDefaults } from '../presets/catalogue.ts';
import { allPresets } from '../presets/own.ts';
import type { Io } from './output.ts';
import { RemoteSession } from '../daemon/remoteSession.ts';
import { openSession } from './session.ts';
import { shellCommand } from './shell.ts';
import { UsageError } from './usage.ts';
import { DEFAULT_INTERVAL_S } from '../core/defaults.ts';

// `sleeve demo`: a tour of the looks the page can take, over a song of its own with a time for every word. It runs a
// server of its own (never sleeved, whose players and lyrics it leaves alone) on a free port, with no control socket,
// and opens the shell's window on it, or prints the page's address with --browser. The page shows each preset's name and
// the settings that make it, and its arrow keys (and the terminal's) step through them. While the system's players play
// something with synced lyrics the looks show over that (sleeved's session, or one of its own without sleeved: the same
// players, stored answers, picks and offsets); s switches by hand, for good.

export const MIN_INTERVAL_S = 1;

export interface DemoCommandOptions {
  interval?: string;
  start?: string;
  list?: boolean;
  browser?: boolean;
  port?: string;
  userCss?: boolean;
}

// What a terminal's keys can be: raw bytes, read one key at a time
export interface KeyInput extends Readable {
  isTTY?: boolean;
  setRawMode?(raw: boolean): unknown;
}

export interface DemoDeps {
  env?: NodeJS.ProcessEnv;
  // The shell's window on the page; resolves with its exit status when it closes
  openShell?: (args: string[], io: Io) => Promise<number>;
  // Resolves when the demo should stop without a window (--browser); signals by default
  stop?: Promise<void>;
  input?: KeyInput;
  listening?: (url: string, tour: DemoTour) => void;
  // The session over the system's players; openSession with sleeved's defaults unless replaced
  openPlaying?: OpenPlaying;
}

export function parseInterval(text: string | undefined): number {
  if (text === undefined) return DEFAULT_INTERVAL_S * 1000;
  const seconds = Number(text);
  if (!/^\d+(\.\d+)?$/.test(text.trim()) || seconds < MIN_INTERVAL_S) throw new UsageError(`--interval needs seconds, ${MIN_INTERVAL_S} or more, not ${text}`);
  return Math.round(seconds * 1000);
}

export function parsePort(text: string | undefined): number {
  if (text === undefined) return 0;
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > 65_535) throw new UsageError(`Invalid port: ${text}`);
  return port;
}

// The catalogue, for --list: each preset numbered, then the options that make it
export function listPresets(): string {
  const defaults = stylesheetDefaults();
  return allPresets().map((preset, index) => {
    const options = presetOptions(preset, defaults);
    return [`${index + 1}. ${preset.name}: ${preset.description}`, ...(options.length ? options : ['(the defaults)']).map(option => `     ${option}`)].join('\n');
  }).join('\n');
}

// A step of the tour, as the terminal shows it
export function describeStep(state: DemoState): string {
  const options = state.options.length ? state.options.join(' ') : '(the defaults)';
  const marks = [state.song === 'playing' ? 'over what plays' : '', state.paused ? 'paused' : ''].filter(Boolean).join(', ');
  return `${state.index + 1}/${state.count} ${state.name}${marks ? ` (${marks})` : ''}: ${state.description}\n     ${options}`;
}

// What a key pressed in the terminal does: arrows and n/p step, space pauses, s switches the song, q, Escape and Ctrl-C quit
export function terminalKey(data: string): { step: number } | { pause: true } | { song: true } | { quit: true } | null {
  if (data === '\x1b[C' || data === 'n' || data === 'l') return { step: 1 };
  if (data === '\x1b[D' || data === 'p' || data === 'h') return { step: -1 };
  if (data === ' ') return { pause: true };
  if (data === 's') return { song: true };
  if (data === 'q' || data === '\x1b' || data === '\x03') return { quit: true };
  return null;
}

// What the system plays: sleeved's own session while it runs, so nothing is looked up twice, else one as sleeved would have
// it, its players, stored answers, picks and offsets. Quiet, since it is opened unasked
export async function systemSession(): Promise<PlayingSession> {
  const remote = await RemoteSession.open();
  if (remote) return { session: remote, close: () => remote.close() };
  return openSession({}, { out: () => {}, err: () => {} });
}
export type OpenPlaying = typeof systemSession;

export function signalled(): Promise<void> {
  return new Promise(resolve => {
    const stop = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

export async function demoCommand(options: DemoCommandOptions, io: Io, deps: DemoDeps = {}): Promise<number> {
  if (options.list) {
    io.out(listPresets());
    return 0;
  }
  const intervalMs = parseInterval(options.interval);
  const port = parsePort(options.port);
  const presets = allPresets();
  const start = options.start === undefined ? 0 : findPreset(options.start, presets);
  if (start === null) throw new UsageError(`No demo preset ${options.start}: give a name or a number from 1 to ${presets.length} (sleeve demo --list)`);

  let quit: () => void = () => {};
  const quitting = new Promise<void>(resolve => { quit = resolve; });
  let stage: DemoStage | null = null;
  const tour = new DemoTour(presets, { intervalMs, start, apply: request => stage?.daemon.display(request), useSong: song => stage!.useSong(song), onQuit: () => quit() });
  stage = new DemoStage({ port, userCss: options.userCss, env: deps.env, demo: tour, openPlaying: deps.openPlaying ?? systemSession, onSong: song => tour.songChanged(song) });
  const input = deps.input ?? process.stdin;
  const keys = input.isTTY && input.setRawMode;
  const onKey = (chunk: Buffer | string) => {
    const action = terminalKey(String(chunk));
    if (!action) return;
    if ('step' in action) tour.step(action.step);
    else if ('pause' in action) tour.pause(!tour.current().paused);
    else if ('song' in action) tour.song(tour.current().song === 'demo' ? 'playing' : 'demo').catch(error => io.err(`sleeve demo: ${error instanceof Error ? error.message : String(error)}`));
    else quit();
  };
  let unsubscribe = () => {};
  try {
    await stage.open();
    // From here on: a song found while it opened is told with the first step
    unsubscribe = tour.onChange(state => io.out(describeStep(state)));
    tour.start();
    const { url } = stage;
    deps.listening?.(stage.address, tour);
    if (keys) {
      input.setRawMode!(true);
      input.on('data', onKey);
      input.resume();
    }
    io.err(`sleeve demo at ${url}: Left and Right step through the presets, Space pauses, s switches to what plays and back, q quits`);
    if (options.browser) {
      io.out(stage.address);
      await Promise.race([deps.stop ?? signalled(), quitting]);
      return 0;
    }
    const shell = (deps.openShell ?? shellCommand)(['--window', '--url', url, '--title', 'sleeve demo'], io);
    // q (the terminal's or the page's) closes the window as Ctrl-C would: the shell passes the signal on to Electron
    void quitting.then(() => process.kill(process.pid, 'SIGINT'));
    return await shell;
  } finally {
    unsubscribe();
    if (keys) {
      input.off('data', onKey);
      input.setRawMode!(false);
      input.pause();
    }
    tour.close();
    await stage.close();
  }
}
