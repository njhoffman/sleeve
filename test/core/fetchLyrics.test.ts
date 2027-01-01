import { expect } from 'chai';
import { FOUND_TTL_MS, LyricsCache } from '../../src/core/cache.ts';
import { fetchLyrics, queryForFile, quotaOf, type ProviderAnswer } from '../../src/core/fetchLyrics.ts';
import { QuotaExhausted } from '../../src/core/quota.ts';
import { TrackPrefs } from '../../src/core/prefs.ts';
import type { Provider } from '../../src/core/providers/provider.ts';
import type { FileTags, TagReader } from '../../src/core/tags/reader.ts';
import type { Candidate, Lyrics, LyricsResult } from '../../src/core/types.ts';
import { until } from '../helpers/fakeMpd.ts';

const synced: Lyrics = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'synced' }] };
const unsynced: Lyrics = { synced: false, instrumental: false, lines: [{ time: null, text: 'plain' }] };
const query = { artist: 'Artist', title: 'Song', durationMs: 200_000, path: '/m/song.mp3' };

function provider(name: string, local: boolean, search: Provider['search']): Provider {
  return { name, local, search };
}

const answer = (name: string, lyrics: Lyrics, extra: Partial<Candidate> = {}): Candidate => ({
  provider: name, track: { artist: 'Artist', title: 'Song', durationMs: 200_000 }, lyrics, ...extra
});

