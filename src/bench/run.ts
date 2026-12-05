import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { deflateSync } from 'node:zlib';
import pkg from '../../package.json' with { type: 'json' };
import { SHELL_ROOT, sandboxBlocked } from '../cli/shell.ts';
import { SleeveDaemon } from '../daemon/server.ts';
import { NowPlaying } from '../now/session.ts';
import { monotonic } from '../players/clock.ts';
import { PlayerHub } from '../players/hub.ts';
import { Listeners, type Playback, type Player } from '../players/types.ts';
import { averages, averagesTable, cpuSeconds, descendants, loadMeasurements, pmonShares, pssKb, renderNanoseconds, saveMeasurement, sharePercent, type Measurement } from './gpu.ts';

// `just bench-gpu`: what each background costs the GPU, on this machine, in the real shell. It serves itself with a throwaway
// daemon (a fake player, placeholder lyrics and a made-up cover), so it needs no music and the same scene means the same
// thing each time. Results go in benchmarks/gpu.jsonl and the table shows the average of everything kept there.
//
// Scenes that are see-through run on top of the desktop, ignoring clicks, so the compositor's share means something; opaque
// ones run at the bottom of the stack so they do not cover it, which leaves the compositor out, so it is not reported for them.

const FILE = new URL('../../benchmarks/gpu.jsonl', import.meta.url).pathname;
// Not 6697 or the like: Chromium refuses ports on its unsafe list
const PORT = 6698;
// The song's lines: a song's length, as word fill's cost grows with them, and long enough for a scene (4 s a line)
const SONG_LINES = 60;

interface Scene {
  name: string;
  // Nothing started: what runs without sleeve
  idle?: boolean;
  band?: boolean;
  below?: boolean;
  // A plain window (--window), floated at WINDOW_SIZE in the middle of the monitor under i3, rather than the overlay
  window?: boolean;
  background?: string;
  lyricsBackground?: string;
  css?: string;
  // Every line filled word by word (?words=estimate): each word drawn twice, the sung part a clipped copy
  words?: boolean;
  // Lines of twelve words rather than four, so a word fill has a whole line to draw
  long?: boolean;
  // --lyrics-word-effects, since 0.77.0
  wordEffects?: string;
}

const WINDOW_SIZE = { width: 1280, height: 720 };

const LEFT_THIRD = '33%x100%+0+0';
const SCENES: Scene[] = [
  { name: 'nothing running', idle: true },
  { name: 'band, transparent', band: true },
  { name: 'monitor, transparent', background: 'transparent' },
  { name: 'monitor, see-through color', below: true, background: '#10203099' },
  { name: 'monitor, still cover', below: true, background: 'cover' },
  { name: 'monitor, CSS drift', below: true, background: 'cover', css: '--art-animation: sleeve-art-drift;' },
  { name: 'monitor, flow', below: true, background: 'cover', css: '--art-animation: sleeve-art-flow;' },
  { name: 'monitor, flow at full size', below: true, background: 'cover', css: '--art-animation: sleeve-art-flow; --flow-resolution: 1; --flow-fps: 60;' },
  // Since 0.58.1
  { name: 'monitor, swirl', below: true, background: 'cover', css: '--art-animation: sleeve-art-swirl;' },
  { name: 'monitor, CSS swirl', below: true, background: 'cover', css: '--art-animation: sleeve-art-swirl-css;' },
  { name: 'monitor, whole cover beside the lyrics', below: true, background: 'cover', css: '--art-fit: contain;' },
  { name: 'monitor, lyrics color veil', background: 'transparent', lyricsBackground: '#10203099' },
  { name: 'monitor, lyrics cover only', background: 'transparent', lyricsBackground: 'cover' },
  { name: 'monitor, lyrics flow only', background: 'transparent', lyricsBackground: 'cover', css: '--lyrics-art-animation: sleeve-art-flow;' },
  { name: 'monitor, flow and a sharp lyrics cover', below: true, background: 'cover', lyricsBackground: 'cover', css: '--art-animation: sleeve-art-flow; --lyrics-art-size: 512; --lyrics-art-blur: 0;' },
  // Since 0.72.0: what word fill costs against whole lines, on short lines and long ones
  { name: 'monitor, transparent, words', background: 'transparent', words: true },
  { name: 'monitor, transparent, long lines', background: 'transparent', long: true },
  { name: 'monitor, transparent, long lines, words', background: 'transparent', long: true, words: true },
  // Since 0.77.0: the word effects over word fill, all at once, and spotlight alone (it blurs every other line)
  { name: 'monitor, transparent, long lines, words, every effect', background: 'transparent', long: true, words: true, wordEffects: 'pulse,ripple,wave,swell,spotlight,bounce,rise,trail' },
  { name: 'monitor, transparent, long lines, words, spotlight', background: 'transparent', long: true, words: true, wordEffects: 'spotlight' },
  // Since 0.83.1: wave alone, an animation per letter
  { name: 'monitor, transparent, long lines, words, wave', background: 'transparent', long: true, words: true, wordEffects: 'wave' },
  { name: 'monitor, flow, long lines, words', below: true, background: 'cover', long: true, words: true, css: '--art-animation: sleeve-art-flow;' },
  { name: 'window, still cover', window: true, background: 'cover' },
  { name: 'window, flow', window: true, background: 'cover', css: '--art-animation: sleeve-art-flow;' },
  { name: 'window, swirl', window: true, background: 'cover', css: '--art-animation: sleeve-art-swirl;' },
  { name: 'window, CSS swirl', window: true, background: 'cover', css: '--art-animation: sleeve-art-swirl-css;' }
];


