import { expect } from 'chai';
import { styleDefaults, stylesCommand } from '../../src/cli/styles.ts';
import { styleNameError, styleValueError } from '../../src/protocol/messages.ts';

describe('sleeve styles', () => {
  it('gives every variable a page takes with its default, and none it refuses', () => {
    const defaults = styleDefaults();
    expect(defaults).to.include({ '--now-album-opacity': '0.8', '--lyrics-translation-opacity': '0.75', '--lyrics-mask-edge': 'auto', '--art-dim': '0.45' });
    for (const [name, value] of Object.entries(defaults)) {
      expect(styleNameError(name), name).to.equal(null);
      expect(styleValueError(name, value), name).to.equal(null);
    }
    // The page's own options, and colors it works out, are not stylesheet variables a page takes
    for (const name of ['--lyrics-area', '--lyrics-background', '--now-preset', '--bg']) expect(defaults, name).to.not.have.property(name);
    expect(styleDefaults({ '--art-dim': '1', '--lyrics-align': 'left', '--text': '#fff' })).to.deep.equal({ '--art-dim': '1' });
  });

  it('prints them as JSON, or one to a line', () => {
    const out: string[] = [];
    expect(stylesCommand({ json: true }, { out: text => out.push(text), err: () => {} })).to.equal(0);
    expect(JSON.parse(out[0])).to.deep.equal(styleDefaults());
    out.length = 0;
    stylesCommand({}, { out: text => out.push(text), err: () => {} });
    expect(out[0].split('\n')).to.have.length(Object.keys(styleDefaults()).length);
    expect(out[0]).to.match(/^--art-background +on$/m);
  });
});
