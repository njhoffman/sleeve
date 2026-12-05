import { appendFileSync, existsSync, readFileSync } from 'node:fs';

// What the GPU benchmark (src/bench/run.ts, `just bench-gpu`) keeps and works out. Each measurement is one line of
// benchmarks/gpu.jsonl, kept in the repo, so the averages cover every run so far. Only like is averaged with like: a scene
// from one runner on one machine at one size.

export interface Measurement {
  at: string;
  version: string;
  host: string;
  gpu: string;
  // electron: the shell, by `just bench-gpu`; chrome: a browser page, as in the first tests
  runner: 'electron' | 'chrome';
  scene: string;
  geometry: string;
  // Share of the GPU's render engine time, percent, from /proc/PID/fdinfo; on NVIDIA's driver, whose fdinfo has none,
  // the average of nvidia-smi pmon's per-second SM share (gpuSource). null when only the start and stop were timed
  rendererPercent: number | null;
  compositorPercent: number | null;
  // Milliseconds from starting the shell to its window existing, and from SIGTERM to its exit
  startMs: number | null;
  stopMs: number | null;
  // Since 0.58.1: CPU time of the shell's processes (all cores summed: 100 is one core), percent, and their memory
  // (proportional set size, shared pages split between them), MB, at the end of the sample; absent before
  cpuPercent?: number | null;
  memoryMb?: number | null;
  // Where the GPU shares came from (since 0.58.1; fdinfo before)
  gpuSource?: 'fdinfo' | 'nvidia-smi';
  // Since 0.77.3: the lines of the song shown, every scene playing it from its start. Absent before: a song of 900 lines
  // played on from scene to scene, whose word fill repainted all of them each frame, so word scenes then cost far more
  lines?: number;
  note?: string;
}

// CPU time in seconds a process has used, from /proc/PID/stat (utime and stime, in clock ticks)
export function cpuSeconds(stat: string, ticksPerSecond = 100): number {
  // The command name may hold spaces and parentheses: the fields start after the last ')'
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  // Fields 14 and 15 of stat, counted from 1 with pid and comm as 1 and 2
  return (Number(fields[11]) + Number(fields[12])) / ticksPerSecond;
}

// Memory in kB a process holds, its proportional set size, from /proc/PID/smaps_rollup
export function pssKb(rollup: string): number {
  const match = /^Pss:\s+(\d+) kB/m.exec(rollup);
  return match ? Number(match[1]) : 0;
}

// Every process below root (root included), from a map of pid to its parent
export function descendants(root: number, parents: Map<number, number>): number[] {
  const found = [root];
  for (let at = 0; at < found.length; at++) {
    for (const [pid, parent] of parents) if (parent === found[at]) found.push(pid);
  }
  return found;
}

// The render engine time in nanoseconds a process has used, from its /proc/PID/fdinfo files: one client can show through
// several file descriptors, so each client counts once
export function renderNanoseconds(fdinfos: string[]): number {
  const clients = new Map<string, number>();
  for (const text of fdinfos) {
    const client = /drm-client-id:\s*(\d+)/.exec(text);
    const render = /drm-engine-render:\s*(\d+) ns/.exec(text);
    if (client && render) clients.set(client[1], Number(render[1]));
  }
  return [...clients.values()].reduce((sum, value) => sum + value, 0);
}

// Each process's SM share, percent, in every sample of `nvidia-smi pmon -s u` (a dash, nothing measured, counts as 0)
export function pmonShares(text: string): Map<number, number[]> {
  const shares = new Map<number, number[]>();
  for (const line of text.split('\n')) {
    if (line.startsWith('#')) continue;
    const [, pid, , sm] = line.trim().split(/\s+/);
    if (!/^\d+$/.test(pid ?? '')) continue;
    shares.set(Number(pid), [...(shares.get(Number(pid)) ?? []), /^\d+$/.test(sm ?? '') ? Number(sm) : 0]);
  }
  return shares;
}

export const sharePercent = (nanoseconds: number, seconds: number) => nanoseconds / (seconds * 1e9) * 100;

export function loadMeasurements(file: string): Measurement[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as Measurement);
}

export function saveMeasurement(file: string, measurement: Measurement): void {
  appendFileSync(file, `${JSON.stringify(measurement)}\n`);
}

export interface Average {
  host: string;
  runner: Measurement['runner'];
  scene: string;
  geometry: string;
  lines: number | null;
  runs: number;
  renderer: number | null;
  rendererLow: number | null;
  rendererHigh: number | null;
  compositor: number | null;
  cpu: number | null;
  memoryMb: number | null;
  startMs: number | null;
  stopMs: number | null;
}

function mean(values: Array<number | null | undefined>): number | null {
  const known = values.filter((value): value is number => typeof value === 'number');
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
}

// The average of each scene, in the order the scenes were first measured
export function averages(measurements: Measurement[]): Average[] {
  const groups = new Map<string, Measurement[]>();
  for (const measurement of measurements) {
    const key = [measurement.host, measurement.runner, measurement.scene, measurement.geometry, measurement.lines ?? ''].join('\0');
    groups.set(key, [...(groups.get(key) ?? []), measurement]);
  }
  return [...groups.values()].map(group => {
    const percents = group.map(item => item.rendererPercent).filter((value): value is number => value !== null);
    return {
      host: group[0].host,
      runner: group[0].runner,
      scene: group[0].scene,
      geometry: group[0].geometry,
      lines: group[0].lines ?? null,
      runs: group.length,
      renderer: mean(percents),
      rendererLow: percents.length ? Math.min(...percents) : null,
      rendererHigh: percents.length ? Math.max(...percents) : null,
      compositor: mean(group.map(item => item.compositorPercent)),
      cpu: mean(group.map(item => item.cpuPercent)),
      memoryMb: mean(group.map(item => item.memoryMb)),
      startMs: mean(group.map(item => item.startMs)),
      stopMs: mean(group.map(item => item.stopMs))
    };
  });
}

// The averages as a table for a terminal
export function averagesTable(rows: Average[]): string[] {
  const cell = (value: number | null, digits: number, unit = '') => (value === null ? '-' : `${value.toFixed(digits)}${unit}`);
  const table = [
    ['runner', 'scene', 'size', 'lines', 'runs', 'gpu avg', 'low-high', 'compositor', 'cpu', 'memory', 'start', 'stop'],
    ...rows.map(row => [
      row.runner, row.scene, row.geometry, row.lines === null ? '-' : String(row.lines), String(row.runs), cell(row.renderer, 1, '%'), row.rendererLow === null ? '-' : `${row.rendererLow.toFixed(1)}-${row.rendererHigh!.toFixed(1)}`,
      cell(row.compositor, 1, '%'), cell(row.cpu, 1, '%'), cell(row.memoryMb, 0, ' MB'), cell(row.startMs, 0, ' ms'), cell(row.stopMs, 0, ' ms')
    ])
  ];
  const widths = table[0].map((_, at) => Math.max(...table.map(line => line[at].length)));
  return table.map(line => line.map((text, at) => (at >= 4 ? text.padStart(widths[at]) : text.padEnd(widths[at]))).join('  ').trimEnd());
}
