import { expect } from 'chai';
import type { Io } from '../../src/cli/output.ts';
import { presetsApplyCommand, presetsCommand, presetsDeleteCommand, presetsListCommand, presetsSaveCommand, presetsShowCommand, presetsStylesCommand } from '../../src/cli/presets.ts';
import { PRESETS, presetNamed } from '../../src/presets/catalogue.ts';
import { STYLE_KINDS } from '../../src/presets/kinds.ts';
import { STYLES } from '../../src/presets/styles.ts';

describe('sleeve presets', () => {
  let out: string[], io: Io;
  beforeEach(() => {
    out = [];
    io = { out: text => out.push(text), err: text => out.push(`err ${text}`) };
  });

  it('lists the presets, and with --all the variants too', () => {
    expect(presetsListCommand({}, io)).to.equal(0);
    expect(out).to.have.length(PRESETS.filter(preset => preset.of === null).length);
    expect(out.some(line => /^sharp-turning +Sharp copies of the cover turning/.test(line))).to.equal(true);
    expect(out.some(line => line.startsWith('sharp-tinted '))).to.equal(false);
    out.length = 0;
    presetsListCommand({ all: true, json: true }, io);
    const list = JSON.parse(out[0]);
    expect(list.map((each: { name: string }) => each.name)).to.deep.equal(PRESETS.map(preset => preset.name));
    expect(list.find((each: { name: string }) => each.name === 'sharp-tinted')).to.deep.include({ of: 'sharp-turning', styles: { layout: 'centered', background: 'turning-tinted' } });
  });

  it('shows the style of each kind and the options that make the look, other styles in their place when asked', () => {
    expect(presetsShowCommand('ticker-band', { words: 'waving' }, io)).to.equal(0);
    expect(out[0]).to.match(/^ticker-band: The row on a dark band/);
    expect(out).to.include.members(['  layout      ticker, and its own changes', '  background  its own', '  colors      ember', '  lettering   plain', '  words       waving',
      '  --lyrics-word-effects wave', '  --lyrics-align right']);
    expect(out.join('\n')).to.not.include('--lyrics-words');
    out.length = 0;
    presetsShowCommand('defaults', {}, io);
    expect(out.at(-1)).to.equal('  (the defaults)');
    out.length = 0;
    presetsShowCommand('karaoke', { background: 'flow', json: true }, io);
    const shown = JSON.parse(out[0]);
    expect(shown.styles).to.deep.equal({ layout: 'centered', background: 'flow', colors: 'gold', words: 'ball-spotlight' });
    // Its own halo went with the background it had
    expect(shown.display.style).to.have.property('--flow-speed').and.to.not.equal(undefined);
    expect(shown.display.style).to.not.have.property('--lyrics-halo');
    expect(presetNamed('karaoke')!.change.style).to.have.property('--lyrics-halo');
  });

  it('saves a preset of the user\'s own, which the other commands then have, and deletes it', () => {
    presetsSaveCommand('karaoke', 'my-karaoke', { colors: 'blue' }, io);
    expect(out[0]).to.match(/^Saved my-karaoke in .*my-karaoke\.json$/);
    expect(() => presetsSaveCommand('pop', 'my-karaoke', {}, io)).to.throw('--force');
    expect(() => presetsSaveCommand('pop', 'karaoke', {}, io)).to.throw('--force');
    expect(() => presetsSaveCommand('pop', 'No', {}, io)).to.throw('Not a name');
    out.length = 0;
    presetsListCommand({}, io);
    expect(out.at(-1)).to.match(/^my-karaoke /);
    out.length = 0;
    presetsShowCommand('my-karaoke', {}, io);
    expect(out).to.include('  colors      blue');
    presetsSaveCommand('pop', 'my-karaoke', { force: true, description: 'Other' }, io);
    out.length = 0;
    presetsShowCommand('my-karaoke', {}, io);
    expect(out[0]).to.equal('my-karaoke: Other');
    presetsDeleteCommand('my-karaoke', io);
    expect(() => presetsDeleteCommand('my-karaoke', io)).to.throw('You have no preset');
    expect(() => presetsDeleteCommand('karaoke', io)).to.throw('not yours');
  });

  it('lists the presets when there is no terminal for the gallery', async () => {
    expect(await presetsCommand(io, false)).to.equal(0);
    expect(out).to.have.length(PRESETS.filter(preset => preset.of === null).length);
  });

  it('lists the styles by kind, or of one kind', () => {
    expect(presetsStylesCommand(undefined, {}, io)).to.equal(0);
    for (const kind of STYLE_KINDS) expect(out.some(line => line.trim() === kind), kind).to.equal(true);
    out.length = 0;
    presetsStylesCommand('colors', {}, io);
    expect(out).to.have.length(STYLES.colors.length);
    out.length = 0;
    presetsStylesCommand('words', { json: true }, io);
    expect(JSON.parse(out[0]).words.find((each: { name: string }) => each.name === 'popping').display).to.deep.equal({ words: 'pop' });
  });

  it('refuses a preset, a style or a kind there is not, before asking for sleeved', async () => {
    expect(() => presetsShowCommand('nope', {}, io)).to.throw('No preset nope');
    expect(() => presetsShowCommand('sunamu', { colors: 'nope' }, io)).to.throw('No colors style nope (auto, ');
    expect(() => presetsStylesCommand('nope', {}, io)).to.throw('No kind of style nope (layout, ');
    const refused = await presetsApplyCommand('sunamu', { layout: 'nope', socket: '/nonexistent' }, io).catch(error => error);
    expect(refused.message).to.include('No layout style nope');
  });
});
