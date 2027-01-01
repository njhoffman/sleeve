import { expect } from 'chai';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Io } from '../../src/cli/output.ts';
import { forBatch, tagCommand } from '../../src/cli/tag.ts';
import { SleeveDatabase } from '../../src/core/db.ts';
import { DEFAULT_PROVIDERS } from '../../src/core/fetchLyrics.ts';
import type { ProviderContext } from '../../src/core/providers/provider.ts';
import { musicMetadataReader } from '../../src/core/tags/musicMetadata.ts';
import { TagFallbacks, TagRetries } from '../../src/core/retries.ts';
import { readLyricsTag } from '../../src/core/tags/lyricsTag.ts';
import { fakeFetch, fixture } from '../helpers/fetch.ts';
import { writeTaggedMp3 } from '../helpers/id3.ts';

describe('sleeve tag providers', () => {
  it('asks LRCLIB once when it is overloaded, leaving the retry to a later run, and keeps the other providers', async () => {
    const providers = forBatch(DEFAULT_PROVIDERS);
    expect(providers.map(provider => provider.name)).to.deep.equal(DEFAULT_PROVIDERS.map(provider => provider.name));
    expect(providers.filter(provider => provider.name !== 'lrclib')).to.deep.equal(DEFAULT_PROVIDERS.filter(provider => provider.name !== 'lrclib'));

    const fake = fakeFetch([{ match: /\/api\/get\?/, status: 503, body: fixture('lrclib/overloaded.json') }]);
    const context: ProviderContext = { fetch: fake.fetch, signal: AbortSignal.timeout(5000), userAgent: 'test', tags: musicMetadataReader };
    const lrclib = providers.find(provider => provider.name === 'lrclib')!;
    let error: Error | null = null;
    await lrclib.search({ artist: 'Artist', title: 'Song', durationMs: 200_000 }, context).catch(caught => { error = caught; });
    expect(error!.message).to.include('503');
    expect(fake.calls).to.have.length(1);
  });

  it('keeps LRCLIB\'s rate limit on the batch provider: one request at a time, 700 ms apart', () => {
    expect(forBatch(DEFAULT_PROVIDERS).find(provider => provider.name === 'lrclib')!.rateLimit).to.deep.equal({ host: 'lrclib.net', gapMs: 700, serial: true });
  });
});

describe('sleeve tag with no network', () => {
  it('stops, says so, holds nothing against the files, and exits 1', async function () {
    // 1.4 s of it is LRCLIB's rate limit, two gaps of 700 ms, which leaves a slow CI runner little of mocha's 2 s
    this.timeout(10_000);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-tag-offline-'));
    const database = new SleeveDatabase(path.join(dir, 'sleeve.db'));
    try {
      for (const name of ['a', 'b', 'c', 'd', 'e']) await writeTaggedMp3(path.join(dir, `${name}.mp3`), { artist: 'Artist', title: name });
      const retries = new TagRetries(database);
      const gone = path.join(dir, 'gone.mp3');
      retries.defer(gone, 'x');
      const out: string[] = [];
      const err: string[] = [];
      const io: Io = { out: text => out.push(text), err: text => err.push(text) };
      const fetch = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'EAI_AGAIN' } }); }) as unknown as typeof globalThis.fetch;
      const status = await tagCommand([dir], { cache: false, prefs: false, delay: '0', jobs: '1', providers: 'lrclib' }, io, { retries, fallbacks: new TagFallbacks(database), fetch });
      expect(status).to.equal(1);
      expect(out.filter(line => line.startsWith('offline'))).to.have.length(3);
      expect(err.join('\n')).to.include('Forgot 1 deferred file no run');
      expect(err.join('\n')).to.include('Stopped: 3 offline');
      expect(err.join('\n')).to.include('The network looks down');
      expect(err.join('\n')).to.not.include('Deferred files are asked');
      expect(retries.count()).to.equal(0);
    } finally {
      database.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('sleeve tag --recheck-fallbacks', () => {
  let dir: string, database: SleeveDatabase, fallbacks: TagFallbacks, out: string[], err: string[], io: Io;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-recheck-'));
    database = new SleeveDatabase(':memory:');
    fallbacks = new TagFallbacks(database);
    out = []; err = [];
    io = { out: text => out.push(text), err: text => err.push(text) };
  });
  afterEach(async () => {
    database.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('goes only through the files with a record, and says so when there are none', async () => {
    const recorded = await writeTaggedMp3(path.join(dir, 'a.mp3'), { artist: 'A', title: 'T', unsynced: '[00:01.00]Old' });
    await writeTaggedMp3(path.join(dir, 'b.mp3'), { artist: 'A', title: 'U' });
    const options = { recheckFallbacks: true, write: true, verbose: true, cache: false, prefs: false, providers: 'lrclib' };
    const given = { fallbacks, fetch: fakeFetch([]).fetch };
    expect(await tagCommand([dir], options, io, given)).to.equal(0);
    expect(err.at(-1)).to.equal('no fallbacks recorded here');
    expect(out).to.deep.equal([]);

    fallbacks.record(path.resolve(recorded), 'netease', ['lrclib'], 'something else');
    expect(await tagCommand([dir], options, io, given)).to.equal(0);
    expect(out).to.deep.equal(['has lyrics   a.mp3  (changed since the fallback; left alone)']);
    expect((await readLyricsTag(recorded)).uslt?.text).to.equal('[00:01.00]Old');
    expect(fallbacks.count()).to.equal(0);
  });

  it('finds the files through a symlinked folder, and forgets those gone', async () => {
    const real = path.join(dir, 'real');
    const link = path.join(dir, 'link');
    await mkdir(real);
    await symlink(real, link);
    const recorded = await writeTaggedMp3(path.join(real, 'a.mp3'), { artist: 'A', title: 'T', unsynced: '[00:01.00]Old' });
    fallbacks.record(recorded, 'netease', ['lrclib'], 'something else');
    fallbacks.record(path.join(real, 'gone.mp3'), 'netease', ['lrclib'], 'x');
    fallbacks.record(path.join(dir, 'other', 'gone.mp3'), 'netease', ['lrclib'], 'x');
    await tagCommand([link], { recheckFallbacks: true, verbose: true, cache: false, prefs: false, providers: 'lrclib' }, io, { fallbacks, fetch: fakeFetch([]).fetch });
    expect(out).to.deep.equal(['has lyrics   a.mp3  (changed since the fallback; left alone)']);
    expect(fallbacks.paths().sort()).to.deep.equal([path.join(dir, 'other', 'gone.mp3'), recorded].sort());
  });

  it('refuses --force with it', async () => {
    await tagCommand([dir], { recheckFallbacks: true, force: true }, io, { fallbacks }).then(() => expect.fail('ran'), error => {
      expect(error.message).to.equal('Give --recheck-fallbacks or --force, not both');
    });
  });
});
