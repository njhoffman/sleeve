import { expect } from 'chai';
import { pageTheme, contrastRatio, DARK, LIGHT, luminance, parseHex, parseLyricColor, textTheme, THEME_VARIABLES, themeVariables, validColors } from '../../src/renderer/contrast.ts';

const rgb = (hex: string) => parseHex(hex)!;

describe('overlay contrast', () => {
  it('computes WCAG luminance and contrast', () => {
    expect(parseHex('#FF8000')).to.deep.equal([255, 128, 0]);
    expect(parseHex('fff')).to.equal(null);
    expect(luminance(rgb('#000000'))).to.equal(0);
    expect(luminance(rgb('#ffffff'))).to.equal(1);
    expect(contrastRatio(rgb('#000000'), rgb('#ffffff'))).to.be.closeTo(21, 1e-9);
    expect(contrastRatio(rgb('#777777'), rgb('#777777'))).to.equal(1);
  });

  it('puts light text on a dark wallpaper, with a light touch', () => {
    // What backdrop sampled behind the overlay on 2026-11-02
    const theme = textTheme({ background: '#3e323a', main: [
      { color: '#1e151b', share: 0.483 }, { color: '#402f39', share: 0.292 }, { color: '#51617c', share: 0.091 }, { color: '#d7cac7', share: 0.021 }
    ] });
    expect(theme.text).to.equal(rgb(LIGHT).join(', '));
    expect(theme.shadow).to.equal(rgb(DARK).join(', '));
    expect(theme.contrast).to.be.above(4.5);
    expect(theme).to.deep.include({ shadowAlpha: 0.45, upcomingAlpha: 0.5, pastAlpha: 0.32 });
  });

  it('puts dark text on a bright wallpaper', () => {
    const theme = textTheme({ background: '#e8e4d8', main: [{ color: '#f4f1ea', share: 0.7 }, { color: '#cfc8b5', share: 0.3 }] });
    expect(theme.text).to.equal(rgb(DARK).join(', '));
    expect(theme.contrast).to.be.above(10);
  });

  it('leans on the shadow when no text color reads well over every part', () => {
    // Half near-black, half near-white: whichever text wins, it is weak over one half
    const theme = textTheme({ background: '#808080', main: [{ color: '#101010', share: 0.5 }, { color: '#f0f0f0', share: 0.5 }] });
    expect(theme.contrast).to.be.below(2);
    expect(theme.shadowAlpha).to.be.above(0.75);
    expect(theme.upcomingAlpha).to.be.above(0.6);
    // Specks under 10% of the area do not count
    expect(textTheme({ background: '#202020', main: [{ color: '#202020', share: 0.95 }, { color: '#ffffff', share: 0.05 }] }).contrast).to.be.above(12);
  });

  it('takes only backdrop\'s shape from untrusted JSON, and gives CSS variables', () => {
    expect(validColors(null)).to.equal(null);
    expect(validColors({ background: 'red', main: [] })).to.equal(null);
    expect(validColors({ background: '#000000', main: 'x' })).to.equal(null);
    expect(validColors({ background: '#000000', main: [{ color: '#ffffff', share: 0.5 }, { color: 'nope', share: 1 }, { color: '#111111' }] }))
      .to.deep.equal({ background: '#000000', main: [{ color: '#ffffff', share: 0.5 }] });
    // A busy cover counts as weak contrast, even where its colors leave the text plenty
    const calm = textTheme({ background: '#000000', main: [] });
    const busy = textTheme({ background: '#000000', main: [] }, 1);
    expect(busy).to.deep.include({ text: calm.text, contrast: calm.contrast, shadowAlpha: 0.85, upcomingAlpha: 0.7, pastAlpha: 0.5 });
    expect(textTheme({ background: '#000000', main: [] }, 0.5).shadowAlpha).to.be.greaterThan(calm.shadowAlpha).and.lessThan(0.85);
    expect(themeVariables(textTheme({ background: '#000000', main: [] }))).to.deep.equal({
      '--overlay-text': '244, 246, 251', '--overlay-coming': '244, 246, 251', '--overlay-shadow': '18, 21, 28', '--overlay-shadow-alpha': '0.45',
      '--overlay-upcoming-alpha': '0.5', '--overlay-past-alpha': '0.32', '--overlay-sung': '244, 246, 251',
      '--overlay-current': '244, 246, 251', '--overlay-word': '244, 246, 251'
    });
  });

  it('reads a lyric color: one, or a gradient of 2 to 4 stops with an optional angle', () => {
    expect(parseLyricColor('#ff8000')).to.deep.equal({ stops: [[255, 128, 0]], angle: null });
    expect(parseLyricColor(' #ff9a8b  #ff6a88 #ff99ac ')).to.deep.equal({ stops: [[255, 154, 139], [255, 106, 136], [255, 153, 172]], angle: 90 });
    expect(parseLyricColor('135deg #000000 #ffffff')).to.deep.equal({ stops: [[0, 0, 0], [255, 255, 255]], angle: 135 });
    expect(parseLyricColor('-45.5DEG #000000 #ffffff')!.angle).to.equal(-45.5);
    for (const bad of ['auto', '', 'red', '135deg #000000', '#000000 #111111 #222222 #333333 #444444', '#000000 red', '45 #000000 #ffffff', 'ff8000']) {
      expect(parseLyricColor(bad), bad).to.equal(null);
    }
  });

  it('paints every role with a gradient when a fixed color is one, the stop that reads worst deciding the shadow', () => {
    const behind = { background: '#000000', main: [] };
    const theme = textTheme(behind, 0, { text: '#ffffff #202020' });
    // The dark stop reads worst over black: light shadow, strong
    expect(theme.shadow).to.equal(rgb(LIGHT).join(', '));
    expect(theme.contrast).to.be.below(1.5);
    expect(theme.text).to.equal('144, 144, 144');
    expect(theme.gradients).to.deep.equal({
      text: 'linear-gradient(90deg, rgb(255, 255, 255), rgb(32, 32, 32))',
      coming: `linear-gradient(90deg, rgba(255, 255, 255, ${theme.upcomingAlpha}), rgba(32, 32, 32, ${theme.upcomingAlpha}))`,
      sung: 'linear-gradient(90deg, rgb(255, 255, 255), rgb(32, 32, 32))',
      past: `linear-gradient(90deg, rgba(255, 255, 255, ${theme.pastAlpha}), rgba(32, 32, 32, ${theme.pastAlpha}))`,
      current: 'linear-gradient(90deg, rgb(255, 255, 255), rgb(32, 32, 32))',
      word: 'linear-gradient(90deg, rgb(255, 255, 255), rgb(32, 32, 32))'
    });
    // A plain role beside a gradient one becomes a gradient of one color; an angle carries over
    const sung = textTheme(behind, 0, { text: '#ffffff', sung: '135deg #ffd27a #ffffff' });
    expect(sung.gradients!.text).to.equal('linear-gradient(90deg, rgb(255, 255, 255), rgb(255, 255, 255))');
    expect(sung.gradients!.sung).to.equal('linear-gradient(135deg, rgb(255, 210, 122), rgb(255, 255, 255))');
    expect(themeVariables(sung)['--overlay-sung-gradient']).to.equal(sung.gradients!.sung);
    // A fixed coming gradient is shown as given, not faded
    expect(textTheme(behind, 0, { coming: '#ffffff #eeeeee' }).gradients!.coming).to.equal('linear-gradient(90deg, rgb(255, 255, 255), rgb(238, 238, 238))');
    // No gradient: none of the variables
    expect(textTheme(behind, 0, { text: '#ffffff' }).gradients).to.equal(undefined);
    expect(Object.keys(themeVariables(textTheme(behind, 0, { text: '#ffffff' })))).to.not.include('--overlay-text-gradient');
  });

  it('keeps a fixed text color, the shadow and its strength following its contrast', () => {
    const black = { background: '#000000', main: [] };
    // Yellow on black reads well: a dark shadow, at its calm strength
    const yellow = textTheme(black, 0, { text: '#ffd000' });
    expect(yellow).to.deep.include({ text: '255, 208, 0', coming: '255, 208, 0', shadow: '18, 21, 28', shadowAlpha: 0.45, upcomingAlpha: 0.5 });
    // Dark blue on black reads badly: a light shadow, nearly as strong as it gets
    const navy = textTheme(black, 0, { text: '#101040' });
    expect(navy).to.deep.include({ text: '16, 16, 64', shadow: '244, 246, 251' });
    expect(navy.shadowAlpha).to.be.above(0.8);
    expect(navy.contrast).to.be.below(1.5);
  });

  it('shows a fixed color for what is to come as given, beside the worked-out or fixed one for what is sung', () => {
    const black = { background: '#000000', main: [] };
    expect(textTheme(black, 0, { coming: '#808080' })).to.deep.include({ text: '244, 246, 251', coming: '128, 128, 128', upcomingAlpha: 1 });
    expect(textTheme(black, 0, { text: '#ffffff', coming: '#ff0000' })).to.deep.include({ text: '255, 255, 255', coming: '255, 0, 0', upcomingAlpha: 1 });
    // A coming color that reads badly decides the shadow and its strength, though the sung one reads well
    const dim = textTheme({ background: '#101010', main: [] }, 0, { text: '#ffffff', coming: '#202020' });
    expect(dim).to.deep.include({ text: '255, 255, 255', coming: '32, 32, 32', shadow: '244, 246, 251' });
    expect(dim.shadowAlpha).to.be.above(0.8);
    expect(dim.contrast).to.be.below(1.5);
    // Anything but #rrggbb is ignored: worked out as without it
    expect(textTheme(black, 0, { text: 'red', coming: 'auto', sung: 'auto' })).to.deep.equal(textTheme(black));
  });

  it('gives the current line the text\'s color and the word being sung the sung one, unless fixed', () => {
    const black = { background: '#000000', main: [] };
    expect(textTheme(black)).to.deep.include({ current: '244, 246, 251', word: '244, 246, 251' });
    // The current line's color carries to the words sung, and theirs to the word being sung
    expect(textTheme(black, 0, { current: '#00ff00' })).to.deep.include({ text: '244, 246, 251', current: '0, 255, 0', sung: '0, 255, 0', word: '0, 255, 0' });
    expect(textTheme(black, 0, { current: '#00ff00', sung: '#ff0000' })).to.deep.include({ current: '0, 255, 0', sung: '255, 0, 0', word: '255, 0, 0' });
    expect(textTheme(black, 0, { word: '#ffd000' })).to.deep.include({ sung: '244, 246, 251', word: '255, 208, 0' });
    // A word color that reads badly decides the shadow, as the others do
    const dark = textTheme(black, 0, { word: '#200020' });
    expect(dark).to.deep.include({ word: '32, 0, 32', shadow: '244, 246, 251' });
    expect(themeVariables(dark)).to.deep.include({ '--overlay-word': '32, 0, 32', '--overlay-current': '244, 246, 251' });
    // Gradients: each its own, the word's falling back to the sung one's
    const painted = textTheme(black, 0, { current: '45deg #ff0000 #0000ff', word: '#ffffff' });
    expect(painted.gradients).to.deep.include({
      current: 'linear-gradient(45deg, rgb(255, 0, 0), rgb(0, 0, 255))', sung: 'linear-gradient(45deg, rgb(255, 0, 0), rgb(0, 0, 255))',
      word: 'linear-gradient(90deg, rgb(255, 255, 255), rgb(255, 255, 255))', text: 'linear-gradient(90deg, rgb(244, 246, 251), rgb(244, 246, 251))'
    });
  });

  it('gives the words sung the text\'s color, or a fixed one that decides the shadow when it reads worst', () => {
    const black = { background: '#000000', main: [] };
    expect(textTheme(black)).to.deep.include({ sung: '244, 246, 251' });
    expect(textTheme(black, 0, { text: '#ffffff' })).to.deep.include({ sung: '255, 255, 255' });
    expect(textTheme(black, 0, { sung: '#ffd000' })).to.deep.include({ text: '244, 246, 251', sung: '255, 208, 0', shadow: '18, 21, 28', shadowAlpha: 0.45 });
    const dark = textTheme(black, 0, { sung: '#200020' });
    expect(dark).to.deep.include({ sung: '32, 0, 32', shadow: '244, 246, 251' });
    expect(dark.contrast).to.be.below(1.5);
    expect(themeVariables(dark)['--overlay-sung']).to.equal('32, 0, 32');
    // Every name the page sets (and clears) is one themeVariables gives, and the other way round
    // (the gradient ones only with a gradient)
    expect(Object.keys(themeVariables(dark)).sort()).to.deep.equal(THEME_VARIABLES.filter(name => !name.endsWith('-gradient')).sort());
    expect(Object.keys(themeVariables(textTheme({ background: '#000000', main: [] }, 0, { text: '#ffffff #eeeeee' }))).sort()).to.deep.equal([...THEME_VARIABLES].sort());
  });
});

