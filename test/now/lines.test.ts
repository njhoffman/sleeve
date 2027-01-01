import { expect } from 'chai';
import type { LyricLine, LyricsResult } from '../../src/core/types.ts';
import { ESTIMATE, lyricsTiming, MAX_MS_PER_CHAR, splitAt, tapOffset, wordAt, wordFill, wordRows, wordTexts, wordTimings } from '../../src/now/lines.ts';

const worded: LyricLine = {
  time: 1000, text: 'Hello big world',
  words: [{ time: 1000, text: 'Hello ' }, { time: 1500, text: 'big ' }, { time: 2250, text: 'world' }]
};
const plain: LyricLine = { time: 1000, text: 'ab  cd efgh' };

describe('the line split where singing has got to', () => {
  const result = (lines: LyricLine[], offsetMs = 0, synced = true): LyricsResult => {
    const best = { provider: 'p', id: '1', track: { artist: 'A', title: 'T' }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null }, lyrics: { synced, instrumental: false, lines } };
    return { best, candidates: [best], rejected: [], errors: [], pinned: false, offsetMs };
  };

  it('splits by the line\'s own word times, the offset applied, and gives a line without them whole', () => {
    const lyrics = result([worded, { time: 4000, text: 'plain line' }]);
    expect(splitAt(lyrics, 1700)).to.deep.equal({ sung: 'Hello big ', rest: 'world' });
    expect(splitAt(lyrics, 3000)).to.deep.equal({ sung: 'Hello big world', rest: '' });
    expect(splitAt(lyrics, 4500)).to.deep.equal({ sung: '', rest: 'plain line' });
    expect(splitAt(result([worded], 500), 1700)).to.deep.equal({ sung: 'Hello ', rest: 'big world' });
    expect([splitAt(lyrics, 500), splitAt(result([{ time: 0, text: ' ' }]), 10), splitAt(null, 0)]).to.deep.equal([null, null, null]);
    // A first word starting after its line: nothing sung yet
    expect(splitAt(result([{ ...worded, words: [{ time: 1200, text: 'Hello ' }, ...worded.words!.slice(1)] }]), 1100)).to.deep.equal({ sung: '', rest: 'Hello big world' });
  });

  it('says how lyrics are timed: words on any line, lines, unsynced, or null for nothing to time', () => {
    expect(lyricsTiming(result([plain, worded]).best)).to.equal('words');
    expect(lyricsTiming(result([plain]).best)).to.equal('lines');
    expect(lyricsTiming(result([{ time: null, text: 'x' }], 0, false).best)).to.equal('unsynced');
    expect([lyricsTiming(result([]).best), lyricsTiming(null)]).to.deep.equal([null, null]);
  });
});

