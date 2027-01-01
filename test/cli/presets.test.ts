import { expect } from 'chai';
import type { Io } from '../../src/cli/output.ts';
import { presetsApplyCommand, presetsCommand, presetsDeleteCommand, presetsDeleteStyleCommand, presetsListCommand, presetsPropertiesCommand, presetsSaveCommand, presetsSaveStyleCommand, presetsShowCommand, presetsStylesCommand } from '../../src/cli/presets.ts';
import { PRESETS, presetNamed } from '../../src/presets/catalogue.ts';
import { STYLE_KINDS } from '../../src/presets/kinds.ts';
import { PROPERTIES } from '../../src/presets/properties.ts';
import { DATED } from '../../src/presets/since.ts';
import { PresetRatings } from '../../src/presets/ratings.ts';
import { deleteStyle, saveStyle } from '../../src/presets/ownStyles.ts';
import { STYLES, useOwnStyles } from '../../src/presets/styles.ts';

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

  it('saves a style of the user\'s own from a preset and settings, and deletes it once nothing is made with it', () => {
    const shown = (...args: Parameters<typeof presetsShowCommand> extends [infer N, infer O, ...unknown[]] ? [N, O] : never) => {
      out.length = 0;
      presetsShowCommand(args[0], { ...args[1], json: true }, io);
      return JSON.parse(out[0]).display;
    };
    const ratings = new PresetRatings();
    try {
      expect(presetsSaveStyleCommand('karaoke', 'colors', 'my-gold', { set: ['--lyrics-color=#b8f2dc'] }, io)).to.equal(0);
      expect(out[0]).to.match(/^Saved the colors style my-gold in .*colors\/my-gold\.json$/);
      const look = shown('pop', { colors: 'my-gold' });
      expect(look.style['--lyrics-color']).to.equal('#b8f2dc');
      expect(() => presetsSaveStyleCommand('pop', 'colors', 'my-gold', {}, io)).to.throw('--force');
      ratings.rate('pop', { colors: 'my-gold' }, 3);
      presetsSaveStyleCommand('defaults', 'colors', 'my-gold', { force: true, set: ['--lyrics-color=#ffffff'] }, io);
      expect(ratings.all().get('pop')?.size ?? 0, 'a rating of the look it had').to.equal(0);
      presetsSaveCommand('pop', 'golden', { colors: 'my-gold' }, io);
      expect(() => presetsSaveStyleCommand('pop', 'colors', 'my-gold', {}, io)).to.throw('golden would change with it');
      expect(() => presetsDeleteStyleCommand('colors', 'my-gold', io)).to.throw('golden is made with my-gold');
      presetsDeleteCommand('golden', io);
      expect(presetsDeleteStyleCommand('colors', 'my-gold', io)).to.equal(0);
      expect(() => presetsShowCommand('pop', { colors: 'my-gold' }, io)).to.throw('No colors style');
      expect(() => presetsDeleteStyleCommand('colors', 'my-gold', io)).to.throw('You have no colors style');
      expect(() => presetsDeleteStyleCommand('colors', 'blue', io)).to.throw('not yours');
      expect(() => presetsSaveStyleCommand('pop', 'colors', 'blue', { force: true }, io)).to.throw('another name');
      expect(() => presetsSaveStyleCommand('pop', 'hues', 'x', {}, io)).to.throw('No kind of style');
      expect(() => presetsSaveStyleCommand('pop', 'colors', 'x', { set: ['align=left'] }, io)).to.throw('No colors setting align');
      expect(() => presetsSaveStyleCommand('pop', 'colors', 'x', { set: ['--lyrics-color'] }, io)).to.throw('Not a setting');
      expect(() => presetsSaveStyleCommand('pop', 'layout', 'x', { set: ['align=sideways'] }, io)).to.throw('align');
    } finally {
      ratings.forget('pop');
      ratings.close();
    }
  });

  it('has the rating of what was saved, not of the preset it replaces', () => {
    const ratings = new PresetRatings();
    try {
      ratings.rate('pop', { colors: 'blue' }, 3);
      presetsSaveCommand('pop', 'rated', { colors: 'blue' }, io);
      expect([...ratings.all().get('rated')!]).to.deep.equal([['', 3]]);
      ratings.rate('rated', { words: 'ball' }, 0);
      presetsSaveCommand('karaoke', 'rated', { force: true }, io);
      expect(ratings.all().has('rated')).to.equal(false);
    } finally {
      ratings.forget('pop');
      ratings.close();
      presetsDeleteCommand('rated', io);
    }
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
    expect(JSON.parse(out[0]).words.find((each: { name: string }) => each.name === 'popping')).to.deep.include({ display: { words: 'pop' } }).and.to.not.have.any.keys('own', 'hardToReadWith');
    out.length = 0;
    saveStyle('colors', 'rust', { summary: 'Rust', display: { style: { '--lyrics-color': '#b7410e' } } });
    try {
      presetsStylesCommand('colors', { json: true }, io);
      const { colors } = JSON.parse(out[0]);
      expect(colors.at(-1)).to.deep.equal({ name: 'rust', summary: 'Rust', own: true, display: { style: { '--lyrics-color': '#b7410e' } } });
      expect(colors.find((each: { name: string }) => each.name === 'ink').hardToReadWith).to.include('sharp-dark');
    } finally {
      deleteStyle('colors', 'rust');
      useOwnStyles({});
    }
  });

  it('lists every setting with what it takes, and for programs its kind, its default and the version it came in', () => {
    expect(presetsPropertiesCommand('words', {}, io)).to.equal(0);
    expect(out.slice(0, 3)).to.deep.equal(['words', '    How the words of the line show as they are sung', '    fill, word, pop, underline, none']);
    out.length = 0;
    presetsPropertiesCommand(undefined, { json: true }, io);
    const all = JSON.parse(out[0]) as Array<Record<string, unknown>>;
    expect(all.map(({ name }) => name)).to.deep.equal(PROPERTIES.map(({ name }) => name));
    expect(all.find(({ name }) => name === '--lyrics-scale')).to.deep.include({ kind: 'layout', since: '0.56.0', default: '1' });
    expect(all.find(({ name }) => name === 'background')).to.deep.include({ kind: 'background', since: '0.35.0', default: 'cover' });
    expect(all.filter(each => each.since === null || typeof each.default !== 'string')).to.deep.equal([]);
    expect(DATED.filter(name => !PROPERTIES.some(property => property.name === name)), 'dated, but no setting').to.deep.equal([]);
    expect(() => presetsPropertiesCommand('nope', {}, io)).to.throw('No kind of style nope (layout, ');
  });

  it('refuses a preset, a style or a kind there is not, before asking for sleeved', async () => {
    expect(() => presetsShowCommand('nope', {}, io)).to.throw('No preset nope');
    expect(() => presetsShowCommand('sunamu', { colors: 'nope' }, io)).to.throw('No colors style nope (auto, ');
    expect(() => presetsStylesCommand('nope', {}, io)).to.throw('No kind of style nope (layout, ');
    const refused = await presetsApplyCommand('sunamu', { layout: 'nope', socket: '/nonexistent' }, io).catch(error => error);
    expect(refused.message).to.include('No layout style nope');
  });
});
