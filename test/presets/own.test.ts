import { expect } from 'chai';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PRESETS, presetNamed } from '../../src/presets/catalogue.ts';
import { allPresets, deletePreset, ownPresets, savePreset } from '../../src/presets/own.ts';
import { PresetRatings } from '../../src/presets/ratings.ts';
import { STYLES } from '../../src/presets/styles.ts';

describe('presets of the user\'s own', () => {
  let dir: string;
  beforeEach(() => { dir = path.join(mkdtempSync(path.join(os.tmpdir(), 'sleeve-own-')), 'presets'); });
  afterEach(() => rmSync(path.dirname(dir), { recursive: true, force: true }));

  it('are saved as files and read back with the whole look, and deleted', () => {
    expect(ownPresets(dir)).to.deep.equal({ presets: [], problems: [] });
    savePreset('my-blue', { description: 'Mine', styles: { colors: 'blue' }, display: { align: 'right', style: { '--lyrics-scale': '1.2' } } }, dir);
    expect(readdirSync(dir)).to.deep.equal(['my-blue.json']);
    const { presets: [mine], problems } = ownPresets(dir);
    expect(problems).to.deep.equal([]);
    expect(mine).to.deep.include({ name: 'my-blue', description: 'Mine', of: null, styles: { colors: 'blue' } });
    expect(mine.change).to.deep.include({ align: 'right' });
    expect(mine.change.style).to.include({ '--lyrics-scale': '1.2', ...presetNamedStyle('blue') });
    expect(deletePreset('my-blue', dir)).to.equal(true);
    expect(deletePreset('my-blue', dir)).to.equal(false);
    expect(deletePreset('../presets', dir)).to.equal(false);
  });

  it('follow the shipped ones, and take the place of one with the same name', () => {
    savePreset('karaoke', { description: 'Mine', styles: {} }, dir);
    savePreset('zzz', { description: 'Mine too', styles: {} }, dir);
    const all = allPresets(ownPresets(dir).presets);
    expect(all.map(({ name }) => name)).to.deep.equal([...PRESETS.map(({ name }) => name), 'zzz']);
    expect(all.find(({ name }) => name === 'karaoke')!.description).to.equal('Mine');
    expect(presetNamed('karaoke')!.description).to.not.equal('Mine');
  });

  it('leave out a file a page would refuse, saying why, and keep the rest', () => {
    mkdirSync(dir, { recursive: true });
    const files = {
      'bad-json': '{', 'bad-style': '{"styles": {"colors": "nope"}}', 'bad-kind': '{"styles": {"size": "big"}}', 'bad-setting': '{"display": {"align": "up"}}',
      'bad-command': '{"display": {"visible": false}}', 'Bad Name': '{}', good: '{}'
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, `${name}.json`), text);
    const { presets, problems } = ownPresets(dir);
    expect(presets.map(({ name }) => name)).to.deep.equal(['good']);
    expect(problems).to.have.length(6);
    expect(problems.join('\n')).to.include('no colors style nope').and.to.include('no kind of style size').and.to.include('display has no visible');
  });

  it('are refused with a setting sleeve has not, rather than saved without it', () => {
    expect(() => savePreset('x', { description: '', styles: {}, display: { style: { '--lyrics-nope': '1' } } }, dir)).to.throw('--lyrics-nope');
    expect(() => savePreset('x', { description: '', styles: {}, display: { colour: 'red' } as never }, dir)).to.throw('no colour');
  });

  it('are refused when saved under a name no file should have, or with a style there is none of', () => {
    expect(() => savePreset('../x', { description: '', styles: {} }, dir)).to.throw('Not a name');
    expect(() => savePreset('x', { description: '', styles: { words: 'nope' } }, dir)).to.throw('no words style nope');
    expect(ownPresets(dir).presets).to.deep.equal([]);
  });

  it('are rated with the styles chosen, each look apart', () => {
    const ratings = new PresetRatings(path.join(path.dirname(dir), 'sleeve.db'));
    try {
      ratings.rate('pop', {}, 3);
      ratings.rate('pop', { words: 'sweep', colors: 'blue' }, 1);
      ratings.rate('pop', { colors: 'blue', words: 'sweep' }, 2);
      ratings.rate('wave', {}, 0);
      expect(ratings.all().get('pop')).to.deep.equal(new Map([['', 3], ['colors=blue words=sweep', 2]]));
      ratings.rate('wave', {}, null);
      ratings.forget('pop');
      expect(ratings.all().size).to.equal(0);
    } finally {
      ratings.close();
    }
  });
});

const presetNamedStyle = (name: string) => STYLES.colors.find(style => style.name === name)!.look.style;
