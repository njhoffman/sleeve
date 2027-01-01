import { expect } from 'chai';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cacheFillCommand } from '../../src/cli/cache.ts';
import { main } from '../../src/cli/program.ts';
import type { Io } from '../../src/cli/output.ts';
import { LyricsCache } from '../../src/core/cache.ts';
import { queryForFile } from '../../src/core/fetchLyrics.ts';
import { answerKind, fillFiles, type FillReport } from '../../src/core/fill.ts';
import { FillHistory } from '../../src/core/fillHistory.ts';
import { TrackPrefs } from '../../src/core/prefs.ts';
import type { Provider } from '../../src/core/providers/provider.ts';
import type { Candidate, Lyrics, ScoredCandidate, TrackQuery } from '../../src/core/types.ts';
import { fakeFetch, fixture } from '../helpers/fetch.ts';
import { writeTaggedMp3 } from '../helpers/id3.ts';

const lines: Lyrics = { synced: true, instrumental: false, lines: [{ time: 500, text: 'la la' }, { time: 1500, text: 'da da' }] };
const worded: Lyrics = {
  synced: true, instrumental: false, lines: [
    { time: 500, text: 'la la', words: [{ time: 500, text: 'la ' }, { time: 800, text: 'la' }] },
    { time: 1500, text: 'da da', words: [{ time: 1500, text: 'da ' }, { time: 1800, text: 'da' }] }
  ]
};

// An online provider answering by title, counting what it is asked
function online(name: string, answers: Record<string, Lyrics>, asked: string[], words = true): Provider {
  return {
    name, local: false, words,
    async search(query: TrackQuery): Promise<Candidate[]> {
      asked.push(`${name}:${query.title}`);
      const lyrics = answers[query.title];
      return lyrics ? [{ provider: name, id: query.title, track: { artist: query.artist, title: query.title }, lyrics }] : [];
    }
  };
}

