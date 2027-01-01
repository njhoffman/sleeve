import { app, BrowserWindow, ipcMain, screen, type BrowserWindowConstructorOptions, type Rectangle } from 'electron';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  backdropFindsOverlays, backdropRunning, backdropStatePath, boundsOnScreen, chooseMonitor, CRASH_RESET_MS, crashDelay, HUNG_MS, chooseOverlay, formatGeometry, gpuReport, movedOverlay, overlayColors, overlayGeometry, parseMonitors,
  parseShellArgs, PARENT_CHECK_MS, readBackdropState, rendererUrl, stdinEndsWithProgram, waitForBackdrop, withToken, wrapperGone, type BackdropMonitor, type BackdropState, type Geometry, type ShellOptions, placeFile
} from '../src/shell/layout.ts';
import { compositorRunning, lowerWindow, markOverlay, sizeWindow, stackSelf } from './x11.ts';
import { validColors } from '../src/renderer/contrast.ts';
import { askToken } from '../src/shell/pageToken.ts';

// sleeve's window: the renderer sleeved serves, either as an overlay on the desktop (transparent, click-through,
// unmanaged; stacked by backdrop just above the wallpaper, or by sleeve itself when backdrop does not run) or as a
// borderless window that remembers where it was.
// Everything else (lyrics, keys, picks) is the page's, over its WebSocket to sleeved. The one channel from the shell
// to its page is one way and carries only the wallpaper colors behind the overlay (preload.cjs), which backdrop
// gives the window's owner and nobody else knows.

const log = (text: string) => process.stderr.write(`sleeve shell: ${text}\n`);
// WM_CLASS "sleeve" (productName in package.json), for window manager rules (i3: for_window [class="sleeve"]
// floating enable). Chromium's profile stays in sleeve-shell, out of the way of sleeve's own ~/.config/sleeve.
app.setPath('userData', path.join(app.getPath('appData'), 'sleeve-shell'));
const RETRY_MS = 2000;

const webPreferences: BrowserWindowConstructorOptions['webPreferences'] = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  // Lyrics must keep time while the overlay is never focused
  backgroundThrottling: false
};

// Loads the renderer, again every two seconds while sleeved is not up yet; keeps the page on sleeved's origin. Each load
// asks sleeved's socket for the token the page's WebSocket gives it; while sleeved cannot say (not up yet), it asks again
// every two seconds and loads the page again once it can.
function load(window: BrowserWindow, page: string, socket: string): void {
  const origin = new URL(page).origin;
  let asking: ReturnType<typeof setTimeout> | null = null;
  let loaded: string | null = null;
  const open = async (): Promise<void> => {
    if (asking) clearTimeout(asking);
    asking = null;
    const { known, token } = await askToken(socket);
    if (window.isDestroyed()) return;
    if (!known) asking = setTimeout(() => void check(), RETRY_MS);
    loaded = withToken(page, token);
    void window.loadURL(loaded);
  };
  const check = async (): Promise<void> => {
    asking = null;
    const { known, token } = await askToken(socket);
    if (window.isDestroyed()) return;
    if (!known) {
      asking = setTimeout(() => void check(), RETRY_MS);
      return;
    }
    if (withToken(page, token) !== loaded) {
      log('sleeved is up: loading the page with its token');
      void open();
    }
  };
  let reported = false;
  window.webContents.on('did-fail-load', (_event, code, description, _failed, mainFrame) => {
    if (!mainFrame || code === -3) return;
    if (!reported) log(`cannot load ${page} (${description}); retrying until sleeved answers`);
    reported = true;
    setTimeout(() => { if (!window.isDestroyed()) void open(); }, RETRY_MS);
  });
  window.webContents.on('did-finish-load', () => {
    if (reported) log('renderer loaded');
    reported = false;
  });
  // A page whose process goes away (a crash, the kernel's OOM killer, a GPU process taking it down) leaves the window
  // blank while the shell lives on, unseen by systemd or backdrop: reload it, waiting longer each time in a row
  let crashes = 0;
  let steady: ReturnType<typeof setTimeout> | null = null;
  window.webContents.on('render-process-gone', (_event, details) => {
    if (window.isDestroyed()) return;
    const wait = crashDelay(crashes++);
    log(`renderer gone (${details.reason}, exit ${details.exitCode}); reloading in ${wait / 1000} s`);
    if (steady) clearTimeout(steady);
    setTimeout(() => {
      if (window.isDestroyed()) return;
      void open();
      steady = setTimeout(() => { crashes = 0; }, CRASH_RESET_MS);
    }, wait);
  });
  // A page that hangs is ended after HUNG_MS, and reloaded as above
  let hung: ReturnType<typeof setTimeout> | null = null;
  window.webContents.on('unresponsive', () => {
    log(`renderer not responding; ending it in ${HUNG_MS / 1000} s unless it recovers`);
    hung ??= setTimeout(() => {
      hung = null;
      if (!window.isDestroyed()) window.webContents.forcefullyCrashRenderer();
    }, HUNG_MS);
  });
  window.webContents.on('responsive', () => {
    if (hung) clearTimeout(hung);
    hung = null;
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin !== origin) event.preventDefault();
  });
  void open();
}

