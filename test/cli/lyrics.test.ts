import { expect } from 'chai';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { main } from '../../src/cli/program.ts';
import { defaultDatabasePath } from '../../src/core/db.ts';
import { ProviderQuota } from '../../src/core/quota.ts';
import { lyricsCommand } from '../../src/cli/lyrics.ts';
import { fakeFetch, fixture } from '../helpers/fetch.ts';
import { writeTaggedMp3 } from '../helpers/id3.ts';
import { describeCandidate, type Io, parseDuration } from '../../src/cli/output.ts';

describe('sleeve lyrics', () => {
  let out: string[], err: string[], io: Io, dir: string, savedData: string | undefined;
  beforeEach(async () => {
    out = []; err = [];
    io = { out: text => out.push(text), err: text => err.push(text) };
    dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-cli-'));
    // Each test gets its own database, so stored answers never leak between tests
    savedData = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = path.join(dir, 'data');
  });
  afterEach(async () => {
    process.env.XDG_DATA_HOME = savedData;
    await rm(dir, { recursive: true, force: true });
  });

  const lrclib = (routes: Parameters<typeof fakeFetch>[0]) => fakeFetch(routes);
  const deathCab = fixture('lrclib/get-death-cab-interior-decorator.json');

  it('says where a candidate\'s word times come from: its own, lent, or estimated', () => {
    const base = { provider: 'netease', id: '2', track: { artist: 'A', title: 'T', durationMs: 185_000 }, score: 0.9, detail: { title: 1, artist: 1, album: null, duration: null } };
    const lines = [{ time: 1000, text: 'one' }];
    const worded = [{ time: 1000, text: 'one', words: [{ time: 1000, text: 'one' }] }];
    expect(describeCandidate({ ...base, lyrics: { synced: true, instrumental: false, lines } })).to.equal('netease: A - T 3:05, synced, 1 line, score 0.90');
    expect(describeCandidate({ ...base, lyrics: { synced: true, instrumental: false, lines } }, undefined, true)).to.equal('netease: A - T 3:05, synced, 1 line, words estimated, score 0.90');
    expect(describeCandidate({ ...base, lyrics: { synced: true, instrumental: false, lines: worded } })).to.equal('netease: A - T 3:05, synced, 1 line, word timing, score 0.90');
    expect(describeCandidate({ ...base, lyrics: { synced: true, instrumental: false, lines: worded }, wordsFrom: { provider: 'lrclib', id: '5' } })).to.equal('netease: A - T 3:05, synced, 1 line, word timing from lrclib, score 0.90');
  });

  it('parses durations in seconds or m:ss', () => {
    expect(parseDuration('177')).to.equal(177000);
    expect(parseDuration('2:57.5')).to.equal(177500);
    expect(() => parseDuration('soon')).to.throw('Invalid duration: soon');
  });

  it('prints the best LRC to stdout and its source to stderr', async () => {
    const fake = lrclib([{ match: /\/api\/get\?/, body: deathCab }]);
    const code = await lyricsCommand(undefined, { artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', duration: '2:57' }, io, { fetch: fake.fetch });
    expect(code).to.equal(0);
    expect(err).to.deep.equal(['lrclib: Death Cab for Cutie - Death of an Interior Decorator (Transatlanticism) 2:57, synced, 21 lines, score 1.00']);
    expect(out[0].split('\n')[0]).to.equal('[00:18.73]You were the mother of three girls so sweet');
  });

  it('prints plain text, every candidate, or JSON', async () => {
    const fake = lrclib([{ match: /\/api\/get\?/, body: deathCab }]);
    const options = { artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', duration: '177' };
    await lyricsCommand(undefined, { ...options, format: 'plain' }, io, { fetch: fake.fetch });
    expect(out.at(-1)!.split('\n')[0]).to.equal('You were the mother of three girls so sweet');
    await lyricsCommand(undefined, { ...options, all: true }, io, { fetch: fake.fetch });
    expect(out.at(-1)).to.match(/^1 lrclib:321980  lrclib: Death Cab for Cutie .* score 1\.00, cached$/);
    await lyricsCommand(undefined, { ...options, json: true }, io, { fetch: fake.fetch });
    const json = JSON.parse(out.at(-1)!);
    expect(json.query).to.deep.equal({ artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', durationMs: 177000 });
    expect(json.best.provider).to.equal('lrclib');
  });

  it('prints one row per word with --words, TSV or JSON, the source\'s own times or estimated', async () => {
    const wordSynced = fixture('lrclib/get-word-synced.json');
    const timed = lrclib([{ match: /\/api\/get\?/, body: wordSynced }]);
    const options = { artist: 'Placeholder Artist', title: 'Placeholder Title', duration: '310', words: true, cache: false };
    expect(await lyricsCommand(undefined, options, io, { fetch: timed.fetch })).to.equal(0);
    const [start, end, line, timing, text] = out[0].split('\t');
    expect({ line, timing, text }).to.deep.equal({ line: '0', timing: 'source', text: 'word1' });
    expect(Number(start)).to.be.closeTo(28_200, 1000);
    expect(Number(end)).to.be.greaterThan(Number(start));
    out = [];
    await lyricsCommand(undefined, { ...options, json: true }, io, { fetch: timed.fetch });
    const rows = JSON.parse(out.at(-1)!);
    expect(rows[0]).to.include({ line: 0, timing: 'source', text: 'word1' });
    expect(rows.every((row: { start: number; end: number }) => row.end >= row.start)).to.equal(true);

    // A record without word times: estimated, from its line times
    out = [];
    const plain = lrclib([{ match: /\/api\/get\?/, body: deathCab }]);
    await lyricsCommand(undefined, { artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', duration: '177', words: true, cache: false }, io, { fetch: plain.fetch });
    expect(out[0].split('\t')).to.deep.equal(['18730', out[0].split('\t')[1], '0', 'estimate', 'You']);
  });

  it('uses a file\'s tags and prefers its own synced lyrics, going online only to ask for word times', async () => {
    const file = await writeTaggedMp3(path.join(dir, 'song.mp3'), { artist: 'A', title: 'T', synced: [{ time: 1000, text: 'Mine' }] });
    const fake = lrclib([]);
    expect(await lyricsCommand(file, {}, io, { fetch: fake.fetch })).to.equal(0);
    expect(out).to.deep.equal(['[00:01.00]Mine']);
    expect(err[0]).to.match(/^embedded: A - T 0:03, synced, 1 line, score 1\.00$/);
    // The providers with word times: LRCLIB and NetEase (its search, which finds nothing here); Musixmatch has no key
    expect(fake.calls.map(call => new URL(call.url).host).sort()).to.deep.equal(['lrclib.net', 'lrclib.net', 'music.163.com']);
  });

  it('reads a sidecar .lrc, and limits the providers to the ones named', async () => {
    const file = await writeTaggedMp3(path.join(dir, 'song.mp3'), { artist: 'A', title: 'T' });
    await writeFile(path.join(dir, 'song.lrc'), '[00:02.00]Sidecar');
    const fake = lrclib([]);
    await lyricsCommand(file, { providers: 'sidecar' }, io, { fetch: fake.fetch });
    expect(out).to.deep.equal(['[00:02.00]Sidecar']);
    const error = await lyricsCommand(file, { providers: 'sidecar,spotify' }, io).catch(caught => caught);
    expect(error.message).to.equal('Unknown provider: spotify (known: sidecar, embedded, lrclib, musixmatch, netease)');
    // Named, but without its key (the tests run with none)
    const keyless = await lyricsCommand(file, { providers: 'musixmatch' }, io).catch(caught => caught);
    expect(keyless.message).to.match(/^musixmatch has no API key: set MUSIXMATCH_API_KEY or put one in /);
  });

  it('exits 1 with the reasons when nothing matches', async () => {
    const fake = lrclib([{ match: /lrclib/, status: 503, body: fixture('lrclib/overloaded.json') }]);
    const code = await lyricsCommand(undefined, { artist: 'Nobody', title: 'Nothing', providers: 'lrclib', timeout: '0.05' }, io, { fetch: fake.fetch });
    expect(code).to.equal(1);
    expect(err[0]).to.equal('No lyrics found for Nobody - Nothing');
    expect(err[1]).to.match(/^ {2}lrclib failed: (timed out|LRCLIB answered 503)/);
  });

  it('stores online answers in the user\'s database, and skips it with --no-cache or asks again with --refresh', async () => {
    // Each lookup asks get, then searches for word times (the record has none): count the lookups by get
    const fake = lrclib([{ match: /\/api\/get\?/, body: deathCab }, { match: /\/api\/search\?/, body: [] }]);
    const lookups = () => fake.calls.filter(call => call.url.includes('/api/get?')).length;
    const options = { artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', duration: '177', providers: 'lrclib' };
    await lyricsCommand(undefined, options, io, { fetch: fake.fetch });
    await lyricsCommand(undefined, options, io, { fetch: fake.fetch });
    expect(lookups()).to.equal(1);
    expect(err.at(-1)).to.match(/score 1\.00, cached$/);

    await lyricsCommand(undefined, { ...options, cache: false }, io, { fetch: fake.fetch });
    await lyricsCommand(undefined, { ...options, refresh: true }, io, { fetch: fake.fetch });
    expect(lookups()).to.equal(3);
    expect(err.at(-1)).to.match(/score 1\.00$/);

    expect(await main(['cache'], io)).to.equal(0);
    expect(out.at(-2)).to.equal(`${path.join(dir, 'data', 'sleeve', 'sleeve.db')}: 1 answers, 1 with lyrics, 0 without`);
    expect(out.at(-1)).to.equal('  lrclib: 1 with lyrics, 0 without');
    expect(await main(['cache', '--json'], io)).to.equal(0);
    expect(JSON.parse(out.at(-1)!)).to.include({ answers: 1, found: 1, notFound: 0 });
    expect(await main(['cache', 'clear', '--not-found'], io)).to.equal(0);
    expect(out.at(-1)).to.equal('Removed 0 "none" answers');
    expect(await main(['cache', 'clear', '-p', 'LRCLIB'], io)).to.equal(0);
    expect(out.at(-1)).to.equal('Removed 1 answers from lrclib');
  });

  it('shows today\'s calls to each provider, and those left out for the day', async () => {
    const quota = new ProviderQuota(defaultDatabasePath());
    quota.take('musixmatch', 'matcher');
    quota.take('musixmatch', 'lyrics');
    quota.exhaust('musixmatch', 'Musixmatch answered 402: the plan\'s daily limit is reached');
    quota.close();
    expect(await main(['cache'], io)).to.equal(0);
    expect(out.at(-2)).to.equal('  musixmatch today: 2 calls: 1 lyrics, 1 matcher (limits 20000, 2000 lyrics)');
    expect(out.at(-1)).to.match(/^ {2}musixmatch left out until \d{4}-\d\d-\d\d 00:00 UTC: Musixmatch answered 402: the plan's daily limit is reached$/);
    expect(await main(['cache', '--json'], io)).to.equal(0);
    expect(JSON.parse(out.at(-1)!).today.calls).to.deep.equal({ musixmatch: { lyrics: 1, matcher: 1 } });
  });

  it('reports bad usage through main with an exit code', async () => {
    expect(await main(['lyrics'], io)).to.equal(2);
    expect(err.at(-1)).to.equal('Error: Give a file, or --artist and --title');
    expect(await main(['lyrics', '-a', 'A', '-t', 'T', '--format', 'xml'], io)).to.equal(2);
    expect(err.at(-1)).to.equal('Error: Invalid format: xml (use lrc or plain)');
    expect(await main(['--version'], io)).to.equal(0);
    expect(out.at(-1)).to.match(/^\d+\.\d+\.\d+$/);
    // commander's own usage errors exit 2 as well, and help 0
    expect(await main(['nope'], io)).to.equal(2);
    expect(await main(['lyrics', '--bogus'], io)).to.equal(2);
    expect(await main(['lyrics', '--format'], io)).to.equal(2);
    expect(await main(['cache', 'clear', 'extra'], io)).to.equal(2);
    expect(await main([], io)).to.equal(2);
    expect(await main(['lyrics', '--help'], io)).to.equal(0);
    // sleeved not running is 3, apart from usage (2 before 0.87.0; backdrop reads ctl's status by version)
    const nowhere = '/nonexistent/sleeve-test/sleeved.sock';
    expect(await main(['ctl', 'nudge', '+100', '--socket', nowhere], io)).to.equal(3);
    expect(err.at(-1)).to.equal(`Error: sleeved is not running (nothing answers at ${nowhere})`);
    expect(await main(['now', '--once', '--daemon', '--socket', nowhere], io)).to.equal(3);
    expect(await main(['ctl', 'nudge', '--socket', nowhere], io)).to.equal(2);
    // Anything else that fails is 1: a data directory that cannot be made is no usage error (2 before 0.90.0)
    // Under a regular file (ENOTDIR), not under /proc: Node 24.22's recursive mkdirSync loops for ever there
    const blocker = path.join(dir, 'not-a-directory');
    await writeFile(blocker, '');
    process.env.XDG_DATA_HOME = path.join(blocker, 'sleeve-test');
    expect(await main(['cache'], io)).to.equal(1);
    expect(err.at(-1)).to.match(/^Error: .*not-a-directory/);
  });
});
