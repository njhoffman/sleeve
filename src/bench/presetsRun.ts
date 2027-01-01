import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import pkg from '../../package.json' with { type: 'json' };
import { SHELL_ROOT, sandboxBlocked } from '../cli/shell.ts';
import { CoverArt } from '../daemon/art.ts';
import { SleeveDaemon } from '../daemon/server.ts';
import { DemoArtist } from '../demo/artist.ts';
import { demoCoverPng } from '../demo/cover.ts';
import { DemoPlayer } from '../demo/player.ts';
import { DEMO_LINES, DEMO_TRACK, demoResult } from '../demo/song.ts';
import { NowPlaying } from '../now/session.ts';
import { everywhere } from '../presets/catalogue.ts';
import { presetLooks, styleLooks } from './looks.ts';
import { costsTable, loadCosts, newestCosts, saveCosts, type PresetMeasurement } from '../presets/costs.ts';
import { command, gpuName, NVIDIA, pidsOf, primaryMonitor, sample, sleep } from './system.ts';

// `just bench-presets`: what every preset and every style costs in the real shell, one overlay over the whole monitor taking
// each look in turn, at the bottom of the window stack so it covers nothing. Each look plays the same lines of the demo's
// song. The defaults are measured again at times, which says how far the numbers can be trusted.

const { values } = parseArgs({ options: {
  seconds: { type: 'string', default: '3' }, settle: { type: 'string', default: '1.2' }, look: { type: 'string', multiple: true }, geometry: { type: 'string' },
  'no-save': { type: 'boolean', default: false }, show: { type: 'boolean', default: false }
} });
const AGAIN_EVERY = 25;

class DemoCover extends CoverArt {
  override cover() {
    return Promise.resolve({ format: 'image/png', data: demoCoverPng() });
  }
}

const show = () => costsTable(newestCosts(loadCosts(), os.hostname()).values()).forEach(line => console.log(line));

async function main(): Promise<number> {
  if (values.show) {
    show();
    return 0;
  }
  if (!existsSync(path.join(SHELL_ROOT, 'node_modules/.bin/electron')) || sandboxBlocked(SHELL_ROOT)) {
    console.error('The shell cannot start here: run just shell-install, and just shell-sandbox once if AppArmor blocks it');
    return 2;
  }
  const seconds = Number(values.seconds), settle = Number(values.settle);
  const looks = [...presetLooks(), ...styleLooks()].filter(({ name }) => !values.look || values.look.some(part => name.includes(part)));
  const still = presetLooks()[0];
  if (!looks.length) {
    console.error(`No preset or style with ${values.look!.join(' or ')} in its name`);
    return 2;
  }
  // A config directory of its own, so the user's style.css and options stay out of it
  const home = mkdtempSync(path.join(os.tmpdir(), 'sleeve-bench-'));
  mkdirSync(path.join(home, 'sleeve'));
  writeFileSync(path.join(home, 'sleeve', 'style.css'), '');
  process.env.XDG_CONFIG_HOME = home;
  const player = new DemoPlayer(DEMO_TRACK);
  const session = new NowPlaying(player, { lookup: async () => demoResult(), prefetch: false, retryDelaysMs: [] });
  const daemon = new SleeveDaemon(session, { host: '127.0.0.1', port: 0, socketPath: null, art: new DemoCover(), artist: new DemoArtist(), log: () => {} });
  session.start();
  player.start();
  await daemon.listen();
  const geometry = values.geometry ?? primaryMonitor(), title = `sleeve-bench-${process.pid}`, known = new Set(pidsOf('electron.*--type=gpu-process'));
  console.error(`${looks.length} looks at ${geometry}, about ${Math.ceil((looks.length + looks.length / AGAIN_EVERY) * (seconds + settle) / 60)} min, beneath the other windows`);
  const child = spawn(path.join(SHELL_ROOT, 'node_modules/.bin/electron'), [SHELL_ROOT, '--managed', '--map-below', '--geometry', geometry, '--title', title, '--url', `http://127.0.0.1:${daemon.port}/`, '--instance', 'bench'], { stdio: 'ignore' });
  const gone = new Promise(resolve => child.once('exit', resolve));
  const measured: PresetMeasurement[] = [], control: number[][] = [];
  try {
    for (let tries = 0; tries < 150 && !command('xdotool', 'search', '--name', `^${title}$`); tries++) await sleep(100);
    await sleep(3000);
    const gpuProcesses = pidsOf('electron.*--type=gpu-process').filter(pid => !known.has(pid));
    const gpu = gpuName(), sungFrom = DEMO_LINES[2].time!;
    const measure = async (look: (typeof looks)[number]) => {
      daemon.display({ reset: true, ...everywhere(look.look) });
      await player.seek(sungFrom);
      await sleep(settle * 1000);
      let taken = await sample(seconds, gpuProcesses, null, child.pid!);
      // A client of the GPU first seen during the sample counts all it ever used
      if (taken.renderer > 100) taken = await sample(seconds, gpuProcesses, null, child.pid!);
      const { renderer, cpu, memory } = taken;
      if (child.exitCode !== null) throw new Error('The shell stopped');
      return { gpuPercent: renderer, cpuPercent: cpu!, memoryMb: memory! };
    };
    // Not kept: the first has the fonts, the cover and the shaders to load
    await measure(still);
    for (const [at, look] of looks.entries()) {
      if (at % AGAIN_EVERY === 0) {
        const { gpuPercent, cpuPercent } = await measure(still);
        control.push([gpuPercent, cpuPercent]);
      }
      const cost = await measure(look);
      measured.push({ at: new Date().toISOString(), version: pkg.version, host: os.hostname(), gpu, gpuSource: NVIDIA ? 'nvidia-smi' : 'fdinfo', geometry, look: look.name, ...cost });
      console.error(`${at + 1}/${looks.length} ${look.name}: gpu ${cost.gpuPercent.toFixed(1)}%, cpu ${cost.cpuPercent.toFixed(1)}%, ${cost.memoryMb.toFixed(0)} MB`);
    }
  } finally {
    child.kill('SIGTERM');
    await Promise.race([gone, sleep(5000)]);
    player.close();
    session.close();
    await daemon.close();
    rmSync(home, { recursive: true, force: true });
  }
  if (!values['no-save']) saveCosts(measured);
  costsTable(measured).forEach(line => console.log(line));
  const range = (at: number) => `${Math.min(...control.map(each => each[at])).toFixed(0)} to ${Math.max(...control.map(each => each[at])).toFixed(0)}%`;
  console.log(`${still.name}, measured ${control.length} times over the run: gpu ${range(0)}, cpu ${range(1)}`);
  return 0;
}

process.exit(await main());
