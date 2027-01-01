import os from 'node:os';
import { loadCosts, newestCosts, type PresetMeasurement } from '../presets/costs.ts';

export interface Costs {
  host: string;
  looks: Map<string, PresetMeasurement>;
}

// What the looks cost on this machine, or else on the one measured last
export function costsHere(measurements: PresetMeasurement[] = loadCosts(), host = os.hostname()): Costs {
  const at = measurements.some(each => each.host === host) ? host : measurements.at(-1)?.host ?? host;
  return { host: at, looks: newestCosts(measurements, at) };
}
