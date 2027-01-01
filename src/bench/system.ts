import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cpuSeconds, descendants, pmonShares, pssKb, renderNanoseconds, sharePercent } from './gpu.ts';

// What the benchmarks (run.ts and presetsRun.ts) measure with: the GPU, CPU and memory of processes on this machine

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
// What a command prints; nothing when it fails
export const command = (file: string, ...args: string[]) => {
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

export const pidsOf = (pattern: string) => command('pgrep', '--full', pattern).split('\n').filter(Boolean);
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
export const NVIDIA = /NVIDIA/.test(command('glxinfo', '-B'));

export interface Sample {
  renderer: number;
  compositor: number | null;
  cpu: number | null;
  memory: number | null;
}

// What the GPU processes, the compositor and a process with all below it (root) use over some seconds
export async function sample(seconds: number, renderers: string[], compositor: string | null, root: number | null = null): Promise<Sample> {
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

export function primaryMonitor(): string {
  // The primary (marked *), else the first: xrandr marks none when no output was made primary
  const monitors = command('xrandr', '--listactivemonitors').split('\n').filter(text => /^\s*\d+:/.test(text));
  const line = monitors.find(text => /\*/.test(text)) ?? monitors[0];
  const match = line && /(\d+)\/\d+x(\d+)\/\d+\+(\d+)\+(\d+)/.exec(line);
  return match ? `${match[1]}x${match[2]}+${match[3]}+${match[4]}` : '1920x1080+0+0';
}


export const gpuName = () => /renderer string: (.*)/.exec(command('glxinfo', '-B'))?.[1] ?? 'unknown';
