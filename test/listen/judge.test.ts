import { expect } from 'chai';
import { alignWords } from '../../src/listen/align.ts';
import { logProbabilities } from '../../src/listen/ear.ts';
import { judge } from '../../src/listen/judge.ts';
import { CLASSES, FRAME_MS, timedLines, wordsOf } from '../../src/listen/letters.ts';
import { madeUp, sing } from '../helpers/heard.ts';

describe('listening for lyrics', function () {
  this.timeout(20_000);
  const song = madeUp(1, 20), heard = sing(song, 90_000);
  const others = [2, 3, 4, 5, 6, 7, 8].map(seed => madeUp(seed, 20).flatMap(line => wordsOf(line.text)));
  const moved = (ms: number) => timedLines(song.map(line => ({ ...line, time: line.time + ms })));

  it('takes the words of a line as letters, without accents, apostrophes and credits', () => {
    expect(wordsOf('Don’t stop, Beyoncé (x2) 99 times!')).to.deep.equal(['dont', 'stop', 'beyonce', 'times']);
    expect(timedLines([{ time: 0, text: 'Lyrics by: Someone' }, { time: null, text: 'No time' }, { time: 5, text: '...' }, { time: 9, text: 'La la' }]))
      .to.deep.equal([{ time: 9, words: ['la', 'la'] }]);
  });

  it('places each word where it is sung, the same letter twice too', () => {
    const words = alignWords(sing([{ time: 1000, text: 'hello' }, { time: 3000, text: 'oh' }], 5000), 0, 250, ['hello', 'oh'])!;
    expect(words).to.have.length(2);
    // Halfway through the silence before it, for a word after another
    expect(words[1].start * FRAME_MS).to.be.within(1900, 3000);
    expect(words[0].score).to.be.closeTo(-0.01, 0.001);
  });

  it('cannot place more letters than there is time for, or none', () => {
    expect(alignWords(heard, 0, 10, ['hello', 'there'])).to.equal(null);
    expect(alignWords(heard, 0, 100, [])).to.equal(null);
    expect(alignWords(heard, heard.frames + 50, heard.frames + 100, ['a'])).to.equal(null);
  });

  it('is sure of lyrics in time, and of how far off others are', () => {
    // A word starts halfway through the silence before it, so a clean song is heard up to 2 s early; the same for every shift
    const base = judge(heard, moved(0), others)!;
    expect(base.agreeing).to.be.greaterThan(0.8);
    for (const ms of [-2500, 2500]) expect(judge(heard, moved(ms), others)!.offsetMs).to.be.closeTo(base.offsetMs - ms, 400);
  });

  it('cannot tell for another song\'s lyrics, too few lines, or too few songs to compare with', () => {
    expect(judge(heard, timedLines(madeUp(9, 20)), others)).to.equal(null);
    expect(judge(heard, moved(0).slice(0, 3), others)).to.equal(null);
    expect(judge(heard, moved(0), others.slice(0, 4))).to.equal(null);
    expect(judge(heard, [], others)).to.equal(null);
  });

  it('makes the model\'s scores log probabilities, however large', () => {
    const raw = new Float32Array(CLASSES).fill(900), out = new Float32Array(CLASSES * 2);
    logProbabilities(raw, out, CLASSES);
    expect(out[CLASSES]).to.be.closeTo(-Math.log(CLASSES), 1e-5);
    expect(out[0]).to.equal(0);
  });
});