const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const command = (file: string, ...args: string[]) => {
  try {
    return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};

function renderTime(pid: string): number {
  const dir = `/proc/${pid}/fdinfo`;
  const texts: string[] = [];
  try {
    for (const name of readdirSync(dir)) {
      try { texts.push(readFileSync(path.join(dir, name), 'utf8')); } catch { /* closed meanwhile */ }
    }
  } catch {
    return 0;
  }
  return renderNanoseconds(texts);
}

const pidsOf = (pattern: string) => command('pgrep', '--full', pattern).split('\n').filter(Boolean);
const TICKS = Number(command('getconf', 'CLK_TCK')) || 100;
const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

// The shell's processes: the one started and every process below it (Electron's GPU, renderer and utility processes)
function treeOf(root: number): number[] {
  const parents = new Map<number, number>();
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    const stat = read(`/proc/${name}/stat`);
    if (stat) parents.set(Number(name), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
  }
  return descendants(root, parents);
}

const cpuOf = (pids: number[]) => pids.reduce((sum, pid) => sum + (read(`/proc/${pid}/stat`) ? cpuSeconds(read(`/proc/${pid}/stat`), TICKS) : 0), 0);
const memoryOf = (pids: number[]) => pids.reduce((sum, pid) => sum + pssKb(read(`/proc/${pid}/smaps_rollup`)), 0) / 1024;

// The GPU of this machine: NVIDIA's own driver keeps no render time in fdinfo, so nvidia-smi pmon samples it instead
const NVIDIA = /NVIDIA/.test(command('glxinfo', '-B'));

async function sample(seconds: number, renderers: string[], compositor: string | null, root: number | null = null) {
  const pids = [...renderers, ...(compositor ? [compositor] : [])];
  const before = new Map(pids.map(pid => [pid, renderTime(pid)]));
  const tree = root === null ? [] : treeOf(root);
  const cpuBefore = cpuOf(tree);
  let pmon = '';
  const sampler = NVIDIA ? spawn('nvidia-smi', ['pmon', '-s', 'u', '-d', '1', '-c', String(Math.max(1, Math.floor(seconds)))], { stdio: ['ignore', 'pipe', 'ignore'] }) : null;
  sampler?.stdout!.on('data', (chunk: Buffer) => { pmon += chunk.toString(); });
  const start = performance.now();
  await sleep(seconds * 1000);
  const elapsed = (performance.now() - start) / 1000;
  if (sampler && sampler.exitCode === null) await new Promise(resolve => sampler.once('exit', resolve));
  const shares = pmonShares(pmon);
  const share = (pid: string) => {
    if (!NVIDIA) return sharePercent(renderTime(pid) - before.get(pid)!, elapsed);
    const samples = shares.get(Number(pid)) ?? [];
    return samples.length ? samples.reduce((sum, value) => sum + value, 0) / samples.length : 0;
  };
  return {
    renderer: renderers.reduce((sum, pid) => sum + share(pid), 0), compositor: compositor ? share(compositor) : null,
    cpu: root === null ? null : (cpuOf(tree) - cpuBefore) / elapsed * 100, memory: root === null ? null : memoryOf(treeOf(root))
  };
}

// A little PNG with the colors spread, so a cover has something to show
function coverPng(file: string): void {
  const size = 256;
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1) + 1;
    for (let x = 0; x < size; x++) {
      rows[row + x * 3] = x;
      rows[row + x * 3 + 1] = y;
      rows[row + x * 3 + 2] = 255 - (x + y) / 2;
    }
  }
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (data: Buffer) => {
    let c = 0xffffffff;
    for (const byte of data) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}

