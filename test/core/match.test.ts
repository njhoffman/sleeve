import { expect } from 'chai';
import { contradicted, durationScore, gluedLyrics, maskedLyrics, normalizeArtist, normalizeTitle, otherWords, plainTitle, rankCandidates, scoreCandidate, similarity, THRESHOLD, versionMarkers, typicalDuration } from '../../src/core/match.ts';
import type { Candidate, Lyrics, ScoredCandidate } from '../../src/core/types.ts';

const synced: Lyrics = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'a' }] };
const unsynced: Lyrics = { synced: false, instrumental: false, lines: [{ time: null, text: 'a' }, { time: null, text: 'b' }] };

function candidate(track: Partial<Candidate['track']>, extra: Partial<Candidate> = {}): Candidate {
  return { provider: 'test', track: { artist: 'Death Cab for Cutie', title: 'Title and Registration', ...track }, lyrics: synced, ...extra };
}

describe('matching', () => {
  it('normalizes titles: accents, case, punctuation, features and same-recording suffixes', () => {
    expect(normalizeTitle('Beyoncé – Halo')).to.equal('beyonce halo');
    expect(normalizeTitle('Song (feat. Someone)')).to.equal('song');
    expect(normalizeTitle('Song ft. Someone Else')).to.equal('song');
    expect(normalizeTitle('Paranoid Android - 2009 Remaster')).to.equal('paranoid android');
    expect(normalizeTitle('Let It Be (Remastered 2009)')).to.equal('let it be');
    // A different recording keeps its marker
    expect(normalizeTitle('Creep (Acoustic)')).to.equal('creep acoustic');
    expect(normalizeTitle('Creep - Live')).to.equal('creep live');
    expect(normalizeTitle('Rock & Roll')).to.equal('rock and roll');
  });

  it('compares only the first credited artist, without a leading "the"', () => {
    expect(normalizeArtist('Radiohead, RADIOHEAD')).to.equal('radiohead');
    expect(normalizeArtist('Simon & Garfunkel')).to.equal('simon');
    expect(normalizeArtist('Daft Punk feat. Pharrell')).to.equal('daft punk');
    expect(normalizeArtist('The Beatles')).to.equal('beatles');
  });

  it('measures similarity from 0 to 1', () => {
    expect(similarity('abc', 'abc')).to.equal(1);
    expect(similarity('', 'abc')).to.equal(0);
    expect(similarity('night', 'nacht')).to.be.within(0.2, 0.5);
  });

  it('scores durations: full within 2 seconds, nothing from 10, unknown as null', () => {
    expect(durationScore(177000, 178900)).to.equal(1);
    expect(durationScore(177000, 183000)).to.equal(0.5);
    expect(durationScore(177000, 190000)).to.equal(0);
    expect(durationScore(undefined, 177000)).to.equal(null);
  });

  it('scores a close match high and leaves out what is unknown', () => {
    const scored = scoreCandidate({ artist: 'Death Cab For Cutie', title: 'Title and Registration' }, candidate({ durationMs: 220000 }));
    expect(scored.score).to.equal(1);
    expect(scored.detail).to.deep.equal({ title: 1, artist: 1, album: null, duration: null });
  });

  it('keeps a wrong version, a wrong song or a wrong artist under the threshold', () => {
    const query = { artist: 'Death Cab for Cutie', title: 'Title and Registration', durationMs: 220000 };
    expect(scoreCandidate(query, candidate({ durationMs: 260000 })).score).to.be.below(THRESHOLD);
    expect(scoreCandidate(query, candidate({ title: 'Transatlanticism', durationMs: 220000 })).score).to.be.below(THRESHOLD);
    expect(scoreCandidate(query, candidate({ artist: 'The Postal Service', durationMs: 220000 })).score).to.be.below(THRESHOLD);
  });

  it('takes off a title the suffixes that name the same recording, leaving the rest as written', () => {
    const plain = { 'Dirty Laundry - 2024 Remaster': 'Dirty Laundry', 'Closer To You (ft. JNNA)': 'Closer To You', 'Hey (Mono) [Live]': 'Hey [Live]',
      'Airbag': 'Airbag', 'Song - Live at Brixton': 'Song - Live at Brixton', 'Don\'t Stop (Remastered 2011) feat. X': 'Don\'t Stop', '(Remastered)': '' };
    for (const [title, wanted] of Object.entries(plain)) expect(plainTitle(title), title).to.equal(wanted);
  });

  it('takes a band joined by "&" and by "and" for the same, and other bands with one for others', () => {
    const score = (wanted: string, found: string) => scoreCandidate({ artist: wanted, title: 'Title and Registration', durationMs: 220000 }, candidate({ artist: found, durationMs: 220000 })).score;
    for (const [a, b] of [['Simon & Garfunkel', 'Simon and Garfunkel'], ['Echo & the Bunnymen', 'Echo And The Bunnymen'], ['The Mamas + the Papas', 'The Mamas and the Papas']]) {
      expect(score(a, b), a).to.equal(1);
      expect(score(b, a), b).to.equal(1);
    }
    expect(score('Simon & Garfunkel', 'Mumford and Sons')).to.be.below(THRESHOLD);
    expect(score('Mumford and Sons', 'Echo & the Bunnymen')).to.be.below(THRESHOLD);
    // The first of several still counts
    expect(score('Nick Cave & the Bad Seeds', 'Nick Cave')).to.equal(1);
  });

  it('keeps another version of the song (a remix, live, stripped) under the threshold, whatever its length', () => {
    const query = { artist: 'London Grammar', title: 'Hey Now (SBMRGE Remix)', durationMs: 220000 };
    expect(scoreCandidate(query, candidate({ artist: 'London Grammar', title: 'Hey Now', durationMs: 220000 })).score).to.be.below(THRESHOLD);
    const plain = { artist: 'The Naked and Famous', title: 'Punching in a Dream', durationMs: 220000 };
    expect(scoreCandidate(plain, candidate({ artist: 'The Naked and Famous', title: 'Punching in a Dream (Stripped)', durationMs: 220000 })).score).to.be.below(THRESHOLD);
    expect(scoreCandidate(plain, candidate({ artist: 'The Naked and Famous', title: 'Punching in a Dream - Live at Brixton', durationMs: 220000 })).score).to.be.below(THRESHOLD);
    // The same version, however it is written, still matches
    const live = { artist: 'Portishead', title: 'Mysterons (live)', durationMs: 220000 };
    expect(scoreCandidate(live, candidate({ artist: 'Portishead', title: 'Mysterons [Live]', durationMs: 220000 })).score).to.be.above(0.9);
    const remix = { artist: 'Meg Myers', title: 'Desire (Hucci remix)', durationMs: 220000 };
    expect(scoreCandidate(remix, candidate({ artist: 'Meg Myers', title: 'Desire - Hucci Mix', durationMs: 220000 })).score).to.be.above(THRESHOLD);
  });

  it('reads versions only from suffixes, not from the song\'s name, credits or "original mix"', () => {
    expect([...versionMarkers('Live Forever')]).to.deep.equal([]);
    expect([...versionMarkers('Remix to Ignition')]).to.deep.equal([]);
    expect([...versionMarkers('Three MCs (feat. Mix Master Mike)')]).to.deep.equal([]);
    expect([...versionMarkers('Strobe (Original Mix)')]).to.deep.equal([]);
    expect([...versionMarkers('Strobe (Radio Edit)')]).to.deep.equal(['edit']);
    expect([...versionMarkers('Song - Acoustic Version')]).to.deep.equal(['acoustic']);
    expect([...versionMarkers('Song (Live) [2011 Remaster]')]).to.deep.equal(['live']);
  });

  it('scores exact candidates 1 whatever their text, an online one less what its length misses', () => {
    const query = { artist: 'A', title: 'B', durationMs: 200_000 };
    expect(scoreCandidate(query, candidate({ durationMs: 230_000 }, { provider: 'sidecar', exact: true })).score).to.equal(1);
    expect(scoreCandidate(query, candidate({ durationMs: 230_000 }, { provider: 'embedded', exact: true })).score).to.equal(1);
    // Musixmatch by ISRC: names need not agree, but another edition's length does not pass
    const isrc = (durationMs?: number) => scoreCandidate(query, candidate(durationMs ? { durationMs } : {}, { provider: 'musixmatch', exact: true })).score;
    expect(isrc(201_000)).to.equal(1);
    expect(isrc()).to.equal(1);
    expect(isrc(206_000)).to.be.closeTo(1 - 0.25 * 0.5, 1e-9);
    expect(isrc(230_000)).to.be.below(THRESHOLD);
    expect(scoreCandidate({ artist: 'A', title: 'B' }, candidate({ durationMs: 230_000 }, { provider: 'musixmatch', exact: true })).score).to.equal(1);
  });

  it('ranks synced first, then word timing over score, then score and length', () => {
    const scored = (score: number, lyrics: Lyrics, provider: string): ScoredCandidate => ({
      ...candidate({}, { lyrics, provider }), score, detail: { title: 1, artist: 1, album: null, duration: null }
    });
    const words: Lyrics = { synced: true, instrumental: false, lines: [{ time: 0, text: 'a', words: [{ time: 0, text: 'a' }] }] };
    const ranked = rankCandidates([scored(1, unsynced, 'plain'), scored(0.8, synced, 'low'), scored(0.9, synced, 'high'), scored(0.9, words, 'words')]);
    expect(ranked.map(item => item.provider)).to.deep.equal(['words', 'high', 'low', 'plain']);
    // Word times win over a higher score (both passed the threshold); among the worded, score decides
    const lower = rankCandidates([scored(1, synced, 'best score'), scored(0.7, words, 'worded'), scored(0.8, words, 'worded, higher'), scored(0.95, unsynced, 'unsynced')]);
    expect(lower.map(item => item.provider)).to.deep.equal(['worded, higher', 'worded', 'best score', 'unsynced']);
    // Words on 1 of 4 sung lines (blank lines aside) are line-timed lyrics: score decides; on 2 of 4, word-timed
    const line = (text: string, worded = false) => ({ time: 0, text, ...(worded ? { words: [{ time: 0, text }] } : {}) });
    const few: Lyrics = { synced: true, instrumental: false, lines: [line('a', true), line('b'), line(''), line('c'), line('d')] };
    const half: Lyrics = { ...few, lines: [line('a', true), line('b', true), line(''), line('c'), line('d')] };
    expect(rankCandidates([scored(0.7, few, 'few'), scored(0.9, synced, 'lines')]).map(item => item.provider)).to.deep.equal(['lines', 'few']);
    expect(rankCandidates([scored(0.7, half, 'half'), scored(0.9, synced, 'lines')]).map(item => item.provider)).to.deep.equal(['half', 'lines']);
  });

  it('tells lyrics with words masked by asterisks', () => {
    const lyrics = (...texts: string[]): Lyrics => ({ synced: true, instrumental: false, lines: texts.map(text => ({ time: 0, text })) });
    for (const text of ['what the f**k', 'b***h', 'Mother****ers', 'N***as', 's*it', 'f***', 'sh** happens', 'ты с*ка'])
      expect(maskedLyrics(lyrics('clean line', text)), text).to.equal(true);
    for (const text of ['*laughs*', 'stars*', '***', 'a * b', 'ah ** ah', '2*3', 'no asterisks at all'])
      expect(maskedLyrics(lyrics(text)), text).to.equal(false);
  });

  it('ranks unmasked lyrics over masked ones, after synced and before word timing', () => {
    const scored = (score: number, lyrics: Lyrics, provider: string): ScoredCandidate => ({
      ...candidate({}, { lyrics, provider }), score, detail: { title: 1, artist: 1, album: null, duration: null }
    });
    const lines = (text: string, worded = false): Lyrics => ({
      synced: true, instrumental: false, lines: [{ time: 0, text, ...(worded ? { words: [{ time: 0, text }] } : {}) }]
    });
    const ranked = rankCandidates([
      scored(1, lines('f**k it', true), 'masked, worded'), scored(0.7, lines('fuck it'), 'whole'),
      scored(1, { ...lines('fuck it'), synced: false, lines: [{ time: null, text: 'fuck it' }] }, 'unsynced')
    ]);
    expect(ranked.map(item => item.provider)).to.deep.equal(['whole', 'masked, worded', 'unsynced']);
    // Both masked: the rest decides as before
    expect(rankCandidates([scored(0.7, lines('f**k'), 'lines'), scored(0.8, lines('f**k', true), 'words')]).map(item => item.provider))
      .to.deep.equal(['words', 'lines']);
  });

  describe('without a duration', () => {
    const scored = (...durations: Array<number | undefined>) => durations.map((durationMs, index) =>
      scoreCandidate({ artist: 'Radiohead', title: 'Airbag' }, { provider: 'p', id: String(index), track: { artist: 'Radiohead', title: 'Airbag', ...(durationMs ? { durationMs } : {}) }, lyrics: { synced: true, instrumental: false, lines: [] } }));

    it('finds the length most candidates share, and none when two lengths are as common or only one says', () => {
      expect(typicalDuration(scored(251_000, 252_500, 328_000, 429_000))).to.be.within(251_000, 252_500);
      expect(typicalDuration(scored(251_000, 251_000, 328_000, 328_000))).to.equal(undefined);
      expect(typicalDuration(scored(251_000, 328_000))).to.equal(undefined);
      expect(typicalDuration(scored(251_000, undefined, undefined))).to.equal(undefined);
    });

    it('ranks other lengths lower against it, without vetoing them', () => {
      const query = { artist: 'Radiohead', title: 'Airbag' };
      const [studio, live] = scored(251_000, 328_000).map(candidate => scoreCandidate(query, candidate, 251_000));
      expect(studio.score).to.equal(1);
      expect(live.detail.duration).to.equal(0);
      expect(live.score).to.be.above(THRESHOLD).and.below(1);
      // A duration the user gave still vetoes
      expect(scoreCandidate({ ...query, durationMs: 251_000 }, live).score).to.be.below(THRESHOLD);
    });
  });

  describe('lyrics with another song\'s words', () => {
    const lines = (...texts: string[]): Lyrics => ({ synced: true, instrumental: false, lines: texts.map((text, index) => ({ time: index * 1000, text })) });
    const song = lines('Down by the river where the willows grow', 'I left my heart a long time ago', 'And the water carried it away from me');
    const other = lines('Turn the engine over, let the headlights burn', 'Every mile of highway is a lesson learned', 'And nobody is waiting at the border');
    const from = (provider: string, lyrics: Lyrics) => ({ ...candidate({}, { provider, lyrics }), score: 1 }) as ScoredCandidate;

    it('are told from the same words in other lines, spaces and accents, or with a verse missing', () => {
      expect(otherWords(song, other)).to.equal(true);
      expect(otherWords(song, lines('DÓWN BY THE RIVER', 'where the willows grow - I left my heart', 'a long time ago! And the water carried it away from me'))).to.equal(false);
      expect(otherWords(song, lines(...song.lines.slice(0, 2).map(line => line.text.replaceAll(' ', ''))))).to.equal(false);
    });

    it('are not told when there are too few words, credits not counted', () => {
      expect(otherWords(song, lines('Oh yeah', 'Come on'))).to.equal(false);
      expect(otherWords(song, lines('Lyrics by: Somebody With Quite A Long Name And Another One Besides', 'Oh yeah'))).to.equal(false);
    });

    it('speak against NetEase\'s alone, and only when no other provider has the same', () => {
      const netease = from('netease', song), lrclib = from('lrclib', other);
      expect(contradicted(netease, [netease, lrclib])).to.equal(lrclib);
      expect(contradicted(lrclib, [netease, lrclib])).to.equal(null);
      expect(contradicted(netease, [netease, lrclib, from('musixmatch', song)])).to.equal(null);
      expect(contradicted(netease, [netease, from('netease', other)])).to.equal(null);
      expect(contradicted(netease, [netease, from('lrclib', lines('La la la'))])).to.equal(null);
      // The file's own may be NetEase's, saved
      expect(contradicted(netease, [netease, lrclib, from('embedded', song)])).to.equal(lrclib);
      expect(contradicted(netease, [netease, from('embedded', other)])).to.equal(null);
    });

    it('rank last, behind unsynced lyrics too', () => {
      const netease = from('netease', { ...song, lines: song.lines.map(line => ({ ...line, words: [{ time: line.time!, text: line.text }] })) });
      const plain = from('lrclib', { synced: false, instrumental: false, lines: other.lines.map(({ text }) => ({ time: null, text })) });
      expect(rankCandidates([netease, plain])).to.deep.equal([plain, netease]);
      const same = from('musixmatch', song);
      expect(rankCandidates([plain, same, netease])).to.deep.equal([netease, same, plain]);
    });
  });

  it('ranks lyrics with their words run together behind ones with spaces, and takes no long word for one', () => {
    const lines = (...texts: string[]): Lyrics => ({ synced: true, instrumental: false, lines: texts.map((text, at) => ({ time: at * 1000, text })) });
    const spaced = lines('Sailing on my every step', 'Dead man walking on the water', 'I have seen it all before', 'Nothing left to hold me here');
    const glued = lines(...spaced.lines.map(line => line.text.replace(/ /g, '')));
    expect([gluedLyrics(glued), gluedLyrics(spaced)]).to.deep.equal([true, false]);
    expect(gluedLyrics(lines(...Array<string>(6).fill('Ooooooooooooooohhhhhh'), 'And then we sang along again'))).to.equal(false);
    expect(gluedLyrics(lines('Supercalifragilistic', ...spaced.lines.map(line => line.text)))).to.equal(false);
    const ranked = rankCandidates([scoreCandidate({ artist: 'A', title: 'T' }, candidate({}, { lyrics: glued, exact: true })), { ...scoreCandidate({ artist: 'A', title: 'T' }, candidate({}, { lyrics: spaced })), score: 0.8 }]);
    expect(ranked[0].lyrics).to.equal(spaced);
  });
});
