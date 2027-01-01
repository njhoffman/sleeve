import { expect } from 'chai';
import { colorContrast, textColors } from '../../src/bench/looks.ts';
import { HARD_TO_READ, hardPair, hardWith } from '../../src/presets/readable.ts';
import { STYLES } from '../../src/presets/styles.ts';

describe('color styles hard to read on a background', () => {
  const defaults = { background: 'cover', colors: 'auto' };

  it('name styles there are, and every background and color style of sleeve\'s was measured', () => {
    expect(Object.keys(HARD_TO_READ).sort()).to.deep.equal(STYLES.background.map(({ name }) => name).sort());
    const colored = STYLES.colors.filter(({ look }) => textColors(look).length).map(({ name }) => name);
    expect([...new Set(Object.values(HARD_TO_READ).flat())].sort()).to.deep.equal(colored.sort());
    for (const [background, colors] of Object.entries(HARD_TO_READ)) {
      expect(STYLES.background.some(({ name }) => name === background), background).to.equal(true);
      for (const color of colors) expect(STYLES.colors.some(({ name }) => name === color), color).to.equal(true);
    }
    expect(hardWith('background', 'sharp-dark')).to.include('ink');
    expect(hardWith('colors', 'ink')).to.include('sharp-dark');
    expect(hardWith('words', 'ink')).to.deep.equal([]);
  });

  it('are measured by every color the lyrics get, against the middle of what is behind', () => {
    expect(textColors({ style: { '--lyrics-color': '#2b2622', '--lyrics-sung-color': '45deg #a5281b #ffffff', '--lyrics-word-color': 'auto', '--now-color': '#123456' } })).to.deep.equal(['#2b2622', '#a5281b', '#ffffff']);
    const filled = (...grays: number[]) => ({ width: grays.length, height: 1, data: Uint8Array.from(grays.flatMap(gray => [gray, gray, gray, 255])) });
    expect(colorContrast(['#ffffff'], filled(0, 0, 255))).to.be.closeTo(21, 0.01);
    expect(colorContrast(['#ffffff', '#000000'], filled(0, 0, 255)), 'the worst of them').to.equal(1);
  });

  it('are told of what is chosen over a preset, not of a preset as it ships or of what is changed by hand', () => {
    const paper = { styles: { background: 'paper', colors: 'ink' }, changed: [] };
    expect(hardPair(paper, { background: 'sharp-dark' }, defaults)).to.deep.equal({ background: 'sharp-dark', colors: 'ink' });
    expect(hardPair(paper, { background: 'sharp-dark', colors: 'auto' }, defaults)).to.equal(null);
    expect(hardPair({ styles: { background: 'sharp-dark', colors: 'ink' }, changed: [] }, {}, defaults)).to.equal(null);
    expect(hardPair({ ...paper, changed: ['colors'] }, { background: 'sharp-dark' }, defaults)).to.equal(null);
    expect(hardPair({ ...paper, changed: ['background'] }, { background: 'sharp-dark' }, defaults), 'a style chosen clears those').to.not.equal(null);
  });
});