describe('fetchLyrics word times', () => {
  const lines: Lyrics = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'Come up to meet you' }, { time: 5000, text: 'tell you I\'m sorry' }] };
  const worded: Lyrics = { synced: true, instrumental: false, lines: [
    { time: 1200, text: 'Come up to meet you', words: [{ time: 1200, text: 'Come ' }, { time: 1500, text: 'up ' }, { time: 1700, text: 'to ' }, { time: 1900, text: 'meet ' }, { time: 2100, text: 'you' }] },
    { time: 5200, text: 'tell you I\'m sorry', words: [{ time: 5200, text: 'tell ' }, { time: 5500, text: 'you ' }, { time: 5800, text: 'I\'m ' }, { time: 6100, text: 'sorry' }] }
  ] };
  const words = (name: string, search: Provider['search']): Provider => ({ ...provider(name, false, search), words: true });

  it('asks only the providers with word times when the file\'s synced lyrics have none, and keeps the file\'s lines', async () => {
    const asked: string[] = [];
    const partials: LyricsResult[] = [];
    const result = await fetchLyrics(query, { onPartial: partial => partials.push(partial), providers: [
      provider('embedded', true, async () => [answer('embedded', lines, { exact: true })]),
      words('lrclib', async () => { asked.push('lrclib'); return [answer('lrclib', worded, { id: '7' })]; }),
      provider('netease', false, async () => { asked.push('netease'); return [answer('netease', lines)]; })
    ] });
    expect(asked).to.deep.equal(['lrclib']);
    expect(result.best).to.deep.include({ provider: 'embedded', wordsFrom: { provider: 'lrclib', id: '7' } });
    expect(result.best!.lyrics.lines.map(line => line.time)).to.deep.equal([1000, 5000]);
    expect(result.best!.lyrics.lines[0].words!.map(word => word.time)).to.deep.equal([1000, 1300, 1500, 1700, 1900]);
    // The lender is not a candidate of its own
    expect(result.candidates.map(candidate => candidate.provider)).to.deep.equal(['embedded']);
    // The file's lyrics first, without words
    expect(partials.map(partial => partial.best?.lyrics.lines[0].words)).to.deep.equal([undefined]);
  });

  it('asks no one when the file has words, or with words: false, and shows the file\'s lyrics when the words do not fit', async () => {
    const asked: string[] = [];
    const online = words('lrclib', async () => { asked.push('lrclib'); return [answer('lrclib', worded)]; });
    await fetchLyrics(query, { providers: [provider('sidecar', true, async () => [answer('sidecar', worded, { exact: true })]), online] });
    await fetchLyrics(query, { words: false, providers: [provider('sidecar', true, async () => [answer('sidecar', lines, { exact: true })]), online] });
    expect(asked).to.deep.equal([]);
    const other: Lyrics = { ...worded, lines: worded.lines.map(line => ({ ...line, text: 'other', words: [{ time: line.time!, text: 'other' }] })) };
    const result = await fetchLyrics(query, { providers: [provider('sidecar', true, async () => [answer('sidecar', lines, { exact: true })]), words('lrclib', async () => [answer('lrclib', other)])] });
    expect(result.best).to.deep.include({ provider: 'sidecar' });
    expect(result.best!.wordsFrom).to.equal(undefined);
    expect(result.best!.lyrics).to.deep.equal(lines);
  });

  it('ranks a word-timed online candidate over a better-scored one without words, and a provider failing is reported as usual', async () => {
    const best = await fetchLyrics(query, { providers: [
      words('lrclib', async () => [answer('lrclib', worded, { id: 'w', track: { artist: 'Artist', title: 'Song', durationMs: 206_000 } })]),
      provider('netease', false, async () => [answer('netease', lines, { id: 'n' })])
    ] });
    expect(best.best!.score).to.be.below(best.candidates[1].score);
    expect(best.best).to.deep.include({ provider: 'lrclib', id: 'w' });
    expect(best.best).to.not.have.property('wordsFrom');
    expect(best.candidates.map(candidate => candidate.provider)).to.deep.equal(['lrclib', 'netease']);
    const failed = await fetchLyrics(query, { providers: [
      provider('embedded', true, async () => [answer('embedded', lines, { exact: true })]),
      words('lrclib', async () => { throw new Error('503'); })
    ] });
    expect(failed.best?.provider).to.equal('embedded');
    expect(failed.errors).to.deep.equal([{ provider: 'lrclib', message: '503' }]);
  });

  it('keeps the lyrics an offset was tuned on first, and lays a newcomer\'s words over them', async () => {
    const prefs = new TrackPrefs(':memory:');
    const tuned = answer('netease', lines, { id: 'n' });
    prefs.setOffset(query, 400, tuned);
    const result = await fetchLyrics(query, { prefs, providers: [
      words('lrclib', async () => [answer('lrclib', worded, { id: 'w' })]),
      provider('netease', false, async () => [tuned])
    ] });
    expect(result.pinned).to.equal(false);
    expect(result.offsetMs).to.equal(400);
    expect(result.best).to.deep.include({ provider: 'netease', id: 'n', wordsFrom: { provider: 'lrclib', id: 'w' } });
    expect(result.candidates.map(candidate => candidate.provider)).to.deep.equal(['netease', 'lrclib']);
  });

  it('applies the playing player\'s own offset, else the shared one, and says which', async () => {
    const prefs = new TrackPrefs(':memory:');
    const tuned = answer('netease', lines, { id: 'n' });
    prefs.setOffset(query, 400, tuned);
    prefs.setOffset(query, 2500, tuned, 'mpd');
    const providers = [provider('netease', false, async () => [tuned])];
    expect(await fetchLyrics(query, { prefs, providers, player: 'mpd' })).to.deep.include({ offsetMs: 2500, offsetScope: 'player' });
    expect(await fetchLyrics(query, { prefs, providers, player: 'spotify' })).to.deep.include({ offsetMs: 400, offsetScope: 'shared' });
    expect(await fetchLyrics(query, { prefs, providers })).to.deep.include({ offsetMs: 400, offsetScope: 'shared' });
    // Set against other lyrics: kept, not applied
    prefs.setOffset(query, 900, answer('lrclib', lines, { id: 'x' }), 'spotify');
    const other = await fetchLyrics(query, { prefs, providers, player: 'spotify' });
    expect(other.offsetMs).to.equal(0);
    expect(other.offsetScope).to.equal(undefined);
    prefs.close();
  });

  it('gives a pick words too', async () => {
    const prefs = new TrackPrefs(':memory:');
    prefs.setPick(query, answer('netease', lines, { id: 'n' }));
    const result = await fetchLyrics(query, { prefs, providers: [words('lrclib', async () => [answer('lrclib', worded, { id: 'w' })]), provider('netease', false, async () => [])] });
    expect(result.pinned).to.equal(true);
    expect(result.best).to.deep.include({ provider: 'netease', wordsFrom: { provider: 'lrclib', id: 'w' } });
  });

  it('takes a picked record\'s words when its provider now gives them, and keeps that copy for the pick', async () => {
    const prefs = new TrackPrefs(':memory:');
    // Picked before the record had word times
    prefs.setPick(query, answer('lrclib', lines, { id: 'w' }));
    prefs.setOffset(query, 300, answer('lrclib', lines, { id: 'w' }));
    const result = await fetchLyrics(query, { prefs, providers: [words('lrclib', async () => [answer('lrclib', worded, { id: 'w' })])] });
    expect(result.pinned).to.equal(true);
    expect(result.offsetMs).to.equal(300);
    expect(result.best?.lyrics.lines[0].words?.length).to.equal(5);
    expect(result.best?.wordsFrom).to.equal(undefined);
    expect(prefs.get(query)?.pick?.lyrics.lines[0].words?.length).to.equal(5);
    expect(prefs.get(query)?.offset).to.deep.include({ ms: 300 });
    prefs.close();
  });
});

