import { expect } from 'chai';
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  backdropFindsOverlays, backdropRunning, backdropStatePath, chooseMonitor, crashDelay, chooseOverlay, parseMonitors, waitForBackdrop, DEFAULT_URL, formatGeometry, overlayColors, overlayGeometry, parseGeometry, parseShellArgs,
  readBackdropState, rendererUrl, gpuReport, softwareDrawn, stdinEndsWithProgram, wrapperGone, type BackdropMonitor, boundsOnScreen, movedOverlay, placeFile } from '../../src/shell/layout.ts';

const dp3: BackdropMonitor = { name: 'DP-3', x: 0, y: 0, width: 1920, height: 1080, primary: true, visualizer: { geometry: '1920x270+0+810', running: true } };
const hdmi: BackdropMonitor = { name: 'HDMI-1', x: 1920, y: 0, width: 2560, height: 1440 };

describe('the shell\'s managed mode', () => {
  it('opens at a saved place only while enough of it shows on a display', () => {
    const displays = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 1920, y: 0, width: 1280, height: 720 }];
    const at = (x: number, y: number) => ({ x, y, width: 960, height: 720 });
    for (const shown of [at(100, 100), at(2000, 50), at(-800, 0), at(1800, 900)]) expect(boundsOnScreen(shown, displays)).to.deep.equal(shown);
    for (const gone of [at(4000, 0), at(-950, 0), at(0, 1070)]) expect(boundsOnScreen(gone, displays)).to.deep.equal({ width: 960, height: 720 });
  });

  it('moves the overlay when its monitor or visualizer changes, and leaves it when its monitor is gone', () => {
    const one = { name: 'A', x: 0, y: 0, width: 1920, height: 1080, primary: true };
    const shown = overlayGeometry(one);
    expect(movedOverlay([one], null, shown)).to.equal(null);
    expect(movedOverlay([{ ...one, visualizer: { geometry: '1920x300+0+780' } }], null, shown)).to.deep.equal({ x: 0, y: 162, width: 1920, height: 606 });
    expect(movedOverlay([{ ...one, width: 1280, height: 720 }], 'A', shown)).to.deep.equal({ x: 0, y: 108, width: 1280, height: 504 });
    expect(movedOverlay([{ ...one, name: 'B', x: 50 }], 'A', shown)).to.equal(null);
    expect(movedOverlay([], null, shown)).to.equal(null);
  });

  it('needs a geometry, and is not a window', () => {
    expect(() => parseShellArgs(['--managed'])).to.throw('--managed needs --geometry');
    expect(() => parseShellArgs(['--managed', '--geometry', '800x600+0+0', '--window'])).to.throw('not a --window');
  });

  it('takes what a program gives it', () => {
    const options = parseShellArgs(['--managed', '--geometry', '800x600+10+20', '--title', 'backdrop-visualizer-DP-3-lyrics', '--instance', 'DP-3-lyrics', '--now', 'full', '--now-position', 'bottom-left', '--lyrics-align', 'center']);
    expect(options).to.deep.include({ managed: true, mode: 'overlay', title: 'backdrop-visualizer-DP-3-lyrics', instance: 'DP-3-lyrics', now: 'full', nowPosition: 'bottom-left', lyricsAlign: 'center' });
    expect(options.geometry).to.deep.equal({ x: 10, y: 20, width: 800, height: 600 });
    expect(parseShellArgs([])).to.deep.include({ managed: false, title: null, instance: null, now: null });
  });

  it('maps below only when managed', () => {
    expect(parseShellArgs(['--managed', '--geometry', '800x600+0+0', '--map-below']).mapBelow).to.equal(true);
    expect(parseShellArgs(['--managed', '--geometry', '800x600+0+0']).mapBelow).to.equal(false);
    expect(() => parseShellArgs(['--map-below'])).to.throw('--map-below is for --managed');
  });

  it('refuses a preset or place it does not know', () => {
    expect(() => parseShellArgs(['--lyrics-area', 'rubbish'])).to.throw('Invalid --lyrics-area: rubbish');
    expect(() => parseShellArgs(['--background', 'clear'])).to.throw('Invalid --background: clear');
    expect(parseShellArgs(['--background', 'cover@0.6']).background).to.equal('cover@0.6');
    expect(parseShellArgs(['--lyrics-background', 'cover@0.5']).lyricsBackground).to.equal('cover@0.5');
    expect(parseShellArgs([]).lyricsBackground).to.equal(null);
    expect(() => parseShellArgs(['--lyrics-background', 'auto'])).to.throw('Invalid --lyrics-background: auto');
    // A known option given no value, or the next option as one (0.57.2); --style's values start with -- themselves
    expect(() => parseShellArgs(['--geometry', '640x360+0+0', '--style'])).to.throw('--style needs a value');
    expect(() => parseShellArgs(['--lyrics-background'])).to.throw('--lyrics-background needs a value');
    expect(() => parseShellArgs(['--title', '--managed'])).to.throw('--title needs a value, not --managed');
    expect(parseShellArgs(['--style', '--art-size=512']).style).to.deep.equal({ '--art-size': '512' });
    expect(parseShellArgs(['--no-sandbox', '--title', 'sleeve']).title).to.equal('sleeve');
    expect(() => parseShellArgs(['--now-area', '0x10+0+0'])).to.throw('Invalid --now-area: 0x10+0+0');
    expect(parseShellArgs(['--lyrics-area', '33%x100%+0+0'])).to.deep.include({ lyricsArea: '33%x100%+0+0', nowArea: null });
    expect(parseShellArgs(['--lyrics-area', 'none'])).to.deep.include({ lyricsArea: 'none' });
    expect(() => parseShellArgs(['--now-area', 'none'])).to.throw('Invalid --now-area: none');
    expect(() => parseShellArgs(['--now', 'huge'])).to.throw('Invalid --now: huge');
    expect(() => parseShellArgs(['--now-position', 'middle'])).to.throw('Invalid --now-position: middle');
    expect(() => parseShellArgs(['--lyrics-align', 'up'])).to.throw('Invalid --lyrics-align: up');
    expect(() => parseShellArgs(['--lyrics-direction', 'diagonal'])).to.throw('Invalid --lyrics-direction: diagonal');
    expect(parseShellArgs(['--lyrics-direction', 'horizontal'])).to.deep.include({ lyricsDirection: 'horizontal' });
    expect(() => parseShellArgs(['--style', '--now-preset=full'])).to.throw('Invalid --style: --now-preset');
    expect(() => parseShellArgs(['--style', '--art-size'])).to.throw('Invalid --style: --art-size is not NAME=VALUE');
    expect(parseShellArgs([]).style).to.equal(null);
    expect(parseShellArgs(['--style', '--art-size=512', '--style', '--art-animation=sleeve-art-swirl']).style).to.deep.equal({ '--art-size': '512', '--art-animation': 'sleeve-art-swirl' });
  });

  it('hands the page its instance and look in the URL', () => {
    const url = new URL(rendererUrl('http://127.0.0.1:6620/', 'overlay', false, { instance: 'DP-3 lyrics', now: 'full', nowPosition: 'top-right', lyricsAlign: 'right', lyricsDirection: 'horizontal', lyricsWords: 'pop', lyricsWordEase: 'ease-out', lyricsArea: '33%x100%+0+0' }));
    expect(Object.fromEntries(url.searchParams)).to.deep.equal({ mode: 'overlay', instance: 'DP-3 lyrics', now: 'full', 'now-position': 'top-right', 'lyrics-align': 'right', 'lyrics-direction': 'horizontal', 'lyrics-words': 'pop', 'lyrics-word-ease': 'ease-out', 'lyrics-area': '33%x100%+0+0' });
    expect(parseShellArgs(['--lyrics-word-ease', 'steps']).lyricsWordEase).to.equal('steps');
    expect(parseShellArgs(['--lyrics-word-effects', 'pulse,trail']).lyricsWordEffects).to.equal('pulse,trail');
    expect(() => parseShellArgs(['--lyrics-word-effects', 'pulse glitter'])).to.throw('Invalid --lyrics-word-effects: pulse glitter (none, or some of pulse, ripple, wave, swell, spotlight, bounce, rise, trail, flicker, jitter, type, focus)');
    expect(new URL(rendererUrl('http://127.0.0.1:6620/', 'overlay', false, { lyricsWordEffects: 'pulse trail' })).searchParams.get('lyrics-word-effects')).to.equal('pulse trail');
    expect(() => parseShellArgs(['--lyrics-word-ease', 'bounce'])).to.throw('Invalid --lyrics-word-ease: bounce (linear, ease-out, ease-in-out, steps)');
    const styled = new URL(rendererUrl('http://127.0.0.1:6620/', 'window', false, { style: { '--art-size': '512', '--art-blur': '0' } }));
    expect(styled.searchParams.get('style')).to.equal('--art-size:512;--art-blur:0');
    expect(new URL(rendererUrl('http://127.0.0.1:6620/', 'overlay', false, { lyricsBackground: 'cover@0.5' })).searchParams.get('lyrics-background')).to.equal('cover@0.5');
  });
});

