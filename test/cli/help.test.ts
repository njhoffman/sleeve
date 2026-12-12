import { expect } from 'chai';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { bashCompletion, completionWords, describeProgram, helpPage, README_BEGIN, README_END, readmeUsage, switchLabel, zshCompletion, type CommandDoc } from '../../src/cli/docs.ts';
import { cachedHelp, helpColor, helpRequest, helpWidth, storeHelp } from '../../src/cli/helpCache.ts';
import { renderHelp } from '../../src/cli/helpFormat.ts';
import { COMMAND_HELP } from '../../src/cli/helpSpec.ts';
import { buildProgram, main } from '../../src/cli/program.ts';
import { PLAIN, type StreamStyle } from '../../src/cli/style.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const program = () => buildProgram({ out: () => {}, err: () => {} }, () => {});
const every = (list: CommandDoc[]): CommandDoc[] => list.flatMap(command => [command, ...every(command.commands)]);
const commands = every(describeProgram(program()).commands);
// Every page of help: sleeve's own, sleeve help's, and each command's
const PAGES: string[][] = [[], ['help'], ...commands.map(command => command.path)];
const SECTIONS = ['Usage', 'Description', 'Commands', 'Arguments', 'Switches', 'Environment', 'Files', 'Examples', 'See also'];
const plain = (words: string[], width = 80) => renderHelp(helpPage(program(), words), { width, color: false });