describe('fetchLyrics', () => {
  it('leaves out a provider that cannot be asked now, storing nothing for it', async () => {
    const cache = new LyricsCache(':memory:');
    let asked = 0;
    const keyless: Provider = { ...provider('keyless', false, async () => { asked++; return []; }), unavailable: () => 'keyless has no API key' };
    const result = await fetchLyrics(query, { cache, providers: [keyless, provider('online', false, async () => [answer('online', synced)])] });
    expect(asked).to.equal(0);
    expect(result.errors).to.deep.equal([]);
    expect(cache.get('keyless', query)).to.equal(null);
    expect(cache.get('online', query)).to.not.equal(null);
  });

  it('reads the stored answers of a provider that cannot be asked, at any age, and never asks it', async () => {
    let time = 1_000_000;
    const cache = new LyricsCache(':memory:', { now: () => time });
    let asked = 0;
    let key = true;
    const paid: Provider = { ...provider('paid', false, async () => { asked++; return [answer('paid', synced)]; }), unavailable: () => key ? null : 'paid has no API key' };
    const online = provider('online', false, async () => [answer('online', unsynced)]);
    expect((await fetchLyrics(query, { cache, providers: [paid, online] })).best?.provider).to.equal('paid');
    expect(asked).to.equal(1);
    // The plan ends, and years go by: what it answered still counts, with refresh too, and is not stored again
    key = false;
    time += 3 * FOUND_TTL_MS;
    const answers: ProviderAnswer[] = [];
    const later = await fetchLyrics(query, { cache, providers: [paid, online], refresh: true, onAnswer: given => answers.push(given) });
    expect(asked).to.equal(1);
    expect(later.best?.provider).to.equal('paid');
    expect(later.best?.cachedAt).to.equal(1_000_000);
    expect(later.errors).to.deep.equal([]);
    expect(answers.map(given => given.provider).sort()).to.deep.equal(['online', 'paid']);
    expect(cache.get('paid', query, { anyAge: true })?.fetchedAt).to.equal(1_000_000);
    // A track it has no answer for: left out, not reported
    const none: ProviderAnswer[] = [];
    await fetchLyrics({ ...query, title: 'Other Song' }, { cache, providers: [paid, online], onAnswer: given => none.push(given) });
    expect(none.map(given => given.provider)).to.deep.equal(['online']);
    expect(asked).to.equal(1);
    cache.close();
  });

  it('lends the stored word times of a provider that cannot be asked over a file\'s own lines', async () => {
    const cache = new LyricsCache(':memory:');
    const lines: Lyrics = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'Come up to meet you' }] };
    const worded: Lyrics = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'Come up to meet you', words: [
      { time: 1000, text: 'Come ' }, { time: 1300, text: 'up ' }, { time: 1500, text: 'to ' }, { time: 1700, text: 'meet ' }, { time: 1900, text: 'you' }] }] };
    cache.put('paid', query, [answer('paid', worded)]);
    const paid: Provider = { ...provider('paid', false, async () => { throw new Error('asked'); }), words: true, unavailable: () => 'paid has no API key' };
    const result = await fetchLyrics(query, { cache, providers: [provider('embedded', true, async () => [answer('embedded', lines, { exact: true })]), paid] });
    expect(result.best?.provider).to.equal('embedded');
    expect(result.best?.wordsFrom?.provider).to.equal('paid');
    expect(result.best?.lyrics.lines[0].words?.length).to.equal(5);
    expect(result.errors).to.deep.equal([]);
    cache.close();
  });

  it('does not store an answer a provider gave in part because word times were not wanted', async () => {
    const cache = new LyricsCache(':memory:');
    const thrifty = provider('thrifty', false, async (_query, context) => {
      if (context.words === false) context.partial?.();
      return [answer('thrifty', synced)];
    });
    await fetchLyrics(query, { cache, providers: [thrifty], words: false });
    expect(cache.get('thrifty', query)).to.equal(null);
    await fetchLyrics(query, { cache, providers: [thrifty] });
    expect(cache.get('thrifty', query)).to.not.equal(null);
    cache.close();
  });

  it('uses but does not store an answer short of a request that failed, and reports the failure', async () => {
    const cache = new LyricsCache(':memory:');
    let fails = true;
    const halting = provider('halting', false, async (_query, context) => {
      if (fails) context.partial?.(new Error('LRCLIB answered 503'));
      return [answer('halting', synced)];
    });
    const first = await fetchLyrics(query, { cache, providers: [halting] });
    expect(first.best?.provider).to.equal('halting');
    expect(first.errors).to.deep.equal([{ provider: 'halting', message: 'LRCLIB answered 503' }]);
    expect(cache.get('halting', query)).to.equal(null);
    fails = false;
    expect((await fetchLyrics(query, { cache, providers: [halting] })).errors).to.deep.equal([]);
    expect(cache.get('halting', query)).to.not.equal(null);
    cache.close();
  });

  it('leaves out a provider whose daily limit is used up, as a failure neither to report nor to store', async () => {
    const cache = new LyricsCache(':memory:');
    let asked = 0;
    // Counts its call, and at the second one finds the limit reached
    const limited = provider('limited', false, async (_query, context) => {
      asked++;
      context.quota!.take('limited', 'lyrics', { kind: 1 });
      return [answer('limited', synced)];
    });
    const online = provider('online', false, async () => [answer('online', unsynced)]);
    const first = await fetchLyrics(query, { cache, providers: [limited, online], refresh: true });
    expect(first.best?.provider).to.equal('limited');
    const second = await fetchLyrics(query, { cache, providers: [limited, online], refresh: true });
    expect(second.errors).to.deep.equal([]);
    // What it found before stands in, as it does from then on
    expect(second.best?.provider).to.equal('limited');
    expect(asked).to.equal(2);
    // Not asked from then on: its stored answer counts, and without one it is reported limited
    expect(quotaOf(cache)!.blocked('limited', 'lyrics')).to.not.equal(null);
    const third = await fetchLyrics(query, { cache, providers: [limited, online], refresh: true });
    expect(asked).to.equal(2);
    expect(third.best?.provider).to.equal('limited');
    const answers: ProviderAnswer[] = [];
    await fetchLyrics({ ...query, title: 'Other Song' }, { cache, providers: [limited, online], onAnswer: given => answers.push(given) });
    expect(asked).to.equal(2);
    expect(answers.find(given => given.provider === 'limited')).to.deep.equal({ provider: 'limited', limited: true });
    cache.close();
  });

  it('stops at a local file\'s synced lyrics, and asks everyone with all', async () => {
    const asked: string[] = [];
    const providers = [
      provider('sidecar', true, async () => { asked.push('sidecar'); return [answer('sidecar', synced, { exact: true })]; }),
      provider('online', false, async () => { asked.push('online'); return [answer('online', synced)]; })
    ];
    const result = await fetchLyrics(query, { providers });
    expect(asked).to.deep.equal(['sidecar']);
    expect(result.best?.provider).to.equal('sidecar');

    const everything = await fetchLyrics(query, { providers, all: true });
    expect(asked).to.deep.equal(['sidecar', 'sidecar', 'online']);
    expect(everything.candidates.map(item => item.provider)).to.deep.equal(['sidecar', 'online']);
  });

  it('goes online when local lyrics are only unsynced, and prefers synced ones from there', async () => {
    const result = await fetchLyrics(query, { providers: [
      provider('embedded', true, async () => [answer('embedded', unsynced, { exact: true })]),
      provider('online', false, async () => [answer('online', synced)])
    ] });
    expect(result.candidates.map(item => item.provider)).to.deep.equal(['online', 'embedded']);
  });

  it('reports the result so far while slower providers are still out', async () => {
    let release: () => void = () => {};
    const slow = provider('slow', false, async () => {
      await new Promise<void>(resolve => { release = resolve; });
      return [answer('slow', synced, { id: 's' })];
    });
    const partials: LyricsResult[] = [];
    const pending = fetchLyrics(query, { onPartial: result => partials.push(result), providers: [
      slow,
      provider('fast', false, async () => [answer('fast', unsynced, { id: 'f' })]),
      provider('broken', false, async () => { throw new Error('503'); })
    ] });
    await until(() => partials.length === 2);
    expect(partials.map(result => result.best?.provider)).to.deep.equal(['fast', 'fast']);
    expect(partials[1].errors).to.deep.equal([{ provider: 'broken', message: '503' }]);
    release();
    const result = await pending;
    expect(result.best?.provider).to.equal('slow');
    expect(partials).to.have.length(2);

    // Nothing passing yet, or every candidate asked for: nothing early
    const none: LyricsResult[] = [];
    const empty = provider('empty', false, async () => []);
    await fetchLyrics(query, { onPartial: result => none.push(result), providers: [empty, provider('other', false, async () => [answer('other', synced)])] });
    await fetchLyrics(query, { all: true, onPartial: result => none.push(result), providers: [provider('a', false, async () => [answer('a', synced)]), empty] });
    expect(none).to.deep.equal([]);
  });

  it('keeps going when a provider fails or hangs, reporting each', async () => {
    const result = await fetchLyrics(query, { timeoutMs: 50, providers: [
      provider('broken', false, async () => { throw new Error('connection refused'); }),
      provider('stuck', false, () => new Promise(() => {})),
      provider('working', false, async () => [answer('working', synced)])
    ] });
    expect(result.best?.provider).to.equal('working');
    expect(result.errors).to.deep.equal([{ provider: 'broken', message: 'connection refused' }, { provider: 'stuck', message: 'timed out' }]);
  });

  it('ranks the length most candidates share first when the query has none', async () => {
    const at = (id: string, durationMs: number): Candidate => ({ ...answer('p', synced), id, track: { artist: 'Artist', title: 'Song', durationMs } });
    // The live one has more lines, which used to decide among equal scores
    const live = { ...at('live', 328_000), lyrics: { ...synced, lines: [...synced.lines, { time: 2000, text: 'more' }] } };
    const result = await fetchLyrics({ artist: 'Artist', title: 'Song' }, { providers: [provider('p', false, async () => [live, at('a', 251_000), at('b', 251_500)])] });
    expect(result.candidates.map(candidate => candidate.id)).to.deep.equal(['a', 'b', 'live']);
  });

  it('rejects candidates under the threshold but returns them', async () => {
    const result = await fetchLyrics(query, { providers: [
      provider('online', false, async () => [answer('online', synced, { track: { artist: 'Artist', title: 'Song', durationMs: 260_000 } })])
    ] });
    expect(result.best).to.equal(null);
    expect(result.candidates).to.deep.equal([]);
    expect(result.rejected.map(item => item.provider)).to.deep.equal(['online']);
  });

  it('reads a file\'s tags once for every provider', async () => {
    let reads = 0;
    const tags: TagReader = { read: async () => { reads++; return { lyrics: [] }; } };
    const reading = (name: string) => provider(name, true, async (q, context) => { await context.tags.read(q.path!); return []; });
    await fetchLyrics(query, { tags, providers: [reading('one'), reading('two')] });
    expect(reads).to.equal(1);
  });

  describe('with a cache', () => {
    let cache: LyricsCache, asked: string[];
    beforeEach(() => {
      cache = new LyricsCache(':memory:');
      asked = [];
    });
    afterEach(() => cache.close());

    const online = (name: string, result: () => Promise<Candidate[]>) => provider(name, false, async () => { asked.push(name); return result(); });

    it('stores online answers, found or not, and serves them instead of asking again', async () => {
      const providers = [online('found', async () => [answer('found', synced)]), online('empty', async () => [])];
      await fetchLyrics(query, { providers, cache });
      const again = await fetchLyrics(query, { providers, cache });
      expect(asked).to.deep.equal(['found', 'empty']);
      expect(again.best?.provider).to.equal('found');
      expect(again.best?.cachedAt).to.be.a('number');
    });

    it('holds answers to Latin script, stored ones included, and keeps what the provider said in the cache', async () => {
      const chinese: Lyrics = { synced: true, instrumental: false, lines: [{ time: 0, text: '你好' }] };
      const mixed: Lyrics = { synced: true, instrumental: false, lines: [1, 2, 3, 4, 5].map(n => ({ time: n * 1000, text: `line ${n}` })).concat({ time: 9000, text: '作词 : Someone' }) };
      const providers = [online('mixed', async () => [answer('mixed', mixed)]), online('chinese', async () => [answer('chinese', chinese)])];
      const first = await fetchLyrics(query, { providers, cache });
      const again = await fetchLyrics(query, { providers, cache });
      for (const result of [first, again]) {
        expect(result.candidates.map(item => item.provider)).to.deep.equal(['mixed']);
        expect(result.best!.lyrics.lines).to.have.length(5);
      }
      expect(cache.get('chinese', query)!.candidates[0].lyrics.lines[0].text).to.equal('你好');
    });

    it('asks again with refresh and replaces the stored answer', async () => {
      let lyrics = unsynced;
      const providers = [online('changing', async () => [answer('changing', lyrics)])];
      await fetchLyrics(query, { providers, cache });
      lyrics = synced;
      const refreshed = await fetchLyrics(query, { providers, cache, refresh: true });
      expect(refreshed.best?.lyrics.synced).to.equal(true);
      expect(refreshed.best?.cachedAt).to.equal(undefined);
      expect((await fetchLyrics(query, { providers, cache })).best?.lyrics.synced).to.equal(true);
      expect(asked).to.have.length(2);
    });

    it('falls back to what a provider found before, at any age, when it fails now, and still reports the failure', async () => {
      let time = 1_000_000;
      const aging = new LyricsCache(':memory:', { now: () => time });
      aging.put('paid', query, [answer('paid', synced)]);
      const refused = provider('paid', false, async () => { throw new Error('401 refused'); });
      const answers: ProviderAnswer[] = [];
      // A refresh that fails, while the answer is still fresh
      const refreshed = await fetchLyrics(query, { cache: aging, providers: [refused], refresh: true });
      expect(refreshed.best?.cachedAt).to.equal(1_000_000);
      time += 3 * FOUND_TTL_MS;
      const later = await fetchLyrics(query, { cache: aging, providers: [refused], onAnswer: given => answers.push(given) });
      expect(later.best).to.deep.include({ provider: 'paid', cachedAt: 1_000_000 });
      expect(later.errors).to.deep.equal([{ provider: 'paid', message: '401 refused' }]);
      expect(answers).to.deep.equal([{ provider: 'paid', failed: true, offline: false }]);
      // Its daily limit reached in this very lookup: the same, with nothing to report
      const limited = provider('paid', false, async () => { throw new QuotaExhausted('paid', time + 1000, 'limit reached'); });
      const spent = await fetchLyrics(query, { cache: aging, providers: [limited] });
      expect(spent.best?.provider).to.equal('paid');
      expect(spent.errors).to.deep.equal([]);
      // Not stored anew
      expect(aging.get('paid', query)).to.equal(null);
      aging.close();
    });

    it('does not store failures or local answers', async () => {
      const providers = [
        provider('sidecar', true, async () => [answer('sidecar', unsynced, { exact: true })]),
        online('broken', async () => { throw new Error('503'); })
      ];
      await fetchLyrics(query, { providers, cache });
      expect(cache.stats().answers).to.equal(0);
    });

    it('reports a cache that fails and still answers', async () => {
      const failing = { get: () => { throw new Error('database is locked'); }, put: () => { throw new Error('database is locked'); } } as unknown as LyricsCache;
      const result = await fetchLyrics(query, { providers: [online('found', async () => [answer('found', synced)])], cache: failing });
      expect(result.best?.provider).to.equal('found');
      expect(result.errors).to.deep.equal([{ provider: 'cache', message: 'database is locked' }, { provider: 'cache', message: 'database is locked' }]);
    });
  });
});

