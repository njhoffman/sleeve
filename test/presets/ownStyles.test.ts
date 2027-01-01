import { expect } from 'chai';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lookOf, presetNamed } from '../../src/presets/catalogue.ts';
import { ownPresets, savePreset } from '../../src/presets/own.ts';
import { deleteStyle, ownStyles, readOwnStyle, saveStyle } from '../../src/presets/ownStyles.ts';
import { savePicture } from '../../src/presets/pictures.ts';
import { STYLES, styleNamed, stylesOf, useOwnStyles } from '../../src/presets/styles.ts';

describe('styles of the user\'s own', () => {
  let root: string, presets: string, styles: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'sleeve-styles-'));
    presets = path.join(root, 'presets');
    styles = path.join(root, 'styles');
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    useOwnStyles({});
  });

  it('are read with the presets, which can be made of them, and follow sleeve\'s', () => {
    saveStyle('colors', 'rust', { summary: 'Rust', display: { style: { '--lyrics-color': '#b7410e' } } }, styles);
    expect(styleNamed('colors', 'rust'), 'not read yet').to.equal(null);
    ownPresets(presets);
    expect(stylesOf('colors').map(({ name }) => name)).to.deep.equal([...STYLES.colors.map(({ name }) => name), 'rust']);
    savePreset('mine', { description: '', styles: { colors: 'rust' } }, presets);
    expect(ownPresets(presets).presets[0].change).to.deep.equal({ style: { '--lyrics-color': '#b7410e' } });
    expect(lookOf(presetNamed('karaoke')!, { colors: 'rust' }).style).to.include({ '--lyrics-color': '#b7410e' });
    expect(deleteStyle('colors', 'rust', styles)).to.equal(true);
    expect(deleteStyle('colors', 'rust', styles)).to.equal(false);
    const { presets: left, problems } = ownPresets(presets);
    expect(left).to.deep.equal([]);
    expect(problems.join()).to.include('no colors style rust');
  });

  it('leave out a file with what is of another kind, what no page takes, or a name of sleeve\'s, saying why', () => {
    const files: Record<string, [string, string]> = {
      layout: ['{"display":{"align":"right","style":{"--lyrics-color":"#ffffff"}}}', '--lyrics-color is not a layout setting'],
      words: ['{"display":{"align":"right"}}', 'align is not a words setting'],
      colors: ['{"display":{"toString":1}}', 'toString is not a colors setting'],
      lettering: ['{"display":{"style":{"--lyrics-font":"url(x)"}}}', '--lyrics-font'],
      background: ['{"summary":1}', 'summary is not text']
    };
    for (const [kind, [text]] of Object.entries(files)) {
      mkdirSync(path.join(styles, kind), { recursive: true });
      writeFileSync(path.join(styles, kind, 'bad.json'), text);
    }
    const { styles: read, problems } = ownStyles(styles);
    expect(Object.values(read).flat()).to.deep.equal([]);
    expect(problems).to.have.length(5);
    for (const [kind, [, why]] of Object.entries(files)) expect(problems.find(text => text.includes(`/${kind}/`)), kind).to.include(why);
    expect(() => readOwnStyle('colors', 'blue', '{}')).to.throw('blue is one of sleeve\'s own colors styles');
    expect(() => saveStyle('colors', '../x', { summary: '', display: {} }, styles)).to.throw('a name has small letters');
  });
});

describe('pictures of presets', () => {
  it('take the place of a preset\'s older ones, and of no other preset\'s', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'sleeve-pictures-'));
    try {
      const other = savePicture('pop-two', {}, Buffer.from('1'), dir), old = savePicture('pop', {}, Buffer.from('2'), dir);
      const now = savePicture('pop', { align: 'right', style: { '--lyrics-scale': '2', '--lyrics-margin': '1cqw' } }, Buffer.from('3'), dir);
      expect(savePicture('pop', { style: { '--lyrics-margin': '1cqw', '--lyrics-scale': '2' }, align: 'right' }, Buffer.from('3'), dir), 'in any order').to.equal(now);
      expect(readdirSync(dir).sort()).to.deep.equal([other, now].map(file => path.basename(file)).sort());
      expect(old).to.not.equal(now);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