describe('sleeve cache fill', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-fill-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('looks each file up as playback would, word times included, stores the answers, and asks nothing twice', async () => {
    const files = [];
    for (const title of ['Worded', 'Lines', 'Nothing']) files.push(await writeTaggedMp3(path.join(dir, `${title}.mp3`), { artist: 'Artist', title }));
    await writeFile(path.join(dir, 'untagged.mp3'), Buffer.alloc(0));
    files.push(path.join(dir, 'untagged.mp3'));
    const asked: string[] = [];
    const providers = [
      online('lrclib', { Lines: lines }, asked),
      online('netease', { Worded: worded }, asked)
    ];
    const cache = new LyricsCache(':memory:');
    const reports: FillReport[] = [];
    const counts = await fillFiles(files, { providers, cache, delayMs: 0, jobs: 2, onFile: report => reports.push(report) });
    // In the files' order, whichever finished first
    expect(reports.map(report => [path.basename(report.file), report.status])).to.deep.equal([
      ['Worded.mp3', 'words'], ['Lines.mp3', 'lines'], ['Nothing.mp3', 'none'], ['untagged.mp3', 'skipped']
    ]);
    expect(reports[0].detail).to.equal('netease Worded');
    // What each provider had, and where the lyrics shown come from
    expect(reports.map(report => [report.answers, report.source])).to.deep.equal([
      [{ lrclib: 'none', netease: 'words' }, { provider: 'netease' }],
      [{ lrclib: 'lines', netease: 'none' }, { provider: 'lrclib' }],
      [{ lrclib: 'none', netease: 'none' }, undefined],
      [undefined, undefined]
    ]);
    expect(counts).to.include({ words: 1, lines: 1, none: 1, skipped: 1, failed: 0 });
    expect(asked).to.have.length(6);
    // Again: every answer is read from sleeve.db
    asked.length = 0;
    await fillFiles(files, { providers, cache, delayMs: 0 });
    expect(asked).to.deep.equal([]);
    cache.close();
  });

  it('honors marks, names a lender of words, and stops after --limit files', async () => {
    const files = [];
    for (const title of ['Marked', 'Lent', 'Later']) files.push(await writeTaggedMp3(path.join(dir, `${title}.mp3`), { artist: 'Artist', title }));
    const prefs = new TrackPrefs(':memory:');
    prefs.setMark(await queryForFile(files[0]), 'instrumental');
    const asked: string[] = [];
    // A pick without words borrows them from a provider that has them
    const picked: Candidate = { provider: 'lrclib', id: 'p', track: { artist: 'Artist', title: 'Lent' }, lyrics: lines };
    prefs.setPick(await queryForFile(files[1]), picked);
    const providers = [online('lrclib', {}, asked), online('netease', { Lent: worded }, asked)];
    const reports: FillReport[] = [];
    await fillFiles(files, { providers, prefs, cache: new LyricsCache(':memory:'), delayMs: 0, jobs: 1, limit: 2, onFile: report => reports.push(report) });
    expect(reports.map(report => [path.basename(report.file), report.status, report.detail])).to.deep.equal([
      ['Marked.mp3', 'instrumental', 'marked by you'],
      ['Lent.mp3', 'words', 'lrclib p; words from netease']
    ]);
    expect(asked.some(call => call.endsWith(':Later'))).to.equal(false);
    prefs.close();
  });

  it('stops when the network looks down, says so, and exits 1', async function () {
    // 1.4 s of it is LRCLIB's rate limit, two gaps of 700 ms, which leaves a slow CI runner little of mocha's 2 s
    this.timeout(10_000);
    for (const name of ['a', 'b', 'c', 'd', 'e']) await writeTaggedMp3(path.join(dir, `${name}.mp3`), { artist: 'Artist', title: name });
    const out: string[] = [];
    const err: string[] = [];
    const io: Io = { out: text => out.push(text), err: text => err.push(text) };
    const fetch = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'EAI_AGAIN' } }); }) as unknown as typeof globalThis.fetch;
    const cache = new LyricsCache(':memory:');
    const status = await cacheFillCommand([dir], { prefs: false, delay: '0', jobs: '1', providers: 'lrclib' }, io, { fetch, cache });
    expect(status).to.equal(1);
    expect(out.filter(line => line.startsWith('offline'))).to.have.length(3);
    expect(err[0]).to.equal('Looking up 5 files; answers stored before are read, not asked for again');
    expect(err.join('\n')).to.match(/Stopped: 3 offline in /);
    expect(err.join('\n')).to.include('The network looks down');
    // Nothing stored for a provider that could not be asked
    expect(cache.stats().answers).to.equal(0);
  });

  it('takes the network as down with a provider left out (no API key), counting only those asked', async () => {
    const files = [];
    for (const title of ['a', 'b', 'c', 'd']) files.push(await writeTaggedMp3(path.join(dir, `${title}.mp3`), { artist: 'Artist', title }));
    const offline = (name: string): Provider => ({
      name, local: false,
      async search() { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'EAI_AGAIN' } }); }
    });
    const keyless: Provider = { name: 'musixmatch', local: false, unavailable: () => 'no API key', async search() { return []; } };
    const reports: FillReport[] = [];
    let down = false;
    await fillFiles(files, {
      providers: [offline('lrclib'), offline('netease'), keyless], cache: new LyricsCache(':memory:'),
      delayMs: 0, jobs: 1, onNetworkDown: () => { down = true; }, onFile: report => reports.push(report)
    });
    expect(down).to.equal(true);
    expect(reports.map(report => report.status)).to.deep.equal(['offline', 'offline', 'offline']);
  });

  it('names the files a provider failed for, counts them, and asks it again on the next run', async function () {
    // LRCLIB's own gap (700 ms) between its six calls
    this.timeout(10_000);
    for (const name of ['found', 'failing']) await writeTaggedMp3(path.join(dir, `${name}.mp3`), { artist: 'Artist', title: name });
    const out: string[] = [];
    const err: string[] = [];
    const io: Io = { out: text => out.push(text), err: text => err.push(text) };
    const record = fixture('lrclib/get-death-cab-interior-decorator.json');
    let failing = true;
    const fake = fakeFetch([
      { match: /\/api\/get\?.*track_name=found/, body: record },
      { match: /\/api\/search\?.*track_name=found/, body: [] }
    ]);
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => failing && String(input).includes('track_name=failing')
      ? new Response('{"message":"down"}', { status: 500 }) : fake.fetch(input, init)) as typeof globalThis.fetch;
    const cache = new LyricsCache(':memory:');
    const options = { prefs: false, delay: '0', jobs: '1', providers: 'lrclib' };
    expect(await cacheFillCommand([dir], options, io, { fetch, cache })).to.equal(0);
    // Only the file short of an answer has its line without --verbose
    expect(out).to.have.length(1);
    expect(out[0]).to.match(/^none +failing\.mp3 +\(lrclib failed: .*500/);
    expect(err.at(-2)).to.match(/^2 none in /);
    expect(err.at(-1)).to.match(/1 file short of a provider that failed \(lrclib 1\): run again to ask it again/);
    failing = false;
    out.length = 0;
    err.length = 0;
    expect(await cacheFillCommand([dir], options, io, { fetch, cache })).to.equal(0);
    expect(out).to.deep.equal([]);
    expect(err.at(-1)).to.match(/^2 none in /);
    expect(fake.calls.filter(call => call.url.includes('track_name=failing'))).to.have.length.above(0);
    cache.close();
  });

  it('takes one provider out of reach for that provider failing, not the network down', async () => {
    const files = [];
    for (const title of ['a', 'b', 'c', 'd']) files.push(await writeTaggedMp3(path.join(dir, `${title}.mp3`), { artist: 'Artist', title }));
    const blocked: Provider = {
      name: 'netease', local: false,
      async search() { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }
    };
    const reports: FillReport[] = [];
    let down = false;
    await fillFiles(files, {
      providers: [online('lrclib', { a: lines, b: lines, c: lines, d: lines }, []), blocked], cache: new LyricsCache(':memory:'),
      delayMs: 0, jobs: 1, onNetworkDown: () => { down = true; }, onFile: report => reports.push(report)
    });
    expect(down).to.equal(false);
    expect(reports.map(report => report.status)).to.deep.equal(['lines', 'lines', 'lines', 'lines']);
    expect(reports[0].failedProviders).to.deep.equal(['netease']);
    expect(reports[0].answers).to.deep.equal({ lrclib: 'lines', netease: 'offline' });
  });

  it('refuses bad numbers', async () => {
    const io: Io = { out: () => {}, err: () => {} };
    const error = await cacheFillCommand([dir], { jobs: '0' }, io, { cache: new LyricsCache(':memory:') }).catch(caught => caught);
    expect(error.message).to.equal('Invalid --jobs: 0 (a whole number from 1)');
    // Through main, a usage error (2)
    const err: string[] = [];
    expect(await main(['cache', 'fill', dir, '--jobs', '0'], { out: () => {}, err: text => err.push(text) })).to.equal(2);
    expect(err.at(-1)).to.equal('Error: Invalid --jobs: 0 (a whole number from 1)');
  });

  it('prints every file with --verbose, in the files\' order', async function () {
    // LRCLIB's own gap (700 ms) between its calls
    this.timeout(10_000);
    for (const title of ['a', 'b']) await writeTaggedMp3(path.join(dir, `${title}.mp3`), { artist: 'Artist', title });
    const out: string[] = [];
    const err: string[] = [];
    const io: Io = { out: text => out.push(text), err: text => err.push(text) };
    const quiet = (async () => new Response('', { status: 404 })) as unknown as typeof globalThis.fetch;
    const cache = new LyricsCache(':memory:');
    expect(await cacheFillCommand([dir], { prefs: false, delay: '0', providers: 'lrclib', verbose: true }, io, { fetch: quiet, cache })).to.equal(0);
    expect(out).to.deep.equal(['none         a.mp3', 'none         b.mp3']);
    expect(err.at(-1)).to.match(/^2 none in /);
    // Kept as a run, with what each file found
    const [run] = new FillHistory(cache.database).runs();
    expect(run).to.deep.include({ providers: ['lrclib'], paths: [dir], planned: 2, limited: false, files: 2, ended: 'done' });
    expect(run.counts).to.deep.equal({ status: { none: 2 }, source: {}, wordsFrom: {}, answers: { lrclib: { none: 2 } } });
  });

  it('looks up with --missing only the files the newest runs found without word times, and new ones', async function () {
    // LRCLIB's own gap (700 ms) between its calls
    this.timeout(10_000);
    for (const title of ['a', 'b', 'c', 'd']) await writeTaggedMp3(path.join(dir, `${title}.mp3`), { artist: 'Artist', title });
    const cache = new LyricsCache(':memory:');
    const history = new FillHistory(cache.database);
    const at = (name: string) => path.join(dir, `${name}.mp3`);
    // a had lines, then words; b words, then lines (the newest run wins); c is instrumental; d no run looked up
    const older = history.start({ version: '0.92.0', providers: ['lrclib'], paths: [dir], planned: 2 });
    history.record(older, { file: at('a'), status: 'lines' });
    history.record(older, { file: at('b'), status: 'words' });
    history.finish(older, 'done');
    const newer = history.start({ version: '0.92.0', providers: ['lrclib'], paths: [dir], planned: 3 });
    history.record(newer, { file: at('a'), status: 'words' });
    history.record(newer, { file: at('b'), status: 'lines' });
    history.record(newer, { file: at('c'), status: 'instrumental' });
    history.finish(newer, 'stopped');
    const out: string[] = [];
    const err: string[] = [];
    const io: Io = { out: text => out.push(text), err: text => err.push(text) };
    const quiet = (async () => new Response('', { status: 404 })) as unknown as typeof globalThis.fetch;
    expect(await cacheFillCommand([dir], { prefs: false, delay: '0', providers: 'lrclib', verbose: true, missing: true }, io, { fetch: quiet, cache })).to.equal(0);
    expect(out).to.deep.equal(['none         b.mp3', 'none         d.mp3']);
    expect(err[0]).to.equal('Looking up 2 files (2 left out, found with word times or instrumental); answers stored before are read, not asked for again');
    // Kept as a run that left files out, so cache history --changes does not take a and c as gone
    const run = history.runs().at(-1)!;
    expect(run).to.deep.include({ planned: 2, limited: true, files: 2, ended: 'done' });
    expect(history.latestStatus().get(at('b'))).to.equal('none');
    cache.close();
  });

  it('sorts what a provider had: its richest fitting answer, rejected, none, failed, offline or limited', () => {
    const candidate = (lyrics: Lyrics, score = 1) => ({ provider: 'p', id: '1', track: { artist: 'A', title: 'T' }, lyrics, score }) as ScoredCandidate;
    const plain: Lyrics = { synced: false, instrumental: false, lines: [{ time: null, text: 'la' }] };
    const instrumental: Lyrics = { synced: false, instrumental: true, lines: [] };
    expect(answerKind({ provider: 'p', candidates: [candidate(plain), candidate(worded), candidate(lines)] })).to.equal('words');
    expect(answerKind({ provider: 'p', candidates: [candidate(plain), candidate(worded, 0.3)] })).to.equal('unsynced');
    expect(answerKind({ provider: 'p', candidates: [candidate(instrumental)] })).to.equal('instrumental');
    expect(answerKind({ provider: 'p', candidates: [candidate(lines, 0.3)] })).to.equal('rejected');
    // Reported as not this song's words: kept out as ranking keeps it out
    expect(answerKind({ provider: 'p', candidates: [{ ...candidate(lines), reported: 'wrong' }] })).to.equal('rejected');
    expect(answerKind({ provider: 'p', candidates: [] })).to.equal('none');
    expect(answerKind({ provider: 'p', failed: true, offline: false })).to.equal('failed');
    expect(answerKind({ provider: 'p', failed: true, offline: true })).to.equal('offline');
    expect(answerKind({ provider: 'p', limited: true })).to.equal('limited');
  });
});
