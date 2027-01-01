import path from 'node:path';
import type { Readable } from 'node:stream';
import { CoverArt } from '../daemon/art.ts';
import { DEFAULT_HOST, defaultSocketPath } from '../daemon/paths.ts';
import { pageAddress, SleeveDaemon } from '../daemon/server.ts';
import { readOrCreateToken } from '../daemon/token.ts';
import { SOURCE_ROOT, StaticFiles, userStylesheet } from '../daemon/static.ts';
import { DemoArtist } from '../demo/artist.ts';
import { demoCoverPng } from '../demo/cover.ts';
import { DemoPlayer } from '../demo/player.ts';
import { PRESETS, findPreset, presetOptions, stylesheetDefaults } from '../presets/catalogue.ts';
import { DEMO_TRACK, demoResult } from '../demo/song.ts';
import { DemoTour, type DemoState } from '../demo/tour.ts';
import { NowPlaying } from '../now/session.ts';
import type { Picture } from '../core/tags/reader.ts';
import type { DemoSong } from '../protocol/messages.ts';
import type { PlayingTrack } from '../players/types.ts';
import type { Io } from './output.ts';
import { openSession, type OpenSession } from './session.ts';
import { shellCommand } from './shell.ts';
import { UsageError } from './usage.ts';
import { DEFAULT_INTERVAL_S } from '../core/defaults.ts';

// `sleeve demo`: a tour of the looks the page can take, over a song of its own with a time for every word. It runs a
// server of its own (never sleeved, whose players and lyrics it leaves alone) on a free port, with no control socket,
// and opens the shell's window on it, or prints the page's address with --browser. The page shows each preset's name and
// the settings that make it, and its arrow keys (and the terminal's) step through them. s shows the looks over what the
// system's players play instead (a session of its own over them, opened the first time, as sleeved's: the same players,
// stored answers, picks and offsets), and back.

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
  // The session over the system's players, for s; openSession with sleeved's defaults unless replaced
  openPlaying?: (io: Io) => Promise<Pick<OpenSession, 'session' | 'hub' | 'close'>>;
}

// The cover the demo draws for its song; any other track's as sleeved finds it
class DemoCover extends CoverArt {
  private picture: Picture = { format: 'image/png', data: demoCoverPng() };

  override cover(track: PlayingTrack): Promise<Picture | null> {
    return track.key === DEMO_TRACK.key ? Promise.resolve(this.picture) : super.cover(track);
  }
}

export function parseInterval(text: string | undefined): number {
  if (text === undefined) return DEFAULT_INTERVAL_S * 1000;
  const seconds = Number(text);
  if (!/^\d+(\.\d+)?$/.test(text.trim()) || seconds < MIN_INTERVAL_S) throw new UsageError(`--interval needs seconds, ${MIN_INTERVAL_S} or more, not ${text}`);
  return Math.round(seconds * 1000);
}

function parsePort(text: string | undefined): number {
  if (text === undefined) return 0;
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > 65_535) throw new UsageError(`Invalid port: ${text}`);
  return port;
}

// The catalogue, for --list: each preset numbered, then the options that make it
export function listPresets(): string {
  const defaults = stylesheetDefaults();
  return PRESETS.map((preset, index) => {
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

// What the system plays, as sleeved follows it: its players, stored answers, picks and offsets
async function systemSession(io: Io): Promise<Pick<OpenSession, 'session' | 'hub' | 'close'>> {
  return openSession({}, io);
}

function signalled(): Promise<void> {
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
  const start = options.start === undefined ? 0 : findPreset(options.start);
  if (start === null) throw new UsageError(`No demo preset ${options.start}: give a name or a number from 1 to ${PRESETS.length} (sleeve demo --list)`);

  const player = new DemoPlayer(DEMO_TRACK);
  const session = new NowPlaying(player, { lookup: async () => demoResult(), prefetch: false, retryDelaysMs: [] });
  let daemon: SleeveDaemon | null = null;
  let quit: () => void = () => {};
  const quitting = new Promise<void>(resolve => { quit = resolve; });
  // Opened the first time s asks for it, then kept for the next switch
  const system: { opening: Promise<Pick<OpenSession, 'session' | 'hub' | 'close'>> | null } = { opening: null };
  const useSong = async (song: DemoSong) => {
    if (song === 'demo') {
      daemon?.useSession(session);
      return;
    }
    system.opening ??= (deps.openPlaying ?? systemSession)(io).catch(error => {
      system.opening = null;
      throw error;
    });
    daemon?.useSession((await system.opening).session);
  };
  const tour = new DemoTour(PRESETS, { intervalMs, start, apply: request => daemon?.display(request), useSong, onQuit: () => quit() });
  // Without the user's stylesheet unless asked: the defaults each preset is set against are sleeve's own
  const renderer = new StaticFiles(SOURCE_ROOT, options.userCss ? userStylesheet(deps.env) : null);
  // sleeved's own token (the file beside its socket): the shell, which asks sleeved's socket or that file, opens the
  // demo's page with it
  const token = readOrCreateToken(path.dirname(defaultSocketPath(deps.env)));
  daemon = new SleeveDaemon(session, { host: DEFAULT_HOST, port, socketPath: null, renderer, art: new DemoCover(), artist: new DemoArtist(), demo: tour, token });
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
  const unsubscribe = tour.onChange(state => io.out(describeStep(state)));
  try {
    session.start();
    player.start();
    await daemon.listen();
    tour.start();
    const url = `http://${DEFAULT_HOST}:${daemon.port}/`;
    deps.listening?.(pageAddress(DEFAULT_HOST, daemon.port!, token), tour);
    if (keys) {
      input.setRawMode!(true);
      input.on('data', onKey);
      input.resume();
    }
    io.err(`sleeve demo at ${url}: Left and Right step through the presets, Space pauses, s switches to what plays and back, q quits`);
    if (options.browser) {
      io.out(pageAddress(DEFAULT_HOST, daemon.port!, token));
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
    player.close();
    session.close();
    await daemon.close();
    if (system.opening) await system.opening.then(opened => opened.close(), () => {});
  }
}