// The player, and a way to play the song again from its start, as each scene does
function benchPlayer(cover: string): { player: Player; restart: () => void } {
  const listeners = new Listeners<Playback | null>();
  const now = monotonic();
  let playback: Playback = {
    player: 'bench', state: 'playing', positionMs: 0, at: now, rate: 1, changedAt: now,
    track: { key: 'bench', artist: 'Placeholder Artist', title: 'Placeholder Title', album: 'Placeholder Album', durationMs: 3_600_000, artUrl: `file://${cover}` }
  };
  const player: Player = {
    name: 'bench', start() {}, ready: async () => {}, current: () => playback, problem: () => null,
    onChange: listener => listeners.add(listener), seek: async () => {}, close: async () => {}
  };
  const restart = () => {
    const at = monotonic();
    playback = { ...playback, positionMs: 0, at, changedAt: at };
    listeners.emit(playback);
  };
  return { player, restart };
}

function primaryMonitor(): string {
  // The primary (marked *), else the first: xrandr marks none when no output was made primary
  const monitors = command('xrandr', '--listactivemonitors').split('\n').filter(text => /^\s*\d+:/.test(text));
  const line = monitors.find(text => /\*/.test(text)) ?? monitors[0];
  const match = line && /(\d+)\/\d+x(\d+)\/\d+\+(\d+)\+(\d+)/.exec(line);
  return match ? `${match[1]}x${match[2]}+${match[3]}+${match[4]}` : '1920x1080+0+0';
}

function bandOf(geometry: string): string {
  const [, width, height, x, y] = /(\d+)x(\d+)\+(\d+)\+(\d+)/.exec(geometry)!.map(Number);
  return `${width}x${Math.round(height * 0.7)}+${x}+${y + Math.round(height * 0.15)}`;
}

