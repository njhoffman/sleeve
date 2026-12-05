import { expect } from 'chai';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BREAK_MS, createMusixmatch, musixmatchKeyFile, readMusixmatchKey, richsyncLines, type RichsyncLine } from '../../src/core/providers/musixmatch.ts';
import type { ProviderContext } from '../../src/core/providers/provider.ts';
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

  it('asks by ISRC first, and by artist and title when that finds nothing', async () => {
    const found = context([{ match: /matcher\.track\.get/, body: matcher }, { match: /track\.richsync\.get/, body: richsync }]);
    await provider.search({ ...query, isrc: 'GBAYE0200771' }, found.context);
    expect(Object.fromEntries(new URL(found.calls[0].url).searchParams)).to.deep.equal({ track_isrc: 'GBAYE0200771', apikey: 'test-key' });
    expect(found.paths()).to.deep.equal(['matcher.track.get', 'track.richsync.get']);
    const missed = context([{ match: /track_isrc/, body: miss }, { match: /matcher\.track\.get/, body: matcher }, { match: /track\.richsync\.get/, body: richsync }]);
    expect(await provider.search({ ...query, isrc: 'GBAYE0200771' }, missed.context)).to.have.length(1);
    expect(missed.paths()).to.deep.equal(['matcher.track.get', 'matcher.track.get', 'track.richsync.get']);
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

  it('has nothing for a track it does not know, or without a key, and asks nothing then', async () => {
    const { context: ctx } = context([{ match: /matcher\.track\.get/, body: miss }]);
    expect(await provider.search(query, ctx)).to.deep.equal([]);
    const keyless = context([]);
    expect(await createMusixmatch({ key: () => null }).search(query, keyless.context)).to.deep.equal([]);
    expect(keyless.calls).to.have.length(0);
  });

  it('says what a refused key or a call outside the plan means', async () => {
    const refused = context([{ match: /matcher/, body: status(401) }]);
    await provider.search(query, refused.context).then(() => expect.fail('should fail'), (error: Error) => expect(error.message).to.equal('Musixmatch answered 401: the API key was refused'));
    const plan = context([{ match: /matcher/, body: matcher }, { match: /richsync/, body: status(403) }]);
    await provider.search(query, plan.context).then(() => expect.fail('should fail'), (error: Error) => expect(error.message).to.equal('Musixmatch answered 403: track.richsync.get is not in the plan'));
    const down = context([{ match: /matcher/, status: 503, body: 'busy' }]);
    await provider.search(query, down.context).then(() => expect.fail('should fail'), (error: Error) => expect(error.message).to.match(/^Musixmatch answered 503/));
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
    await rm(folder, { recursive: true });
  });
});