describe('the shell\'s managed mode, its stdin', () => {
  const kind = (fifo: boolean, socket: boolean) => () => ({ isFIFO: () => fifo, isSocket: () => socket });
  it('ends with the program that started it only when stdin is a pipe or a socket', () => {
    expect(stdinEndsWithProgram(0, kind(true, false))).to.equal(true);
    expect(stdinEndsWithProgram(0, kind(false, true))).to.equal(true);
    expect(stdinEndsWithProgram(0, kind(false, false))).to.equal(false);
    expect(stdinEndsWithProgram(0, () => { throw new Error('EBADF'); })).to.equal(false);
  });

  it('goes when sleeve shell, its wrapper, is gone, whatever process stands between them', async () => {
    // Running: this process, the parent of the one that runs the test, and a child
    expect(wrapperGone({ SLEEVE_SHELL_WRAPPER: String(process.pid) })).to.equal(false);
    expect(wrapperGone({ SLEEVE_SHELL_WRAPPER: String(process.ppid) })).to.equal(false);
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)']);
    const pid = child.pid!;
    expect(wrapperGone({ SLEEVE_SHELL_WRAPPER: String(pid) })).to.equal(false);
    child.kill('SIGKILL');
    await new Promise(resolve => child.once('exit', resolve));
    expect(wrapperGone({ SLEEVE_SHELL_WRAPPER: String(pid) })).to.equal(true);
    // Started some other way: nothing to watch
    expect(wrapperGone({}, () => false)).to.equal(false);
    expect(wrapperGone({ SLEEVE_SHELL_WRAPPER: 'x' }, () => false)).to.equal(false);
  });

  it('tells a real /dev/null from a real pipe', async () => {
    const nothing = openSync('/dev/null', 'r');
    try {
      expect(stdinEndsWithProgram(nothing)).to.equal(false);
    } finally {
      closeSync(nothing);
    }
    // A child's stdin as spawn pipes it, and as backdrop's 'ignore' gives it
    const script = `const { stdinEndsWithProgram } = await import(${JSON.stringify(new URL('../../src/shell/layout.ts', import.meta.url).href)}); console.log(stdinEndsWithProgram());`;
    const run = (stdin: 'pipe' | 'ignore') => spawnSync(process.execPath, ['--input-type=module', '-e', script], { stdio: [stdin, 'pipe', 'pipe'], encoding: 'utf8' }).stdout.trim();
    expect(run('pipe')).to.equal('true');
    expect(run('ignore')).to.equal('false');
  });
});

