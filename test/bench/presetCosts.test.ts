import { expect } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { costOf, costsTable, loadCosts, newestCosts, saveCosts, type PresetMeasurement } from '../../src/bench/presetCosts.ts';
import { presetLooks, styleLooks } from '../../src/bench/looks.ts';

const measured = (look: string, gpuPercent: number, cpuPercent: number, extra: Partial<PresetMeasurement> = {}): PresetMeasurement =>
  ({ at: '2026-12-31T00:00:00Z', version: '1', host: 'here', gpu: 'g', gpuSource: 'fdinfo', geometry: '1x1+0+0', look, gpuPercent, cpuPercent, memoryMb: 300, ...extra });

describe('the presets\' costs', () => {
  it('are the newest measured of each look, on one machine', () => {
    const costs = newestCosts([measured('a', 50, 1, { at: '2026-12-30T00:00:00Z' }), measured('a', 10, 1), measured('a', 20, 1, { at: '2026-12-29T00:00:00Z' }), measured('b', 1, 1, { host: 'there' })], 'here');
    expect([...costs.keys()]).to.deep.equal(['a']);
    expect(costs.get('a')!.gpuPercent).to.equal(10);
  });

  it('are light, medium or heavy by the more strained of the GPU and one core', () => {
    expect(costOf(measured('a', 5, 10))).to.equal('light');
    expect(costOf(measured('a', 5, 45))).to.equal('medium');
    expect(costOf(measured('a', 45, 5))).to.equal('medium');
    expect(costOf(measured('a', 5, 120))).to.equal('heavy');
  });

  it('are kept a line each, and listed the heaviest first', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-costs-'));
    try {
      const file = path.join(dir, 'presets.jsonl');
      expect(loadCosts(file)).to.deep.equal([]);
      saveCosts([measured('light-one', 3, 12)], file);
      saveCosts([measured('heavy-one', 70, 20)], file);
      expect(costsTable(loadCosts(file)).map(line => line.split(/\s+/))).to.deep.equal([
        ['look', 'cost', 'gpu', 'cpu', 'memory'], ['heavy-one', 'heavy', '70%', '20%', '300', 'MB'], ['light-one', 'light', '3%', '12%', '300', 'MB']
      ]);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it('kept in the repo are of looks there are', () => {
    const names = new Set([...presetLooks(), ...styleLooks()].map(({ name }) => name));
    expect(loadCosts().map(({ look }) => look).filter(look => !names.has(look))).to.deep.equal([]);
  });
});
