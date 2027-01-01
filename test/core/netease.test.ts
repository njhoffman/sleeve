import { expect } from 'chai';
import { bestSongs, isPureMusic, netease, stripCredits, trackOf, yrcLyrics, type NeteaseSong } from '../../src/core/providers/netease.ts';
import type { ProviderContext } from '../../src/core/providers/provider.ts';
import { fakeFetch, fixture, type Route } from '../helpers/fetch.ts';

const deathCabSearch = fixture('netease/search-death-cab-interior-decorator.json');
const radioheadSearch = fixture('netease/search-radiohead-right-place.json') as { result: { songs: NeteaseSong[] } };
const deathCabLyric = fixture('netease/lyric-17286440.json');
const radioheadLyric = fixture('netease/lyric-22559034.json');
// A song's real lyric answer with word times (yrc), every word replaced by a placeholder
const worded = fixture('netease/lyric-yrc-placeholder.json') as { lrc: { lyric: string }; yrc: { lyric: string } };

describe('NetEase provider', () => {
  function context(routes: Route[]) {
    const fake = fakeFetch(routes);
    const value: ProviderContext = {
      fetch: fake.fetch, signal: new AbortController().signal, userAgent: 'sleeve-test',
      tags: { read: async () => { throw new Error('not used'); } }
    };
    return { context: value, calls: fake.calls };
  }

  const deathCab = { artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', durationMs: 176_600 };

  it('searches title and artist, fetches lyrics only for the best-scored songs, and drops credit lines', async () => {
    const { context: ctx, calls } = context([
      { match: /\/api\/search\/get\?/, body: deathCabSearch },
      { match: /\/api\/song\/lyric\?id=17286440&/, body: deathCabLyric },
      { match: /\/api\/song\/lyric\?/, body: { code: 200, nolyric: true } }
    ]);
    const candidates = await netease.search(deathCab, ctx);
    const search = new URL(calls[0].url);
    expect(Object.fromEntries(search.searchParams)).to.deep.equal({ s: 'Death of an Interior Decorator Death Cab for Cutie', type: '1', limit: '20', offset: '0' });
    expect(calls[0].headers['User-Agent']).to.equal('sleeve-test');
    // Two lyric fetches, for the two songs that match the title, artist and length; demos and covers are left out
    const fetched = calls.slice(1).map(call => new URL(call.url).searchParams.get('id'));
    expect(fetched).to.have.length(2);
    expect(fetched).to.include('17286440');
    const found = candidates.find(candidate => candidate.id === '17286440')!;
    expect(found.track).to.deep.equal({ artist: 'Death Cab for Cutie', title: 'Death Of An Interior Decorator', album: 'Transatlanticism', durationMs: 176626 });
    expect(found.lyrics.synced).to.equal(true);
    expect(found.lyrics.lines[0]).to.deep.equal({ time: 20570, text: 'You were the mother of three girls so sweet' });
  });

  it('picks the album version by length among live recordings', () => {
    const songs = bestSongs({ artist: 'Radiohead', title: 'Everything In Its Right Place', durationMs: 251_000 }, radioheadSearch.result.songs, 20);
    expect(songs.length).to.be.greaterThan(0);
    expect(songs.every(song => Math.abs((song.duration ?? 0) - 251_000) < 10_000)).to.equal(true);
    expect(songs.map(song => song.album?.name)).to.include('Kid A').and.not.include('Live at Bonnaroo 2006');
  });

  it('strips Chinese and English credit lines but keeps lyrics', async () => {
    const { context: ctx } = context([
      { match: /\/api\/search\/get\?/, body: radioheadSearch },
      { match: /\/api\/song\/lyric\?/, body: radioheadLyric }
    ]);
    const [candidate] = await netease.search({ artist: 'Radiohead', title: 'Everything In Its Right Place', durationMs: 251_000 }, ctx);
    expect(candidate.lyrics.lines.slice(0, 2).map(line => line.text)).to.deep.equal(['Kid A  Kid A', 'Kid A  Kid A']);
    const lines = stripCredits({ synced: true, instrumental: false, lines: [
      { time: 0, text: '作词 : Someone' }, { time: 1, text: '作曲：Someone' }, { time: 2, text: 'Composer: X' }, { time: 3, text: 'Producer: the words' }, { time: 4, text: 'Real line' }
    ] }).lines;
    expect(lines.map(line => line.text)).to.deep.equal(['Real line']);
  });

  it('marks songs NetEase says have no lyrics as instrumental, and skips empty ones', async () => {
    const song = radioheadSearch.result.songs[0];
    const { context: ctx } = context([
      { match: /\/api\/search\/get\?/, body: { code: 200, result: { songs: [song, { ...song, id: 99 }] } } },
      { match: /\/api\/song\/lyric\?id=99&/, body: { code: 200, lrc: { lyric: '' } } },
      { match: /\/api\/song\/lyric\?/, body: { code: 200, nolyric: true } }
    ]);
    const candidates = await netease.search({ artist: 'Radiohead', title: 'Everything In Its Right Place', durationMs: 251_000 }, ctx);
    expect(candidates.map(candidate => [candidate.id, candidate.lyrics.instrumental])).to.deep.equal([[String(song.id), true]]);
  });

  it('makes a song instrumental when its only lyrics say it is pure music', async () => {
    const song = radioheadSearch.result.songs[0];
    const { context: ctx } = context([
      { match: /\/api\/search\/get\?/, body: { code: 200, result: { songs: [song] } } },
      { match: /\/api\/song\/lyric\?/, body: { code: 200, lrc: { lyric: '[00:00.00] 作曲 : Thom Yorke\n[00:05.00]纯音乐，请欣赏\n' } } }
    ]);
    const candidates = await netease.search({ artist: 'Radiohead', title: 'Everything In Its Right Place', durationMs: 251_000 }, ctx);
    expect(candidates.map(candidate => candidate.lyrics)).to.deep.equal([{ synced: false, instrumental: true, lines: [] }]);

    const lines = (...texts: string[]) => ({ synced: true, instrumental: false, lines: texts.map((text, index) => ({ time: index * 1000, text })) });
    expect(isPureMusic(lines('此歌曲为没有填词的纯音乐，请您欣赏'))).to.equal(true);
    expect(isPureMusic(lines('纯音乐, 请欣赏', ''))).to.equal(true);
    expect(isPureMusic({ synced: false, instrumental: false, lines: [{ time: null, text: '纯音乐' }] })).to.equal(true);
    // Real lyrics that mention it, or nothing at all, are not
    expect(isPureMusic(lines('纯音乐，请欣赏', 'Hello there'))).to.equal(false);
    expect(isPureMusic(lines('我喜欢纯音乐'))).to.equal(false);
    expect(isPureMusic(lines(''))).to.equal(false);
  });

  it('keeps one song\'s lyrics when the other\'s request fails, saying so, and fails when neither gives any', async () => {
    const search = { match: /\/api\/search\/get\?/, body: deathCabSearch };
    const broken = { match: /\/api\/song\/lyric\?/, status: 502, body: 'bad gateway' };
    const { context: ctx } = context([search, { match: /\/api\/song\/lyric\?id=17286440&/, body: deathCabLyric }, broken]);
    const partial: unknown[] = [];
    expect((await netease.search(deathCab, { ...ctx, partial: error => partial.push(error) })).map(candidate => candidate.id)).to.deep.equal(['17286440']);
    expect(partial.map(error => (error as Error).message)).to.have.length(1);
    expect((partial[0] as Error).message).to.match(/502/);
    await netease.search(deathCab, context([search, broken]).context).then(() => expect.fail('should fail'), (error: Error) => expect(error.message).to.match(/502/));
  });

  it('has nothing when the search finds nothing that could match', async () => {
    const { context: ctx, calls } = context([{ match: /\/api\/search\/get\?/, body: deathCabSearch }]);
    expect(await netease.search({ artist: 'Someone Else', title: 'Another Song', durationMs: 200_000 }, ctx)).to.deep.equal([]);
    expect(calls).to.have.length(1);
    const empty = context([{ match: /\/api\/search\/get\?/, body: { code: 200, result: {} } }]);
    expect(await netease.search(deathCab, empty.context)).to.deep.equal([]);
  });

  it('reports errors given as HTTP failures or as codes in the body', async () => {
    const refused = context([{ match: /\/api\/search\/get\?/, body: { code: -460, message: 'Cheating' } }]);
    expect((await netease.search(deathCab, refused.context).catch(error => error)).message).to.equal('NetEase answered -460: Cheating');
    const down = context([{ match: /\/api\/search\/get\?/, status: 502, body: 'Bad gateway' }]);
    expect((await netease.search(deathCab, down.context).catch(error => error)).message).to.equal('NetEase answered 502: Bad gateway');
  });

  it('joins several artists', () => {
    expect(trackOf({ id: 1, name: 'T', artists: [{ name: 'A' }, { name: 'B' }], album: null, duration: 1000 })).to.deep.equal({ artist: 'A, B', title: 'T', durationMs: 1000 });
  });

  describe('word times (yrc)', () => {
    it('asks for them in the same request and builds the lyrics from them, credits dropped', async () => {
      const { context: ctx, calls } = context([
        { match: /\/api\/search\/get\?/, body: deathCabSearch },
        { match: /\/api\/song\/lyric\?id=17286440&/, body: worded },
        { match: /\/api\/song\/lyric\?/, body: { code: 200, nolyric: true } }
      ]);
      const found = (await netease.search(deathCab, ctx)).find(candidate => candidate.id === '17286440')!;
      expect(calls.filter(call => call.url.includes('/song/lyric?')).every(call => new URL(call.url).searchParams.get('yv') === '-1')).to.equal(true);
      const lines = found.lyrics.lines;
      expect(lines.some(line => /作词|作曲/.test(line.text))).to.equal(false);
      // The yrc line's own start, not the LRC's (59.97 s), and its words with the space after each kept
      expect(lines[0]).to.deep.equal({
        time: 57970, end: 64060, text: 'w10 w11 w12 w13',
        words: [{ time: 57970, text: 'w10 ' }, { time: 58480, text: 'w11 ' }, { time: 58600, text: 'w12 ' }, { time: 59500, text: 'w13' }]
      });
      const sung = lines.filter(line => line.text);
      expect(sung.every(line => line.words?.length)).to.equal(true);
      expect(sung).to.have.length(worded.yrc.lyric.split('\n').filter(row => row.startsWith('[') && !/作词|作曲/.test(row)).length);
      // A break after the last line, and none where the credits were
      expect(lines.at(-1)).to.deep.include({ text: '' });
      expect(lines[0].text).to.not.equal('');
      expect(netease.words).to.equal(true);
    });

    it('falls back to the LRC when yrc has no words or is missing', async () => {
      for (const yrc of [undefined, { lyric: '' }, { lyric: '{"t":0,"c":[{"tx":"作词: "}]}' }]) {
        const { context: ctx } = context([
          { match: /\/api\/search\/get\?/, body: deathCabSearch },
          { match: /\/api\/song\/lyric\?id=17286440&/, body: { ...(deathCabLyric as object), ...(yrc ? { yrc } : {}) } },
          { match: /\/api\/song\/lyric\?/, body: { code: 200, nolyric: true } }
        ]);
        const found = (await netease.search(deathCab, ctx)).find(candidate => candidate.id === '17286440')!;
        expect(found.lyrics.lines[0], JSON.stringify(yrc)).to.deep.equal({ time: 20570, text: 'You were the mother of three girls so sweet' });
      }
    });

    it('keeps a word with parentheses, skips JSON lines, sorts the lines, and keeps a line whose words do not fit without them', () => {
      const lyrics = yrcLyrics([
        '{"t":0,"c":[{"tx":"作词: "},{"tx":"Someone"}]}',
        '[9000,2000](9000,500,0)Second (9500,600,0)(ooh)',
        '[1000,3000](1000,400,0)First (1400,300,0)line',
        // A word before the one ahead of it: no words, the line kept
        '[5000,1000](5600,300,0)Out (5100,300,0)of order',
        '[7000,100](7000,400,0)Ends (7300,500,0)early',
        '[8000,1000]',
        'not a line'
      ].join('\r\n'))!;
      expect(lyrics).to.deep.equal({
        synced: true, instrumental: false, lines: [
          { time: 1000, end: 4000, text: 'First line', words: [{ time: 1000, text: 'First ' }, { time: 1400, text: 'line' }] },
          { time: 5000, text: 'Out of order' },
          // Its duration ends before the last word starts: no end
          { time: 7000, text: 'Ends early', words: [{ time: 7000, text: 'Ends ' }, { time: 7300, text: 'early' }] },
          { time: 9000, end: 11000, text: 'Second (ooh)', words: [{ time: 9000, text: 'Second ' }, { time: 9500, text: '(ooh)' }] },
          // yrc has no blank lines: one where the last line ends
          { time: 11000, text: '' }
        ]
      });
      // A blank line in each gap of BREAK_MS or more after a line ends, as richsync's; a line without word tags keeps its text
      expect(yrcLyrics([
        '[1000,1000](1000,400,0)Before (1400,300,0)break',
        '[2000,1000]Untagged words',
        '[30000,1000](30000,400,0)After (30400,300,0)it'
      ].join('\n'))!.lines).to.deep.equal([
        { time: 1000, end: 2000, text: 'Before break', words: [{ time: 1000, text: 'Before ' }, { time: 1400, text: 'break' }] },
        { time: 2000, text: 'Untagged words' },
        { time: 3000, text: '' },
        { time: 30000, end: 31000, text: 'After it', words: [{ time: 30000, text: 'After ' }, { time: 30400, text: 'it' }] },
        { time: 31000, text: '' }
      ]);
      // Text before the first tag is sung from the line's start
      expect(yrcLyrics('[1000,3000]Oh (1200,300,0)yeah (1600,300,0)now')!.lines[0]).to.deep.equal({
        time: 1000, end: 4000, text: 'Oh yeah now', words: [{ time: 1000, text: 'Oh ' }, { time: 1200, text: 'yeah ' }, { time: 1600, text: 'now' }]
      });
      expect(yrcLyrics('[5000,1000](5600,300,0)Out (5100,300,0)of order')).to.equal(null);
      expect(yrcLyrics('')).to.equal(null);
    });
  });
});
