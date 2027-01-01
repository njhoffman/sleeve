import { fstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_HOST, DEFAULT_PORT, defaultSocketPath } from '../daemon/paths.ts';
import { isLyricsArea, LYRICS_ALIGNS, LYRICS_DIRECTIONS, parseWordEffects, WORD_EASES, WORD_EFFECTS, WORD_STYLES, NOW_POSITIONS, NOW_PRESETS, parseArea, parseBackground, parseLyricsBackground, parseStylePairs, styleParam, type StyleVariables } from '../protocol/messages.ts';
import { validColors, type OverlayColors } from '../renderer/contrast.ts';

// What the Electron shell (shell/main.ts) decides before it opens a window: its options, whether backdrop runs,
// who stacks the overlay, and where it goes. Free of Electron, so it is tested and typechecked with the rest.
//
// Three modes: an overlay stacked by backdrop (when it runs), an overlay sleeve stacks itself (no backdrop, but a
// compositor to make it transparent: just above the root, or with --position above over every window), and a
// plain window. --managed is the overlay for a program that does it all (backdrop's sleeve engine, its
// docs/specs/sleeve.md): it opens at the geometry given, named as given, and stacks and marks nothing.
//
// backdrop's contract (Overlays in its docs/specs/visualizer.md): sleeve marks its window _BACKDROP_OVERLAY
// below|above. backdrop 3.33.0 and later find the marked window as it maps, by themselves; for an older one (no version
// in state.json, or one before 3.33.0) sleeve runs `backdrop restack` when the window maps and whenever backdrop's
// daemon pid in state.json changes. state.json also gives each monitor's place and its visualizer's geometry.

export type ShellMode = 'overlay' | 'window';
export type OverlayPosition = 'below' | 'above';
// Who stacks the overlay: backdrop, sleeve itself, or whichever can (backdrop first)
export type OverlayStack = 'auto' | 'backdrop' | 'self';

export interface ShellOptions {
  mode: ShellMode;
  // A program starts, places and stops this window
  managed: boolean;
  // Map it at the bottom of the stack, for that program to place it from there
  mapBelow: boolean;
  // The window's title, for that program to find it. In window mode, for the window manager's rules, and it keeps a place of its
  // own (placeFile)
  title: string | null;
  // What `sleeve ctl display --instance` calls this page (the page's ?instance=)
  instance: string | null;
  // The page's ?now=, ?now-position= and ?lyrics-align=
  now: string | null;
  nowPosition: string | null;
  lyricsAlign: string | null;
  // The page's ?lyrics-direction= (since 0.97.0)
  lyricsDirection: string | null;
  // The page's ?lyrics-words= and ?lyrics-word-ease=
  lyricsWords: string | null;
  lyricsWordEase: string | null;
  // The page's ?lyrics-word-effects=
  lyricsWordEffects: string | null;
  // The page's ?lyrics-area= and ?now-area=: where each goes inside the window
  lyricsArea: string | null;
  nowArea: string | null;
  // The page's ?background=: what fills the window behind the content
  background: string | null;
  // The page's ?lyrics-background=: what lies behind the lyrics area alone
  lyricsBackground: string | null;
  // The page's ?style=: stylesheet variables over its stylesheet (--style NAME=VALUE, once for each)
  style: StyleVariables | null;
  url: string;
  // sleeved's Unix socket, asked for the token the page gives its WebSocket (src/shell/pageToken.ts)
  socket: string;
  // An explicit overlay geometry; otherwise the band above the visualizer
  geometry: Geometry | null;
  // The monitor the overlay goes on, by name (backdrop's, as xrandr names it); otherwise the primary one
  monitor: string | null;
  // Under backdrop: below or above its visualizer. Stacked by sleeve: just above the root, or over every window
  position: OverlayPosition;
  stack: OverlayStack;
  // In auto mode, how long to wait for backdrop to come up before stacking the overlay itself (seconds): at login
  // the overlay may start before backdrop does
  waitBackdropS: number;
  // Fill lines without word times word by word, estimated (the page's ?words=estimate)
  estimateWords: boolean;
}

