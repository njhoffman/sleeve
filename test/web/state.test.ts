import { expect } from 'chai';
import type { Catalogue, PresetShown } from '../../src/web/api.ts';
import { chosenIn, colorText, Editor, filterPresets, hardHere, ownStyleText, parseColor, rowsOf, valueProblem, withUnit } from '../../src/web/state.ts';
import { propertyNamed } from '../../src/presets/properties.ts';

const preset = (name: string, more: Partial<PresetShown> = {}): PresetShown => ({ name, description: `The ${name} look`, of: null, own: false, styles: {}, changed: [], ratings: {}, cost: null, picture: null, ...more });

describe('the preset page\'s state', () => {
  it('keeps what is changed of each preset while others are looked at', () => {
    const editor = new Editor('one');
    editor.style('colors', 'blue');
    editor.select('two');
    expect(editor.made).to.deep.equal({ name: 'two', chosen: {}, edits: {} });
    editor.set('align', 'center');
    editor.select('one');
    expect(editor.made).to.deep.equal({ name: 'one', chosen: { colors: 'blue' }, edits: {} });
    expect(editor.unsaved).to.deep.equal(['one', 'two']);
    editor.style('colors', undefined);
    expect(editor.unsaved).to.deep.equal(['two']);
  });

  it('takes up what was kept over a reload, but for presets and styles gone since', () => {
    const editor = new Editor('one');
    editor.style('colors', 'blue');
    editor.style('words', 'mine');
    editor.set('align', 'center');
    editor.select('gone');
    editor.set('align', 'left');
    const kept = JSON.parse(JSON.stringify(editor.kept())) as ReturnType<Editor['kept']>;
    const again = new Editor('one', { colors: 'gold' });
    again.restore(kept, { presets: [preset('one')], styles: { colors: [{ name: 'blue' }], words: [{ name: 'ball' }] } } as unknown as Catalogue);
    expect(again.draft).to.deep.equal({ chosen: { colors: 'blue' }, edits: { align: 'center' } });
    expect(again.unsaved).to.deep.equal(['one']);
    expect(again.canUndo).to.equal(false);
  });

  it('lets a style take the place of the settings changed by hand of its kind, and of no other', () => {
    const editor = new Editor('one');
    editor.set('--lyrics-color', '#ffffff');
    editor.set('align', 'center');
    editor.style('colors', 'gold');
    expect(editor.draft).to.deep.equal({ chosen: { colors: 'gold' }, edits: { align: 'center' } });
    editor.set('align', undefined);
    expect(editor.draft.edits).to.deep.equal({});
  });

  it('goes back and forward a change at a time, a drag as one, to the preset it was made on', () => {
    const editor = new Editor('one');
    editor.style('words', 'ball');
    for (const scale of ['1.1', '1.2', '1.3']) editor.set('--lyrics-scale', scale, true);
    editor.settle();
    editor.set('--lyrics-scale', '1.5', true);
    editor.select('two');
    editor.undo();
    expect(editor.made).to.deep.equal({ name: 'one', chosen: { words: 'ball' }, edits: { style: { '--lyrics-scale': '1.3' } } });
    editor.undo();
    expect(editor.draft.edits).to.deep.equal({});
    editor.undo();
    expect([editor.touched('one'), editor.canUndo, editor.canRedo]).to.deep.equal([false, false, true]);
    editor.undo();
    editor.redo();
    editor.redo();
    expect(editor.draft.edits).to.deep.equal({ style: { '--lyrics-scale': '1.3' } });
    editor.clear();
    expect([editor.touched('one'), editor.canRedo]).to.deep.equal([false, false]);
    editor.undo();
    expect(editor.touched('one')).to.equal(true);
  });

  it('says which styles are hard to read over what a preset has, and not once its colors are changed by hand', () => {
    const styles = { background: [{ name: 'cover' }, { name: 'sharp-dark' }], colors: [{ name: 'auto' }, { name: 'ink' }] };
    const catalogue = { styles } as unknown as Catalogue, paper = preset('paper', { styles: { background: 'paper', colors: 'ink' } });
    const made = { chosen: {}, edits: {} };
    expect(hardHere(catalogue, paper, made)).to.equal(null);
    expect(hardHere(catalogue, paper, made, 'background', 'sharp-dark')).to.deep.equal({ background: 'sharp-dark', colors: 'ink' });
    expect(hardHere(catalogue, paper, { chosen: { background: 'sharp-dark' }, edits: {} })).to.deep.equal({ background: 'sharp-dark', colors: 'ink' });
    expect(hardHere(catalogue, paper, { chosen: { background: 'sharp-dark' }, edits: {} }, 'colors', 'auto')).to.equal(null);
    expect(hardHere(catalogue, paper, { chosen: { background: 'sharp-dark' }, edits: { style: { '--lyrics-color': '#ffffff' } } })).to.equal(null);
  });

  it('forgets a style deleted, in every preset and in the steps back, and keeps the rest', () => {
    const editor = new Editor('one', { colors: 'mine', words: 'ball' });
    editor.set('align', 'right');
    editor.select('two');
    editor.style('colors', 'mine');
    editor.style('colors', 'blue');
    editor.forgetStyle('colors', 'mine');
    expect(editor.made).to.deep.equal({ name: 'two', chosen: { colors: 'blue' }, edits: {} });
    while (editor.canUndo) editor.undo();
    expect(editor.touched('two')).to.equal(false);
    editor.select('one');
    expect(editor.made).to.deep.equal({ name: 'one', chosen: { words: 'ball' }, edits: { align: 'right' } });
  });

  it('leaves nothing changed after a save, and goes to what was saved', () => {
    const editor = new Editor('one', { colors: 'blue' });
    editor.set('align', 'right');
    editor.saved('mine');
    expect(editor.made).to.deep.equal({ name: 'mine', chosen: {}, edits: {} });
    expect([editor.unsaved, editor.canUndo]).to.deep.equal([[], false]);
  });

  it('filters by words, by a style and by rating, the hidden ones only when asked for', () => {
    const presets = [
      preset('one', { styles: { background: 'flow' }, ratings: { '': 3 } }), preset('two', { of: 'one', styles: { background: 'flow-slow', words: 'ball' }, ratings: { 'colors=blue': 1 } }),
      preset('gone', { ratings: { '': 0 } }), preset('mine', { own: true, description: 'Gold, flowing' })
    ];
    const names = (...given: [string, Parameters<typeof filterPresets>[2], boolean?]) => filterPresets(presets, ...given).map(({ name }) => name);
    expect(names('', 'all')).to.deep.equal(['one', 'two', 'mine']);
    expect(names('', 'all', false)).to.deep.equal(['one', 'mine']);
    expect(names('two', 'all', false), 'a search finds variants all the same').to.deep.equal(['two']);
    expect(names('FLOW look', 'all')).to.deep.equal(['one', 'two']);
    expect(names('background=flow-', 'all')).to.deep.equal(['two']);
    expect(names('', 'rated')).to.deep.equal(['one', 'two']);
    expect(names('', 'liked')).to.deep.equal(['one']);
    expect(names('', 'yours')).to.deep.equal(['mine']);
    expect(names('', 'hidden')).to.deep.equal(['gone']);
  });

  it('says of each setting what it is, was before the change, and whether it is the default', () => {
    const rows = rowsOf('layout', { look: { align: 'right', style: { '--lyrics-scale': '1.2' } }, base: { align: 'center', style: { '--lyrics-scale': '1.2' } }, edits: { align: 'right' }, defaults: { align: 'left', '--lyrics-scale': '1', preset: 'minimal' } });
    const row = (name: string) => { const { property: _, ...rest } = rows.find(({ property }) => property.name === name)!; return rest; };
    expect(row('align')).to.deep.equal({ value: 'right', before: 'center', edited: true, differs: true });
    expect(row('--lyrics-scale')).to.deep.equal({ value: '1.2', before: '1.2', edited: false, differs: true });
    expect(row('preset')).to.deep.equal({ value: 'minimal', before: 'minimal', edited: false, differs: false });
    expect(rows.every(({ property }) => property.kind === 'layout')).to.equal(true);
  });

  it('reads and writes colors, with their alpha and as gradients', () => {
    for (const [text, allowed] of [['#ff0000', {}], ['#ff000080', { alpha: true }], ['#ff0000 #00ff00', { gradient: true }], ['135deg #ff0000 #00ff00 #0000ff', { gradient: true }]] as const) expect(colorText(parseColor(text, allowed)!)).to.equal(text);
    expect(parseColor('#ff000080')).to.equal(null);
    expect(parseColor('#ff0000 #00ff00')).to.equal(null);
    expect(parseColor('#1 #2', { gradient: true })).to.equal(null);
    expect(parseColor('#111111 #222222 #333333 #444444 #555555', { gradient: true })).to.equal(null);
  });

  it('says what a typed value has to be', () => {
    const problem = (name: string, value: string) => valueProblem(propertyNamed(name)!.control, value);
    for (const [name, value] of [['--lyrics-anchor', 'auto'], ['--lyrics-anchor', '40%'], ['--lyrics-anchor', '40'], ['--song-fade', '1.5s'], ['--song-fade', '0'], ['--lyrics-scale', '1.5'], ['--lyrics-color', '#ffffff #000000'], ['--now-background', '#00000080'], ['--lyrics-font', 'Georgia, serif']]) expect(problem(name, value), `${name} ${value}`).to.equal(null);
    const unit = (name: string, value: string) => withUnit(propertyNamed(name)!.control, value);
    expect([unit('--lyrics-anchor', '40'), unit('--lyrics-anchor', '40%'), unit('--lyrics-anchor', 'auto'), unit('--lyrics-anchor', '0'), unit('--lyrics-scale', '2')]).to.deep.equal(['40%', '40%', 'auto', '0', '2']);
    expect(problem('--lyrics-anchor', 'middle')).to.equal('a number with its unit (%), or auto');
    expect(problem('--lyrics-scale', '2em')).to.equal('a number');
    expect(problem('--now-color', '#ffffff #000000')).to.equal('#rrggbb, or auto');
    expect(problem('--lyrics-font', 'url("x")')).to.include('only');
  });

  it('takes from the address the styles there are, and names a preset\'s own', () => {
    const styles = { layout: [{ name: 'corner' }], background: [{ name: 'blurred' }, { name: 'flow' }], colors: [{ name: 'auto' }], lettering: [{ name: 'plain' }], words: [{ name: 'sweep' }] } as unknown as Catalogue['styles'];
    const catalogue = { styles } as Catalogue;
    expect(chosenIn(new URLSearchParams('preset=x&background=flow&colors=nope'), catalogue)).to.deep.equal({ background: 'flow' });
    expect(ownStyleText(catalogue, preset('x', { styles: { background: 'flow' } }), 'background')).to.equal('flow');
    expect(ownStyleText(catalogue, preset('x', { styles: { background: 'flow' }, changed: ['background'] }), 'background')).to.equal('flow, changed');
    expect(ownStyleText(catalogue, preset('x', { changed: ['background'] }), 'background')).to.equal('its own');
    expect(ownStyleText(catalogue, preset('x'), 'background')).to.equal('blurred');
  });
});
