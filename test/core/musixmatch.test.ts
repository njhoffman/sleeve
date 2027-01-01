import { expect } from 'chai';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BREAK_MS, createMusixmatch, PAUSE_429_MS, musixmatchKeyFile, plainLines, readMusixmatchKey, richsyncLines, watchedMusixmatchKey, type RichsyncLine } from '../../src/core/providers/musixmatch.ts';
import type { ProviderContext } from '../../src/core/providers/provider.ts';
import { ProviderQuota, QuotaExhausted } from '../../src/core/quota.ts';
import { fakeFetch, fixture, type Route } from '../helpers/fetch.ts';

// Recorded 2026-12-04 (The Scientist's, on the Grow plan), every word replaced by wordN and the tracking URLs left out
type Answer = { message: { header: { status_code: number }; body: Record<string, Record<string, unknown>> } };
const matcher = fixture('musixmatch/matcher.json') as Answer;
const richsync = fixture('musixmatch/richsync.json') as Answer;
const subtitle = fixture('musixmatch/subtitle.json') as Answer;
const miss = fixture('musixmatch/matcher-miss.json');
const status = (code: number) => ({ message: { header: { status_code: code }, body: [] } });
const withTrack = (fields: Record<string, unknown>) => ({ message: { ...matcher.message, body: { track: { ...matcher.message.body.track, ...fields } } } });