export interface Geometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BackdropMonitor {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  primary?: boolean;
  // The visualizer's geometry, "WxH+X+Y"
  visualizer?: { geometry?: string; running?: boolean } | null;
  // The overlays backdrop stacked there, with the wallpaper colors behind each (null until sampled)
  overlays?: Array<{ window: number; colors?: unknown }>;
}

export interface BackdropState {
  pid: number;
  // The daemon's (since backdrop 2.x); missing from an older one's
  version?: string;
  monitors: BackdropMonitor[];
}

// The first backdrop that finds marked overlays itself, so sleeve need not run `backdrop restack`
export const BACKDROP_FINDS_OVERLAYS = '3.33.0';

// Whether this backdrop stacks a marked overlay without being asked
export function backdropFindsOverlays(state: BackdropState | null): boolean {
  const version = state?.version?.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!version) return false;
  const have = version.slice(1).map(Number);
  const need = BACKDROP_FINDS_OVERLAYS.split('.').map(Number);
  for (let at = 0; at < 3; at++) if (have[at] !== need[at]) return have[at] > need[at];
  return true;
}

export const DEFAULT_URL = `http://${DEFAULT_HOST}:${DEFAULT_PORT}/`;

// Under --managed, whether stdin's end means the program that started the window is gone, so the window goes too: a pipe
// or a socket ends only when its other end closes (backdrop SIGKILLed, crashed, or done with it). /dev/null and a terminal
// say nothing, ending at once or never, and leave the window to be stopped by a signal. Promised in backdrop's
// docs/specs/sleeve.md (Lifetime).
export function stdinEndsWithProgram(fd = 0, stat: (fd: number) => { isFIFO(): boolean; isSocket(): boolean } = fstatSync): boolean {
  try {
    const kind = stat(fd);
    return kind.isFIFO() || kind.isSocket();
  } catch {
    return false;
  }
}

// The pid of `sleeve shell`, the wrapper that starts Electron, given in its environment: when the wrapper is gone
// (SIGKILLed, crashed) while whatever started it lives on, its window would stay on screen with no one to stop it, and
// a new start would add a second. The shell asks whether that process still exists (signal 0) and quits when it does
// not. Not whether it is the shell's parent: Electron's own launcher (node_modules/.bin/electron, a Node script that
// spawns the binary) stands between them, and outlives a SIGKILLed wrapper. Without the variable (Electron started
// some other way) nothing is watched.
export const WRAPPER_PID_ENV = 'SLEEVE_SHELL_WRAPPER';
export const PARENT_CHECK_MS = 2000;

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // There, but another user's
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function wrapperGone(env: NodeJS.ProcessEnv, alive: (pid: number) => boolean = processAlive): boolean {
  const wrapper = Number(env[WRAPPER_PID_ENV]);
  return Number.isInteger(wrapper) && wrapper > 0 && !alive(wrapper);
}

export function backdropStatePath(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.XDG_RUNTIME_DIR ? path.join(env.XDG_RUNTIME_DIR, 'backdrop', 'state.json') : null;
}