// The lines of a section's body
function section(text: string, name: string): string[] {
  const lines = text.split('\n');
  const start = lines.indexOf(`${name}:`);
  if (start < 0) return [];
  const end = lines.findIndex((line, index) => index > start && line === '');
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

// A switch's entry in Switches, as fzf-tab's preview cuts it out: its row and the lines under it, joined
function switchEntry(text: string, flag: string): string {
  const out: string[] = [];
  let on = false;
  for (const line of section(text, 'Switches')) {
    if (/^ {2}\S/.test(line)) {
      const forms = line.slice(2).split(/ {2,}/)[0].split(', ').map(form => form.replace(/[= ].*/, ''));
      on = forms.includes(flag);
    }
    if (on) out.push(line.trim());
  }
  return out.join(' ').replace(/ {2,}/g, ' ');
}

describe('help (help-format v1)', () => {
  for (const words of PAGES) {
    const name = ['sleeve', ...words].join(' ');
    describe(name, () => {
      const text = plain(words);
      const lines = text.split('\n');

      it('starts with NAME - summary, no final period, at most 70 characters', () => {
        const match = /^(sleeve(?: [a-z-]+)*) - (.+)$/.exec(lines[0]);
        expect(match, lines[0]).to.not.equal(null);
        expect(match![1]).to.equal(name);
        expect(match![2].length).to.be.at.most(70);
        expect(match![2]).to.not.match(/\.$/);
      });

      it('has its sections in order, headings at column 0, bodies at 2, one blank line between', () => {
        const headings = lines.filter(line => /^\S.*:$/.test(line)).map(line => line.slice(0, -1));
        expect(headings[0]).to.equal('Usage');
        expect(headings.every(heading => SECTIONS.includes(heading)), headings.join()).to.equal(true);
        expect(headings.map(heading => SECTIONS.indexOf(heading))).to.deep.equal([...headings.map(heading => SECTIONS.indexOf(heading))].sort((a, b) => a - b));
        if (!words.length) expect(headings).to.deep.equal(['Usage', 'Commands', 'Switches', 'Examples']);
        lines.forEach((line, index) => {
          if (index === 0 || line === '' || headings.includes(line.slice(0, -1)) || line.startsWith('Run sleeve')) return;
          expect(line, line).to.match(/^ {2}\S| {3,}\S/);
        });
        // Each heading after a blank line, and no blank line twice
        lines.forEach((line, index) => {
          if (index && headings.includes(line.slice(0, -1)) && line.endsWith(':')) expect(lines[index - 1]).to.equal('');
          if (line === '') expect(lines[index + 1]).to.not.equal('');
        });
        for (const line of section(text, 'Usage')) expect(line).to.match(new RegExp(`^ {2}${name}( |$)`));
      });

      // Line 1, a usage form and an example's command stay whole, to be read and copied as they are
      it('fits the width, but for line 1, its usage and the commands of its examples', () => {
        for (const width of [60, 80, 100]) {
          const shown = plain(words, width);
          const whole = new Set([shown.split('\n')[0], ...section(shown, 'Usage'), ...section(shown, 'Examples').filter(line => /^ {2}\S/.test(line))]);
          for (const line of shown.split('\n')) if (!whole.has(line) && /\S \S/.test(line.trim())) expect(line.length, line).to.be.at.most(width);
        }
      });

      it('has 2 to 5 examples, each a command of its own with a line under it', () => {
        const rows = section(text, 'Examples');
        const commandsShown = rows.filter(line => /^ {2}\S/.test(line));
        expect(commandsShown.length).to.be.within(2, 5);
        for (const line of commandsShown) expect(line).to.match(new RegExp(`^ {2}${name}( |$)`));
        for (const line of rows.filter(row => !/^ {2}\S/.test(row))) expect(line).to.match(/^ {6}\S/);
      });

      it('colors only, the layout unchanged', () => {
        const colored = renderHelp(helpPage(program(), words), { width: 80, color: true });
        expect(colored).to.include('\u001b[');
        expect(stripVTControlCharacters(colored)).to.equal(text);
      });
    });
  }

  describe('switches', () => {
    for (const command of commands) {
      const name = `sleeve ${command.path.join(' ')}`;
      it(`${name}: every switch it takes, and nothing else, then the global switches`, () => {
        const text = plain(command.path);
        const rows = section(text, 'Switches');
        expect(rows.at(-1)).to.equal('  Global switches: sleeve --help');
        const labels = rows.filter(line => /^ {2}-/.test(line)).map(line => line.slice(2).split(/ {2,}/)[0]);
        expect(labels).to.deep.equal(command.options.map(switchLabel));
        for (const option of command.options) {
          expect(switchEntry(text, option.long), option.long).to.not.equal('');
          if (option.short) expect(switchEntry(text, option.short)).to.equal(switchEntry(text, option.long));
        }
      });
    }

    it('show a value as =VALUE, the short form first', () => {
      const text = plain(['lyrics']);
      expect(section(text, 'Switches')).to.include.members(['  -f, --format=FORMAT    output format (lrc, plain; default: lrc)', '  --album=ALBUM          the album, to narrow the match']);
      expect(switchEntry(plain(['cache', 'history']), '--changes')).to.match(/^--changes=\[RUN\] /);
      expect(switchEntry(plain(['daemon']), '--allow-origin')).to.match(/^--allow-origin=ORIGIN \.\.\. /);
    });
  });

  describe('the values of each switch, command by command', () => {
    let dir: string;
    before(() => {
      dir = mkdtempSync(path.join(os.tmpdir(), 'sleeve-help-'));
      writeFileSync(path.join(dir, 'sleeve.bash'), bashCompletion(program()));
    });
    after(() => rmSync(dir, { recursive: true, force: true }));

    // What bash offers for the words typed, the last being the one completed
    const complete = (...words: string[]) => {
      const script = `source ${JSON.stringify(path.join(dir, 'sleeve.bash'))}\nCOMP_WORDS=(${words.map(word => JSON.stringify(word)).join(' ')}); COMP_CWORD=${words.length - 1}; _sleeve; printf '%s\\n' "\${COMPREPLY[@]}"`;
      const result = spawnSync('bash', ['--norc', '--noprofile'], { input: script, encoding: 'utf8', env: { PATH: process.env.PATH, HISTFILE: '' } });
      return result.stdout.split('\n').filter(Boolean);
    };
    const zsh = zshCompletion(program());

    for (const command of commands) {
      const valued = command.options.filter(option => completionWords(option.completion).length);
      if (!valued.length) continue;
      it(`sleeve ${command.path.join(' ')}: the help names exactly what the completions offer`, () => {
        const text = plain(command.path, 100);
        for (const option of valued) {
          const words = completionWords(option.completion);
          const named = /\(([^()]*)\)$/.exec(switchEntry(text, option.long))?.[1].split('; default: ')[0].split(', ');
          expect(named, `${option.long} in the help`).to.deep.equal([...words]);
          expect(complete('sleeve', ...command.path, option.long, ''), `${option.long} in bash`).to.deep.equal([...words]);
          const fn = zsh.slice(zsh.indexOf(`_sleeve_${command.path.join('_')}() {`));
          const spec = fn.slice(0, fn.indexOf('\n}'));
          const list = new RegExp(`['{,]\\*?${option.long}[^']*'?\\[[^\\]]*(?:\\\\\\][^\\]]*)*\\]:[^:]*:(?:\\(([^)]*)\\)|_values -s , \\S+ ([^']*))`).exec(spec);
          expect(list, `${option.long} in zsh`).to.not.equal(null);
          expect((list![1] ?? list![2]).split(' '), `${option.long} in zsh`).to.deep.equal([...words]);
        }
      });
    }
  });

  describe('the spec', () => {
    it('has examples for every command, and for no command that is gone', () => {
      const paths = commands.map(command => command.path.join(' '));
      expect(Object.keys(COMMAND_HELP).sort()).to.deep.equal([...paths].sort());
    });

    it('keeps the README\'s usage as the program makes it (just readme writes it again)', () => {
      const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
      const start = readme.indexOf(README_BEGIN);
      expect(start).to.be.at.least(0);
      expect(readme.slice(start, readme.indexOf(README_END) + README_END.length)).to.equal(readmeUsage(program()));
    });
  });

  describe('sleeve --help, -h and help', () => {
    const run = async (args: string[], env: NodeJS.ProcessEnv = {}, styles?: StreamStyle) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await main(args, { out: text => out.push(text), err: text => err.push(text), ...(styles ? { styles: { out: styles, err: styles } } : {}) }, { env });
      return { code, out: out.join('\n'), err: err.join('\n') };
    };

    it('print the same help for SUB --help, SUB -h and help SUB, and exit 0', async () => {
      for (const words of PAGES.filter(words => words[0] !== 'help')) {
        const asked = await run([...words, '--help']);
        expect(asked.code).to.equal(0);
        expect(asked.err).to.equal('');
        expect(asked.out).to.equal(plain(words));
        expect((await run([...words, '-h'])).out).to.equal(asked.out);
        expect((await run(['help', ...words])).out).to.equal(asked.out);
      }
      expect((await run(['help', 'help'])).out).to.equal(plain(['help']));
      // With arguments or switches before it, the command's help all the same
      expect((await run(['lyrics', 'song.mp3', '-a', 'x', '--help'])).out).to.equal(plain(['lyrics']));
      expect((await run(['ctl', 'nudge', '-h'])).out).to.equal(plain(['ctl']));
    });

    it('refuse an unknown command on stderr, exiting 2', async () => {
      for (const args of [['help', 'nope'], ['nope', '--help'], ['cache', 'nope', '--help'], ['help', 'lyrics', 'nope']]) {
        const result = await run(args);
        expect(result.code, args.join(' ')).to.equal(2);
        expect(result.out).to.equal('');
        expect(result.err).to.match(/^Error: Unknown command: sleeve .*nope/);
      }
    });

    it('leave --version to commander', async () => {
      expect((await run(['--version'])).out).to.match(/^\d+\.\d+\.\d+$/);
    });

    it('wrap to the preview, COLUMNS, then the terminal, at most 100, else 80', async () => {
      expect(helpWidth({ FZF_PREVIEW_COLUMNS: '50', COLUMNS: '120' }, 90)).to.equal(50);
      expect(helpWidth({ COLUMNS: '70' }, 90)).to.equal(70);
      expect(helpWidth({}, 90)).to.equal(90);
      expect(helpWidth({}, 200)).to.equal(100);
      expect(helpWidth({}, null)).to.equal(80);
      expect((await run(['lyrics', '--help'], { FZF_PREVIEW_COLUMNS: '60' })).out).to.equal(plain(['lyrics'], 60));
    });

    it('color on a terminal or with CLICOLOR_FORCE, never with NO_COLOR', async () => {
      expect(helpColor({}, false)).to.equal(false);
      expect(helpColor({}, true)).to.equal(true);
      expect(helpColor({ CLICOLOR_FORCE: '1' }, false)).to.equal(true);
      expect(helpColor({ CLICOLOR_FORCE: '0' }, false)).to.equal(false);
      expect(helpColor({ NO_COLOR: '1', CLICOLOR_FORCE: '1' }, true)).to.equal(false);
      expect((await run(['tag', '--help'], { CLICOLOR_FORCE: '1' })).out).to.include('\u001b[');
      const terminal: StreamStyle = { ...PLAIN, rich: true, tty: true, depth: 8 };
      expect((await run(['tag', '--help'], { NO_COLOR: '1' }, terminal)).out).to.not.include('\u001b[');
    });

    it('know a help request when they see one', () => {
      expect(helpRequest(['lyrics'])).to.equal(null);
      expect(helpRequest(['--help'])).to.deep.equal({ words: [], simple: true });
      expect(helpRequest(['cache', 'clear', '-h'])).to.deep.equal({ words: ['cache', 'clear'], simple: true });
      expect(helpRequest(['help', 'cache', 'fill'])).to.deep.equal({ words: ['cache', 'fill'], simple: true });
      expect(helpRequest(['lyrics', '-a', 'x', '--help'])).to.deep.equal({ words: ['lyrics'], simple: false });
    });
  });

  describe('the help cache', () => {
    let cache: string;
    beforeEach(() => { cache = mkdtempSync(path.join(os.tmpdir(), 'sleeve-help-cache-')); });
    afterEach(() => rmSync(cache, { recursive: true, force: true }));

    it('keeps help by the words, width and color, and only the current code\'s', () => {
      const context = { env: { XDG_CACHE_HOME: cache }, width: 80, color: false };
      expect(cachedHelp(['lyrics', '--help'], context)).to.equal(null);
      expect(storeHelp(['lyrics', '--help'], 'text\n', context)).to.equal(true);
      expect(cachedHelp(['lyrics', '--help'], context)).to.equal('text\n');
      expect(cachedHelp(['lyrics', '--help'], { ...context, width: 60 })).to.equal(null);
      expect(cachedHelp(['lyrics', '--help'], { ...context, color: true })).to.equal(null);
      // Only plain requests: arguments or switches besides the help switch are not kept
      expect(storeHelp(['lyrics', '-a', 'x', '--help'], 'text\n', context)).to.equal(false);
      expect(storeHelp(['lyrics', 'song.mp3', '--help'], 'text\n', context)).to.equal(false);
      expect(storeHelp(['now', '--help'], 'now\n', context)).to.equal(true);
      expect(readdirSync(path.join(cache, 'sleeve/help'))).to.have.length(1);
    });

    it('drops the entries of other code when it keeps the first of this code\'s', () => {
      const context = { env: { XDG_CACHE_HOME: cache }, width: 80, color: false };
      mkdirSync(path.join(cache, 'sleeve/help/older-code'), { recursive: true });
      expect(storeHelp(['--help'], 'text\n', context)).to.equal(true);
      expect(readdirSync(path.join(cache, 'sleeve/help'))).to.not.include('older-code');
    });

    // fzf-tab's preview runs sleeve SUB --help on every cursor move: a warning above 300 ms, a failure above 2 s
    it('answers every --help from the cache fast', function () {
      this.timeout(120_000);
      const env = { ...process.env, XDG_CACHE_HOME: cache, FZF_PREVIEW_COLUMNS: '80', NO_COLOR: '1' };
      const sleeve = (args: string[]) => {
        const started = performance.now();
        const result = spawnSync(process.execPath, [path.join(ROOT, 'src/cli/index.ts'), ...args], { env, encoding: 'utf8' });
        return { ...result, ms: performance.now() - started };
      };
      // The first run renders it and keeps it
      const first = sleeve(['lyrics', '--help']);
      expect(first.status).to.equal(0);
      expect(first.stdout).to.equal(`${plain(['lyrics'])}\n`);
      const context = { env, width: 80, color: false };
      for (const words of PAGES) storeHelp([...words, '--help'], `${plain(words)}\n`, context);
      const slow: string[] = [];
      for (const words of PAGES) {
        const result = sleeve([...words, '--help']);
        expect(result.status).to.equal(0);
        expect(result.stdout).to.equal(`${plain(words)}\n`);
        if (result.ms > 300) slow.push(`${['sleeve', ...words].join(' ')} --help: ${Math.round(result.ms)} ms`);
        expect(result.ms, `${words.join(' ')} --help`).to.be.below(2000);
      }
      if (slow.length) console.warn(`      help over 300 ms:\n        ${slow.join('\n        ')}`);
    });
  });
});