describe('Musixmatch provider', () => {
  const provider = createMusixmatch({ key: () => 'test-key' });
  const query = { artist: 'Placeholder Artist', title: 'Placeholder Title', durationMs: 311_000 };

  function context(routes: Route[]) {
    const fake = fakeFetch(routes);
    const value: ProviderContext = {
      fetch: fake.fetch, signal: new AbortController().signal, userAgent: 'sleeve-test',
      tags: { read: async () => { throw new Error('not used'); } }
    };
    return { context: value, calls: fake.calls, paths: () => fake.calls.map(call => new URL(call.url).pathname.split('/').at(-1)) };
  }

  it('finds the track by artist and title, and gives its word times', async () => {
    const { context: ctx, calls, paths } = context([{ match: /matcher\.track\.get/, body: matcher }, { match: /track\.richsync\.get/, body: richsync }]);
    const [candidate, ...rest] = await provider.search(query, ctx);
    expect(rest).to.deep.equal([]);
    expect(paths()).to.deep.equal(['matcher.track.get', 'track.richsync.get']);
    expect(Object.fromEntries(new URL(calls[0].url).searchParams)).to.deep.equal({ q_artist: 'Placeholder Artist', q_track: 'Placeholder Title', apikey: 'test-key' });
    expect(new URL(calls[1].url).searchParams.get('track_id')).to.equal('464869688');
    expect(candidate).to.include({ provider: 'musixmatch', id: '464869688' });
    expect(candidate.track).to.deep.include({ artist: 'Placeholder Artist', title: 'Placeholder Title' });
    const { lines, synced } = candidate.lyrics;
    expect(synced).to.equal(true);
    // The Scientist's first line, as LRCLIB's word-synced record has it too
    expect(lines[0].time).to.equal(28130);
    expect(lines[0].words!.slice(0, 3)).to.deep.equal([{ time: 28130, text: 'word1 ' }, { time: 28690, text: 'word2 ' }, { time: 29090, text: 'word3 ' }]);
    for (const line of lines.filter(line => line.words)) expect(line.words!.map(word => word.text).join('')).to.equal(line.text);
    // A blank line after the last, at its end
    expect(lines.at(-1)!.text).to.equal('');
  });

  it('asks by ISRC first, as an exact match, and by artist and title when that finds nothing or no lyrics', async () => {
    const found = context([{ match: /matcher\.track\.get/, body: matcher }, { match: /track\.richsync\.get/, body: richsync }]);
    const [exact] = await provider.search({ ...query, isrc: 'GBAYE0200771' }, found.context);
    expect(exact.exact).to.equal(true);
    expect(Object.fromEntries(new URL(found.calls[0].url).searchParams)).to.deep.equal({ track_isrc: 'GBAYE0200771', apikey: 'test-key' });
    expect(found.paths()).to.deep.equal(['matcher.track.get', 'track.richsync.get']);
    const missed = context([{ match: /track_isrc/, body: miss }, { match: /matcher\.track\.get/, body: matcher }, { match: /track\.richsync\.get/, body: richsync }]);
    expect(await provider.search({ ...query, isrc: 'GBAYE0200771' }, missed.context)).to.have.length(1);
    expect(missed.paths()).to.deep.equal(['matcher.track.get', 'matcher.track.get', 'track.richsync.get']);
    // The ISRC's track (another edition) has no lyrics: artist and title, matched as usual (not exact)
    const bare = withTrack({ track_id: 1, has_richsync: 0, has_subtitles: 0, has_lyrics: 0 });
    const empty = context([{ match: /track_isrc/, body: bare }, { match: /matcher\.track\.get/, body: matcher }, { match: /track\.richsync\.get/, body: richsync }]);
    const [byName] = await provider.search({ ...query, isrc: 'GBAYE0200771' }, empty.context);
    expect(empty.paths()).to.deep.equal(['matcher.track.get', 'matcher.track.get', 'track.richsync.get']);
    expect(byName.exact).to.equal(undefined);
    // The name finds the same track, whose lyrics were not to be had a moment ago: not asked for twice
    const same = context([{ match: /track_isrc/, body: withTrack({ has_subtitles: 0, has_lyrics: 0 }) }, { match: /matcher\.track\.get/, body: withTrack({ has_subtitles: 0, has_lyrics: 0 }) }, { match: /track\.richsync\.get/, body: { message: { header: { status_code: 404 }, body: '' } } }]);
    expect(await provider.search({ ...query, isrc: 'GBAYE0200771' }, same.context)).to.deep.equal([]);
    expect(same.paths()).to.deep.equal(['matcher.track.get', 'track.richsync.get', 'matcher.track.get']);
    // An ISRC its matcher refuses with a 400 is no match by ISRC either; a 400 by name is still a failure
    const refusedIsrc = { message: { header: { status_code: 400 }, body: '' } };
    const bad = context([{ match: /track_isrc/, body: refusedIsrc }, { match: /matcher\.track\.get/, body: matcher }, { match: /track\.richsync\.get/, body: richsync }]);
    expect(await provider.search({ ...query, isrc: 'GBBKS0700113' }, bad.context)).to.have.length(1);
    expect(bad.paths()).to.deep.equal(['matcher.track.get', 'matcher.track.get', 'track.richsync.get']);
    const refusedByName = context([{ match: /matcher\.track\.get/, body: refusedIsrc }]);
    const error = await provider.search(query, refusedByName.context).catch(caught => caught);
    expect(error.message).to.equal('Musixmatch answered 400');
  });

  it('falls back to synced lines, then the words alone, and knows an instrumental', async () => {
    const lines = context([{ match: /matcher\.track\.get/, body: withTrack({ has_richsync: 0 }) }, { match: /track\.subtitle\.get/, body: subtitle }]);
    const [synced] = await provider.search(query, lines.context);
    expect(new URL(lines.calls[1].url).searchParams.get('subtitle_format')).to.equal('lrc');
    expect(synced.lyrics.synced).to.equal(true);
    expect(synced.lyrics.lines[0]).to.deep.equal({ time: 28130, text: 'word1 word2 word3 word4 word5, word6 word5 word7 word8' });
    const words = context([
      { match: /matcher\.track\.get/, body: withTrack({ has_richsync: 0, has_subtitles: 0 }) },
      { match: /track\.lyrics\.get/, body: { message: { header: { status_code: 200 }, body: { lyrics: { lyrics_body: 'One two\nthree' } } } } }
    ]);
    const [plain] = await provider.search(query, words.context);
    expect(plain.lyrics).to.deep.equal({ synced: false, instrumental: false, lines: [{ time: null, text: 'One two' }, { time: null, text: 'three' }] });
    const none = context([{ match: /matcher\.track\.get/, body: withTrack({ instrumental: 1 }) }]);
    const [instrumental] = await provider.search(query, none.context);
    expect(instrumental.lyrics).to.deep.equal({ synced: false, instrumental: true, lines: [] });
    expect(none.calls).to.have.length(1);
  });

  it('has nothing for a track it does not know, and is unavailable without a key, asking nothing then', async () => {
    const { context: ctx } = context([{ match: /matcher\.track\.get/, body: miss }]);
    expect(await provider.search(query, ctx)).to.deep.equal([]);
    expect(provider.unavailable!()).to.equal(null);
    const keyless = createMusixmatch({ key: () => null });
    expect(keyless.unavailable!()).to.match(/^musixmatch has no API key: set MUSIXMATCH_API_KEY or put one in .*musixmatch-api-key$/);
    const none = context([]);
    expect(await keyless.search(query, none.context)).to.deep.equal([]);
    expect(none.calls).to.have.length(0);
  });

  it('says what a refused key means', async () => {
    const refused = context([{ match: /matcher/, body: status(401) }]);
    await provider.search(query, refused.context).then(() => expect.fail('should fail'), (error: Error) => expect(error.message).to.equal('Musixmatch answered 401: the API key was refused'));
    const down = context([{ match: /matcher/, status: 503, body: 'busy' }]);
    await provider.search(query, down.context).then(() => expect.fail('should fail'), (error: Error) => expect(error.message).to.match(/^Musixmatch answered 503/));
  });

  it('counts its calls by kind against the daily limits, and stops for the day at one or at Musixmatch\'s 402, for a while at 429s', async () => {
    let now = Date.UTC(2026, 11, 4, 22);
    // Each call a second after the last, so none waits its turn
    let wall = 0;
    const quota = new ProviderQuota(':memory:', { now: () => now, wall: () => wall += 1000 });
    const own = createMusixmatch({ key: () => 'test-key', limits: () => ({ dailyCalls: 100, dailyLyricsCalls: 2 }) });
    const routes = [{ match: /matcher/, body: matcher }, { match: /richsync/, body: richsync }];
    const ask = (given: Route[] = routes) => {
      const made = context(given);
      return { made, search: own.search(query, { ...made.context, quota }) };
    };
    await ask().search;
    await ask().search;
    expect(quota.usage()).to.deep.equal([{ provider: 'musixmatch', kind: 'lyrics', calls: 2 }, { provider: 'musixmatch', kind: 'matcher', calls: 2 }]);
    // The third lyrics call would pass the limit: not sent, and its lyrics calls are left out until midnight UTC
    const third = ask();
    const error = await third.search.then(() => expect.fail('should stop'), (caught: Error) => caught);
    expect(error).to.be.instanceOf(QuotaExhausted);
    expect(error.message).to.equal('musixmatch\'s daily limit of 2 lyrics calls is used up; not asked again until 2026-12-05 00:00 UTC');
    expect(third.made.paths()).to.deep.equal(['matcher.track.get']);
    expect(quota.blocked('musixmatch', 'lyrics')).to.deep.include({ until: Date.UTC(2026, 11, 5) });
    // Its other calls go on; a lookup is not even matched
    expect(quota.blocked('musixmatch')).to.equal(null);
    const fourth = ask();
    await fourth.search.then(() => expect.fail('should stop'), (caught: Error) => expect(caught).to.be.instanceOf(QuotaExhausted));
    expect(fourth.made.paths()).to.deep.equal([]);
    // The next day it is asked again, and a 402 from Musixmatch itself stops all its calls
    now = Date.UTC(2026, 11, 5, 1);
    expect(quota.blocked('musixmatch', 'lyrics')).to.equal(null);
    const limited = ask([{ match: /matcher/, body: status(402) }]);
    await limited.search.then(() => expect.fail('should stop'), (caught: Error) => expect(caught.message).to.match(/^Musixmatch answered 402: the plan's daily limit is reached; not asked again until 2026-12-06 00:00 UTC$/));
    expect(quota.blocked('musixmatch')).to.deep.include({ until: Date.UTC(2026, 11, 6) });
    // A 429 is sent again after its Retry-After; a second leaves Musixmatch out for a quarter of an hour
    now = Date.UTC(2026, 11, 6, 1);
    const once = ask([{ match: /matcher/, sequence: [{ status: 429, body: 'slow down', headers: { 'Retry-After': '0.01' } }, { status: 200, body: matcher }] }, { match: /richsync/, body: richsync }]);
    expect(await once.search).to.have.length(1);
    expect(once.made.paths()).to.deep.equal(['matcher.track.get', 'matcher.track.get', 'track.richsync.get']);
    const twice = ask([{ match: /matcher/, status: 429, body: 'slow down', headers: { 'Retry-After': '0.01' } }]);
    await twice.search.then(() => expect.fail('should stop'), (caught: Error) => expect(caught).to.be.instanceOf(QuotaExhausted));
    expect(quota.blocked('musixmatch')).to.deep.include({ until: now + PAUSE_429_MS, reason: 'Musixmatch answered 429 twice: asked too fast' });
    // Without a quota (no cache) a 402 is a plain failure
    const bare = context([{ match: /matcher/, body: status(402) }]);
    await own.search(query, bare.context).then(() => expect.fail('should fail'), (caught: Error) => expect(caught.message).to.equal('Musixmatch answered 402: the plan\'s daily limit is reached'));
    quota.close();
  });

  it('falls back past what the plan refuses, asks for it no more, and fails rather than say "none" when that was all', async () => {
    const own = createMusixmatch({ key: () => 'test-key' });
    const routes = [{ match: /matcher/, body: matcher }, { match: /richsync/, body: status(403) }, { match: /subtitle/, body: subtitle }];
    const first = context(routes);
    const [found] = await own.search(query, first.context);
    expect(found.lyrics.lines[0]).to.deep.equal({ time: 28130, text: 'word1 word2 word3 word4 word5, word6 word5 word7 word8' });
    expect(first.paths()).to.deep.equal(['matcher.track.get', 'track.richsync.get', 'track.subtitle.get']);
    const again = context(routes);
    await own.search(query, again.context);
    expect(again.paths()).to.deep.equal(['matcher.track.get', 'track.subtitle.get']);
    // Nothing but what the plan refuses: an error, not stored
    const only = context([{ match: /matcher/, body: withTrack({ has_subtitles: 0, has_lyrics: 0 }) }, { match: /richsync/, body: status(403) }]);
    await createMusixmatch({ key: () => 'test-key' }).search(query, only.context)
      .then(() => expect.fail('should fail'), (error: Error) => expect(error.message).to.equal('Musixmatch answered 403: track.richsync.get is not in the plan'));
    // A richsync body that does not parse: the synced lines instead
    const broken = { message: { header: { status_code: 200 }, body: { richsync: { richsync_body: '{not json' } } } };
    const odd = context([{ match: /matcher/, body: matcher }, { match: /richsync/, body: broken }, { match: /subtitle/, body: subtitle }]);
    const [lines] = await createMusixmatch({ key: () => 'test-key' }).search(query, odd.context);
    expect(lines.lyrics.lines[0].time).to.equal(28130);
    expect(lines.lyrics.lines[0].words).to.equal(undefined);
  });

  it('takes a restricted plan\'s excerpt for no lyrics, and drops trailing blank lines', () => {
    expect(plainLines('One two\nthree\n...\n\n******* This Lyrics is NOT for Commercial use *******\n(1409623498458)')).to.equal(null);
    expect(plainLines('One two\n\nthree\n\n')).to.deep.equal([{ time: null, text: 'One two' }, { time: null, text: '' }, { time: null, text: 'three' }]);
    expect(plainLines('\n \n')).to.equal(null);
  });

  it('keeps a richsync line\'s own text, without words, when its pieces do not make it up', () => {
    const lines = richsyncLines([{ ts: 1, te: 2, x: 'I love you', l: [{ c: 'I', o: 0 }, { c: ' ', o: 0.1 }, { c: 'you', o: 0.4 }] }]);
    expect(lines![0]).to.deep.equal({ time: 1000, text: 'I love you' });
  });

  it('takes a malformed richsync body for none, keeps a line with a bad piece as text, and sorts the lines', () => {
    // A line without a start: not richsync (the subtitles are asked instead)
    expect(richsyncLines([{ te: 2, x: 'a', l: [] }])).to.equal(null);
    expect(richsyncLines([null])).to.equal(null);
    expect(richsyncLines([
      { ts: 5, te: 6, x: 'late', l: [{ c: 'late', o: 0 }] },
      // A piece without its text: the line keeps x, without words; no te: no end and no blank after it
      { ts: 1, x: 'early one', l: [{ o: 0 }, { c: 'one', o: 0.3 }] },
      // No x: the pieces make the text
      { ts: 3, te: 4, l: [{ c: 'mid', o: 0 }] }
    ])).to.deep.equal([
      { time: 1000, text: 'early one' },
      { time: 3000, text: 'mid', words: [{ time: 3000, text: 'mid' }], end: 4000 },
      { time: 5000, text: 'late', words: [{ time: 5000, text: 'late' }], end: 6000 },
      { time: 6000, text: '' }
    ]);
  });

  it('joins spaces and punctuation to the words, ends each line at its te, and marks long gaps with a blank line', () => {
    const line = (ts: number, te: number, pieces: Array<[string, number]>): RichsyncLine => ({ ts, te, x: pieces.map(([c]) => c).join(''), l: pieces.map(([c, o]) => ({ c, o })) });
    const lines = richsyncLines([
      line(1, 2, [['One', 0], [' ', 0.4], ['two', 0.5], [',', 0.9]]),
      line(2.5, 3, [['three', 0]]),
      line(3 + BREAK_MS / 1000, 9, [['four', 0], [' ', 0.2]]),
      line(9.5, 10, []),
      line(11, 13, [['(', 0], ['ooh', 0.1], [')', 0.6], [' ', 0.7], ['don', 1], ["'", 1.2], ['t', 1.3], [' ', 1.4], ['go', 1.5]])
    ]);
    expect(lines).to.deep.equal([
      { time: 1000, text: 'One two,', words: [{ time: 1000, text: 'One ' }, { time: 1500, text: 'two,' }], end: 2000 },
      { time: 2500, text: 'three', words: [{ time: 2500, text: 'three' }], end: 3000 },
      { time: 3000, text: '' },
      { time: 7000, text: 'four', words: [{ time: 7000, text: 'four' }], end: 9000 },
      { time: 9500, text: '' },
      { time: 11000, text: "(ooh) don't go", words: [{ time: 11100, text: '(ooh) ' }, { time: 12000, text: "don't " }, { time: 12500, text: 'go' }], end: 13000 },
      { time: 13000, text: '' }
    ]);
  });

  it('reads the key from MUSIXMATCH_API_KEY, else from a file in the config directory', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'sleeve-musixmatch-'));
    const env = { XDG_CONFIG_HOME: folder };
    const file = musixmatchKeyFile(env);
    expect(file).to.equal(path.join(folder, 'sleeve', 'musixmatch-api-key'));
    expect(readMusixmatchKey(env)).to.equal(null);
    await mkdir(path.dirname(file));
    await writeFile(file, '  from-file \n');
    expect(readMusixmatchKey(env)).to.equal('from-file');
    expect(readMusixmatchKey({ ...env, MUSIXMATCH_API_KEY: ' from-env ' })).to.equal('from-env');
    // Read again when the file changes, gone when it goes
    const watched = watchedMusixmatchKey(env);
    expect(watched()).to.equal('from-file');
    await writeFile(file, 'a-longer-key\n');
    expect(watched()).to.equal('a-longer-key');
    await rm(file);
    expect(watched()).to.equal(null);
    await rm(folder, { recursive: true });
  });

  it('counts no call for a lookup that ends while it waits its turn', async () => {
    const quota = new ProviderQuota(':memory:', { wall: () => 1000 });
    for (let at = 0; at < 100; at++) quota.pace('musixmatch', 300, 1000);
    const made = context([{ match: /matcher/, body: matcher }]);
    await provider.search(query, { ...made.context, quota, signal: AbortSignal.timeout(20) }).then(() => expect.fail('should end'), () => {});
    expect(made.paths()).to.deep.equal([]);
    expect(quota.usage()).to.deep.equal([]);
    quota.close();
  });
});