// "1920x638+0+162" (the X geometry form; offsets may be negative)
export function parseGeometry(text: string): Geometry | null {
  const match = /^(\d+)x(\d+)([+-]\d+)([+-]\d+)$/.exec(text.trim());
  if (!match) return null;
  const [width, height, x, y] = match.slice(1).map(Number);
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

export function formatGeometry({ x, y, width, height }: Geometry): string {
  const offset = (value: number) => (value < 0 ? `${value}` : `+${value}`);
  return `${width}x${height}${offset(x)}${offset(y)}`;
}

// The shell's own options
const SHELL_OPTIONS = {
  mode: { type: 'string' },
  window: { type: 'boolean' },
  url: { type: 'string' },
  socket: { type: 'string' },
  geometry: { type: 'string' },
  monitor: { type: 'string' },
  position: { type: 'string' },
  stack: { type: 'string' },
  'wait-backdrop': { type: 'string' },
  'estimate-words': { type: 'boolean' },
  managed: { type: 'boolean' },
  'map-below': { type: 'boolean' },
  title: { type: 'string' },
  instance: { type: 'string' },
  now: { type: 'string' },
  'now-position': { type: 'string' },
  'lyrics-align': { type: 'string' },
  'lyrics-direction': { type: 'string' },
  'lyrics-words': { type: 'string' },
  'lyrics-word-ease': { type: 'string' },
  'lyrics-word-effects': { type: 'string' },
  'lyrics-area': { type: 'string' },
  'now-area': { type: 'string' },
  background: { type: 'string' },
  'lyrics-background': { type: 'string' },
  style: { type: 'string', multiple: true }
} as const;

// What each of the shell's options takes and does, for `sleeve shell --help`, the manpage and the completions
// (src/cli/docs.ts); choices are the values a completion offers, and the help lists them after
// the description. Keyed by SHELL_OPTIONS, so none is left out.
export interface ShellOptionHelp {
  value?: string;
  description: string;
  choices?: readonly string[];
}
export const SHELL_HELP: Record<keyof typeof SHELL_OPTIONS, ShellOptionHelp> = {
  mode: { value: 'mode', description: 'overlay: transparent and click-through, on the desktop; window: a window the window manager places (default: overlay)', choices: ['overlay', 'window'] },
  window: { description: 'the same as --mode window' },
  url: { value: 'url', description: `the page to show (default: ${DEFAULT_URL})` },
  socket: { value: 'path', description: 'the Unix socket of the sleeved serving the page, which gives the token its WebSocket wants (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)' },
  geometry: { value: 'WxH+X+Y', description: 'where the overlay goes, in pixels (default: from 15% of the monitor down to backdrop\'s visualizer, or to 85%)' },
  monitor: { value: 'name', description: 'the monitor to cover, as xrandr --listactivemonitors names it (default: the primary)' },
  position: { value: 'place', description: 'below: just above the wallpaper, under every window; above: over every window (default: below)', choices: ['below', 'above'] },
  stack: { value: 'how', description: 'auto: backdrop stacks the overlay when it runs, else sleeve; backdrop: refuse to start without it; self: sleeve stacks it always (default: auto)', choices: ['auto', 'backdrop', 'self'] },
  'wait-backdrop': { value: 'seconds', description: 'wait this long for backdrop to start before stacking the overlay without it (default: 0)' },
  'estimate-words': { description: 'time words by estimate on lyrics that have only line times, as the page\'s ?words=estimate' },
  managed: { description: 'an overlay for a program that places and stacks it, as backdrop does; needs --geometry; stops when a piped stdin ends' },
  'map-below': { description: 'with --managed: lowered before it maps, so it never shows over the program\'s windows' },
  title: { value: 'title', description: 'the window\'s title' },
  instance: { value: 'name', description: 'the page\'s name, for sleeve ctl display --instance' },
  now: { value: 'preset', description: 'what shows besides the lyrics', choices: NOW_PRESETS },
  'now-position': { value: 'place', description: 'where the now-playing panel goes', choices: NOW_POSITIONS },
  'lyrics-align': { value: 'side', description: 'how the lyrics line up; horizontal: where the word sung is held', choices: LYRICS_ALIGNS },
  'lyrics-direction': { value: 'direction', description: 'how the lyrics run: line under line, or the whole song in one row, right to left', choices: LYRICS_DIRECTIONS },
  'lyrics-words': { value: 'style', description: 'how words are shown being sung', choices: WORD_STYLES },
  'lyrics-word-ease': { value: 'ease', description: 'how fill and underline move through a word', choices: WORD_EASES },
  'lyrics-word-effects': { value: 'effects', description: 'effects over the word style, commas between; none for none', choices: ['none', ...WORD_EFFECTS] },
  'lyrics-area': { value: 'area', description: 'where the lyrics go inside the window, WxH+X+Y in pixels or percent, or none' },
  'now-area': { value: 'area', description: 'the area the now-playing panel stands in, WxH+X+Y in pixels or percent' },
  background: { value: 'fill', description: 'what fills the window: transparent, #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6' },
  'lyrics-background': { value: 'fill', description: 'behind the lyrics area alone: none, #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6' },
  style: { value: 'name=value', description: 'a stylesheet variable over the page\'s stylesheet, e.g. --art-animation=sleeve-art-swirl; once for each' }
};

// The shell's own arguments; Chromium's (--no-sandbox and the like) pass through untouched. Unknown options are let
// through for Chromium, so parseArgs takes a known one given no value as true, or the next option as its value: both are
// refused here (but --style, whose values start with -- themselves: --style --art-size=512)
export function parseShellArgs(argv: string[]): ShellOptions {
  const { values } = parseArgs({ args: argv, strict: false, allowPositionals: true, options: SHELL_OPTIONS });
  for (const [name, option] of Object.entries(SHELL_OPTIONS)) {
    if (option.type !== 'string' || values[name] === undefined) continue;
    for (const value of [values[name]].flat()) {
      if (typeof value !== 'string') throw new Error(`--${name} needs a value`);
      if (name !== 'style' && value.startsWith('--')) throw new Error(`--${name} needs a value, not ${value}`);
    }
  }
  const text = (name: string): string | undefined => (typeof values[name] === 'string' ? values[name] as string : undefined);
  const mode = values.window === true ? 'window' : text('mode') ?? 'overlay';
  if (mode !== 'overlay' && mode !== 'window') throw new Error(`Invalid --mode: ${mode} (overlay or window)`);
  const position = text('position') ?? 'below';
  if (position !== 'below' && position !== 'above') throw new Error(`Invalid --position: ${position} (below or above)`);
  const stack = text('stack') ?? 'auto';
  if (stack !== 'auto' && stack !== 'backdrop' && stack !== 'self') throw new Error(`Invalid --stack: ${stack} (auto, backdrop or self)`);
  const waitText = text('wait-backdrop') ?? '0';
  const waitBackdropS = Number(waitText);
  if (!/^\d+(\.\d+)?$/.test(waitText) || !Number.isFinite(waitBackdropS)) throw new Error(`Invalid --wait-backdrop: ${waitText} (seconds)`);
  const geometryText = text('geometry');
  const geometry = geometryText === undefined ? null : parseGeometry(geometryText);
  if (geometryText !== undefined && !geometry) throw new Error(`Invalid --geometry: ${geometryText} (WIDTHxHEIGHT+X+Y)`);
  const url = text('url') ?? DEFAULT_URL;
  try {
    new URL(url);
  } catch {
    throw new Error(`Invalid --url: ${url}`);
  }
  const managed = values.managed === true;
  if (managed && !geometry) throw new Error('--managed needs --geometry');
  if (managed && mode === 'window') throw new Error('--managed is an overlay, not a --window');
  const mapBelow = values['map-below'] === true;
  if (mapBelow && !managed) throw new Error('--map-below is for --managed');
  const known = (name: string, values: readonly string[]) => {
    const value = text(name) ?? null;
    if (value !== null && !values.includes(value)) throw new Error(`Invalid --${name}: ${value} (${values.join(', ')})`);
    return value;
  };
  const effects = () => {
    const value = text('lyrics-word-effects') ?? null;
    if (value !== null && !parseWordEffects(value)) throw new Error(`Invalid --lyrics-word-effects: ${value} (none, or some of ${WORD_EFFECTS.join(', ')})`);
    return value;
  };
  const area = (name: string, none = false) => {
    const value = text(name) ?? null;
    if (value !== null && !(none ? isLyricsArea(value) : parseArea(value))) throw new Error(`Invalid --${name}: ${value} (WxH+X+Y, in pixels or percent${none ? ', or none' : ''})`);
    return value;
  };
  const fill = text('background') ?? null;
  if (fill !== null && !parseBackground(fill)) throw new Error(`Invalid --background: ${fill} (transparent, #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6)`);
  const lyricsFill = text('lyrics-background') ?? null;
  if (lyricsFill !== null && !parseLyricsBackground(lyricsFill)) throw new Error(`Invalid --lyrics-background: ${lyricsFill} (none, #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6)`);
  const styleFlags = Array.isArray(values.style) ? values.style as string[] : [];
  const parsedStyle = parseStylePairs(styleFlags, '=');
  if ('error' in parsedStyle) throw new Error(`Invalid --style: ${parsedStyle.error}`);
  const style = Object.keys(parsedStyle.style).length ? parsedStyle.style : null;
  const page = { background: fill, lyricsBackground: lyricsFill, style, lyricsArea: area('lyrics-area', true), nowArea: area('now-area'), title: text('title') ?? null, instance: text('instance') ?? null, now: known('now', NOW_PRESETS), nowPosition: known('now-position', NOW_POSITIONS), lyricsAlign: known('lyrics-align', LYRICS_ALIGNS), lyricsDirection: known('lyrics-direction', LYRICS_DIRECTIONS), lyricsWords: known('lyrics-words', WORD_STYLES), lyricsWordEase: known('lyrics-word-ease', WORD_EASES), lyricsWordEffects: effects() };
  const socket = text('socket') ?? defaultSocketPath();
  return { managed, mapBelow, ...page, mode, url, socket, geometry, monitor: text('monitor') ?? null, position, stack, waitBackdropS, estimateWords: values['estimate-words'] === true };
}

// backdrop's state, or null when it has none or it cannot be read
export function readBackdropState(file: string | null): BackdropState | null {
  if (!file) return null;
  try {
    const state = JSON.parse(readFileSync(file, 'utf8')) as Partial<BackdropState>;
    return typeof state.pid === 'number' && Array.isArray(state.monitors) ? state as BackdropState : null;
  } catch {
    return null;
  }
}

// Whether backdrop's daemon runs: its state names a live pid
export function backdropRunning(state: BackdropState | null, isAlive: (pid: number) => boolean = processAlive): boolean {
  return !!state && state.pid > 0 && isAlive(state.pid);
}

export function chooseMonitor(monitors: BackdropMonitor[], name: string | null): BackdropMonitor | null {
  if (name) {
    const named = monitors.find(monitor => monitor.name === name);
    if (!named) throw new Error(`No monitor ${name} (${monitors.map(monitor => monitor.name).join(', ') || 'none'})`);
    return named;
  }
  return monitors.find(monitor => monitor.primary) ?? monitors[0] ?? null;
}

// backdrop's state once its daemon runs, checking every intervalMs for up to timeoutMs; null if it never does
export async function waitForBackdrop(
  read: () => BackdropState | null, timeoutMs: number,
  { intervalMs = 500, now = Date.now, sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)), isAlive = processAlive } = {}
): Promise<BackdropState | null> {
  const end = now() + timeoutMs;
  for (;;) {
    const state = read();
    if (backdropRunning(state, isAlive)) return state;
    if (now() >= end) return null;
    await sleep(Math.min(intervalMs, end - now()));
  }
}