// The X window id behind a BrowserWindow (an XID, little-endian, in the first bytes of the handle)
function windowId(window: BrowserWindow): number {
  return window.getNativeWindowHandle().readUInt32LE(0);
}

function restack(): void {
  execFile('backdrop', ['restack'], (error, _stdout, stderr) => {
    if (error) log(`backdrop restack failed: ${stderr.trim() || error.message}`);
  });
}

// Follows backdrop's state.json: restacks when its daemon changes (a restart puts a new wallpaper at the bottom),
// and hands each new reading of the state to onState
function followBackdrop(statePath: string, pid: number, onState: (state: BackdropState) => void): FSWatcher | null {
  let current = pid;
  try {
    return watch(path.dirname(statePath), (_event, name) => {
      if (name !== path.basename(statePath)) return;
      const state = readBackdropState(statePath);
      if (!state || !backdropRunning(state)) return;
      onState(state);
      if (state.pid === current) return;
      current = state.pid;
      // A backdrop that finds marked overlays itself does so as it starts
      if (backdropFindsOverlays(state)) return;
      log(`backdrop restarted (pid ${current}); restacking`);
      setTimeout(restack, 500);
    });
  } catch (error) {
    log(`cannot watch ${statePath}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

// Passes the wallpaper colors behind the overlay to its page (preload.cjs) whenever backdrop samples new ones, and
// when the page (re)loads and asks
function forwardColors(window: BrowserWindow, id: number, initial: BackdropState): (state: BackdropState) => void {
  let colors = overlayColors(initial, id);
  if (colors) log(`wallpaper behind the overlay: ${colors.background}, ${colors.main.length} main colors`);
  const send = () => { if (colors && !window.isDestroyed()) window.webContents.send('sleeve:colors', colors); };
  const wanted = (event: Electron.IpcMainEvent) => { if (event.sender === window.webContents) send(); };
  ipcMain.on('sleeve:colors-wanted', wanted);
  window.on('closed', () => ipcMain.off('sleeve:colors-wanted', wanted));
  return state => {
    const next = overlayColors(state, id);
    if (!next || JSON.stringify(next) === JSON.stringify(colors)) return;
    colors = next;
    log(`wallpaper behind the overlay: ${next.background}, ${next.main.length} main colors`);
    send();
  };
}

// The monitors xrandr lists (as backdrop names them), else Electron's displays
function monitors(): Promise<BackdropMonitor[]> {
  return new Promise(resolve => {
    execFile('xrandr', ['--listactivemonitors'], (error, stdout) => {
      const listed = error ? [] : parseMonitors(stdout);
      if (listed.length) return resolve(listed);
      const primary = screen.getPrimaryDisplay().id;
      resolve(screen.getAllDisplays().map(display => ({ name: display.label || String(display.id), ...display.bounds, primary: display.id === primary })));
    });
  });
}

// The transparent, click-through window both overlays use, unmanaged (and marked for backdrop when it stacks it)
async function overlayWindow(bounds: Geometry, mark: ShellOptions['position'] | null): Promise<BrowserWindow> {
  const window = new BrowserWindow({
    ...bounds,
    show: false,
    title: 'sleeve overlay',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: { ...webPreferences, preload: path.join(import.meta.dirname, 'preload.cjs') }
  });
  window.setIgnoreMouseEvents(true);
  await markOverlay(windowId(window), mark);
  await sizeWindow(windowId(window), bounds.width, bounds.height);
  return window;
}

// Moves the overlay as the monitors or the visualizer change, unless --geometry places it. Returned to be called with
// the monitors as they are now; a display added, removed or changed asks list for them, once the change settles
const SCREEN_SETTLE_MS = 1000;
function keepPlaced(window: BrowserWindow, options: ShellOptions, bounds: Geometry, list: () => Promise<BackdropMonitor[]>): (now: BackdropMonitor[]) => void {
  if (options.geometry) return () => {};
  let shown = bounds;
  const place = (now: BackdropMonitor[]) => {
    const next = window.isDestroyed() ? null : movedOverlay(now, options.monitor, shown);
    if (!next) return;
    shown = next;
    window.setBounds(next);
    sizeWindow(windowId(window), next.width, next.height).catch(error => log(`cannot size the overlay: ${error instanceof Error ? error.message : String(error)}`));
    log(`overlay moved to ${formatGeometry(next)}`);
  };
  let timer: NodeJS.Timeout | null = null;
  const changed = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void list().then(place), SCREEN_SETTLE_MS);
  };
  screen.on('display-added', changed);
  screen.on('display-removed', changed);
  screen.on('display-metrics-changed', changed);
  window.on('closed', () => {
    if (timer) clearTimeout(timer);
    screen.off('display-added', changed);
    screen.off('display-removed', changed);
    screen.off('display-metrics-changed', changed);
  });
  return place;
}

async function openOverlay(options: ShellOptions): Promise<BrowserWindow> {
  const statePath = backdropStatePath();
  let state = readBackdropState(statePath);
  if (!backdropRunning(state) && options.stack !== 'self' && options.waitBackdropS > 0) {
    log(`waiting up to ${options.waitBackdropS} s for backdrop`);
    state = await waitForBackdrop(() => readBackdropState(statePath), options.waitBackdropS * 1000) ?? state;
  }
  const backdrop = backdropRunning(state);
  const compositor = backdrop && options.stack !== 'self' ? true : await compositorRunning().catch(error => {
    log(`cannot tell whether a compositor runs: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  });
  const choice = chooseOverlay(options.stack, { backdrop, compositor });
  if (choice.kind === 'window') {
    log(choice.reason);
    return openWindow(options);
  }
  const monitor = chooseMonitor(choice.kind === 'backdrop' ? state!.monitors : await monitors(), options.monitor);
  const bounds = options.geometry ?? (monitor ? overlayGeometry(monitor) : null);
  if (!bounds) throw new Error('no monitors found; give --geometry');
  const where = `${formatGeometry(bounds)} on ${monitor?.name ?? 'the screen'}`;
  if (choice.kind === 'self') return openSelfOverlay(options, bounds, where);

  const window = await overlayWindow(bounds, options.position);
  const id = windowId(window);
  const onColors = forwardColors(window, id, state!);
  const place = keepPlaced(window, options, bounds, async () => readBackdropState(statePath)?.monitors ?? []);
  load(window, rendererUrl(options.url, 'overlay', options.estimateWords, options), options.socket);
  // backdrop 3.33.0 and later find the marked window as it maps; an older one is asked
  if (!backdropFindsOverlays(state)) {
    window.once('show', () => {
      restack();
      // The compositor and Chromium may map in stages; once more after they settle
      setTimeout(restack, 1000);
    });
  }
  window.showInactive();
  log(`overlay ${where}, ${options.position} the visualizer`);
  const watcher = followBackdrop(statePath!, state!.pid, next => {
    onColors(next);
    place(next.monitors);
  });
  window.on('closed', () => watcher?.close());
  return window;
}

