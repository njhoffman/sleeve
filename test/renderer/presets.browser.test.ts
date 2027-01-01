import { expect } from 'chai';
import { chromeHere, everyCombination, pictureContrast, placementProblems, presetLooks, readPng, styleLooks, tryLooks, type Seen } from '../../src/bench/looks.ts';
import { demoCoverPixel, demoCoverPng } from '../../src/demo/cover.ts';
import { PRESETS } from '../../src/presets/catalogue.ts';
import { STYLE_KINDS } from '../../src/presets/kinds.ts';
import { STYLES } from '../../src/presets/styles.ts';

// Every preset and every style once in the real page, in headless Chrome (src/bench/looks.ts); `just test-presets` also
// takes pictures and measures how readable each is. Skipped without Chrome, as page.browser.test.ts is.
describe('the presets and styles in a browser', () => {
  const styles = styleLooks();

  it('are all among the looks tried, and every preset with every style when asked', function () {
    // Thousands of looks
    this.timeout(20_000);
    expect(presetLooks().map(({ name }) => name)).to.deep.equal(PRESETS.map(({ name }) => name));
    expect(styles).to.have.length(STYLE_KINDS.reduce((sum, kind) => sum + STYLES[kind].length, 0));
    const all = everyCombination();
    expect(new Set(all.map(({ name }) => name)).size).to.equal(all.length);
    expect(all.length).to.be.greaterThan(3000);
    expect(everyCombination(['colors']).length).to.be.lessThan(all.length / 4);
  });

  for (const [what, looks] of [['presets', presetLooks()], ['styles', styles]] as const) {
    it(`draw without an error, the word sung in sight and clear of the panel: the ${what}`, async function () {
      if (!await chromeHere()) this.skip();
      this.timeout(300_000);
      const tried = (await tryLooks(looks))!;
      expect(tried).to.have.length(looks.length);
      expect(tried.filter(({ problems }) => problems.length).map(({ name, problems }) => `${name}: ${problems.join('; ')}`)).to.deep.equal([]);
    });
  }

  it('fail when one breaks the page or hides the word sung', async function () {
    if (!await chromeHere()) this.skip();
    this.timeout(60_000);
    const [away, covered, fine] = (await tryLooks([
      { name: 'away', look: { lyricsArea: '1%x1%+99%+0' } },
      { name: 'covered', look: { preset: 'card', position: 'center', align: 'center', style: { '--now-scale': '3' } } },
      { name: 'fine', look: {} }
    ], { pages: 1 }))!;
    expect(away.problems).to.have.length(1);
    expect(away.problems[0]).to.match(/^the word sung (?:is outside the (?:window|lyrics' area)|has no size)$/);
    expect(covered.problems).to.have.length(1);
    expect(covered.problems[0]).to.match(/^the panel covers \d+ of the 12 words of the line sung$/);
    expect(fine.problems).to.deep.equal([]);
  });

  it('keep letters in a gradient readable with an outline, which is drawn behind them', async function () {
    if (!await chromeHere()) this.skip();
    this.timeout(60_000);
    const gradient = { '--lyrics-sung-color': '#f6d365 #fda085' };
    const [outlined, plain] = (await tryLooks([
      { name: 'outlined', look: { style: { ...gradient, '--lyrics-outline': '0.16em #000000' } } }, { name: 'plain', look: { style: gradient } }
    ], { pages: 1, pictures: true }))!;
    expect(outlined.problems).to.deep.equal([]);
    expect(outlined.contrast).to.be.greaterThan(plain.contrast! * 0.7);
  });
});

describe('the checks of a look', () => {
  const seen: Seen = { window: { width: 1000, height: 500 }, area: { x: 0, y: 0, width: 500, height: 500 }, sung: { x: 100, y: 100, width: 100, height: 20 }, line: [{ x: 0, y: 100, width: 90, height: 20 }, { x: 100, y: 100, width: 100, height: 20 }], read: null, panel: { x: 600, y: 100, width: 200, height: 200 }, noLyrics: false };

  it('say where the word sung should not be', () => {
    expect(placementProblems(seen)).to.deep.equal([]);
    expect(placementProblems({ ...seen, panel: null })).to.deep.equal([]);
    expect(placementProblems({ ...seen, sung: null })).to.deep.equal(['no line is current']);
    expect(placementProblems({ ...seen, sung: { x: 0, y: 0, width: 0, height: 0 } })).to.deep.equal(['the word sung has no size']);
    expect(placementProblems({ ...seen, sung: { x: 950, y: 100, width: 100, height: 20 } })).to.deep.equal(['the word sung is outside the window']);
    expect(placementProblems({ ...seen, sung: { x: 450, y: 100, width: 100, height: 20 } })).to.deep.equal(['the word sung is outside the lyrics\' area']);
    expect(placementProblems({ ...seen, panel: { x: 150, y: 100, width: 200, height: 200 } })).to.deep.equal(['the panel covers 1 of the 2 words of the line sung']);
  });

  it('let a whole line be wider than the window, as in one row', () => {
    expect(placementProblems({ ...seen, panel: null, area: { x: 0, y: 0, width: 1000, height: 500 }, sung: { x: -300, y: 100, width: 1500, height: 20 } })).to.deep.equal([]);
    expect(placementProblems({ ...seen, panel: null, sung: { x: 900, y: 100, width: 1500, height: 20 } })).to.deep.equal(['the word sung is outside the window']);
  });

  it('take a look with no lyrics for what it is, when the song shows', () => {
    expect(placementProblems({ ...seen, sung: null, noLyrics: true })).to.deep.equal([]);
    expect(placementProblems({ ...seen, sung: null, panel: null, noLyrics: true })).to.deep.equal(['neither lyrics nor the song shows']);
  });

  it('measure the contrast of the letters with what is around them', () => {
    const picture = (letters: number, around: number) => ({ width: 10, height: 10, data: Array.from({ length: 400 }, (_, at) => (at >> 2) % 5 === 0 ? letters : around) });
    expect(pictureContrast(picture(255, 0), picture(0, 0))).to.be.closeTo(21, 0.01);
    expect(pictureContrast(picture(0, 255), picture(255, 255))).to.be.closeTo(21, 0.01);
    expect(pictureContrast(picture(120, 100), picture(100, 100))).to.be.lessThan(1.5);
    expect(pictureContrast(picture(100, 100), picture(100, 100))).to.equal(1);
  });

  it('read a PNG\'s pixels', () => {
    const { width, height, data } = readPng(demoCoverPng(32));
    expect([width, height, data.length]).to.deep.equal([32, 32, 4096]);
    for (const [x, y] of [[0, 0], [31, 0], [16, 16], [5, 30]]) expect(Array.from({ length: 4 }, (_, channel) => data[(y * 32 + x) * 4 + channel]), `${x},${y}`).to.deep.equal([...demoCoverPixel(x, y, 32), 255]);
  });
});