describe('fetchLyrics with prefs', () => {
  let prefs: TrackPrefs, asked: string[];
  beforeEach(() => {
    prefs = new TrackPrefs(':memory:');
    asked = [];
  });
  afterEach(() => prefs.close());

  const good = answer('good', synced, { id: 'g1' });
  // Wrong length, so it scores under the threshold
  const off = answer('off', { ...synced, lines: [{ time: 5000, text: 'other' }] }, { id: 'o1', track: { artist: 'Artist', title: 'Song', durationMs: 260_000 } });
  const online = (item: Candidate) => provider(item.provider, false, async () => { asked.push(item.provider); return [item]; });

  it('answers with an online pick, even one under the threshold, without asking anyone', async () => {
    prefs.setPick(query, off);
    const result = await fetchLyrics(query, { prefs, providers: [online(good), online(off)] });
    expect(asked).to.deep.equal([]);
    expect(result.best).to.deep.include({ provider: 'off', id: 'o1' });
    expect(result.best!.score).to.be.below(0.6);
    expect(result).to.deep.include({ pinned: true, offsetMs: 0, rejected: [], errors: [] });
  });

  it('puts the pick first among every candidate with all', async () => {
    prefs.setPick(query, off);
    const result = await fetchLyrics(query, { prefs, all: true, providers: [online(good), online(off)] });
    expect(asked).to.deep.equal(['good', 'off']);
    expect(result.candidates.map(item => item.provider)).to.deep.equal(['off', 'good']);
    expect(result.rejected).to.deep.equal([]);
    expect(result.pinned).to.equal(true);
  });

  it('answers a marked track with nothing, asking nobody, the file included; all still lists what there is', async () => {
    const prefs = new TrackPrefs(':memory:');
    const asked: string[] = [];
    const providers = [
      provider('embedded', true, async () => { asked.push('embedded'); return [answer('embedded', synced, { id: 'e', exact: true })]; }),
      provider('online', false, async () => { asked.push('online'); return [answer('online', synced, { id: 'o' })]; })
    ];
    prefs.setMark(query, 'none');
    const result = await fetchLyrics(query, { providers, prefs });
    expect(asked).to.deep.equal([]);
    expect(result).to.deep.include({ best: null, marked: 'none', pinned: true, offsetMs: 0 });
    const everything = await fetchLyrics(query, { providers, prefs, all: true });
    expect(everything).to.deep.include({ best: null, marked: 'none', pinned: true });
    expect(everything.candidates.map(item => item.provider)).to.deep.equal(['embedded', 'online']);
    prefs.setPick(query, everything.candidates[1]);
    const picked = await fetchLyrics(query, { providers, prefs });
    expect(picked.best?.provider).to.equal('online');
    expect(picked.marked).to.equal(undefined);
    prefs.close();
  });

  it('ignores a pick in another alphabet', async () => {
    const prefs = new TrackPrefs(':memory:');
    prefs.setPick(query, answer('far', { synced: true, instrumental: false, lines: [{ time: 0, text: '你好' }] }, { id: '9' }));
    const result = await fetchLyrics(query, { providers: [provider('far', false, async () => [answer('far', synced, { id: '1' })])], prefs });
    expect(result.pinned).to.equal(false);
    expect(result.best?.id).to.equal('1');
    prefs.close();
  });

  it('ignores a pick whose provider is not asked', async () => {
    prefs.setPick(query, off);
    const result = await fetchLyrics(query, { prefs, providers: [online(good)] });
    expect(result).to.deep.include({ pinned: false });
    expect(result.best?.provider).to.equal('good');
  });

  it('reads a local pick again, and ranks as usual when it is gone', async () => {
    let text = 'first';
    const sidecar = provider('sidecar', true, async () => text ? [answer('sidecar', { ...synced, lines: [{ time: 0, text }] }, { id: '/m/song.lrc', exact: true })] : []);
    const providers = [sidecar, online(good)];
    prefs.setPick(query, answer('sidecar', synced, { id: '/m/song.lrc' }));
    text = 'edited';
    const edited = await fetchLyrics(query, { prefs, providers });
    expect(edited.best?.lyrics.lines[0].text).to.equal('edited');
    expect(edited.pinned).to.equal(true);
    expect(asked).to.deep.equal([]);

    text = '';
    const gone = await fetchLyrics(query, { prefs, providers });
    expect(gone).to.deep.include({ pinned: false });
    expect(gone.best?.provider).to.equal('good');
    expect(gone.errors).to.deep.equal([{ provider: 'prefs', message: 'picked sidecar:/m/song.lrc is no longer there; ranking as usual' }]);
  });

  it('drops an offset on the file\'s own lyrics once their times change, keeps a pick of them, and follows both when the file moves', async () => {
    const own = (name: string, file: string, time: number, text = 'synced') =>
      provider(name, true, async () => [answer(name, { ...synced, lines: [{ time, text }] }, { id: name === 'sidecar' ? `${file}.lrc` : `${file}#USLT`, exact: true })]);
    for (const name of ['embedded', 'sidecar']) {
      const look = (file: string, time: number, text?: string, player?: string) => fetchLyrics(query, { prefs, providers: [own(name, file, time, text)], ...(player ? { player } : {}) });
      const first = (await look('/m/song', 1000)).best!;
      prefs.setPick(query, first);
      prefs.setOffset(query, -500, first);
      prefs.setOffset(query, 700, first, 'mpd');
      // As it was, within an LRC's rounding, with a word corrected, and in another folder
      for (const [file, time, text] of [['/m/song', 1000, 'synced'], ['/m/song', 1005, 'synced'], ['/m/song', 1000, 'sunk'], ['/n/song', 1000, 'synced']] as const) {
        expect(await look(file, time, text), `${name} ${file} ${time} ${text}`).to.deep.include({ pinned: true, offsetMs: -500 });
        expect((await look(file, time, text, 'mpd')).offsetMs).to.equal(700);
      }
      // Other times: the pick stands, without the offsets; they are back with the old times
      expect(await look('/m/song', 3000)).to.deep.include({ pinned: true, offsetMs: 0, errors: [] });
      expect((await look('/m/song', 3000, undefined, 'mpd')).offsetMs).to.equal(0);
      expect((await look('/m/song', 1000)).offsetMs).to.equal(-500);
      prefs.clearOffset(query, 'mpd');
    }
  });

  it('gives the offset only for the candidate it was set against', async () => {
    prefs.setOffset(query, 250, good);
    expect((await fetchLyrics(query, { prefs, providers: [online(good)] })).offsetMs).to.equal(250);
    const result = await fetchLyrics(query, { prefs, providers: [online(good)] });
    expect(result.best?.lyrics.lines[0].time).to.equal(1000);
    prefs.setPick(query, answer('other', synced, { id: 'x' }));
    expect((await fetchLyrics(query, { prefs, providers: [online(good), online(answer('other', synced, { id: 'x' }))] })).offsetMs).to.equal(0);
  });

  it('reports prefs that cannot be read and answers anyway', async () => {
    const failing = { get: () => { throw new Error('database is locked'); } } as unknown as TrackPrefs;
    const result = await fetchLyrics(query, { prefs: failing, providers: [online(good)] });
    expect(result.best?.provider).to.equal('good');
    expect(result.errors).to.deep.equal([{ provider: 'prefs', message: 'database is locked' }]);
  });
});

