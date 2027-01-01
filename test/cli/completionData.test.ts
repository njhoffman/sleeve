// The completion data (help-format v1's addendum): every item the completions offer has a summary and a page of its
// own, the kinds of value match the code, subcommands, switches and values come in groups of their own, and every
// example is a whole sleeve command the program takes.
import { expect } from 'chai';
import { spawnSync } from 'node:child_process';
import { completionRows, describeProgram, helpPage, manPage, SHELL_KINDS, topicNames, valueUses, zshCompletion, type CommandDoc, type OptionDoc } from '../../src/cli/docs.ts';
import type { HelpPage, Row } from '../../src/cli/helpFormat.ts';
import { CTL_ACTION_PAGES, MUSIXMATCH_METHOD_PAGES } from '../../src/cli/helpSpec.ts';
import { VALUE_KINDS, VALUE_USES, kindNamed } from '../../src/cli/helpValues.ts';
import { buildProgram } from '../../src/cli/program.ts';
import { FORMATS } from '../../src/cli/output.ts';
import { DEFAULT_PROVIDERS } from '../../src/core/fetchLyrics.ts';
import { PRESETS } from '../../src/presets/catalogue.ts';
import { LYRICS_ALIGNS, LYRICS_DIRECTIONS, NOW_POSITIONS, NOW_PRESETS, WORD_EASES, WORD_EFFECTS, WORD_STYLES } from '../../src/protocol/messages.ts';
import { SHELL_HELP } from '../../src/shell/layout.ts';

const program = () => buildProgram({ out: () => {}, err: () => {} }, () => {});
const every = (list: CommandDoc[]): CommandDoc[] => list.flatMap(command => [command, ...every(command.commands)]);
const { commands: top } = describeProgram(program());
const commands = every(top);
const commandNames = top.map(command => command.path[0]);
const values = (kind: string) => kindNamed(kind)!.values.map(([value]) => value);
const ACTIONS: Record<string, string[]> = { ctl: Object.keys(CTL_ACTION_PAGES), musixmatch: Object.keys(MUSIXMATCH_METHOD_PAGES) };
const has = (shell: string) => spawnSync(shell, ['-c', 'true']).status === 0;

// A value's page: sleeve help VALUE, or sleeve help KIND VALUE for a value that is a command's name
const valueWords = (kind: string, value: string) => commandNames.includes(value) ? [kind, value] : [value];
const topic = (words: string[]) => helpPage(program(), words, { strict: true });

function checkSummary(text: string, what: string) {
  expect(text, what).to.be.a('string').and.not.equal('');
  expect(text.length, `${what}: ${text}`).to.be.at.most(70);
  expect(text, what).to.not.match(/\.$/);
}