describe('where a window\'s place is kept', () => {
  it('has one for each title', () => {
    expect([null, '', 'sleeve demo', 'sleeve presets', '../../x'].map(placeFile)).to.deep.equal(['window.json', 'window.json', 'window-sleeve-demo.json', 'window-sleeve-presets.json', 'window-x.json']);
  });
});

describe('shell layout', () => {
  it('parses and formats X geometries', () => {
    expect(parseGeometry('1920x636+0+162')).to.deep.equal({ x: 0, y: 162, width: 1920, height: 636 });
    expect(parseGeometry('800x600-10-20')).to.deep.equal({ x: -10, y: -20, width: 800, height: 600 });
    for (const bad of ['1920x636', '0x10+0+0', 'axb+1+2', '']) expect(parseGeometry(bad), bad).to.equal(null);
    expect(formatGeometry({ x: -10, y: 162, width: 800, height: 600 })).to.equal('800x600-10+162');
  });

  it('takes its own options and lets Chromium\'s through', () => {
    expect(parseShellArgs([])).to.deep.include({ mode: 'overlay', url: DEFAULT_URL, geometry: null, monitor: null, position: 'below', stack: 'auto', waitBackdropS: 0, estimateWords: false });
    expect(parseShellArgs([]).socket).to.equal(path.join(process.env.XDG_RUNTIME_DIR!, 'sleeve', 'sleeved.sock'));
    expect(parseShellArgs(['--socket', '/run/x/peer.sock']).socket).to.equal('/run/x/peer.sock');
    expect(parseShellArgs(['--no-sandbox', '--window', '--url', 'http://127.0.0.1:7000/'])).to.deep.include({ mode: 'window', url: 'http://127.0.0.1:7000/' });
    expect(parseShellArgs(['--estimate-words']).estimateWords).to.equal(true);
    expect(parseShellArgs(['--mode=overlay', '--geometry', '800x400+10+20', '--monitor', 'HDMI-1', '--position', 'above']))
      .to.deep.include({ geometry: { x: 10, y: 20, width: 800, height: 400 }, monitor: 'HDMI-1', position: 'above' });
    expect(() => parseShellArgs(['--mode', 'fullscreen'])).to.throw('Invalid --mode: fullscreen (overlay or window)');
    expect(() => parseShellArgs(['--position', 'middle'])).to.throw('Invalid --position: middle (below or above)');
    expect(parseShellArgs(['--stack', 'self']).stack).to.equal('self');
    expect(parseShellArgs(['--wait-backdrop', '20']).waitBackdropS).to.equal(20);
    expect(() => parseShellArgs(['--wait-backdrop', 'soon'])).to.throw('Invalid --wait-backdrop: soon (seconds)');
    expect(() => parseShellArgs(['--stack', 'i3'])).to.throw('Invalid --stack: i3 (auto, backdrop or self)');
    expect(() => parseShellArgs(['--geometry', 'big'])).to.throw('Invalid --geometry: big (WIDTHxHEIGHT+X+Y)');
    expect(() => parseShellArgs(['--url', 'nope'])).to.throw('Invalid --url: nope');
  });

  it('puts the overlay between 15% of the monitor and its visualizer, or 85% without one', () => {
    expect(overlayGeometry(dp3)).to.deep.equal({ x: 0, y: 162, width: 1920, height: 636 });
    expect(overlayGeometry(hdmi)).to.deep.equal({ x: 1920, y: 216, width: 2560, height: 1008 });
    // A visualizer at the top of the monitor (above the band) is not in the way
    expect(overlayGeometry({ ...dp3, visualizer: { geometry: '1920x100+0+0' } })).to.deep.equal({ x: 0, y: 162, width: 1920, height: 756 });
  });

  it('chooses the named monitor, else the primary one, else the first', () => {
    expect(chooseMonitor([hdmi, dp3], null)).to.equal(dp3);
    expect(chooseMonitor([hdmi], null)).to.equal(hdmi);
    expect(chooseMonitor([], null)).to.equal(null);
    expect(chooseMonitor([hdmi, dp3], 'HDMI-1')).to.equal(hdmi);
    expect(() => chooseMonitor([dp3], 'DP-1')).to.throw('No monitor DP-1 (DP-3)');
  });

  it('lets backdrop stack the overlay when it runs, else stacks it itself if a compositor runs, else opens a window', () => {
    const both = { backdrop: true, compositor: true };
    const neither = { backdrop: false, compositor: false };
    expect(chooseOverlay('auto', both)).to.deep.equal({ kind: 'backdrop' });
    expect(chooseOverlay('auto', { backdrop: false, compositor: true })).to.deep.equal({ kind: 'self' });
    expect(chooseOverlay('auto', neither)).to.deep.include({ kind: 'window' });
    expect((chooseOverlay('auto', neither) as { reason: string }).reason).to.match(/^backdrop is not running and no compositor runs/);
    // Forced: sleeve stacks it even when backdrop runs; backdrop only when it runs
    expect(chooseOverlay('self', both)).to.deep.equal({ kind: 'self' });
    expect((chooseOverlay('self', { backdrop: true, compositor: false }) as { reason: string }).reason).to.match(/^no compositor runs/);
    expect(chooseOverlay('backdrop', both)).to.deep.equal({ kind: 'backdrop' });
    expect(() => chooseOverlay('backdrop', neither)).to.throw('--stack backdrop, but backdrop is not running');
  });

  it('waits for backdrop to come up, as long as it is given', async () => {
    let clock = 0;
    const slept: number[] = [];
    const clocks = { intervalMs: 500, now: () => clock, sleep: async (ms: number) => { slept.push(ms); clock += ms; }, isAlive: () => true };
    const up = { pid: 42, monitors: [dp3] };
    // Up at the third look
    let looks = 0;
    expect(await waitForBackdrop(() => (++looks >= 3 ? up : null), 5000, clocks)).to.equal(up);
    expect(slept).to.deep.equal([500, 500]);
    // Never up: gives up at the timeout, its last wait cut short
    slept.length = 0;
    clock = 0;
    expect(await waitForBackdrop(() => null, 1200, clocks)).to.equal(null);
    expect(slept).to.deep.equal([500, 500, 200]);
  });

  it('reads the monitors xrandr lists, the primary one marked', () => {
    const text = 'Monitors: 2\n 0: +*DP-3 1920/522x1080/294+0+0  DP-3\n 1: +HDMI-1 2560/597x1440/336+1920-120  HDMI-1\n';
    expect(parseMonitors(text)).to.deep.equal([
      { name: 'DP-3', x: 0, y: 0, width: 1920, height: 1080, primary: true },
      { name: 'HDMI-1', x: 1920, y: -120, width: 2560, height: 1440 }
    ]);
    expect(parseMonitors('')).to.deep.equal([]);
  });

  it('reads backdrop\'s state and tells whether its daemon runs', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-backdrop-'));
    try {
      const file = path.join(dir, 'state.json');
      expect(readBackdropState(file)).to.equal(null);
      await writeFile(file, '{ broken');
      expect(readBackdropState(file)).to.equal(null);
      await writeFile(file, JSON.stringify({ pid: 4242, monitors: [dp3], version: '2.41.0' }));
      const state = readBackdropState(file);
      expect(state).to.deep.include({ pid: 4242, monitors: [dp3] });
      expect(backdropRunning(state, pid => pid === 4242)).to.equal(true);
      expect(backdropRunning(state, () => false)).to.equal(false);
      expect(backdropRunning(null)).to.equal(false);
      expect(backdropRunning({ pid: process.pid, monitors: [] })).to.equal(true);
      // 2.41.0 needs to be asked to stack the overlay; 3.33.0 and later find it themselves
      expect(backdropFindsOverlays(state)).to.equal(false);
      for (const [version, finds] of [['3.33.0', true], ['3.32.9', false], ['3.100.0', true], ['4.0.0', true], ['10.1.2-beta', true], [undefined, false], ['soon', false]] as const) {
        expect(backdropFindsOverlays({ pid: 1, monitors: [], ...(version ? { version } : {}) }), String(version)).to.equal(finds);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    expect(backdropStatePath({ XDG_RUNTIME_DIR: '/run/user/1000' })).to.equal('/run/user/1000/backdrop/state.json');
    expect(backdropStatePath({})).to.equal(null);
  });

  it('finds the colors backdrop sampled behind a window', () => {
    const colors = { background: '#3e323a', main: [{ color: '#1e151b', share: 0.5 }] };
    const state = { pid: 1, monitors: [hdmi, { ...dp3, overlays: [{ window: 7, colors: null }, { window: 9, colors }] }] };
    expect(overlayColors(state, 9)).to.deep.equal(colors);
    expect(overlayColors(state, 7)).to.equal(null);
    expect(overlayColors(state, 8)).to.equal(null);
    expect(overlayColors(null, 9)).to.equal(null);
  });

  it('asks the renderer for overlay mode in the URL', () => {
    expect(rendererUrl('http://127.0.0.1:6620/', 'overlay')).to.equal('http://127.0.0.1:6620/?mode=overlay');
    expect(rendererUrl('http://127.0.0.1:6620/', 'overlay', false, { managed: true })).to.equal('http://127.0.0.1:6620/?mode=overlay&managed=1');
    expect(rendererUrl('http://127.0.0.1:6620/', 'window')).to.equal('http://127.0.0.1:6620/');
    expect(rendererUrl('http://127.0.0.1:6620/', 'overlay', true)).to.equal('http://127.0.0.1:6620/?mode=overlay&words=estimate');
  });
});

describe('the shell\'s report of drawing without the GPU', () => {
  it('counts anything but an enabled gpu_compositing as software, and no status as unknown', () => {
    expect(softwareDrawn({ gpu_compositing: 'enabled' })).to.equal(false);
    expect(softwareDrawn({ gpu_compositing: 'enabled_on' })).to.equal(false);
    expect(softwareDrawn({ gpu_compositing: 'disabled_software' })).to.equal(true);
    expect(softwareDrawn({ gpu_compositing: 'unavailable_software' })).to.equal(true);
    expect(softwareDrawn({})).to.equal(false);
    expect(softwareDrawn(null)).to.equal(false);
  });

  it('says so at the start only in software, and again only when it changes', () => {
    expect(gpuReport({ gpu_compositing: 'enabled' }, null)).to.deep.equal({ software: false, line: null });
    const start = gpuReport({ gpu_compositing: 'disabled_software' }, null);
    expect(start).to.deep.equal({ software: true, line: 'drawing without the GPU (gpu_compositing: disabled_software)' });
    expect(gpuReport({ gpu_compositing: 'disabled_software' }, true).line).to.equal(null);
    expect(gpuReport({ gpu_compositing: 'enabled' }, true)).to.deep.equal({ software: false, line: 'drawing with the GPU again' });
    expect(gpuReport({ gpu_compositing: 'unavailable_software' }, false).line).to.match(/^drawing without the GPU/);
  });
});

describe('the shell\'s reload of a page that went away', () => {
  it('waits 2 s, doubling each time in a row, up to a minute', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(crashDelay)).to.deep.equal([2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000, 60_000]);
  });
});
