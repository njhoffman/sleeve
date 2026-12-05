import { expect } from 'chai';
import { samples, score } from '../../src/bench/words.ts';
import { ESTIMATE, syllables, wordTimings } from '../../src/now/lines.ts';

// A record as LRCLIB gives it: a lyricsfile with word times (placeholder words), and its LRC
function record(lines: Array<{ start: number; words: Array<[string, number]> }>): unknown {
  const yaml = ['lines:', ...lines.flatMap(line => [
    `- text: ${line.words.map(([text]) => text).join('').trim()}`, `  start_ms: ${line.start}`, '  words:',
    ...line.words.flatMap(([text, start]) => [`  - text: '${text}'`, `    start_ms: ${start}`])
  ])].join('\n');
  return { lyricsfile: yaml, syncedLyrics: '' };
}

describe('the word estimate bench', () => {
  const truth = record([
    { start: 1000, words: [['aa ', 1000], ['bb ', 1200], ['cccccc', 1400]] },
    { start: 3000, words: [['dd', 3000]] }
  ]);

  it('takes each line with its next line\'s time and its real word starts', () => {
    const set = samples([truth, { syncedLyrics: '[00:01.00]no words' }]);
    expect(set).to.have.length(2);
    expect(set[0]).to.deep.equal({ line: { time: 1000, text: 'aa bb cccccc' }, next: 3000, truth: [1000, 1200, 1400] });
    expect(set[1].next).to.equal(null);
  });

  it('scores a shape by how far each word after the first starts from the real one', () => {
    const set = samples([truth]);
    const guess = wordTimings(set[0].line, 0, 3000, ESTIMATE).map(word => word.start);
    const result = score(set, ESTIMATE);
    expect(result.words).to.equal(2);
    expect(result.median).to.equal(Math.max(Math.abs(guess[1] - 1200), Math.abs(guess[2] - 1400)));
    // The real starts are 100 ms a letter: that shape is exact
    const exact = score(set, { ...ESTIMATE, msPerChar: 100 });
    expect(exact.within100).to.equal(1);
  });

  it('counts syllables by vowel groups, without a silent final e', () => {
    expect(['time', 'yellow', 'the', 'a', 'rhythm', 'beautiful'].map(syllables)).to.deep.equal([1, 2, 1, 1, 1, 3]);
  });
});