async function runScene(scene: Scene, seconds: number, monitor: string, styleFile: string, settle: number): Promise<Omit<Measurement, 'at' | 'version' | 'host' | 'gpu' | 'runner'>> {
  const compositor = pidsOf('^(/usr/local/bin/|/usr/bin/)?picom')[0] ?? null;
  // See-through overlays and windows are drawn over the desktop, so the compositor's share means something
  const onTop = !scene.below;
  writeFileSync(styleFile, `:root { ${scene.css ?? ''} }\n`);
  if (scene.idle) {
    const { compositor: share } = await sample(seconds, [], compositor);
    return { scene: scene.name, geometry: '-', rendererPercent: 0, compositorPercent: share, startMs: null, stopMs: null };
  }
  let geometry = scene.band ? bandOf(monitor) : monitor;
  const title = `sleeve-bench-${process.pid}`;
  const known = new Set(pidsOf('electron.*--type=gpu-process'));
  const windowsBefore = new Set(command('xdotool', 'search', '--class', '^sleeve$|^electron$').split('\n').filter(Boolean));
  const started = performance.now();
  const page = ['--url', `http://127.0.0.1:${PORT}/${scene.words ? '?words=estimate' : ''}`, '--instance', 'bench', ...(scene.band ? [] : ['--lyrics-area', LEFT_THIRD]),
    ...(scene.background ? ['--background', scene.background] : []), ...(scene.lyricsBackground ? ['--lyrics-background', scene.lyricsBackground] : []),
    ...(scene.wordEffects ? ['--lyrics-word-effects', scene.wordEffects] : [])];
  const args = scene.window ? ['--window', ...page] : ['--managed', '--geometry', geometry, '--title', title, ...page, ...(scene.below ? ['--map-below'] : [])];
  const child = spawn(path.join(SHELL_ROOT, 'node_modules/.bin/electron'), [SHELL_ROOT, ...args], { stdio: 'ignore' });
  let startMs: number | null = null;
  let window: string | null = null;
  for (let tries = 0; tries < 150 && startMs === null; tries++) {
    window = scene.window
      ? command('xdotool', 'search', '--onlyvisible', '--class', '^sleeve$|^electron$').split('\n').find(id => id && !windowsBefore.has(id)) ?? null
      : command('xdotool', 'search', '--name', `^${title}$`) || null;
    if (window) startMs = performance.now() - started;
    else await sleep(100);
  }
  if (scene.window && window) {
    // Under i3 a new window is tiled to whatever space is free: float it at one size, so runs compare
    command('i3-msg', `[id=${window}] floating enable, resize set ${WINDOW_SIZE.width} ${WINDOW_SIZE.height}, move position center`);
    await sleep(300);
    const shape = Object.fromEntries(command('xdotool', 'getwindowgeometry', '--shell', window).split('\n').map(line => line.split('=')));
    geometry = `${shape.WIDTH}x${shape.HEIGHT}+${shape.X}+${shape.Y}`;
  }
  await sleep(settle * 1000);
  const renderers = pidsOf('electron.*--type=gpu-process').filter(pid => !known.has(pid));
  const { renderer, compositor: share, cpu, memory } = await sample(seconds, renderers, onTop ? compositor : null, child.pid ?? null);
  const stopping = performance.now();
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM');
  await exited;
  const stopMs = performance.now() - stopping;
  await sleep(1000);
  return { scene: scene.name, geometry, rendererPercent: renderer, compositorPercent: share, cpuPercent: cpu, memoryMb: memory, startMs, stopMs };
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: {
    rounds: { type: 'string', default: '1' }, seconds: { type: 'string', default: '16' }, settle: { type: 'string', default: '5' },
    'no-save': { type: 'boolean', default: false }, show: { type: 'boolean', default: false }, scene: { type: 'string' }, geometry: { type: 'string' }
  } });
  if (values.show) {
    averagesTable(averages(loadMeasurements(FILE))).forEach(line => console.log(line));
    return 0;
  }
  if (!existsSync(path.join(SHELL_ROOT, 'node_modules/.bin/electron')) || sandboxBlocked(SHELL_ROOT)) {
    console.error('The shell cannot start here: run just shell-install, and just shell-sandbox once if AppArmor blocks it');
    return 2;
  }
  const rounds = Number(values.rounds), seconds = Number(values.seconds), settle = Number(values.settle);
  const scenes = SCENES.filter(scene => !values.scene || scene.name.includes(values.scene));
  const home = mkdtempSync(path.join(os.tmpdir(), 'sleeve-bench-'));
  const style = path.join(home, 'sleeve', 'style.css');
  mkdirSync(path.dirname(style), { recursive: true });
  writeFileSync(style, '');
  const cover = path.join(home, 'cover.png');
  coverPng(cover);
  process.env.XDG_CONFIG_HOME = home;
  // A song of SONG_LINES lines, one every 4 s, so a word of a long line lasts about a third of a second, as sung
  const lyricsOf = (text: (index: number) => string) => ({
    provider: 'bench', id: '1', track: { artist: 'Placeholder Artist', title: 'Placeholder Title', durationMs: 3_600_000 }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null },
    lyrics: { synced: true, instrumental: false, lines: Array.from({ length: SONG_LINES }, (_, index) => ({ time: index * 4000, text: text(index + 1) })) }
  });
  const short = lyricsOf(number => `Placeholder line number ${number}`);
  const long = lyricsOf(number => `Placeholder line number ${number} goes on and on for a while longer here`);
  let best = short;
  const bench = benchPlayer(cover);
  const hub = new PlayerHub([bench.player]);
  hub.start();
  const session = new NowPlaying(hub, { prefetch: false, lookup: (async () => ({ best, candidates: [best], rejected: [], errors: [], pinned: false, offsetMs: 0 })) as never });
  // The lyrics a scene asks for, looked up again when they change
  const lyricsFor = async (scene: Scene) => {
    const wanted = scene.long ? long : short;
    if (wanted === best) return;
    best = wanted;
    await session.refresh();
  };
  session.start();
  const daemon = new SleeveDaemon(session, { port: PORT, socketPath: null, log: () => {} });
  await daemon.listen();
  const monitor = values.geometry ?? primaryMonitor();
  const gpu = /renderer string: (.*)/.exec(command('glxinfo', '-B'))?.[1] ?? 'unknown';
  console.error(`${rounds} round${rounds === 1 ? '' : 's'} of ${scenes.length} scenes at ${monitor}, about ${Math.round(rounds * scenes.length * (seconds + settle + 3))} s. Placeholder lyrics will show on the desktop; they ignore clicks.`);
  try {
    for (let round = 1; round <= rounds; round++) {
      for (const scene of scenes) {
        if (!scene.idle) await lyricsFor(scene);
        bench.restart();
        const result = await runScene(scene, seconds, monitor, style, settle);
        const measurement: Measurement = { at: new Date().toISOString(), version: pkg.version, host: os.hostname(), gpu, runner: 'electron', gpuSource: NVIDIA ? 'nvidia-smi' : 'fdinfo', ...result, ...(scene.idle ? {} : { lines: SONG_LINES }) };
        const extra = [result.compositorPercent === null ? null : `compositor ${result.compositorPercent.toFixed(1)}%`,
          typeof result.cpuPercent === 'number' ? `cpu ${result.cpuPercent.toFixed(1)}%` : null, typeof result.memoryMb === 'number' ? `${result.memoryMb.toFixed(0)} MB` : null].filter(Boolean);
        console.error(`round ${round}: ${scene.name}: gpu ${(result.rendererPercent ?? 0).toFixed(1)}%${extra.length ? `, ${extra.join(', ')}` : ''} at ${result.geometry}`);
        if (!values['no-save']) saveMeasurement(FILE, measurement);
      }
    }
  } finally {
    await daemon.close();
    session.close();
    rmSync(home, { recursive: true, force: true });
  }
  averagesTable(averages(loadMeasurements(FILE))).forEach(line => console.log(line));
  return 0;
}

process.exitCode = await main();
process.exit();