describe('completion data', () => {
  describe('the kinds of value', () => {
    it('have exactly the values the code takes, in its order', () => {
      expect(values('format')).to.deep.equal(FORMATS);
      expect(values('provider')).to.deep.equal(DEFAULT_PROVIDERS.map(provider => provider.name));
      expect(values('preset')).to.deep.equal(NOW_PRESETS);
      expect(values('place')).to.deep.equal(NOW_POSITIONS);
      expect(values('align')).to.deep.equal(LYRICS_ALIGNS);
      expect(values('direction')).to.deep.equal(LYRICS_DIRECTIONS);
      expect(values('word-style')).to.deep.equal(WORD_STYLES);
      expect(values('word-ease')).to.deep.equal(WORD_EASES);
      expect(values('word-effect')).to.deep.equal(['none', ...WORD_EFFECTS]);
      expect(values('look')).to.deep.equal(PRESETS.map(preset => preset.name));
      // The shell's options take what their kinds have
      for (const [name, help] of Object.entries(SHELL_HELP)) {
        if (help.choices) expect(completionRows(SHELL_KINDS[name]).map(([value]) => value), `--${name}`).to.deep.equal([...help.choices]);
        else expect(SHELL_KINDS[name], `--${name}`).to.equal(undefined);
      }
    });

    it('give every kind and value a summary of at most 70 characters, no final period', () => {
      for (const kind of VALUE_KINDS) {
        checkSummary(kind.summary, kind.name);
        expect(kind.values.map(([value]) => value), kind.name).to.include(kind.sample);
        for (const [value, text] of kind.values) checkSummary(text, `${kind.name} ${value}`);
      }
    });

    it('are named apart from the commands, the values and each other', () => {
      const names = VALUE_KINDS.map(kind => kind.name);
      expect(new Set(names).size).to.equal(names.length);
      const all = VALUE_KINDS.flatMap(kind => kind.values.map(([value]) => value));
      for (const name of names) {
        expect(commandNames, name).to.not.include(name);
        expect(all, name).to.not.include(name);
      }
      expect(topicNames()).to.include.members([...names, 'card', 'bounce']);
    });

    it('say where each is used, and nothing besides', () => {
      const keys = valueUses(top).map(use => use.key);
      expect([...new Set(keys)].sort()).to.deep.equal(Object.keys(VALUE_USES).sort());
      for (const [key, use] of Object.entries(VALUE_USES)) {
        expect(use.usage, key).to.match(/^sleeve .*VALUE/);
        expect(use.example, key).to.match(/^sleeve .*VALUE/);
        expect(use.text, key).to.match(/^[A-Z]/);
      }
      // Every kind is used somewhere
      expect([...new Set(valueUses(top).map(use => use.kind.name))].sort()).to.deep.equal(VALUE_KINDS.map(kind => kind.name).sort());
    });
  });

  describe('pages', () => {
    for (const kind of VALUE_KINDS) {
      it(`sleeve help ${kind.name}, and a page for each of its values`, () => {
        const page = topic([kind.name]);
        expect(page.title).to.equal(`sleeve ${kind.name}`);
        expect(page.summary).to.equal(kind.summary);
        expect(page.arguments).to.deep.equal(kind.values);
        for (const [value, text] of kind.values) {
          const words = valueWords(kind.name, value);
          const shown = topic(words);
          expect(shown.title, value).to.equal(`sleeve ${words.join(' ')}`);
          // Its summary as the list shows it, when no other kind has the value
          if (words.length === 2 || VALUE_KINDS.filter(each => each.values.some(([name]) => name === value)).length === 1) expect(shown.summary, value).to.equal(text);
          expect(shown.usage.length, value).to.be.at.least(1);
          expect(shown.description?.join(' '), value).to.include(`sleeve help ${kind.name}`);
          expect(shown.examples?.length, value).to.be.within(1, 5);
          // and the kind's own page of it
          expect(topic([kind.name, value]).summary, `${kind.name} ${value}`).to.equal(text);
        }
      });
    }

    it('one for each action, whose line 1 is the completion\'s description', () => {
      for (const [command, actions] of Object.entries(ACTIONS)) {
        for (const action of actions) {
          const page = helpPage(program(), [command, action]);
          expect(page.title).to.equal(`sleeve ${command} ${action}`);
          checkSummary(page.summary, page.title);
        }
      }
    });
  });

  describe('the zsh completion', () => {
    const script = zshCompletion(program());
    // Every list of described items: name:description
    const arrays = [...script.matchAll(/local -a (\w+)=\(([^)]*)\)/g)].map(match => ({ name: match[1], items: [...match[2].matchAll(/'((?:[^'\\]|\\.|'\\'')*)'/g)].map(item => item[1].replace(/'\\''/g, '\'')) }));

    it('describes every item it offers', () => {
      expect(arrays.length).to.be.above(20);
      for (const { name, items } of arrays) {
        for (const item of items) expect(item, `${name}: ${item}`).to.match(/^[^:-][^:]*:\S/);
      }
      // _values's items: name[description]
      for (const match of script.matchAll(/_values -s , '[^']+' (.*)/g)) {
        for (const item of match[1].split(/' '/)) expect(item, item).to.match(/^'?[a-z][\w-]*\[(?:[^\]\\]|\\.)+\]'?$/);
      }
    });

    it('describes each command, action and value as its page\'s line 1 says', () => {
      // By the kind of list: commands (and subcommands), actions, topics
      const described = (name: string) => new Map(arrays.filter(array => array.name === name).flatMap(({ items }) => items.map(item => [item.slice(0, item.indexOf(':')), item.slice(item.indexOf(':') + 1).replace(/\\:/g, ':')] as const)));
      // A command and another's subcommand can share a name (sleeve styles, sleeve presets styles)
      const listed = { commands: described('commands'), subs: described('subs') };
      for (const command of commands) expect(listed[command.path.length > 1 ? 'subs' : 'commands'].get(command.path.at(-1)!), command.path.join(' ')).to.equal(command.summary);
      for (const [command, actions] of Object.entries(ACTIONS)) {
        const fn = script.slice(script.indexOf(`_sleeve_actions_${command}() {`));
        for (const action of actions) expect(fn.slice(0, fn.indexOf('\n}')), action).to.include(`'${action}:${helpPage(program(), [command, action]).summary.replace(/'/g, '\'\\\'\'')}'`);
      }
      for (const kind of VALUE_KINDS) {
        expect(described('topics').get(kind.name), kind.name).to.equal(kind.summary);
        const fn = script.slice(script.indexOf(`_sleeve_kind_${kind.name.replace(/-/g, '_')}() {`));
        expect(fn.slice(0, fn.indexOf('\n}')), kind.name).to.include(`_describe -V -t ${kind.name} `);
        for (const [value, text] of kind.values) expect(fn.slice(0, fn.indexOf('\n}')), `${kind.name} ${value}`).to.include(`'${value}:${text.replace(/'/g, '\'\\\'\'')}'`);
      }
    });

    it('offers subcommands, actions, topics and values under tags of their own, switches only through _arguments', () => {
      const describes = [...script.matchAll(/_describe (?:-V )?-t (\S+) /g)].map(match => match[1]);
      expect([...new Set(describes)].sort()).to.deep.equal(['actions', 'commands', 'own-presets', 'own-styles', 'topics', ...VALUE_KINDS.map(kind => kind.name)].sort());
      // No switch in a described list
      for (const { items } of arrays) for (const item of items) expect(item).to.not.match(/^-/);
    });

    it('offers in zsh what it describes', function () {
      if (!has('zsh')) this.skip();
      // The kind's function, called with a stub _describe, prints what it offers
      const run = (fn: string, ...args: string[]) => spawnSync('zsh', ['-f', '-c', `${script.replace(/^if \[\[.*$/m, '')}\n_describe() { local -a a=(\${(P)\${@[-1]}}); print -l -- \${a%%:*} }\n${fn} ${args.join(' ')}`], { encoding: 'utf8', env: { PATH: process.env.PATH, HISTFILE: '' } }).stdout.split('\n').filter(Boolean);
      expect(run('_sleeve_kind_preset')).to.deep.equal([...NOW_PRESETS]);
      expect(run('_sleeve_kind_provider', 'lrclib', 'netease')).to.deep.equal(['lrclib', 'netease']);
      expect(run('_sleeve_actions_ctl')).to.deep.equal(Object.keys(CTL_ACTION_PAGES));
    });
  });

  it('the manpage lists every kind and value', () => {
    const page = manPage(program());
    const roff = (text: string) => text.replace(/-/g, '\\-');
    expect(page).to.include('.SH VALUES');
    for (const kind of VALUE_KINDS) {
      expect(page).to.include(`.SS "${roff(kind.name)}"`);
      for (const [value] of kind.values) expect(page, value).to.include(`.B ${roff(value)}\n`);
    }
  });

  describe('every example', () => {
    // Every page there is: sleeve's, sleeve help's, each command's, action's, kind's and value's
    const pages: HelpPage[] = [
      helpPage(program(), []), helpPage(program(), ['help']),
      ...commands.map(command => helpPage(program(), command.path)),
      ...Object.entries(ACTIONS).flatMap(([command, actions]) => actions.map(action => helpPage(program(), [command, action]))),
      ...VALUE_KINDS.flatMap(kind => [topic([kind.name]), ...kind.values.map(([value]) => topic(valueWords(kind.name, value)))])
    ];
    const examples = [...new Map(pages.flatMap(page => (page.examples ?? []).map(row => [row[0], [row, page.title]] as const))).values()] as [Row, string][];

    // Shell words, quotes kept out, up to a pipe or a redirection; a $(...) in double quotes stays in its word
    function words(line: string): string[] {
      const out: string[] = [];
      let word = '';
      let quote = '';
      let depth = 0;
      let started = false;
      for (let at = 0; at < line.length; at++) {
        const char = line[at];
        if (quote === '\'' && depth === 0) {
          if (char === '\'') quote = ''; else word += char;
        } else if (depth > 0) {
          word += char;
          if (char === '(') depth++;
          if (char === ')') depth--;
        } else if (quote === '"') {
          if (char === '"') quote = '';
          else if (char === '$' && line[at + 1] === '(') { word += '$('; depth = 1; at++; } else word += char;
        } else if (char === '\'' || char === '"') {
          quote = char; started = true;
        } else if (char === ' ') {
          if (started || word) out.push(word);
          word = ''; started = false;
        } else if ((char === '|' || char === '>') && !word) {
          return out;
        } else {
          word += char; started = true;
        }
      }
      expect(quote, `${line}: an open quote`).to.equal('');
      if (started || word) out.push(word);
      return out;
    }

    function checkValue(option: OptionDoc, value: string, line: string) {
      const offered = completionRows(option.completion).map(([name]) => name);
      if (!offered.length) return;
      const pieces = option.completion && typeof option.completion === 'object' && 'commas' in option.completion && option.completion.commas ? value.split(',') : [value];
      for (const piece of pieces) expect(offered, `${line}: ${option.long} ${piece}`).to.include(piece);
    }

    it('is valid shell, as bash reads it', function () {
      if (!has('bash')) this.skip();
      const result = spawnSync('bash', ['-n'], { input: examples.map(([[line]]) => line).join('\n'), encoding: 'utf8' });
      expect(result.stderr).to.equal('');
      expect(result.status).to.equal(0);
    });

    it('is a whole sleeve command: its command, action, switches and values ones the program takes', () => {
      expect(examples.length).to.be.above(100);
      for (const [[line, text], title] of examples) {
        expect(text, line).to.match(/^\S/);
        const argv = words(line);
        expect(argv[0], `${title}: ${line}`).to.equal('sleeve');
        let list = top;
        let command: CommandDoc | undefined;
        let at = 1;
        for (; at < argv.length; at++) {
          const next = list.find(each => each.path.at(-1) === argv[at]);
          if (!next) break;
          command = next;
          list = next.commands;
        }
        if (argv[1] === 'help') {
          // a help page there is
          expect(() => helpPage(program(), argv.slice(2), { strict: true }), line).to.not.throw();
          continue;
        }
        if (!command) {
          // sleeve's own switches
          expect(argv.slice(at).every(arg => ['--help', '-h', '--version', '-V'].includes(arg)), line).to.equal(true);
          continue;
        }
        if (command.path[0] === 'help') continue;
        const positional: string[] = [];
        for (; at < argv.length; at++) {
          const arg = argv[at];
          if (!arg.startsWith('-') || /^-\d/.test(arg)) {
            positional.push(arg);
            continue;
          }
          const [flag, inline] = arg.split(/=(.*)/s);
          if (flag === '--help' || flag === '-h') continue;
          const option = command.options.find(each => each.long === flag || each.short === flag);
          expect(option, `${line}: ${flag} is not a switch of sleeve ${command.path.join(' ')}`).to.not.equal(undefined);
          if (!option!.value) continue;
          const value = inline ?? (option!.optional ? undefined : argv[++at]);
          if (value === undefined) continue;
          expect(value, `${line}: ${flag} needs a value`).to.not.equal(undefined);
          checkValue(option!, value, line);
        }
        const name = command.path.join(' ');
        // The first argument of a command with actions is one; an argument with a kind takes one of its values
        if (ACTIONS[name]) expect(ACTIONS[name], line).to.include(positional[0]);
        if (name === 'completion') expect(values('completion-shell'), line).to.include(positional[0]);
        if (name === 'ctl' && positional[0] === 'mark') expect(values('mark'), line).to.include(positional[1]);
        if (name === 'ctl' && positional[0] === 'offset' && !/^[-+]?\d/.test(positional[1] ?? '')) expect(values('offset-reset'), line).to.include(positional[1]);
      }
    });
  });
});