// How the overlay is shown: stacked by backdrop or by sleeve, or as a window when neither can, with why
export type OverlayChoice = { kind: 'backdrop' | 'self' } | { kind: 'window'; reason: string };

export function chooseOverlay(stack: OverlayStack, { backdrop, compositor }: { backdrop: boolean; compositor: boolean }): OverlayChoice {
  if (stack === 'backdrop' && !backdrop) throw new Error('--stack backdrop, but backdrop is not running');
  if (backdrop && stack !== 'self') return { kind: 'backdrop' };
  if (compositor) return { kind: 'self' };
  return {
    kind: 'window',
    reason: `${stack === 'self' ? '' : 'backdrop is not running and '}no compositor runs (picom or the like), so an overlay could not be transparent; opening a window instead`
  };
}

// The monitors `xrandr --listactivemonitors` lists, as backdrop names them:
//  0: +*DP-3 1920/522x1080/294+0+0  DP-3
export function parseMonitors(text: string): BackdropMonitor[] {
  const monitors: BackdropMonitor[] = [];
  for (const line of text.split('\n')) {
    const match = /^\s*\d+:\s+\+?(\*?)(\S+)\s+(\d+)\/\d+x(\d+)\/\d+([+-]\d+)([+-]\d+)/.exec(line);
    if (!match) continue;
    const [, star, name, width, height, x, y] = match;
    monitors.push({ name, x: Number(x), y: Number(y), width: Number(width), height: Number(height), ...(star ? { primary: true } : {}) });
  }
  return monitors;
}

