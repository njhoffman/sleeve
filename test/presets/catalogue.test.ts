import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { findPreset, lookOf, presetNamed, presetOptions, PRESETS, shellWord, stylesheetDefaults } from '../../src/presets/catalogue.ts';
import { kindOfVariable, over, partOf, SETTING_KINDS, STYLE_KINDS, type Look } from '../../src/presets/kinds.ts';
import { STYLES } from '../../src/presets/styles.ts';
import { NOW_PRESETS, parseCommand, styleNameError, styleValueError, WORD_EASES, WORD_EFFECTS, WORD_STYLES } from '../../src/protocol/messages.ts';
import { parseShellArgs } from '../../src/shell/layout.ts';

describe('the kinds of style', () => {
  const defaults = stylesheetDefaults();

  it('have one for every setting and variable a page takes', () => {
    for (const name of Object.keys(defaults).filter(name => styleNameError(name) === null)) expect(kindOfVariable(name), name).to.be.oneOf([...STYLE_KINDS]);
    expect(kindOfVariable('--lyrics-art-size')).to.equal('background');
    expect(kindOfVariable('--lyrics-word-color')).to.equal('colors');
    expect(kindOfVariable('--lyrics-word-scale')).to.equal('words');
    expect(kindOfVariable('--now-cover-opacity')).to.equal('colors');
    expect(kindOfVariable('--now-cover-radius')).to.equal('layout');
    expect(kindOfVariable('--unknown')).to.equal(null);
    // Every setting of a display change has one, which the type of SETTING_KINDS sees to
    expect(Object.values(SETTING_KINDS).every(kind => STYLE_KINDS.includes(kind))).to.equal(true);
  });

  it('split a look in parts that put together give it back', () => {
    for (const { name, change } of PRESETS) {
      expect(STYLE_KINDS.reduce<Look>((look, kind) => over(look, partOf(change, kind)), {}), name).to.deep.equal(change);
      for (const kind of STYLE_KINDS) expect(partOf(partOf(change, kind, true), kind), `${name} ${kind}`).to.deep.equal({});
    }
  });
});

describe('the styles', () => {
  const defaults = stylesheetDefaults();

  for (const kind of STYLE_KINDS) {
    it(`of ${kind} set what is of their kind only, in values a page takes, and all differ`, () => {
      const styles = STYLES[kind];
      expect(styles[0].look, 'the first is the default').to.deep.equal({});
      expect(new Set(styles.map(style => style.name)).size).to.equal(styles.length);
      expect(new Set(styles.map(style => JSON.stringify(style.look))).size).to.equal(styles.length);
      for (const { name, look } of styles) {
        expect(name).to.match(/^[a-z][a-z0-9-]*$/);
        expect(partOf(look, kind), name).to.deep.equal(look);
        const settings = Object.keys(look).filter(key => key !== 'style').length + Object.keys(look.style ?? {}).length;
        expect(presetOptions({ change: look }, defaults), name).to.have.length(settings);
        expect(parseCommand(JSON.stringify({ type: 'display', reset: true, ...look })), name).to.have.property('command');
      }
    });
  }

  it('go on every preset, each taking the place of all it has of that kind and nothing else', function () {
    // Thousands of looks
    this.timeout(20_000);
    for (const preset of PRESETS) {
      for (const kind of STYLE_KINDS) {
        for (const style of STYLES[kind]) {
          const look = lookOf(preset, { [kind]: style.name });
          expect(partOf(look, kind), `${preset.name} ${kind} ${style.name}`).to.deep.equal(style.look);
          expect(partOf(look, kind, true), `${preset.name} ${kind} ${style.name}`).to.deep.equal(partOf(preset.change, kind, true));
        }
      }
    }
    expect(() => lookOf(PRESETS[0], { colors: 'nope' })).to.throw('No colors style nope (auto, ');
  });
});

describe('the presets\' names', () => {
  const before = JSON.parse(readFileSync(new URL('../fixtures/presets/looks-0.112.1.json', import.meta.url), 'utf8')) as Record<string, Look>;

  it('from before styles all give the look they gave', () => {
    for (const [name, look] of Object.entries(before)) expect(presetNamed(name)?.change, name).to.deep.equal(look);
  });

  it('say what a variant is of: a preset of its own, with other styles and nothing else', () => {
    for (const variant of PRESETS.filter(preset => preset.of !== null)) {
      const base = presetNamed(variant.of!)!;
      expect(base.of, variant.name).to.equal(null);
      expect(lookOf(base, variant.styles), variant.name).to.deep.equal(variant.change);
    }
  });
});