// The overlay without backdrop: sleeve stacks it (shell/x11.ts), and the page has no wallpaper colors, so it
// keeps its shadowed text
async function openSelfOverlay(options: ShellOptions, bounds: Geometry, where: string): Promise<BrowserWindow> {
  const window = await overlayWindow(bounds, null);
  keepPlaced(window, options, bounds, monitors);
  load(window, rendererUrl(options.url, 'overlay', options.estimateWords, options), options.socket);
  window.once('show', () => {
    stackSelf(windowId(window), options.position, log).then(stacking => {
      setTimeout(() => stacking.restack(), 1000);
      window.on('closed', () => void stacking.close());
    }, error => log(`cannot stack the overlay: ${error instanceof Error ? error.message : String(error)}`));
  });
  window.showInactive();
  log(`overlay ${where}, stacked by sleeve ${options.position === 'above' ? 'over every window' : 'above the desktop'} (backdrop not used)`);
  return window;
}

// The overlay for a program that places it (--managed): it finds the window by --title, stacks it, and sends the
// wallpaper colors behind it down stdin, as one JSON object a line ({ background, main }). Nothing here touches stacking.
async function openManaged(options: ShellOptions): Promise<BrowserWindow> {
  const window = await overlayWindow(options.geometry!, null);
  if (options.title) {
    window.setTitle(options.title);
    window.on('page-title-updated', event => event.preventDefault());
  }
  let colors: unknown = null;
  const send = () => { if (colors && !window.isDestroyed()) window.webContents.send('sleeve:colors', colors); };
  const wanted = () => send();
  ipcMain.on('sleeve:colors-wanted', wanted);
  window.on('closed', () => ipcMain.off('sleeve:colors-wanted', wanted));
  const stdin = createInterface({ input: process.stdin });
  // The program that started it gone (SIGKILLed, crashed) takes the window with it, as nothing else would
  if (stdinEndsWithProgram()) {
    stdin.on('close', () => {
      log('stdin ended: the program that started this window is gone');
      app.quit();
    });
  }
  stdin.on('line', line => {
    try {
      const next = validColors(JSON.parse(line));
      if (!next) throw new Error('no background and main colors');
      colors = next;
      send();
    } catch (error) {
      log(`colors on stdin: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  load(window, rendererUrl(options.url, 'overlay', options.estimateWords, options), options.socket);
  if (options.mapBelow) {
    // Before it maps, and again as it does, since Chromium may raise it then; after that it is the other program's to stack
    await lowerWindow(windowId(window));
    window.once('show', () => { lowerWindow(windowId(window)).catch(error => log(`cannot lower the window: ${error instanceof Error ? error.message : String(error)}`)); });
  }
  window.showInactive();
  log(`managed overlay at ${formatGeometry(options.geometry!)}${options.title ? `, titled ${options.title}` : ''}`);
  return window;
}

// Window mode: where it was last, as the window manager allows (i3 tiles it unless told to float it)
function boundsFile(title: string | null): string {
  const base = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return path.join(base, 'sleeve', placeFile(title));
}

function savedBounds(title: string | null): Rectangle | null {
  try {
    const bounds = JSON.parse(readFileSync(boundsFile(title), 'utf8')) as Rectangle;
    return [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ? bounds : null;
  } catch {
    return null;
  }
}

function openWindow(options: ShellOptions): BrowserWindow {
  const saved = savedBounds(options.title);
  const window = new BrowserWindow({
    ...(saved ? boundsOnScreen(saved, screen.getAllDisplays().map(display => display.bounds)) : { width: 960, height: 720 }),
    title: options.title ?? 'sleeve',
    // Borderless: the window manager moves and sizes it
    frame: false,
    backgroundColor: '#0f1218',
    autoHideMenuBar: true,
    webPreferences
  });
  if (options.title) window.on('page-title-updated', event => event.preventDefault());
  let timer: NodeJS.Timeout | null = null;
  const write = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (window.isDestroyed()) return;
    try {
      mkdirSync(path.dirname(boundsFile(options.title)), { recursive: true });
      writeFileSync(boundsFile(options.title), JSON.stringify(window.getBounds()));
    } catch (error) {
      log(`cannot save the window's place: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const save = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(write, 500);
  };
  // move and resize: moved and resized come on macOS and Windows only
  window.on('move', save);
  window.on('resize', save);
  window.on('close', () => { if (timer) write(); });
  load(window, rendererUrl(options.url, 'window', options.estimateWords, options), options.socket);
  return window;
}

// Says on stderr when Chromium draws in software, and when that changes (a GPU process that crashed falls back to it);
// backdrop matches the line and keeps its covers still
let software: boolean | null = null;
function reportGpu(): void {
  const report = gpuReport(app.getGPUFeatureStatus() as unknown as Record<string, string>, software);
  software = report.software;
  if (report.line) log(report.line);
}
app.on('gpu-info-update', () => { if (app.isReady()) reportGpu(); });

app.whenReady().then(async () => {
  reportGpu();
  // `sleeve shell` killed outright: the window goes with it
  setInterval(() => {
    if (!wrapperGone(process.env)) return;
    log('sleeve shell, which started this window, is gone');
    app.quit();
  }, PARENT_CHECK_MS).unref();
  let options: ShellOptions;
  try {
    options = parseShellArgs(process.argv.slice(2));
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    app.exit(2);
    return;
  }
  try {
    await (options.managed ? openManaged(options) : options.mode === 'overlay' ? openOverlay(options) : openWindow(options));
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    app.exit(1);
  }
}, () => app.exit(1));

app.on('window-all-closed', () => app.quit());
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => app.quit());
