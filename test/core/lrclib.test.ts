import { expect } from 'chai';
import { createLrclib, lrclibAppIdFile, LrclibHeldError, MAX_HOLD_WAIT_MS, readLrclibAppId, retryAfterMs, toCandidate, wordSyncedLines, type LrclibRecord } from '../../src/core/providers/lrclib.ts';
import type { ProviderContext } from '../../src/core/providers/provider.ts';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { throttledFetch } from '../../src/core/throttle.ts';
import { fakeFetch, fixture, type Route } from '../helpers/fetch.ts';

const deathCab = fixture('lrclib/get-death-cab-interior-decorator.json') as LrclibRecord;
const search = fixture('lrclib/search-radiohead-right-place.json') as LrclibRecord[];
const overloaded = fixture('lrclib/overloaded.json');
// A word-synced record (The Scientist's, 2026-12-04), its first eight lines with every word replaced by wordN
const wordSynced = fixture('lrclib/get-word-synced.json') as LrclibRecord;
// A record the retry tests get back; their lookups do not want word times (words: false), so no search follows it
const answered: LrclibRecord = { ...deathCab };

describe('LRCLIB provider', () => {
  const provider = createLrclib({ retryDelayMs: 1, appId: () => null });

  describe('the application id', () => {
    it('is sent on every request when there is one, and read once', async () => {
      let reads = 0;
      const named = createLrclib({ appId: () => { reads++; return 'app-1'; } });
      const { context: ctx, calls } = context([{ match: /\/api\/get\?/, status: 404 }, { match: /\/api\/search\?/, body: search }]);
      await named.search(query, ctx);
      await named.search(query, ctx);
      expect(calls.map(call => call.headers['Lrclib-App-Id'])).to.deep.equal(['app-1', 'app-1', 'app-1', 'app-1']);
      expect(reads).to.equal(1);
    });

    it('is left out when there is none', async () => {
      const { context: ctx, calls } = context([{ match: /\/api\/get\?/, body: deathCab }]);
      await provider.search(query, ctx);
      expect(calls[0].headers).to.not.have.property('Lrclib-App-Id');
    });

    it('comes from the first line of a file in the config directory', async () => {
      const folder = await mkdtemp(path.join(os.tmpdir(), 'sleeve-lrclib-'));
      const file = lrclibAppIdFile({ XDG_CONFIG_HOME: folder });
      expect(file).to.equal(path.join(folder, 'sleeve', 'lrclib-app-id'));
      expect(readLrclibAppId(file)).to.equal(null);
      await mkdir(path.dirname(file));
      await writeFile(file, '  app-2  \nanything else\n');
      expect(readLrclibAppId(file)).to.equal('app-2');
      await writeFile(file, '\n');
      expect(readLrclibAppId(file)).to.equal(null);
      await rm(folder, { recursive: true });
    });
  });

  function context(routes: Route[]) {
    const fake = fakeFetch(routes);
    const value: ProviderContext = {
      fetch: fake.fetch, signal: new AbortController().signal, userAgent: 'sleeve-test',
      tags: { read: async () => { throw new Error('not used'); } }
    };
    return { context: value, calls: fake.calls };
  }

  const query = { artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', album: 'Transatlanticism', durationMs: 176_600 };

  it('asks /api/get with the duration in seconds and returns its record as a synced candidate', async () => {
    const { context: ctx, calls } = context([{ match: /\/api\/get\?/, body: deathCab }]);
    const [candidate, ...rest] = await provider.search(query, ctx);
    expect(rest).to.deep.equal([]);
    const url = new URL(calls[0].url);
    expect(url.pathname).to.equal('/api/get');
    expect(Object.fromEntries(url.searchParams)).to.deep.equal({
      artist_name: 'Death Cab for Cutie', track_name: 'Death of an Interior Decorator', album_name: 'Transatlanticism', duration: '177'
    });
    expect(calls[0].headers['User-Agent']).to.equal('sleeve-test');
    expect(candidate.track).to.deep.equal({ artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', album: 'Transatlanticism', durationMs: 177000 });
    expect(candidate).to.include({ provider: 'lrclib', id: '321980' });
    expect(candidate.lyrics.synced).to.equal(true);
    expect(candidate.lyrics.lines[0]).to.deep.equal({ time: 18730, text: 'You were the mother of three girls so sweet' });
  });

  it('searches when get misses, and only searches without a duration', async () => {
    const missed = context([{ match: /\/api\/get\?/, status: 404, body: { message: 'Failed to find specified track' } }, { match: /\/api\/search\?/, body: search }]);
    const candidates = await provider.search({ artist: 'Radiohead', title: 'Everything In Its Right Place', durationMs: 251_000 }, missed.context);
    expect(missed.calls.map(call => new URL(call.url).pathname)).to.deep.equal(['/api/get', '/api/search']);
    expect(candidates.map(item => item.track.durationMs)).to.deep.equal([251000, 251000, 328000, 429000]);

    const noDuration = context([{ match: /\/api\/search\?/, body: search }]);
    await provider.search({ artist: 'Radiohead', title: 'Everything In Its Right Place' }, noDuration.context);
    expect(noDuration.calls.map(call => new URL(call.url).pathname)).to.deep.equal(['/api/search']);
  });

  it('searches once more without the title\'s suffixes when nothing is found under it as it is', async () => {
    const titled = { ...query, title: `${query.title} - 2011 Remaster` };
    const titles = (calls: Array<{ url: string }>) => calls.filter(call => call.url.includes('/search')).map(call => new URL(call.url).searchParams.get('track_name'));
    const found = context([{ match: /\/api\/get\?/, status: 404 }, { match: /\/api\/search\?.*Remaster/, body: [] }, { match: /\/api\/search\?/, body: [deathCab] }]);
    expect((await provider.search(titled, found.context)).map(candidate => candidate.id)).to.deep.equal([String(deathCab.id)]);
    expect(titles(found.calls)).to.deep.equal([titled.title, query.title]);
    // Found as it is, or nothing to take off: asked once
    const asIs = context([{ match: /\/api\/get\?/, status: 404 }, { match: /\/api\/search\?/, body: [deathCab] }]);
    await provider.search(titled, asIs.context);
    expect(titles(asIs.calls)).to.deep.equal([titled.title]);
    const bare = context([{ match: /\/api\/get\?/, status: 404 }, { match: /\/api\/search\?/, body: [] }]);
    expect(await provider.search(query, bare.context)).to.deep.equal([]);
    expect(titles(bare.calls)).to.deep.equal([query.title]);
  });

  describe('Retry-After', () => {
    // A clock the test moves; sleeping moves it too
    const clocked = (retries: number) => {
      let clock = 1_000_000;
      const slept: number[] = [];
      const lrclib = createLrclib({ retries, retryDelayMs: 1000, now: () => clock, random: () => 0.5, sleep: async ms => { slept.push(ms); clock += ms; } });
      return { lrclib, slept, advance: (ms: number) => { clock += ms; } };
    };
    const limited = { message: 'Too many requests from this IP address.', name: 'RateLimitExceeded', statusCode: 429, scope: 'ip' };

    it('sends nothing until it has run out, with jitter, after a 429 that says how long', async () => {
      const { lrclib, advance } = clocked(0);
      const busy = context([{ match: /\/api\/get\?/, sequence: [{ status: 429, body: limited, headers: { 'Retry-After': '20' } }, { status: 200, body: answered }] }]);
      busy.context.words = false;
      expect((await lrclib.search(query, busy.context).catch(caught => caught)).status).to.equal(429);
      // 20 s and 15% of it (random 0.5 of the 30%): nothing is sent before 23 s, and 5.1 s before is too long to wait
      advance(17_900);
      const held = await lrclib.search(query, busy.context).catch(caught => caught);
      expect(held).to.be.instanceOf(LrclibHeldError);
      expect(busy.calls).to.have.length(1);
      advance(5200);
      expect(await lrclib.search(query, busy.context)).to.have.length(1);
      expect(busy.calls).to.have.length(2);
    });

    it('waits out a short hold instead of failing, as after a 503 that asks for a second', async () => {
      const { lrclib, slept } = clocked(0);
      const busy = context([{ match: /\/api\/get\?/, sequence: [{ status: 503, body: overloaded, headers: { 'Retry-After': '1' } }, { status: 200, body: answered }] }]);
      busy.context.words = false;
      expect((await lrclib.search(query, busy.context).catch(caught => caught)).status).to.equal(503);
      // 1 s and 15% of it
      expect(await lrclib.search(query, busy.context)).to.have.length(1);
      expect(slept).to.deep.equal([1150]);
      expect(busy.calls).to.have.length(2);
    });

    it('fails without asking when a hold has more than MAX_HOLD_WAIT_MS left, and waits once it has less', async () => {
      const { lrclib, slept, advance } = clocked(0);
      const busy = context([{ match: /\/api\/get\?/, sequence: [{ status: 429, body: limited, headers: { 'Retry-After': '10' } }, { status: 200, body: answered }] }]);
      await lrclib.search(query, busy.context).catch(() => undefined);
      // Held until 11.5 s: 6.5 s left, then 5 s
      advance(5000);
      expect(await lrclib.search(query, busy.context).catch(caught => caught)).to.be.instanceOf(LrclibHeldError);
      advance(1500);
      expect(await lrclib.search(query, busy.context)).to.have.length(1);
      expect(slept).to.deep.equal([MAX_HOLD_WAIT_MS]);
    });

    it('stops waiting for a hold when the lookup is cancelled', async () => {
      const lrclib = createLrclib({ retries: 0 });
      const busy = context([{ match: /\/api\/get\?/, sequence: [{ status: 503, body: overloaded, headers: { 'Retry-After': '3' } }, { status: 200, body: answered }] }]);
      await lrclib.search(query, busy.context).catch(() => undefined);
      const controller = new AbortController();
      const waiting = lrclib.search(query, { ...busy.context, signal: controller.signal }).catch(caught => caught);
      controller.abort(new Error('cancelled'));
      expect((await waiting).message).to.equal('cancelled');
      expect(busy.calls).to.have.length(1);
    });

    it('retries no sooner than it says, and as before when it does not say', async () => {
      const told = clocked(1);
      const busy = context([{ match: /\/api\/get\?/, sequence: [{ status: 503, body: overloaded, headers: { 'Retry-After': '4' } }, { status: 200, body: answered }] }]);
      expect(await told.lrclib.search(query, busy.context)).to.have.length(1);
      expect(told.slept).to.deep.equal([4600]);

      const untold = clocked(1);
      const quiet = context([{ match: /\/api\/get\?/, sequence: [{ status: 503, body: overloaded }, { status: 200, body: answered }] }]);
      expect(await untold.lrclib.search(query, quiet.context)).to.have.length(1);
      expect(untold.slept).to.deep.equal([1000]);
    });

    it('reads seconds and HTTP dates', () => {
      expect(retryAfterMs('30', 0)).to.equal(30_000);
      expect(retryAfterMs(new Date(90_000).toUTCString(), 30_000)).to.equal(60_000);
      expect(retryAfterMs('soon', 0)).to.equal(null);
      expect(retryAfterMs(null, 0)).to.equal(null);
    });
  });

  it('retries an overloaded service, then gives up with its message', async () => {
    const recovering = context([{ match: /\/api\/get\?/, sequence: [{ status: 503, body: overloaded }, { status: 200, body: answered }] }]);
    recovering.context.words = false;
    expect(await provider.search(query, recovering.context)).to.have.length(1);
    expect(recovering.calls).to.have.length(2);

    const down = context([{ match: /\/api\/get\?/, status: 503, body: overloaded }]);
    const error = await provider.search(query, down.context).catch(caught => caught);
    expect(error.message).to.equal('LRCLIB answered 503: The server is busy, please retry in a moment');
    expect(error.status).to.equal(503);
    // The first try and one retry
    expect(down.calls).to.have.length(2);
  });

  it('keeps a lyricsfile line\'s own text, without words, when a word has no time or the words do not make it up', () => {
    const yaml = (words: string[]) => ['lines:', '- text: I love you', '  start_ms: 1000', '  words:', ...words].join('\n');
    const word = (text: string, ms?: number) => [`  - text: '${text}'`, ...(ms === undefined ? [] : [`    start_ms: ${ms}`])];
    const good = ['- text: Other', '  start_ms: 3000', '  words:', ...word('Other', 3000)];
    const untimed = wordSyncedLines([yaml([...word('I ', 1000), ...word('love '), ...word('you', 1400)]), ...good].join('\n'))!;
    expect(untimed[0]).to.deep.equal({ time: 1000, text: 'I love you' });
    const other = wordSyncedLines([yaml([...word('I ', 1000), ...word('you', 1400)]), ...good].join('\n'))!;
    expect(other[0]).to.deep.equal({ time: 1000, text: 'I love you' });
    const backwards = wordSyncedLines([yaml([...word('I ', 1000), ...word('love ', 1600), ...word('you', 1400)]), ...good].join('\n'))!;
    expect(backwards[0].words).to.equal(undefined);
    expect(untimed[1].words).to.deep.equal([{ time: 3000, text: 'Other' }]);
  });

  it('puts lyricsfile lines in time order', () => {
    const line = (text: string, ms: number) => [`- text: ${text}`, `  start_ms: ${ms}`, '  words:', `  - text: ${text}`, `    start_ms: ${ms}`];
    const lines = wordSyncedLines(['lines:', ...line('five', 5000), ...line('four', 4000), ...line('six', 6000)].join('\n'))!;
    expect(lines.map(each => each.time)).to.deep.equal([4000, 5000, 6000]);
  });

  it('does not retry other errors, and reports a body that is not JSON', async () => {
    const broken = context([{ match: /\/api\/get\?/, status: 500, body: 'Internal error' }]);
    expect((await provider.search(query, broken.context).catch(caught => caught)).message).to.equal('LRCLIB answered 500: Internal error');
    expect(broken.calls).to.have.length(1);
  });

  describe('word times (lyricsfile)', () => {
    it('reads each word\'s start from a word-synced record, the line\'s text made of its words', async () => {
      const { context: ctx } = context([{ match: /\/api\/get\?/, body: wordSynced }]);
      const [candidate] = await provider.search({ ...query, durationMs: 310_000 }, ctx);
      const { lines, synced } = candidate.lyrics;
      expect(synced).to.equal(true);
      expect(lines).to.have.length(8);
      // The lyricsfile's own line times, not the LRC's 28.20 s: its words are timed against them
      expect(lines[0]).to.deep.include({ time: 28130, text: 'word1 word2 word3 word4 word5, word6 word7 word8 word9' });
      expect(lines[0].words!.slice(0, 3)).to.deep.equal([{ time: 28130, text: 'word1 ' }, { time: 28690, text: 'word2 ' }, { time: 29090, text: 'word3 ' }]);
      expect(lines[0].words!.at(-1)).to.deep.equal({ time: 32810, text: 'word9' });
      for (const line of lines) expect(line.words!.map(word => word.text).join('')).to.equal(line.text);
      expect(lines.flatMap(line => line.words!).length).to.equal(60);
    });

    it('searches when get\'s record has none, adding the word-synced records found; not when it has them', async () => {
      const old = { ...wordSynced, id: 16056, hasWordSync: false, lyricsfile: null };
      const { context: ctx, calls } = context([{ match: /\/api\/get\?/, body: old }, { match: /\/api\/search\?/, body: [old, { ...deathCab, id: 7 }, wordSynced] }]);
      const found = await provider.search({ ...query, durationMs: 310_000 }, ctx);
      expect(calls.map(call => new URL(call.url).pathname)).to.deep.equal(['/api/get', '/api/search']);
      // get's record first, then only the word-synced others: the rest of search's records add nothing get has not
      expect(found.map(candidate => [candidate.id, candidate.lyrics.lines.some(line => line.words)])).to.deep.equal([['16056', false], ['8151357', true]]);
      const direct = context([{ match: /\/api\/get\?/, body: wordSynced }]);
      expect(await provider.search({ ...query, durationMs: 310_000 }, direct.context)).to.have.length(1);
      expect(direct.calls).to.have.length(1);
      // Flagged as word-synced but without words that parse: searched all the same
      const flagged = context([{ match: /\/api\/get\?/, body: { ...old, hasWordSync: true, lyricsfile: 'not: [yaml' } }, { match: /\/api\/search\?/, body: [] }]);
      await provider.search({ ...query, durationMs: 310_000 }, flagged.context);
      expect(flagged.calls).to.have.length(2);
      // Word times not wanted (sleeve tag): no search, and the answer says it is partial
      let partial = 0;
      const tagging = context([{ match: /\/api\/get\?/, body: old }]);
      const plain = await provider.search({ ...query, durationMs: 310_000 }, { ...tagging.context, words: false, partial: () => { partial++; } });
      expect(plain.map(candidate => candidate.id)).to.deep.equal(['16056']);
      expect(tagging.calls).to.have.length(1);
      expect(partial).to.equal(1);
    });

    it('searches when get\'s record is not synced, word times wanted or not, adding the synced records found', async () => {
      const synced = { ...deathCab, id: 7 };
      const plain = { ...deathCab, id: 8, syncedLyrics: null };
      for (const got of [{ ...deathCab, syncedLyrics: null }, { ...deathCab, syncedLyrics: null, plainLyrics: null, instrumental: true }]) {
        for (const words of [undefined, false]) {
          let partial = 0;
          const { context: ctx, calls } = context([{ match: /\/api\/get\?/, body: got }, { match: /\/api\/search\?/, body: [got, synced, plain] }]);
          const found = await provider.search(query, { ...ctx, ...(words === false ? { words } : {}), partial: () => { partial++; } });
          expect(found.map(candidate => [candidate.id, candidate.lyrics.synced])).to.deep.equal([[String(got.id), false], ['7', true]]);
          expect(calls).to.have.length(2);
          // LRCLIB's whole answer, to be stored
          expect(partial).to.equal(0);
        }
      }
    });

    it('keeps get\'s answer when the search for word times fails, and fails when cancelled', async () => {
      const { context: ctx } = context([{ match: /\/api\/get\?/, body: deathCab }, { match: /\/api\/search\?/, status: 500, body: { message: 'broken' } }]);
      // Said to be partial, so the lookup does not keep get's record as LRCLIB's whole answer
      const partial: unknown[] = [];
      expect((await provider.search(query, { ...ctx, partial: error => partial.push(error) })).map(candidate => candidate.id)).to.deep.equal(['321980']);
      expect(partial).to.have.length(1);
      expect((partial[0] as Error).message).to.match(/broken/);
      const controller = new AbortController();
      const fake = fakeFetch([{ match: /\/api\/get\?/, body: deathCab }]);
      const cancelling: ProviderContext = {
        fetch: async (url, init) => {
          if (String(url).includes('/api/search')) {
            controller.abort(new Error('cancelled'));
            throw new Error('cancelled');
          }
          return fake.fetch(url, init);
        },
        signal: controller.signal, userAgent: 'sleeve-test', tags: { read: async () => { throw new Error('not used'); } }
      };
      await provider.search(query, cancelling).then(() => expect.fail('should fail'), (error: Error) => expect(error.message).to.equal('cancelled'));
    });

    it('gives the search for word times only the lookup\'s time left, keeping get\'s record when it runs out', async () => {
      const fake = fakeFetch([{ match: /\/api\/get\?/, body: deathCab }]);
      const searched: string[] = [];
      // A search that answers nothing until it is given up
      const hanging: typeof fetch = async (url, init) => {
        if (!String(url).includes('/api/search')) return fake.fetch(url, init);
        searched.push(String(url));
        return new Promise<Response>((resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }));
      };
      const base: ProviderContext = { fetch: hanging, signal: new AbortController().signal, userAgent: 'sleeve-test', tags: { read: async () => { throw new Error('not used'); } } };
      const partial: unknown[] = [];
      const began = Date.now();
      // 1.3 s left: the search gets 0.3 s of it, the margin left for the record to get back
      const found = await provider.search(query, { ...base, timeLeft: () => 1300, partial: error => partial.push(error) });
      expect(found.map(candidate => candidate.id)).to.deep.equal(['321980']);
      expect(Date.now() - began).to.be.below(1000);
      expect(searched).to.have.length(1);
      expect(partial).to.have.length(1);
      // No time for it at all: not sent
      partial.length = 0;
      expect((await provider.search(query, { ...base, timeLeft: () => 800, partial: error => partial.push(error) })).map(candidate => candidate.id)).to.deep.equal(['321980']);
      expect(searched).to.have.length(1);
      expect((partial[0] as Error).message).to.equal('no time left to search for better copies');
    });

    it('does not count the wait for its turn against the search for word times', async () => {
      const fake = fakeFetch([{ match: /\/api\/get\?/, body: deathCab }, { match: /\/api\/search\?/, body: [] }]);
      const partial: unknown[] = [];
      // 0.1 s left for the search once the margin is off, and 0.3 s to wait for its turn behind get
      const ctx: ProviderContext = { fetch: throttledFetch(fake.fetch, { gapMs: 300 }), signal: new AbortController().signal, userAgent: 'sleeve-test', tags: { read: async () => { throw new Error('not used'); } } };
      await provider.search(query, { ...ctx, timeLeft: () => 1100, partial: error => partial.push(error) });
      expect(partial).to.deep.equal([]);
      expect(fake.calls.some(call => String(call.url).includes('/api/search'))).to.equal(true);
    });

    it('falls back to the LRC without the flag, or when the lyricsfile is broken or has no words', () => {
      const lrc = (record: LrclibRecord) => toCandidate(record)!.lyrics.lines;
      const plain = lrc({ ...wordSynced, lyricsfile: null });
      expect(plain[0]).to.deep.equal({ time: 28200, text: 'word1 word2 word3 word4 word5, word6 word7 word8 word9' });
      expect(lrc({ ...wordSynced, hasWordSync: false })).to.deep.equal(plain);
      expect(lrc({ ...wordSynced, lyricsfile: 'lines: [unclosed' })).to.deep.equal(plain);
      expect(lrc({ ...wordSynced, lyricsfile: "version: '1.0'\nlines:\n- text: One\n  start_ms: 1000\n  words: []\n" })).to.deep.equal(plain);
      expect(lrc({ ...wordSynced, lyricsfile: "lines:\n- text: One\n  start_ms: soon\n" })).to.deep.equal(plain);
    });

    it('keeps the LRC\'s blank lines that fall after a line is sung, and a line without words as it is', () => {
      const lyricsfile = [
        'lines:', '- text: One two', '  start_ms: 1000', '  end_ms: 1500', '  words:', "  - text: 'One '", '    start_ms: 1000', '  - text: two', '    start_ms: 1500',
        '- text: (spoken)', '  start_ms: 9000', '  end_ms: 9500',
        "- text: 'It''s three'", '  start_ms: 12000', '  end_ms: 12400', '  words:', "  - text: 'It''s '", '    start_ms: 12000', '  - text: three', '    start_ms: 12400'
      ].join('\n');
      const blank = (time: number) => ({ time, text: '' });
      const lines = wordSyncedLines(lyricsfile, [blank(0), { time: 1000, text: 'One two' }, blank(1200), blank(3000), blank(3100), { time: 9000, text: '(spoken)' }, blank(20000)]);
      expect(lines).to.deep.equal([
        blank(0),
        { time: 1000, text: 'One two', words: [{ time: 1000, text: 'One ' }, { time: 1500, text: 'two' }], end: 1500 },
        // 1.2 s is before the line's last word: left out; one blank is enough
        blank(3000),
        { time: 9000, text: '(spoken)' },
        { time: 12000, text: "It's three", words: [{ time: 12000, text: "It's " }, { time: 12400, text: 'three' }], end: 12400 },
        blank(20000)
      ]);
    });
  });

  it('turns records into candidates: plain lyrics unsynced, instrumentals empty, empty records dropped', () => {
    const base = { id: 1, trackName: 'T', artistName: 'A', duration: 100 };
    expect(toCandidate({ ...base, plainLyrics: 'one\ntwo' })?.lyrics).to.deep.equal({
      synced: false, instrumental: false, lines: [{ time: null, text: 'one' }, { time: null, text: 'two' }]
    });
    expect(toCandidate({ ...base, instrumental: true })?.lyrics).to.deep.equal({ synced: false, instrumental: true, lines: [] });
    expect(toCandidate({ ...base, plainLyrics: '', syncedLyrics: null })).to.equal(null);
    expect(toCandidate({ ...base, albumName: null, duration: null, plainLyrics: 'x' })?.track).to.deep.equal({ artist: 'A', title: 'T' });
  });
});
