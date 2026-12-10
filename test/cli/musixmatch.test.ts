import { expect } from 'chai';
import { musixmatchCommand, parseFor, parseParams, EXIT_DAILY_LIMIT, EXIT_NO_KEY, EXIT_NOT_IN_PLAN } from '../../src/cli/musixmatch.ts';
import { UsageError } from '../../src/cli/usage.ts';
import { LyricsCache } from '../../src/core/cache.ts';
import { TrackPrefs } from '../../src/core/prefs.ts';
import { quotaOf } from '../../src/core/fetchLyrics.ts';
import { callKind } from '../../src/core/providers/musixmatch.ts';
import type { Candidate } from '../../src/core/types.ts';
import { fakeFetch, type Route } from '../helpers/fetch.ts';

const KEY = 'test-key-not-real';
const env = { MUSIXMATCH_API_KEY: KEY };
const ok = (body: unknown) => ({ message: { header: { status_code: 200 }, body } });
const answered = (code: number) => ({ message: { header: { status_code: code }, body: '' } });
const SPOTIFY = '7ujL8Is7FyIE8uoe4O3807';

describe('sleeve musixmatch', () => {
  let cache: LyricsCache;
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (text: string) => out.push(text), err: (text: string) => err.push(text) };
  beforeEach(() => {
    cache = new LyricsCache(':memory:');
    out.length = 0;
    err.length = 0;
  });
  afterEach(() => cache.close());

  const run = (method: string, pairs: string[], options: Record<string, string>, routes: Route[]) => {
    const fake = fakeFetch(routes);
    return { fake, status: musixmatchCommand(method, pairs, options, io, { env, fetch: fake.fetch, cache, limits: { dailyCalls: 100, dailyLyricsCalls: 10 } }) };
  };
  const counts = () => Object.fromEntries(quotaOf(cache)!.usage().map(row => [row.kind, row.calls]));
  // A Musixmatch answer stored by a lookup, its best candidate's id the track's
  const stored = (id: string) => cache.put('musixmatch', { artist: '2Pac', title: 'Brenda\'s Got a Baby', spotifyId: SPOTIFY, isrc: 'USIR19100900' }, [
    { provider: 'musixmatch', id, track: { artist: '2Pac', title: 'Brenda\'s Got a Baby' }, lyrics: { synced: true, instrumental: false, lines: [{ time: 0, text: 'a' }] } } as Candidate
  ]);

  it('refuses a method it does not ask, apikey, bad parameters and a track it cannot name', async () => {
    const cases: Array<[string, string[], Record<string, string>]> = [
      ['track.lyrics.get', [], {}], ['track.lyrics.translation.get', [], {}], ['artist.get', ['apikey=x'], {}], ['artist.get', ['artist_id'], {}],
      ['artist.get', ['Artist=1'], {}], ['artist.get', [], { for: `spotify:${SPOTIFY}` }], ['track.get', [], { for: 'deezer:1' }],
      ['track.get', [], { for: 'isrc:short' }], ['track.get', [], { artist: 'A' }],
      ['track.get', ['track_id=1'], { for: `spotify:${SPOTIFY}` }], ['track.get', [], { timeout: 'soon' }]
    ];
    for (const [method, pairs, options] of cases) {
      const error = await musixmatchCommand(method, pairs, options, io, { env, cache }).catch(caught => caught);
      expect(error, `${method} ${pairs.join(' ')} ${JSON.stringify(options)}`).to.be.instanceOf(UsageError);
    }
    expect(parseParams(['chart_name=top', 'country=us', 'q=a=b'])).to.deep.equal({ chart_name: 'top', country: 'us', q: 'a=b' });
    expect(parseFor(`spotify:${SPOTIFY}`)).to.deep.equal({ spotifyId: SPOTIFY });
    expect(parseFor('isrc:us-ir1-91-00900')).to.deep.equal({ isrc: 'USIR19100900' });
  });

  it('exits 4 without a key, saying so as JSON on stderr', async () => {
    const status = await musixmatchCommand('artist.get', ['artist_id=1'], {}, io, { env: { XDG_CONFIG_HOME: '/nonexistent' }, cache });
    expect(status).to.equal(EXIT_NO_KEY);
    expect(JSON.parse(err[0])).to.include({ method: 'artist.get', status: null });
  });

  it('prints a catalogue method\'s body as JSON, null for nothing, and counts it as a catalogue call', async () => {
    const { fake, status } = run('chart.tracks.get', ['chart_name=top', 'country=us'], {}, [{ match: /chart\.tracks\.get/, body: ok({ track_list: [] }) }]);
    expect(await status).to.equal(0);
    expect(JSON.parse(out[0])).to.deep.equal({ track_list: [] });
    const url = new URL(fake.calls[0].url);
    expect(Object.fromEntries(url.searchParams)).to.deep.equal({ chart_name: 'top', country: 'us', apikey: KEY });
    expect(counts()).to.deep.equal({ catalogue: 1 });
    const missing = run('artist.get', ['artist_id=1'], {}, [{ match: /artist\.get/, body: answered(404) }]);
    expect(await missing.status).to.equal(0);
    expect(out[1]).to.equal('null');
    // The key goes only to Musixmatch, never to the output
    expect([...out, ...err].join('\n')).not.to.include(KEY);
  });

  it('takes the track\'s id from what a lookup stored, by Spotify id, ISRC or names, without matching', async () => {
    stored('365614511');
    const named: Array<Record<string, string>> = [{ for: `spotify:${SPOTIFY}` }, { for: 'isrc:USIR19100900' }, { artist: '2pac', title: 'Brenda\'s Got A Baby' }];
    for (const options of named) {
      const { fake, status } = run('track.lyrics.analysis.get', [], options, [{ match: /track\.lyrics\.analysis\.get/, body: ok({ analysis: { moods: { main_moods: ['somber'] } } }) }]);
      expect(await status, JSON.stringify(options)).to.equal(0);
      expect(fake.calls).to.have.length(1);
      expect(new URL(fake.calls[0].url).searchParams.get('track_id')).to.equal('365614511');
    }
    expect(JSON.parse(out[0])).to.deep.equal({ analysis: { moods: { main_moods: ['somber'] } } });
    // The analysis counted with the lyrics calls
    expect(counts()).to.deep.equal({ lyrics: 3 });
  });

  it('matches a track sleeve has not stored, by ISRC or names, track.get answered by the matcher alone', async () => {
    const matched = ok({ track: { track_id: 42, track_name: 'Song', artist_name: 'Artist' } });
    const byIsrc = run('track.get', [], { for: 'isrc:GBAYE0601498' }, [{ match: /matcher\.track\.get/, body: matched }]);
    expect(await byIsrc.status).to.equal(0);
    expect(byIsrc.fake.calls).to.have.length(1);
    expect(new URL(byIsrc.fake.calls[0].url).searchParams.get('track_isrc')).to.equal('GBAYE0601498');
    expect(JSON.parse(out[0]).track.track_id).to.equal(42);
    const byNames = run('track.lyrics.analysis.get', [], { artist: 'Artist', title: 'Song' }, [
      { match: /matcher\.track\.get/, body: matched }, { match: /track\.lyrics\.analysis\.get/, body: ok({ analysis: {} }) }
    ]);
    expect(await byNames.status).to.equal(0);
    expect(byNames.fake.calls.map(call => new URL(call.url).pathname.split('/').at(-1))).to.deep.equal(['matcher.track.get', 'track.lyrics.analysis.get']);
    expect(new URL(byNames.fake.calls[1].url).searchParams.get('track_id')).to.equal('42');
    expect(counts()).to.deep.equal({ matcher: 2, lyrics: 1 });
    // Not found by the matcher: null, and nothing more asked
    const none = run('track.lyrics.analysis.get', [], { for: 'isrc:GBAYE0601499' }, [{ match: /matcher\.track\.get/, body: answered(404) }]);
    expect(await none.status).to.equal(0);
    expect(out.at(-1)).to.equal('null');
    expect(none.fake.calls).to.have.length(1);
  });

  it('fails a Spotify id it has not stored, which the matcher cannot take', async () => {
    const { fake, status } = run('track.get', [], { for: `spotify:${SPOTIFY}` }, []);
    expect(await status).to.equal(1);
    expect(fake.calls).to.have.length(0);
    expect(JSON.parse(err[0]).error).to.include('give isrc:CODE or --artist and --title');
  });

  it('exits 5 for a method the plan does not include and 6 at a daily limit, the failure as JSON on stderr', async () => {
    const refused = run('artist.related.get', ['artist_id=1'], {}, [{ match: /artist\.related\.get/, body: answered(403) }]);
    expect(await refused.status).to.equal(EXIT_NOT_IN_PLAN);
    expect(JSON.parse(err[0])).to.deep.include({ method: 'artist.related.get', status: 403 });
    const limited = run('artist.get', ['artist_id=1'], {}, [{ match: /artist\.get/, body: answered(402) }]);
    expect(await limited.status).to.equal(EXIT_DAILY_LIMIT);
    expect(JSON.parse(err[1])).to.include({ method: 'artist.get' }).and.to.have.property('until');
    // Left out until the next UTC day, by sleeve's lookups too: nothing sent
    const after = run('artist.get', ['artist_id=1'], {}, []);
    expect(await after.status).to.equal(EXIT_DAILY_LIMIT);
    expect(after.fake.calls).to.have.length(0);
    // A failed match names the matcher
    cache.close();
    cache = new LyricsCache(':memory:');
    const failedMatch = run('track.lyrics.analysis.get', [], { for: 'isrc:GBAYE0601498' }, [{ match: /matcher\.track\.get/, body: answered(500) }]);
    expect(await failedMatch.status).to.equal(1);
    expect(JSON.parse(err.at(-1)!)).to.include({ method: 'matcher.track.get', status: 500 });
  });

  it('passes over a stored id that does not fit the track or was reported, and a name match under the threshold', async () => {
    const query = { artist: '2Pac', title: 'Brenda\'s Got a Baby', spotifyId: SPOTIFY };
    const lyrics = { synced: true, instrumental: false, lines: [{ time: 0, text: 'a' }] };
    // Another song stored for the Spotify id: not used, and no match tried without an ISRC or names
    cache.put('musixmatch', query, [{ provider: 'musixmatch', id: '7', track: { artist: 'Someone Else', title: 'Other Song' }, lyrics }]);
    const wrongSong = run('track.lyrics.analysis.get', [], { for: `spotify:${SPOTIFY}` }, []);
    expect(await wrongSong.status).to.equal(1);
    expect(wrongSong.fake.calls).to.have.length(0);
    expect(JSON.parse(err[0]).error).to.include('that fits it');
    // The right song, reported wrong by the user: passed over too
    const right = { provider: 'musixmatch', id: '8', track: { artist: '2Pac', title: 'Brenda\'s Got a Baby' }, lyrics };
    cache.put('musixmatch', query, [right]);
    expect(cache.knownId('musixmatch', { spotifyId: SPOTIFY })).to.equal('8');
    new TrackPrefs(cache.database).addReport(query, 'wrong', right);
    const reported = run('track.lyrics.analysis.get', [], { for: `spotify:${SPOTIFY}` }, []);
    expect(await reported.status).to.equal(1);
    // With names beside the Spotify id, the matcher, whose answer for another song is none
    const named = run('track.lyrics.analysis.get', [], { for: `spotify:${SPOTIFY}`, artist: '2Pac', title: 'Brenda\'s Got a Baby' }, [
      { match: /matcher\.track\.get/, body: ok({ track: { track_id: 9, track_name: 'Dear Mama', artist_name: '2Pac' } }) }
    ]);
    expect(await named.status).to.equal(0);
    expect(out.at(-1)).to.equal('null');
    expect(named.fake.calls).to.have.length(1);
  });

  it('takes an ISRC the matcher refuses as none, and then the names beside it', async () => {
    const refused = run('track.get', [], { for: 'isrc:GBBKS0700113' }, [{ match: /matcher\.track\.get/, body: answered(400) }]);
    expect(await refused.status).to.equal(0);
    expect(out.at(-1)).to.equal('null');
    const fallback = run('track.lyrics.analysis.get', [], { for: 'isrc:GBBKS0700113', artist: 'Artist', title: 'Song' }, [
      { match: /track_isrc/, body: answered(400) },
      { match: /matcher\.track\.get/, body: ok({ track: { track_id: 42, track_name: 'Song', artist_name: 'Artist' } }) },
      { match: /track\.lyrics\.analysis\.get/, body: ok({ analysis: {} }) }
    ]);
    expect(await fallback.status).to.equal(0);
    expect(fallback.fake.calls.map(call => new URL(call.url).searchParams.has('track_isrc') ? 'isrc' : new URL(call.url).pathname.split('/').at(-1))).to.deep.equal(['isrc', 'matcher.track.get', 'track.lyrics.analysis.get']);
    expect(new URL(fallback.fake.calls[2].url).searchParams.get('track_id')).to.equal('42');
  });

  it('counts each method as lyrics, matcher or catalogue', () => {
    expect(['track.lyrics.get', 'track.subtitle.get', 'track.richsync.get', 'track.lyrics.analysis.get'].map(callKind)).to.deep.equal(['lyrics', 'lyrics', 'lyrics', 'lyrics']);
    expect(callKind('matcher.track.get')).to.equal('matcher');
    expect(['track.get', 'artist.get', 'chart.tracks.get', 'album.tracks.get'].map(callKind)).to.deep.equal(['catalogue', 'catalogue', 'catalogue', 'catalogue']);
  });
});