describe('the presets', () => {
  const defaults = stylesheetDefaults();

  it('have names of their own, and each one is a display change sleeved takes', () => {
    expect(new Set(PRESETS.map(preset => preset.name)).size).to.equal(PRESETS.length);
    for (const preset of PRESETS) {
      expect(preset.name, preset.name).to.match(/^[a-z][a-z0-9-]*$/);
      expect(preset.description, preset.name).to.match(/^[A-Z].*[^.]$/);
      const parsed = parseCommand(JSON.stringify({ type: 'display', reset: true, ...preset.change }));
      expect(parsed, preset.name).to.have.property('command');
      for (const [name, value] of Object.entries(preset.change.style ?? {})) {
        expect(styleNameError(name), `${preset.name} ${name}`).to.equal(null);
        expect(styleValueError(name, value), `${preset.name} ${name}`).to.equal(null);
      }
    }
  });

  it('set only what differs from a window\'s defaults, and only variables the stylesheet has', () => {
    for (const preset of PRESETS) {
      const settings = Object.keys(preset.change).filter(key => key !== 'style').length + Object.keys(preset.change.style ?? {}).length;
      expect(presetOptions(preset, defaults), preset.name).to.have.length(settings);
      // A --lyrics-art-*, --lyrics-flow-* or --lyrics-swirl-* name stands for the window's of the same name
      for (const name of Object.keys(preset.change.style ?? {})) expect(defaults, `${preset.name} ${name}`).to.have.property(name.replace(/^--lyrics-(?=(?:art|flow|swirl)-)/, '--'));
    }
  });

  it('start from the defaults, and go through every panel, word style, ease and effect', () => {
    expect(PRESETS[0].change).to.deep.equal({});
    const used = (key: Exclude<keyof Look, 'style'>) => new Set(PRESETS.flatMap(preset => String(preset.change[key] ?? '').split(/[ ,]+/)).filter(Boolean));
    for (const preset of NOW_PRESETS.filter(name => name !== 'minimal')) expect(used('preset'), preset).to.include(preset);
    for (const style of WORD_STYLES.filter(name => name !== 'fill')) expect(used('words'), style).to.include(style);
    for (const ease of WORD_EASES.filter(name => name !== 'linear')) expect(used('wordEase'), ease).to.include(ease);
    for (const effect of WORD_EFFECTS) expect(used('wordEffects'), effect).to.include(effect);
    const animations = new Set(PRESETS.map(preset => preset.change.style?.['--art-animation']).filter(Boolean));
    for (const animation of ['sleeve-art-swirl', 'sleeve-art-flow', 'sleeve-art-drift']) expect(animations, animation).to.include(animation);
  });

  it('have the looks of backdrop\'s covers: the sharp ones, the Sunamu ones and the tints', () => {
    const named = (name: string) => PRESETS.find(preset => preset.name === name)?.change.style ?? {};
    for (const name of ['sharp-turning', 'sharp-tinted', 'sharp-bright', 'sharp-bright-tinted', 'sharp-duotone', 'sunamu', 'sunamu-tinted', 'sunamu-offset', 'sunamu-vivid', 'soft', 'soft-tinted']) {
      expect(named(name)['--art-animation'], name).to.equal('sleeve-art-swirl-css');
      expect(named(name)['--swirl-blur'] === '0px', name).to.equal(name.startsWith('sharp'));
    }
    expect(named('sharp')).to.include({ '--art-blur': '0', '--art-opacity': '1' });
    expect(named('swirl-lively')['--art-animation']).to.equal('sleeve-art-swirl');
  });

  it('read the stylesheet\'s own values, comments left out', () => {
    expect(stylesheetDefaults(':root { /* --a: no; */ --lyrics-scale: 1; --x:\n  2px 3px ; }\nhtml { --lyrics-scale: 9; }')).to.deep.equal({ '--lyrics-scale': '1', '--x': '2px 3px' });
    expect(defaults['--lyrics-scale']).to.equal('1');
    expect(defaults['--art-animation']).to.equal('none');
  });

  it('give their settings as the sleeve shell options that make them, which the shell reads back', () => {
    const preset: { change: Look } = { change: { preset: 'card', words: 'fill', wordEffects: 'rise trail', style: { '--lyrics-sung-color': '#89f7fe #66a6ff', '--lyrics-scale': '1' } } };
    const options = presetOptions(preset, defaults);
    expect(options).to.deep.equal(['--now card', '--lyrics-word-effects rise,trail', '--style \'--lyrics-sung-color=#89f7fe #66a6ff\'']);
    expect(presetOptions(PRESETS[0], defaults)).to.deep.equal([]);
    for (const each of PRESETS) {
      const words = presetOptions(each, defaults).flatMap(option => {
        const [flag, ...rest] = option.split(' ');
        const value = rest.join(' ');
        return [flag, value.startsWith('\'') ? value.slice(1, -1) : value];
      });
      expect(() => parseShellArgs(['--window', ...words]), each.name).not.to.throw();
    }
  });

  it('quote a value with spaces or quotes for a shell', () => {
    expect(shellWord('--a=1px')).to.equal('--a=1px');
    expect(shellWord('a b')).to.equal('\'a b\'');
    expect(shellWord('it\'s')).to.equal('\'it\'\\\'\'s\'');
  });

  it('are found by name or by number from 1', () => {
    expect(findPreset('pop')).to.equal(PRESETS.findIndex(preset => preset.name === 'pop'));
    expect(findPreset('1')).to.equal(0);
    expect(findPreset(String(PRESETS.length))).to.equal(PRESETS.length - 1);
    for (const text of ['0', String(PRESETS.length + 1), '1.5', 'nope']) expect(findPreset(text), text).to.equal(null);
  });
});
