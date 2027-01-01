import { expect } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cacheHistoryCommand } from '../../src/cli/cache.ts';
import { main } from '../../src/cli/program.ts';
import type { Io } from '../../src/cli/output.ts';
import { SleeveDatabase } from '../../src/core/db.ts';
import type { FillReport } from '../../src/core/fill.ts';
import { FillHistory, KEEP_RUNS } from '../../src/core/fillHistory.ts';

const report = (file: string, status: FillReport['status'], answers: FillReport['answers'] = {}, source?: FillReport['source']): FillReport =>
  ({ file, status, answers, ...(source ? { source } : {}) });

describe('sleeve cache history', () => {
  let database: SleeveDatabase, history: FillHistory;
  beforeEach(() => {
    database = new SleeveDatabase(':memory:');
    history = new FillHistory(database);
  });
  afterEach(() => database.close());

  // Two runs over the library: b gains word times from netease, c is found by lrclib, d is new
  const twoRuns = () => {
    const first = history.start({ version: '0.91.0', providers: ['lrclib', 'netease'], paths: ['/m'], planned: 3, at: Date.UTC(2026, 11, 8, 12) });
    history.record(first, report('/m/a.mp3', 'words', { lrclib: 'words', netease: 'none' }, { provider: 'lrclib' }));
    history.record(first, report('/m/b.mp3', 'lines', { lrclib: 'lines', netease: 'none' }, { provider: 'lrclib' }));
    history.record(first, report('/m/c.mp3', 'none', { lrclib: 'rejected', netease: 'none' }));
    history.finish(first, 'done');
    const second = history.start({ version: '0.92.0', providers: ['lrclib', 'netease'], paths: ['/m'], planned: 4, at: Date.UTC(2026, 11, 9, 12) });
    history.record(second, report('/m/a.mp3', 'words', { lrclib: 'words', netease: 'none' }, { provider: 'lrclib' }));
    history.record(second, report('/m/b.mp3', 'words', { lrclib: 'lines', netease: 'words' }, { provider: 'lrclib', wordsFrom: 'netease' }));
    history.record(second, report('/m/c.mp3', 'lines', { lrclib: 'lines', netease: 'failed' }, { provider: 'lrclib' }));
    history.record(second, report('/m/d.mp3', 'none', { lrclib: 'none', netease: 'limited' }));
    history.finish(second, 'done');
    return { first, second };
  };

  it('keeps each run and counts what it found by status, source, laid-over words and provider', () => {
    const { first, second } = twoRuns();
    const runs = history.runs();
    expect(runs.map(run => run.id)).to.deep.equal([first, second]);
    expect(runs[1]).to.deep.include({ version: '0.92.0', providers: ['lrclib', 'netease'], paths: ['/m'], planned: 4, files: 4, ended: 'done' });
    expect(runs[1].counts).to.deep.equal({
      status: { words: 2, lines: 1, none: 1 },
      source: { lrclib: 3 },
      wordsFrom: { netease: 1 },
      answers: { lrclib: { words: 1, lines: 2, none: 1 }, netease: { words: 1, none: 1, failed: 1, limited: 1 } }
    });
    expect(history.runs(1).map(run => run.id)).to.deep.equal([second]);
    expect(history.previous(second)!.id).to.equal(first);
    expect(history.previous(first)).to.equal(null);
  });

  it('lists the files whose result changed, new files only between runs that went through the same paths', () => {
    const { first, second } = twoRuns();
    expect(history.changes(first, second).map(change => [change.path, change.before?.status ?? null, change.after?.status ?? null])).to.deep.equal([
      ['/m/b.mp3', 'lines', 'words'], ['/m/c.mp3', 'none', 'lines'], ['/m/d.mp3', null, 'none']
    ]);
    // A run over one album in between: the next library run is set against the last library run, not against it
    const album = history.start({ version: '0.92.0', providers: ['lrclib'], paths: ['/m/Artist'], planned: 1 });
    history.finish(album, 'done');
    const third = history.start({ version: '0.92.0', providers: ['lrclib'], paths: ['/m'], planned: 4 });
    history.finish(third, 'done');
    expect(history.previous(third)!.id).to.equal(second);
    expect(history.previous(album)).to.equal(null);
    // A run stopped halfway: the files it did not reach are not changes
    const stopped = history.start({ version: '0.92.0', providers: ['lrclib'], paths: ['/m'], planned: 4 });
    history.record(stopped, report('/m/a.mp3', 'lines', { lrclib: 'lines' }, { provider: 'lrclib' }));
    history.finish(stopped, 'stopped');
    expect(history.changes(second, stopped).map(change => change.path)).to.deep.equal(['/m/a.mp3']);
    // Nor those a --limit run left out
    const limited = history.start({ version: '0.92.0', providers: ['lrclib'], paths: ['/m'], planned: 1, limited: true });
    history.record(limited, report('/m/a.mp3', 'lines', { lrclib: 'lines' }, { provider: 'lrclib' }));
    history.finish(limited, 'done');
    expect(history.changes(second, limited).map(change => change.path)).to.deep.equal(['/m/a.mp3']);
  });

  it('shows the runs side by side with each change, the files changed, and both as JSON', () => {
    const { first, second } = twoRuns();
    const out: string[] = [];
    const io: Io = { out: text => out.push(text), err: () => {} };
    expect(cacheHistoryCommand({}, io, () => history)).to.equal(0);
    const row = (name: string) => out.find(line => line.trimStart().startsWith(name))!.trim().split(/\s{2,}/);
    expect(row('run')).to.deep.equal(['run', String(first), String(second)]);
    expect(row('sleeve')).to.deep.equal(['sleeve', '0.91.0', '0.92.0']);
    expect(row('files')).to.deep.equal(['files', '3', '4', '+1']);
    expect(row('words  ')).to.deep.equal(['words', '1', '2', '+1']);
    expect(row('none  ')).to.deep.equal(['none', '1', '1']);
    expect(out.some(line => line.trim() === 'netease had')).to.equal(true);
    expect(row('limited')).to.deep.equal(['limited', '0', '1', '+1']);

    out.length = 0;
    expect(cacheHistoryCommand({ changes: true }, io, () => history)).to.equal(0);
    expect(out[0]).to.match(new RegExp(`^Run ${second} \\(sleeve 0\\.92\\.0, .*\\) against run ${first} \\(sleeve 0\\.91\\.0, .*\\): 3 files changed$`));
    expect(out).to.include.members(['  lines -> words: 1', '  none -> lines: 1', '  new -> none: 1']);
    expect(out.find(line => line.includes('/m/b.mp3'))!.split(/\s{2,}/)).to.deep.equal(['lines from lrclib', '->', 'words from lrclib + netease', '/m/b.mp3']);

    out.length = 0;
    cacheHistoryCommand({ changes: String(first), json: true }, io, () => history);
    expect(JSON.parse(out.join('\n'))).to.deep.equal({ from: null, to: first, changes: [] });
    out.length = 0;
    cacheHistoryCommand({ runs: '1', json: true }, io, () => history);
    expect(JSON.parse(out.join('\n')).runs.map((run: { id: number }) => run.id)).to.deep.equal([second]);
    const err: string[] = [];
    expect(cacheHistoryCommand({ changes: '99' }, { out: () => {}, err: text => err.push(text) }, () => history)).to.equal(1);
    expect(err.join('\n')).to.include('No fill run 99');
  });

  it('sets a run that left files out against the run before over its own files, then shows the library now', () => {
    const { second } = twoRuns();
    // --missing: only c (lines) and d (none) again; d gains words
    const missing = history.start({ version: '0.106.0', providers: ['lrclib', 'netease'], paths: ['/m'], planned: 2, limited: true });
    history.record(missing, report('/m/c.mp3', 'lines', { lrclib: 'lines', netease: 'none' }, { provider: 'lrclib' }));
    history.record(missing, report('/m/d.mp3', 'words', { lrclib: 'none', netease: 'words' }, { provider: 'netease' }));
    history.finish(missing, 'done');
    expect(history.counts(second, { over: missing }).counts.status).to.deep.equal({ lines: 1, none: 1 });
    expect(history.latestCounts(missing, second)).to.deep.include({ files: 4 });
    expect(history.latestCounts(missing, second).counts.status).to.deep.equal({ words: 3, lines: 1 });
    const out: string[] = [];
    const io: Io = { out: text => out.push(text), err: () => {} };
    expect(cacheHistoryCommand({ runs: '2' }, io, () => history)).to.equal(0);
    const row = (name: string) => out.find(line => line.trimStart().startsWith(name))!.trim().split(/\s{2,}/);
    expect(row('run')).to.deep.equal(['run', String(second), String(missing), 'now']);
    // 2 -> 2 over its own files, not 4 -> 2; now against the whole run before
    expect(row('files')).to.deep.equal(['files', '4', '2', '4']);
    expect(row('words  ')).to.deep.equal(['words', '2', '1', '+1', '3', '+1']);
    expect(row('none  ')).to.deep.equal(['none', '1', '0', '-1', '0', '-1']);
    out.length = 0;
    cacheHistoryCommand({ runs: '2', json: true }, io, () => history);
    expect(JSON.parse(out.join('\n')).now.counts.status).to.deep.equal({ words: 3, lines: 1 });
    // A whole run last: no now column
    const whole = history.start({ version: '0.106.0', providers: ['lrclib'], paths: ['/m'], planned: 4 });
    history.finish(whole, 'done');
    out.length = 0;
    cacheHistoryCommand({}, io, () => history);
    expect(row('run')).to.not.include('now');
  });

  it('keeps the last KEEP_RUNS runs, the oldest going with their files', () => {
    const ids: number[] = [];
    for (let at = 0; at < KEEP_RUNS + 2; at++) {
      const run = history.start({ version: '0.92.0', providers: ['lrclib'], paths: ['/m'], planned: 1 });
      history.record(run, report('/m/a.mp3', 'lines', { lrclib: 'lines' }, { provider: 'lrclib' }));
      history.finish(run, 'done');
      ids.push(run);
    }
    expect(history.runs(100).map(run => run.id)).to.deep.equal(ids.slice(2));
    expect(history.results(ids[0])).to.deep.equal([]);
    expect(history.results(ids[2])).to.have.length(1);
  });

  it('keeps each file by its whole path, so a run over . and one over the folder by name compare', () => {
    const relative = history.start({ version: '0.92.0', providers: ['lrclib'], paths: [process.cwd()], planned: 1 });
    history.record(relative, report('music/a.mp3', 'lines', { lrclib: 'lines' }, { provider: 'lrclib' }));
    history.finish(relative, 'done');
    expect(history.results(relative).map(result => result.path)).to.deep.equal([`${process.cwd()}/music/a.mp3`]);
  });

  it('reads --json given before history, where commander gives it to cache', async () => {
    const out: string[] = [];
    const data = await mkdtemp(path.join(os.tmpdir(), 'sleeve-history-'));
    const before = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = data;
    try {
      expect(await main(['cache', 'history', '--json'], { out: text => out.push(text), err: () => {} })).to.equal(0);
      expect(await main(['cache', '--json', 'history', '--changes'], { out: text => out.push(text), err: () => {} })).to.equal(0);
      // Refused where nothing prints JSON, wherever it stands
      const err: string[] = [];
      expect(await main(['cache', 'clear', '--json'], { out: text => out.push(text), err: text => err.push(text) })).to.equal(2);
      expect(await main(['cache', '--json', 'fill', data], { out: text => out.push(text), err: text => err.push(text) })).to.equal(2);
      expect(err.join('\n')).to.match(/--json is not for sleeve cache clear/).and.match(/--json is not for sleeve cache fill/);
    } finally {
      if (before === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = before;
      await rm(data, { recursive: true, force: true });
    }
    expect(JSON.parse(out[0])).to.deep.equal({ runs: [] });
    expect(JSON.parse(out[1])).to.deep.equal({ from: null, to: null, changes: [] });
  });

  it('says when no run is kept yet', () => {
    const out: string[] = [];
    const io: Io = { out: text => out.push(text), err: () => {} };
    cacheHistoryCommand({}, io, () => history);
    cacheHistoryCommand({ changes: true, json: true }, io, () => history);
    expect(out[0]).to.equal('No fill runs kept yet: sleeve cache fill keeps each one');
    expect(JSON.parse(out.slice(1).join('\n'))).to.deep.equal({ from: null, to: null, changes: [] });
  });

  it('keeps the library\'s runs however many small ones follow', () => {
    const run = (paths: string[], file: string, limited = false) => {
      const id = history.start({ version: '0.92.0', providers: ['lrclib'], paths, planned: 1, limited });
      history.record(id, report(file, 'words', { lrclib: 'words' }, { provider: 'lrclib' }));
      history.finish(id, 'done');
      return id;
    };
    const replaced = run(['/m'], '/m/a.mp3');
    const whole = run(['/m'], '/m/a.mp3');
    const missing = run(['/m'], '/m/b.mp3', true);
    for (let at = 0; at < KEEP_RUNS + 5; at++) run(['/m/album'], '/m/album/c.mp3');
    const kept = history.runs(100).map(each => each.id);
    expect(kept).to.include.members([whole, missing]);
    expect(kept).to.not.include(replaced);
    expect([...history.latestStatus().keys()]).to.have.members(['/m/a.mp3', '/m/b.mp3', '/m/album/c.mp3']);
  });
});
