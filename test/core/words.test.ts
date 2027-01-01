import { expect } from 'chai';
import type { LyricLine, Lyrics } from '../../src/core/types.ts';
import { MAX_SHIFT_MS, overlayWords, sameWord, wordKey, wordsFit } from '../../src/core/words.ts';

// A line with word times: each word starting `step` ms after the one before, its text up to the next word
function timed(time: number, text: string, step = 300): LyricLine {
  const words = text.split(/(?<=\s)(?=\S)/).map((word, at) => ({ time: time + at * step, text: word }));
  return { time, text, words };
}
const lyrics = (lines: LyricLine[]): Lyrics => ({ synced: true, instrumental: false, lines });

describe('wordsFit', () => {
  const line = { time: 1000, text: 'I love  you' };
  it('takes words with times in order that make up the line', () => {
    expect(wordsFit(line, [{ time: 1000, text: 'I ' }, { time: 1200, text: 'love ' }, { time: 1200, text: 'you' }])).to.equal(true);
    // A little before the line is a lead-in, not an error
    expect(wordsFit(line, [{ time: 500, text: 'I ' }, { time: 1200, text: 'love ' }, { time: 1400, text: 'you' }])).to.equal(true);
  });
  it('refuses a missing or backward time, an empty word, other text, or none at all', () => {
    expect(wordsFit(line, [{ time: 1000, text: 'I ' }, { time: NaN, text: 'love ' }, { time: 1400, text: 'you' }])).to.equal(false);
    expect(wordsFit(line, [{ time: 1000, text: 'I ' }, { time: 900, text: 'love ' }, { time: 1400, text: 'you' }])).to.equal(false);
    expect(wordsFit(line, [{ time: -1000, text: 'I love you' }])).to.equal(false);
    expect(wordsFit(line, [{ time: 1000, text: 'I ' }, { time: 1200, text: ' ' }, { time: 1400, text: 'love you' }])).to.equal(false);
    expect(wordsFit(line, [{ time: 1000, text: 'I ' }, { time: 1400, text: 'you' }])).to.equal(false);
    expect(wordsFit(line, [])).to.equal(false);
  });
});

