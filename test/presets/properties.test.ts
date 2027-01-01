import { expect } from 'chai';
import { PRESETS, stylesheetDefaults } from '../../src/presets/catalogue.ts';
import { kindOfVariable, SETTING_KINDS, type Look } from '../../src/presets/kinds.ts';
import { numberOf, PROPERTIES, propertyNamed, valueIn, withValue, type Control, type Property } from '../../src/presets/properties.ts';
import { STYLES } from '../../src/presets/styles.ts';
import { parseBackground, parseCommand, parseLyricsBackground, styleNameError } from '../../src/protocol/messages.ts';

// Whether a control can show a value as more than typed text
function fits(control: Control, value: string): boolean {
  if ('words' in control && control.words?.includes(value)) return true;
  switch (control.type) {
    case 'number': return numberOf(control, value) !== null;
    case 'color': return new RegExp(`^#[0-9a-f]{6}${control.alpha ? '([0-9a-f]{2})?' : ''}$`, 'i').test(value) || (!!control.gradient && /^(-?\d+deg )?#[0-9a-f]{6}( #[0-9a-f]{6}){1,3}$/i.test(value));
    case 'choice': return control.values.includes(value);
    case 'several': return value === 'none' || value.split(/[ ,]+/).every(each => control.values.includes(each));
    case 'text': return true;
  }
}

const accepted = (look: Look) => parseCommand(JSON.stringify({ type: 'display', ...look }));
// A value the control gives, to see that a page takes it
function sample({ control }: Property): string[] {
  switch (control.type) {
    case 'number': return [`${control.min}${control.unit}`, `${control.max}${control.unit}`, ...control.words ?? []];
    case 'color': return ['#123456', ...control.alpha ? ['#12345678'] : [], ...control.gradient ? ['135deg #123456 #abcdef'] : [], ...control.words];
    case 'choice': return [...control.values];
    case 'several': return ['none', control.values.slice(0, 2).join(',')];
    case 'text': return [control.example, ...control.words ?? []];
  }
}

describe('the properties of a look', () => {
  const defaults = stylesheetDefaults();
  // The page's own (--bg, --panel), which no look sets
  const settable = Object.keys(defaults).filter(name => styleNameError(name) === null);

  it('are every setting and every stylesheet variable a look can have, each once', () => {
    const names = PROPERTIES.map(({ name }) => name);
    expect(new Set(names).size).to.equal(names.length);
    expect([...names].sort()).to.deep.equal([...Object.keys(SETTING_KINDS), ...settable].sort());
    for (const { name, kind } of PROPERTIES) expect(kind, name).to.equal(name.startsWith('--') ? kindOfVariable(name) : SETTING_KINDS[name as keyof typeof SETTING_KINDS]);
  });

  it('each have a label of their own and a line of help', () => {
    expect(new Set(PROPERTIES.map(({ label }) => label)).size).to.equal(PROPERTIES.length);
    for (const { name, label, help } of PROPERTIES) {
      expect(label.length, name).to.be.within(3, 32);
      expect(help.length, name).to.be.within(10, 110);
      expect(help, name).to.not.match(/\.$/);
    }
  });

  it('have a control that gives what a page accepts, and shows the stylesheet\'s default', () => {
    for (const property of PROPERTIES) {
      for (const value of sample(property)) {
        expect(accepted(withValue({}, property.name, value)), `${property.name} ${value}`).to.have.property('command');
        if (property.name === 'background') expect(parseBackground(value), value).to.not.equal(null);
        if (property.name === 'lyricsBackground') expect(parseLyricsBackground(value), value).to.not.equal(null);
      }
      const { control } = property, fallback = defaults[property.name];
      if (control.type === 'number') expect(control.min < control.max && control.step > 0, property.name).to.equal(true);
      // --lyrics-current-weight is another variable until it is set
      if (fallback !== undefined && !fallback.startsWith('var(')) expect(fits(control, fallback), `${property.name}: ${fallback}`).to.equal(true);
    }
  });

  it('can show every value the presets and styles have', () => {
    const looks: Array<readonly [string, Look]> = [...PRESETS.map(preset => [preset.name, preset.change] as const), ...Object.values(STYLES).flat().map(style => [style.name, style.look] as const)];
    for (const [name, look] of looks) {
      for (const property of PROPERTIES) {
        const value = valueIn(look, property.name);
        if (value === undefined) continue;
        expect(fits(property.control, value), `${name}: ${property.name} ${value}`).to.equal(true);
        const { control } = property, amount = control.type === 'number' ? numberOf(control, value) : null;
        if (control.type === 'number' && amount !== null) expect(amount, `${name}: ${property.name}`).to.be.within(control.min, control.max);
      }
    }
  });

  it('are set and taken back in a look without touching the rest of it', () => {
    const look: Look = { align: 'center', style: { '--lyrics-scale': '1.2' } };
    const more = withValue(withValue(look, 'words', 'pop'), '--lyrics-halo', '0.5');
    expect(more).to.deep.equal({ align: 'center', words: 'pop', style: { '--lyrics-scale': '1.2', '--lyrics-halo': '0.5' } });
    expect(withValue(withValue(more, 'words', undefined), '--lyrics-halo', undefined)).to.deep.equal(look);
    expect(withValue({ style: { '--lyrics-scale': '1.2' } }, '--lyrics-scale', undefined)).to.deep.equal({});
    expect(look).to.deep.equal({ align: 'center', style: { '--lyrics-scale': '1.2' } });
  });

  it('read a slider\'s number in its own unit', () => {
    const fade = propertyNamed('--song-fade')!.control as Extract<Control, { type: 'number' }>;
    expect(['800ms', '1.5s', '0', 'auto', '3em'].map(value => numberOf(fade, value))).to.deep.equal([800, 1500, 0, null, null]);
  });
});