// The default overlay: the monitor's full width, from 15% down to just above its visualizer (or to 85% of the
// height when it has none), so lyrics sit over the wallpaper and the bars stay clear of them
export function overlayGeometry(monitor: BackdropMonitor, gap = 12): Geometry {
  const top = monitor.y + Math.round(monitor.height * 0.15);
  const visualizer = monitor.visualizer?.geometry ? parseGeometry(monitor.visualizer.geometry) : null;
  const onMonitor = visualizer && visualizer.y > top && visualizer.y <= monitor.y + monitor.height;
  const bottom = onMonitor ? visualizer.y - gap : monitor.y + Math.round(monitor.height * 0.85);
  return { x: monitor.x, y: top, width: monitor.width, height: Math.max(100, bottom - top) };
}

// A window's saved place, when enough of it still shows on a display to take hold of; else its size alone, for the window
// manager to place (a monitor unplugged since)
const SHOWS_PX = 64;
export function boundsOnScreen(bounds: Geometry, displays: Geometry[]): Geometry | Pick<Geometry, 'width' | 'height'> {
  const overlap = (from: number, length: number, start: number, size: number) => Math.min(from + length, start + size) - Math.max(from, start);
  const shows = displays.some(display => overlap(bounds.x, bounds.width, display.x, display.width) >= Math.min(SHOWS_PX, bounds.width)
    && overlap(bounds.y, bounds.height, display.y, display.height) >= Math.min(SHOWS_PX, bounds.height));
  return shows ? bounds : { width: bounds.width, height: bounds.height };
}