describe('queryForFile', () => {
  const reader = (tags: Partial<FileTags>): TagReader => ({ read: async () => ({ lyrics: [], ...tags }) });

  it('takes the file\'s tags, its measured duration over Spotify\'s, and lets the caller override', async () => {
    const tags = reader({ artist: 'A', title: 'T', album: 'Al', durationMs: 180_500, spotifyDurationMs: 181_000, isrc: 'ISRC1', spotifyId: 'sp1' });
    expect(await queryForFile('/m/a.mp3', {}, tags)).to.deep.equal({
      artist: 'A', title: 'T', album: 'Al', durationMs: 180_500, isrc: 'ISRC1', spotifyId: 'sp1', path: '/m/a.mp3'
    });
    expect(await queryForFile('/m/a.mp3', { title: 'Other', durationMs: 1000 }, tags)).to.deep.include({ title: 'Other', durationMs: 1000 });
    expect(await queryForFile('/m/a.mp3', {}, reader({ artist: 'A', title: 'T', spotifyDurationMs: 181_000 }))).to.deep.include({ durationMs: 181_000 });
  });

  it('needs an artist and a title from somewhere', async () => {
    const error = await queryForFile('/m/a.mp3', {}, reader({ title: 'T' })).catch(caught => caught);
    expect(error.message).to.equal('/m/a.mp3 has no artist or title tag; pass --artist and --title');
  });

describe('lyrics in the file with their words run together', () => {
  const texts = ['Sailing on my every step', 'Dead man walking on the water', 'I have seen it all before', 'Nothing left to hold me here'];
  const spaced: Lyrics = { synced: true, instrumental: false, lines: texts.map((text, at) => ({ time: at * 1000, text })) };
  const glued: Lyrics = { ...spaced, lines: spaced.lines.map(line => ({ ...line, text: line.text.replace(/ /g, '') })) };
  const file = provider('embedded', true, async () => [answer('embedded', glued, { id: 'f', exact: true })]);

  it('give way to an online answer with spaces, and are shown when there is none', async () => {
    const shown = await fetchLyrics(query, { providers: [file, provider('web', false, async () => [answer('web', spaced, { id: 'w' })])] });
    expect(shown.best?.provider).to.equal('web');
    const offline = await fetchLyrics(query, { providers: [file, provider('web', false, async () => { throw new Error('offline'); })] });
    expect(offline.best?.provider).to.equal('embedded');
  });
});
});