describe('overlayWords', () => {
  it('never goes back in time for words sung before the line starts', () => {
    const word = (time: number, text: string) => ({ time, text });
    const source: Lyrics = { synced: true, instrumental: false, lines: [{ time: 10_000, text: 'two three four', words: [word(9_650, 'two '), word(9_800, 'three '), word(10_500, 'four')] }] };
    const out = overlayWords({ synced: true, instrumental: false, lines: [{ time: 10_000, text: 'oh oh two three four' }] }, source)!;
    const times = out.lines[0].words!.map(each => each.time);
    expect(times).to.deep.equal([10_000, 10_000, 10_000, 10_000, 10_500]);
  });

  const source = lyrics([timed(10_000, 'Come up to meet you'), timed(14_000, 'tell you I\'m sorry'), { time: 18_000, text: '' }, timed(20_000, 'Nobody said it was easy')]);

  it('lays the words over matching lines, shifted by the difference in line start, in the line\'s own text', () => {
    const target = lyrics([{ time: 10_500, text: 'Come up to meet you,' }, { time: 14_400, text: 'Tell you I’m sorry' }, { time: 18_000, text: '' }, { time: 20_600, text: 'Nobody said it was easy!' }]);
    const out = overlayWords(target, source)!;
    expect(out.lines[0]).to.deep.equal({ time: 10_500, text: 'Come up to meet you,', words: [
      { time: 10_500, text: 'Come ' }, { time: 10_800, text: 'up ' }, { time: 11_100, text: 'to ' }, { time: 11_400, text: 'meet ' }, { time: 11_700, text: 'you,' }
    ] });
    expect(out.lines[1].words!.map(word => word.time)).to.deep.equal([14_400, 14_700, 15_000, 15_300]);
    expect(out.lines[1].words!.map(word => word.text).join('')).to.equal('Tell you I’m sorry');
    expect(out.lines[2]).to.deep.equal({ time: 18_000, text: '' });
    expect(out.lines[3].words![0].time).to.equal(20_600);
  });

  it('pairs a repeated line with the closest in time, and leaves lines without a match whole', () => {
    const chorus = lyrics([timed(5_000, 'la la la'), timed(9_000, 'verse one here'), timed(30_000, 'la la la'), timed(34_000, 'the end')]);
    const target = lyrics([{ time: 5_200, text: 'la la la' }, { time: 9_100, text: 'verse one here' }, { time: 30_100, text: 'la la la' }, { time: 33_000, text: 'another ending' }]);
    const out = overlayWords(target, chorus)!;
    expect(out.lines.map(line => line.words?.[0].time ?? null)).to.deep.equal([5_200, 9_100, 30_100, null]);
  });

  it('leaves punctuation alone out, and times a word of the line\'s own between its neighbours', () => {
    const rich = lyrics([
      { time: 1_000, text: 'One two,', words: [{ time: 1_000, text: 'One ' }, { time: 1_500, text: 'two' }, { time: 1_900, text: ',' }] },
      { time: 3_000, text: 'three four', words: [{ time: 3_000, text: 'three ' }, { time: 3_400, text: 'four' }] }
    ]);
    const out = overlayWords(lyrics([{ time: 1_000, text: 'One two,' }, { time: 3_000, text: 'threefour' }]), rich)!;
    expect(out.lines[0].words).to.deep.equal([{ time: 1_000, text: 'One ' }, { time: 1_500, text: 'two,' }]);
    // Other words altogether: left whole
    expect(out.lines[1].words).to.equal(undefined);
    const dash = overlayWords(lyrics([{ time: 1_000, text: 'One two,' }, { time: 3_000, text: 'three - four' }]), rich)!;
    expect(dash.lines[1].words).to.deep.equal([{ time: 3_000, text: 'three ' }, { time: 3_200, text: '- ' }, { time: 3_400, text: 'four' }]);
  });

  it('pairs lines transcribed a little differently, word by word', () => {
    const theirs = lyrics([
      timed(10_000, 'Pullin\' your puzzles apart'),
      timed(20_000, 'Do not speak as loud as my heart (ooh)'),
      timed(30_000, 'Oh, tell me you love me, come back and haunt me (ooh)')
    ]);
    const mine = lyrics([
      { time: 10_400, text: 'Pulling the puzzles apart' },
      { time: 20_400, text: 'Do not speak as loud as my heart' },
      { time: 30_400, text: 'But tell me you love me, come back and haunt me' },
      { time: 40_000, text: '' }
    ]);
    const out = overlayWords(mine, theirs)!;
    // "Pulling" is "Pullin'"; "the" is not "your", so it falls between its neighbours
    expect(out.lines[0].words).to.deep.equal([{ time: 10_400, text: 'Pulling ' }, { time: 10_700, text: 'the ' }, { time: 11_000, text: 'puzzles ' }, { time: 11_300, text: 'apart' }]);
    // The source's extra "(ooh)" is skipped
    expect(out.lines[1].words!.map(word => word.time)).to.deep.equal([20_400, 20_700, 21_000, 21_300, 21_600, 21_900, 22_200, 22_500]);
    // "But" in place of "Oh," starts with the line
    expect(out.lines[2].words!.slice(0, 2)).to.deep.equal([{ time: 30_400, text: 'But ' }, { time: 30_700, text: 'tell ' }]);
    for (const line of out.lines.filter(line => line.words)) expect(line.words!.map(word => word.text).join('')).to.equal(line.text);
  });

  it('carries the source line\'s end over, shifted like its words', () => {
    const out = overlayWords(lyrics([{ time: 1_500, text: 'one two' }]), lyrics([{ ...timed(1_000, 'one two', 500), end: 4_000 }]))!;
    expect(out.lines[0]).to.deep.include({ end: 4_500 });
    expect(out.lines[0].words!.map(word => word.time)).to.deep.equal([1_500, 2_000]);
  });

  it('leaves out times sung well into the next line, where the sources split a verse differently, but not a small overlap', () => {
    // One line of the source holds what the target has on two
    const source: Lyrics = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'call it what you want want', end: 31_000, words: [1000, 1200, 1400, 20_000, 30_000, 30_500].map((time, at) => ({ time, text: ['call ', 'it ', 'what ', 'you ', 'want ', 'want'][at] })) }] };
    const target = (next: number): Lyrics => ({ synced: true, instrumental: false, lines: [{ time: 1000, text: 'call it what you want' }, { time: next, text: '' }] });
    const [line] = overlayWords(target(3000), source)!.lines;
    expect(line.words!.map(word => word.time)).to.deep.equal([1000, 1200, 1400, 1933, 2467]);
    expect(line).to.not.have.property('end');
    expect(overlayWords(target(29_500), source)!.lines[0].words!.map(word => word.time)).to.deep.equal([1000, 1200, 1400, 20_000, 30_000]);
  });

  it('spreads words after the last timed one up to the next line', () => {
    const out = overlayWords(lyrics([{ time: 1_000, text: 'one two extra words' }, { time: 4_000, text: 'next' }]), lyrics([timed(1_000, 'one two', 500), timed(4_000, 'next')]))!;
    expect(out.lines[0].words!.map(word => word.time)).to.deep.equal([1_000, 1_500, 2_333, 3_167]);
  });

  it('lays nothing over other lyrics, unsynced ones, ones with words, or lines too far apart', () => {
    const other = lyrics([{ time: 10_000, text: 'Something else' }, { time: 14_000, text: 'tell you I\'m sorry' }, { time: 20_000, text: 'Entirely' }]);
    expect(overlayWords(other, source)).to.equal(null);
    expect(overlayWords({ ...lyrics([{ time: null, text: 'Come up to meet you' }]), synced: false }, source)).to.equal(null);
    expect(overlayWords(lyrics([timed(10_000, 'Come up to meet you')]), source)).to.equal(null);
    expect(overlayWords(lyrics([{ time: 10_000 + MAX_SHIFT_MS + 1, text: 'Come up to meet you' }]), source)).to.equal(null);
    expect(overlayWords(lyrics([{ time: 10_000, text: 'Come up to meet you' }]), lyrics([{ time: 10_000, text: 'Come up to meet you' }]))).to.equal(null);
  });

  it('keys words without case, accents, apostrophes or hyphens, and forgives a dropped g or one letter', () => {
    expect(wordKey('CHÉRIE?!')).to.equal('cherie');
    expect(wordKey('I’m')).to.equal(wordKey('I\'m'));
    expect(wordKey('Ah-ooh')).to.equal('ahooh');
    expect(wordKey('Runnin\'')).to.equal(wordKey('running'));
    expect(sameWord('colour', 'color')).to.equal(true);
    expect(sameWord('tails', 'tale')).to.equal(false);
    expect(sameWord('the', 'they')).to.equal(false);
  });
});