describe('word timing', () => {
  it('splits a line into its own words, or after each run of spaces', () => {
    expect(wordTexts(worded)).to.deep.equal(['Hello ', 'big ', 'world']);
    expect(wordTexts(plain)).to.deep.equal(['ab  ', 'cd ', 'efgh']);
    expect(wordTexts({ time: 0, text: '' })).to.deep.equal([]);
  });

  it('times words by their own times, the last one up to the next line or its length cap', () => {
    expect(wordTimings(worded, 0, 2600)).to.deep.equal([
      { text: 'Hello ', start: 1000, end: 1500 }, { text: 'big ', start: 1500, end: 2250 }, { text: 'world', start: 2250, end: 2600 }
    ]);
    expect(wordTimings(worded, 0, 60_000)[2].end).to.equal(2250 + 5 * MAX_MS_PER_CHAR);
    expect(wordTimings(worded, 0, null)[2].end).to.equal(2250 + 5 * MAX_MS_PER_CHAR);
  });

  it('ends the last word, or the estimate, where the line says it ends, but never past the next line', () => {
    const held = { ...worded, end: 6000 };
    // A held note: far past the length cap
    expect(wordTimings(held, 0, 60_000)[2]).to.deep.equal({ text: 'world', start: 2250, end: 6000 });
    expect(wordTimings(held, 0, null)[2].end).to.equal(6000);
    expect(wordTimings(held, 500, 60_000)[2].end).to.equal(6500);
    expect(wordTimings(held, 0, 4000)[2].end).to.equal(4000);
    const estimated = wordTimings({ ...plain, end: (plain.time ?? 0) + 1000 }, 0, 60_000);
    expect(estimated.at(-1)!.end).to.equal((plain.time ?? 0) + 1000);
  });

  it('applies the offset to word times', () => {
    expect(wordTimings(worded, -200, 2400).map(word => [word.start, word.end])).to.deep.equal([[800, 1300], [1300, 2050], [2050, 2400]]);
  });

  it('never starts a word before the line or the word before it', () => {
    const odd: LyricLine = { time: 1000, text: 'a b c', words: [{ time: 500, text: 'a ' }, { time: 2000, text: 'b ' }, { time: 1500, text: 'c' }] };
    expect(wordTimings(odd, 0, 3000).map(word => [word.start, word.end])).to.deep.equal([[1000, 2000], [2000, 2000], [2000, 2250]]);
  });

  // Letters alone, no pause or hold: the mechanics without the measured default's touches
  const lettersOnly = { ...ESTIMATE, msPerChar: MAX_MS_PER_CHAR, pause: 0, lastHold: 0 };

  it('estimates words by their length over the time to the next line', () => {
    // 8 letters over 1600 ms: 200 ms each
    expect(wordTimings(plain, 0, 2600, lettersOnly)).to.deep.equal([
      { text: 'ab  ', start: 1000, end: 1400 }, { text: 'cd ', start: 1400, end: 1800 }, { text: 'efgh', start: 1800, end: 2600 }
    ]);
  });

  it('caps the estimate, and paces the last line on its own', () => {
    expect(wordTimings(plain, 0, 60_000, lettersOnly).at(-1)!.end).to.equal(1000 + 8 * MAX_MS_PER_CHAR);
    expect(wordTimings(plain, 0, 60_000).at(-1)!.end).to.equal(1000 + 8 * ESTIMATE.msPerChar);
    const last = wordTimings(plain, 0, null);
    expect(last[0].start).to.equal(1000);
    expect(last.at(-1)!.end).to.be.greaterThan(1000).and.below(1000 + 8 * MAX_MS_PER_CHAR);
    expect(wordTimings({ time: null, text: 'unsynced' }, 0, null)).to.deep.equal([]);
  });

  it('gives a word before punctuation a pause, and the last word a longer hold, by default', () => {
    // "ab, cd efgh": weights 3 ("ab,") + pause 2, 2, 4 x 1.5: 13 over 1300 ms
    const timed = wordTimings({ time: 0, text: 'ab, cd efgh' }, 0, 1300, { ...ESTIMATE, msPerChar: 1000 });
    expect(timed.map(word => [word.start, word.end])).to.deep.equal([[0, 500], [500, 700], [700, 1300]]);
  });

  it('fills a word from 0 to 1 as it plays', () => {
    const word = { text: 'a', start: 1000, end: 1400 };
    expect([900, 1000, 1100, 1400, 2000].map(at => wordFill(word, at))).to.deep.equal([0, 0, 0.25, 1, 1]);
    expect(wordFill({ text: 'a', start: 1000, end: 1000 }, 1000)).to.equal(1);
  });

  it('gives words of one time and a line sung into the next as they show, the offset applied (docs/harmonic.md)', () => {
    const lines = [
      { time: 1000, text: 'one two three', end: 2600, words: [{ time: 1000, text: 'one ' }, { time: 1000, text: 'two ' }, { time: 1500, text: 'three' }] },
      { time: 2000, text: 'four', end: 2400, words: [{ time: 1950, text: 'four' }] }
    ];
    const best = { provider: 'lrclib', id: '1', track: { artist: 'A', title: 'T' }, exact: true, score: 1, lyrics: { synced: true, instrumental: false, lines } };
    const rows = wordRows({ best, offsetMs: 100 } as unknown as LyricsResult);
    expect(rows.map(({ start, end, line, text }) => [start, end, line, text])).to.deep.equal([[1100, 1100, 0, 'one'], [1100, 1600, 0, 'two'], [1600, 2100, 0, 'three'], [2100, 2500, 1, 'four']]);
  });

  it('lists every word with its line, times (offset applied) and where they came from, blank lines left out', () => {
    const lines: LyricLine[] = [
      { time: 1000, text: 'hi there', words: [{ time: 1000, text: 'hi ' }, { time: 1400, text: 'there' }], end: 2000 },
      { time: 2500, text: ' ' },
      { time: 3000, text: 'go now' }
    ];
    const best = { provider: 'p', id: '1', track: { artist: 'A', title: 'T' }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null }, lyrics: { synced: true, instrumental: false, lines } };
    const result: LyricsResult = { best, candidates: [best], rejected: [], errors: [], pinned: false, offsetMs: 100 };
    const rows = wordRows(result);
    expect(rows.slice(0, 2)).to.deep.equal([
      { start: 1100, end: 1500, line: 0, timing: 'source', text: 'hi' },
      { start: 1500, end: 2100, line: 0, timing: 'source', text: 'there' }
    ]);
    expect(rows.slice(2).map(row => [row.line, row.timing, row.text])).to.deep.equal([[2, 'estimate', 'go'], [2, 'estimate', 'now']]);
    expect(rows[2].start).to.equal(3100);
    expect(wordRows({ ...result, best: { ...best, lyrics: { ...best.lyrics, synced: false } } })).to.deep.equal([]);
    expect(wordRows(null)).to.deep.equal([]);
  });

  it('takes a tap for the line or word start shown nearest, and gives the offset that puts it there', () => {
    const lines: LyricLine[] = [
      { time: 10_000, text: 'first line' },
      { time: 20_000, text: 'with words', words: [{ time: 20_000, text: 'with ' }, { time: 21_000, text: 'words' }] },
      { time: 25_000, text: ' ' },
      { time: 40_000, text: 'last' }
    ];
    const best = { provider: 'p', id: '1', track: { artist: 'A', title: 'T' }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null }, lyrics: { synced: true, instrumental: false, lines } };
    const result: LyricsResult = { best, candidates: [best], rejected: [], errors: [], pinned: false, offsetMs: 0 };
    expect(tapOffset(result, 10_400)).to.deep.equal({ offsetMs: 400, line: 'first line' });
    // A word's start, not only the line's; the blank line offers none
    expect(tapOffset(result, 21_300)).to.deep.equal({ offsetMs: 300, line: 'with words', word: 'words' });
    expect(tapOffset(result, 26_000)).to.deep.include({ line: 'with words', word: 'words', offsetMs: 5000 });
    // Shown with the offset: an early tap moves the lyrics earlier still
    expect(tapOffset({ ...result, offsetMs: 2000 }, 11_700)).to.deep.equal({ offsetMs: 1700, line: 'first line' });
    // Nothing near enough, or nothing synced
    expect(tapOffset(result, 55_000)).to.equal(null);
    expect(tapOffset({ ...result, best: { ...best, lyrics: { ...best.lyrics, synced: false } } }, 10_000)).to.equal(null);
  });

  it('names the word being sung from the line\'s own word times, kept through the gap after it', () => {
    const lines: LyricLine[] = [
      { time: 1000, text: 'hello there world', words: [{ time: 1200, text: 'hello ' }, { time: 1500, text: 'there ' }, { time: 2500, text: 'world' }] },
      { time: 4000, text: 'no words here' }
    ];
    const best = { provider: 'p', id: '1', track: { artist: 'A', title: 'T' }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null }, lyrics: { synced: true, instrumental: false, lines } };
    const result: LyricsResult = { best, candidates: [best], rejected: [], errors: [], pinned: false, offsetMs: 0 };
    expect([500, 1100, 1200, 1499, 1500, 2400, 2600, 3900].map(at => wordAt(result, at))).to.deep.equal([null, '', 'hello', 'hello', 'there', 'there', 'world', 'world']);
    // A line without word times, and no lyrics: null (never estimated)
    expect(wordAt(result, 4500)).to.equal(null);
    expect(wordAt(null, 1500)).to.equal(null);
    // The offset applies
    expect(wordAt({ ...result, offsetMs: 300 }, 1700)).to.equal('hello');
  });
});
