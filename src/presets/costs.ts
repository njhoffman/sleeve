import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Cost } from './kinds.ts';

// What `just bench-presets` keeps (benchmarks/presets.jsonl, in the repo) and works out: what each preset and each style
// costs in the real shell over the whole monitor, per machine. The newest measurement of a look counts, as a change to the
// page changes what it costs.

export interface PresetMeasurement {
  at: string;
  version: string;
  host: string;
  gpu: string;
  gpuSource: 'fdinfo' | 'nvidia-smi';
  geometry: string;
  // A preset's name, or KIND=STYLE
  look: string;
  // Share of the GPU's render engine, and CPU time (100 is one core), percent, both of the shell's processes
  gpuPercent: number;
  cpuPercent: number;
  // All of the shell's processes: it grows a little over a run, one window showing every look
  memoryMb: number;
}

export const COSTS_FILE = fileURLToPath(new URL('../../benchmarks/presets.jsonl', import.meta.url));

export function loadCosts(file = COSTS_FILE): PresetMeasurement[] {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as PresetMeasurement) : [];
}

export const saveCosts = (measurements: PresetMeasurement[], file = COSTS_FILE) => appendFileSync(file, measurements.map(each => `${JSON.stringify(each)}\n`).join(''));

// The newest of each look on a machine, by look
export function newestCosts(measurements: PresetMeasurement[], host: string): Map<string, PresetMeasurement> {
  const newest = new Map<string, PresetMeasurement>();
  for (const each of measurements) if (each.host === host && each.at >= (newest.get(each.look)?.at ?? '')) newest.set(each.look, each);
  return newest;
}

export type { Cost };

// How heavy a look is beside the lightest: by the more strained of the GPU and one core. What a still page costs is light
export function costOf({ gpuPercent, cpuPercent }: Pick<PresetMeasurement, 'gpuPercent' | 'cpuPercent'>): Cost {
  const strain = Math.max(gpuPercent, cpuPercent);
  return strain < LIGHT_BELOW ? 'light' : strain < HEAVY_FROM ? 'medium' : 'heavy';
}
export const LIGHT_BELOW = 30;
export const HEAVY_FROM = 60;

// A table for a terminal, the heaviest first
export function costsTable(costs: Iterable<PresetMeasurement>): string[] {
  const rows = [...costs].sort((a, b) => Math.max(b.gpuPercent, b.cpuPercent) - Math.max(a.gpuPercent, a.cpuPercent));
  const table = [['look', 'cost', 'gpu', 'cpu', 'memory'], ...rows.map(row => [row.look, costOf(row), `${row.gpuPercent.toFixed(0)}%`, `${row.cpuPercent.toFixed(0)}%`, `${row.memoryMb.toFixed(0)} MB`])];
  const widths = table[0].map((_, at) => Math.max(...table.map(line => line[at].length)));
  return table.map(line => line.map((text, at) => (at >= 2 ? text.padStart(widths[at]) : text.padEnd(widths[at]))).join('  ').trimEnd());
}
