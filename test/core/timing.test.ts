import { expect } from 'chai';
import { shiftLyrics } from '../../src/core/timing.ts';
import type { Lyrics } from '../../src/core/types.ts';

describe('shiftLyrics', () => {
  const lyrics: Lyrics = { synced: true, instrumental: false, lines: [
    { time: 100, text: 'One two', words: [{ time: 100, text: 'One' }, { time: 600, text: 'two' }] },
    { time: 2000, text: 'Three' }
  ] };

  it('moves line and word times later or sooner, never before the start', () => {
    expect(shiftLyrics(lyrics, 250).lines).to.deep.equal([
      { time: 350, text: 'One two', words: [{ time: 350, text: 'One' }, { time: 850, text: 'two' }] },
      { time: 2250, text: 'Three' }
    ]);
    expect(shiftLyrics(lyrics, -500).lines).to.deep.equal([
      { time: 0, text: 'One two', words: [{ time: 0, text: 'One' }, { time: 100, text: 'two' }] },
      { time: 1500, text: 'Three' }
    ]);
    expect(lyrics.lines[1].time).to.equal(2000);
  });

  it('moves where a line ends with it, so its words still end after they start', () => {
    const ended: Lyrics = { synced: true, instrumental: false, lines: [
      { time: 10_000, text: 'One two', end: 12_000, words: [{ time: 10_000, text: 'One ' }, { time: 11_000, text: 'two' }] }
    ] };
    expect(shiftLyrics(ended, 3000).lines[0]).to.deep.include({ time: 13_000, end: 15_000 });
    expect(shiftLyrics(ended, -13_000).lines[0]).to.deep.include({ time: 0, end: 0 });
  });

  it('leaves unsynced lines and a zero offset alone', () => {
    const plain: Lyrics = { synced: false, instrumental: false, lines: [{ time: null, text: 'x' }] };
    expect(shiftLyrics(plain, 300)).to.deep.equal(plain);
    expect(shiftLyrics(lyrics, 0)).to.equal(lyrics);
  });
});
