import { expect } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { averages, averagesTable, cpuSeconds, descendants, loadMeasurements, pmonShares, pssKb, renderNanoseconds, saveMeasurement, sharePercent, type Measurement } from '../../src/bench/gpu.ts';

const measured = (extra: Partial<Measurement> = {}): Measurement => ({
  at: '2026-11-04T00:00:00Z', version: '1', host: 'h', gpu: 'g', runner: 'electron', scene: 'flow', geometry: '100x100+0+0',
  rendererPercent: 5, compositorPercent: null, startMs: null, stopMs: null, ...extra
});

describe('the GPU benchmark', () => {
  it('counts each client\'s render time once, however many descriptors show it', () => {
    const client = (id: number, ns: number) => `drm-driver: i915\ndrm-client-id: ${id}\ndrm-engine-render: ${ns} ns\ndrm-engine-video: 99 ns\n`;
    expect(renderNanoseconds([client(1, 1000), client(1, 1000), client(2, 500), 'pos: 0\nflags: 2\n'])).to.equal(1500);
    expect(renderNanoseconds([])).to.equal(0);
    expect(sharePercent(1e9, 2)).to.equal(50);
  });

  it('reads CPU time, memory and the process tree from /proc', () => {
    // A name with spaces and a parenthesis: utime 250 and stime 50 ticks
    const stat = '4242 (electron (gpu) x) S 4200 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 1 0 1 1 1';
    expect(cpuSeconds(stat)).to.equal(3);
    expect(cpuSeconds(stat, 1000)).to.equal(0.3);
    expect(pssKb('7f00-7fff ---p 00000000 00:00 0 [rollup]\nRss:              204800 kB\nPss:              102400 kB\nPss_Anon:          50 kB\n')).to.equal(102400);
    expect(pssKb('')).to.equal(0);
    const parents = new Map([[10, 1], [11, 10], [12, 11], [13, 10], [20, 1], [21, 20]]);
    expect(descendants(10, parents).sort()).to.deep.equal([10, 11, 12, 13]);
    expect(descendants(99, parents)).to.deep.equal([99]);
  });

  it('reads each process\'s SM share from nvidia-smi pmon, a dash as nothing', () => {
    const block = (picom: string, electron: string) => [
      '# gpu         pid   type     sm    mem    enc    dec    jpg    ofa    command ',
      '# Idx           #    C/G      %      %      %      %      %      %    name ',
      `    0       3710     G  ${picom}     11      -      -      -      -    picom          `,
      `    0       4242     G  ${electron}      1      -      -      -      -    electron       `
    ].join('\n');
    const shares = pmonShares(`${block('20', '-')}\n${block('22', '6')}\n`);
    expect(shares.get(3710)).to.deep.equal([20, 22]);
    expect(shares.get(4242)).to.deep.equal([0, 6]);
    expect(pmonShares('')).to.deep.equal(new Map());
  });

  it('averages only like with like, with the range', () => {
    const rows = averages([
      measured({ rendererPercent: 4 }), measured({ rendererPercent: 8 }),
      measured({ runner: 'chrome', rendererPercent: 1 }),
      measured({ geometry: '200x200+0+0', rendererPercent: 2 }),
      measured({ scene: 'other', rendererPercent: 3, compositorPercent: 20 }), measured({ scene: 'other', rendererPercent: 5, compositorPercent: null, startMs: 2000, stopMs: 100 })
    ]);
    expect(rows.map(row => [row.runner, row.scene, row.geometry, row.runs, row.renderer])).to.deep.equal([
      ['electron', 'flow', '100x100+0+0', 2, 6], ['chrome', 'flow', '100x100+0+0', 1, 1], ['electron', 'flow', '200x200+0+0', 1, 2], ['electron', 'other', '100x100+0+0', 2, 4]
    ]);
    expect(rows[0]).to.include({ rendererLow: 4, rendererHigh: 8 });
    expect(rows[3]).to.include({ compositor: 20, startMs: 2000, stopMs: 100 });
    // CPU and memory, kept since 0.58.1, averaged over the runs that have them
    const newer = averages([measured(), measured({ cpuPercent: 30, memoryMb: 200 }), measured({ cpuPercent: 50, memoryMb: 300 })]);
    expect(newer[0]).to.include({ cpu: 40, memoryMb: 250 });
    expect(averagesTable(newer)[1]).to.include('40.0%').and.include('250 MB');
    // A song of another length is another row; before 0.77.3 none was kept
    const songs = averages([measured({ cpuPercent: 80 }), measured({ cpuPercent: 40, lines: 60 }), measured({ cpuPercent: 50, lines: 60 })]);
    expect(songs.map(row => [row.lines, row.runs, row.cpu])).to.deep.equal([[null, 1, 80], [60, 2, 45]]);
    expect(averagesTable(songs)[0]).to.match(/size\s+lines\s+runs/);
    expect(averagesTable(songs)[2]).to.match(/100x100\+0\+0\s+60\s+2/);
  });

  it('copes with a measurement that only timed the start, and prints a table', () => {
    const rows = averages([measured({ rendererPercent: null, startMs: 2000 }), measured({ rendererPercent: null, startMs: 4000 })]);
    expect(rows[0]).to.include({ renderer: null, rendererLow: null, startMs: 3000, runs: 2 });
    const table = averagesTable(rows);
    expect(table[0]).to.include('gpu avg');
    expect(table[1]).to.include('flow').and.include('3000 ms');
  });

  it('keeps measurements between runs', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-bench-'));
    const file = path.join(dir, 'gpu.jsonl');
    expect(loadMeasurements(file)).to.deep.equal([]);
    saveMeasurement(file, measured({ rendererPercent: 1 }));
    saveMeasurement(file, measured({ rendererPercent: 2 }));
    expect(loadMeasurements(file).map(item => item.rendererPercent)).to.deep.equal([1, 2]);
    await rm(dir, { recursive: true });
  });

  it('holds the measurements already made, each one readable', () => {
    const kept = loadMeasurements(new URL('../../benchmarks/gpu.jsonl', import.meta.url).pathname);
    expect(kept.length).to.be.greaterThan(20);
    expect(averagesTable(averages(kept)).length).to.be.greaterThan(5);
  });
});