// Where the overlay goes now that the monitors or the visualizer may have changed: null to leave it where it is, the same
// place or the monitor asked for gone (it may come back)
export function movedOverlay(monitors: BackdropMonitor[], name: string | null, shown: Geometry): Geometry | null {
  const monitor = name ? monitors.find(each => each.name === name) : chooseMonitor(monitors, null);
  const next = monitor ? overlayGeometry(monitor) : null;
  return next && formatGeometry(next) !== formatGeometry(shown) ? next : null;
}

// The page's address with the token its WebSocket gives sleeved, in the fragment, which is never sent: the page reads
// it there (src/renderer/view.ts pageToken)
export function withToken(url: string, token: string | null): string {
  if (!token) return url;
  const address = new URL(url);
  const params = new URLSearchParams(address.hash.replace(/^#/, ''));
  params.set('token', token);
  address.hash = params.toString();
  return address.toString();
}

// The renderer's URL for a mode (the overlay draws on a transparent page) and the options the page takes
export function rendererUrl(base: string, mode: ShellMode, estimateWords = false, page: Partial<Pick<ShellOptions, 'managed' | 'instance' | 'now' | 'nowPosition' | 'lyricsAlign' | 'lyricsDirection' | 'lyricsWords' | 'lyricsWordEase' | 'lyricsWordEffects' | 'lyricsArea' | 'nowArea' | 'background' | 'lyricsBackground' | 'style'>> = {}): string {
  const url = new URL(base);
  if (mode === 'overlay') url.searchParams.set('mode', 'overlay');
  if (estimateWords) url.searchParams.set('words', 'estimate');
  // A program places and dresses it: it leaves out the look sleeved kept over a restart
  if (page.managed) url.searchParams.set('managed', '1');
  if (page.instance) url.searchParams.set('instance', page.instance);
  if (page.now) url.searchParams.set('now', page.now);
  if (page.nowPosition) url.searchParams.set('now-position', page.nowPosition);
  if (page.lyricsAlign) url.searchParams.set('lyrics-align', page.lyricsAlign);
  if (page.lyricsDirection) url.searchParams.set('lyrics-direction', page.lyricsDirection);
  if (page.lyricsWords) url.searchParams.set('lyrics-words', page.lyricsWords);
  if (page.lyricsWordEase) url.searchParams.set('lyrics-word-ease', page.lyricsWordEase);
  if (page.lyricsWordEffects) url.searchParams.set('lyrics-word-effects', page.lyricsWordEffects);
  if (page.lyricsArea) url.searchParams.set('lyrics-area', page.lyricsArea);
  if (page.nowArea) url.searchParams.set('now-area', page.nowArea);
  if (page.background) url.searchParams.set('background', page.background);
  if (page.lyricsBackground) url.searchParams.set('lyrics-background', page.lyricsBackground);
  if (page.style) url.searchParams.set('style', styleParam(page.style));
  return url.toString();
}

// The wallpaper colors backdrop sampled behind the window (its X id), or null until it has
export function overlayColors(state: BackdropState | null, window: number): OverlayColors | null {
  for (const monitor of state?.monitors ?? []) {
    const overlay = monitor.overlays?.find(entry => entry.window === window);
    if (overlay) return validColors(overlay.colors);
  }
  return null;
}

// Whether Chromium composites in software, from app.getGPUFeatureStatus(): anything but an enabled gpu_compositing
// ('disabled_software', 'unavailable_software', ...). Unknown (no status yet) is not software.
export function softwareDrawn(status: Partial<Record<string, string>> | null | undefined): boolean {
  const compositing = status?.gpu_compositing;
  return typeof compositing === 'string' && compositing !== '' && !compositing.startsWith('enabled');
}

// The stderr line for a change in how the shell draws, or null when nothing changed; backdrop matches the first
// (docs/specs/sleeve.md in backdrop). before: the last state reported, null at the start (where only software is told)
export function gpuReport(status: Partial<Record<string, string>> | null | undefined, before: boolean | null): { software: boolean; line: string | null } {
  const software = softwareDrawn(status);
  if (software === (before ?? false)) return { software, line: null };
  return {
    software,
    line: software ? `drawing without the GPU (gpu_compositing: ${status?.gpu_compositing})` : 'drawing with the GPU again'
  };
}

// How long the shell waits to reload a page whose process went away (crashed, killed, out of memory), by how many times in
// a row it has: 2 s, doubling to a minute, so a page that dies at once does not spin. A page that loads and keeps
// running for CRASH_RESET_MS starts the count over.
export const CRASH_RESET_MS = 5 * 60_000;
export function crashDelay(attempt: number): number {
  return Math.min(60_000, 2000 * 2 ** Math.max(0, attempt));
}

// How long a page may hang (Electron's unresponsive) before the shell ends its process, to reload it as a crash
export const HUNG_MS = 10_000;

// Where window mode keeps the place it was last in: the demo's and the gallery's windows, by their titles, apart from the real one's
export function placeFile(title: string | null): string {
  const slug = (title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return slug ? `window-${slug}.json` : 'window.json';
}