describe('pageTheme', () => {
  const behind = { background: '#000000', main: [{ color: '#ffffff', share: 0.5 }] };
  const cover = { background: '#ff0000', main: [{ color: '#00ff00', share: 0.5 }] };

  it('takes an opaque cover not drawn yet as the page\'s own color, not what is behind', () => {
    expect(pageTheme({ kind: 'cover', alpha: null }, null, behind, '#0f1218')).to.deep.equal({ background: '#0f1218', main: [] });
    expect(pageTheme({ kind: 'cover', alpha: null }, cover, behind, '#0f1218')).to.equal(cover);
    // See-through, the cover not drawn shows what is behind; and with no base known, as before
    expect(pageTheme({ kind: 'cover', alpha: 0.5 }, null, behind, '#0f1218')).to.equal(behind);
    expect(pageTheme({ kind: 'cover', alpha: null }, null, behind)).to.equal(behind);
  });

  it('goes by what is behind the window when the page itself is see-through', () => {
    expect(pageTheme({ kind: 'transparent' }, null, behind)).to.equal(behind);
    expect(pageTheme(null, null, behind)).to.equal(behind);
    expect(pageTheme(null, null, null)).to.equal(null);
  });

  it('goes by an opaque color alone, ignoring what is behind', () => {
    expect(pageTheme({ kind: 'color', color: '#102030', alpha: 1 }, null, behind)).to.deep.equal({ background: '#102030', main: [] });
  });

  it('blends a see-through color over what is behind, or takes it alone when that is not known', () => {
    expect(pageTheme({ kind: 'color', color: '#ffffff', alpha: 0.5 }, null, behind)).to.deep.equal({ background: '#808080', main: [{ color: '#ffffff', share: 0.5 }] });
    expect(pageTheme({ kind: 'color', color: '#102030', alpha: 0.5 }, null, null)).to.deep.equal({ background: '#102030', main: [] });
  });

  it('goes by the cover when opaque, and blends it when it has an alpha', () => {
    expect(pageTheme(null, cover, behind)).to.equal(cover);
    expect(pageTheme({ kind: 'cover', alpha: null }, cover, behind)).to.equal(cover);
    expect(pageTheme({ kind: 'cover', alpha: 0.5 }, cover, behind)).to.deep.equal({ background: '#800000', main: [{ color: '#008000', share: 0.5 }] });
    expect(pageTheme({ kind: 'cover', alpha: 0.5 }, cover, null)).to.equal(cover);
    expect(pageTheme({ kind: 'cover', alpha: null }, null, behind)).to.equal(behind);
  });
});
