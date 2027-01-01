import { expect } from 'chai';
import { spawnSync } from 'node:child_process';
import { deletePreset, savePreset } from '../../src/presets/own.ts';
import { deleteStyle, saveStyle } from '../../src/presets/ownStyles.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bashCompletion, describeProgram, helpPage, manPage, zshCompletion } from '../../src/cli/docs.ts';
import { buildProgram } from '../../src/cli/program.ts';
import { CTL_ACTIONS } from '../../src/cli/ctl.ts';
import { NOW_PRESETS, WORD_EFFECTS } from '../../src/protocol/messages.ts';
import { SHELL_HELP } from '../../src/shell/layout.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const io = { out: () => {}, err: () => {} };
const program = () => buildProgram(io as never, () => {});
const has = (shell: string) => spawnSync(shell, ['-c', 'true']).status === 0;

describe('the manpage and the completions', () => {
  it('keep docs/sleeve.1 as the program makes it (just man writes it again)', () => {
    expect(readFileSync(path.join(ROOT, 'docs/sleeve.1'), 'utf8')).to.equal(manPage(program()));
  });

  it('cover every command and option the help shows, and the shell\'s own options', () => {
    const page = manPage(program());
    const { commands } = describeProgram(program());
    const every = (list: typeof commands): typeof commands => list.flatMap(command => [command, ...every(command.commands)]);
    for (const command of every(commands)) {
      expect(page, command.path.join(' ')).to.include(`.SS "sleeve ${command.path.join(' ').replace(/-/g, '\\-')}`);
      for (const option of command.options) expect(page, `${command.path.join(' ')} ${option.long}`).to.include(option.long.replace(/-/g, '\\-'));
    }
    for (const name of Object.keys(SHELL_HELP)) expect(page).to.include(`\\-\\-${name.replace(/-/g, '\\-')}`);
    // sleeve manpage is a command like the others
    expect(commands.map(command => command.path[0])).to.include('manpage');
    expect(page).to.include('MUSIXMATCH_API_KEY');
  });

  it('write a zsh script zsh reads, offering the code\'s own values', function () {
    const script = zshCompletion(program());
    expect(script).to.match(/^#compdef sleeve/);
    // Actions and values described, each kind in a function of its own, under a tag of its own
    expect(script).to.include(`'1:action: _sleeve_actions_ctl'`);
    for (const action of CTL_ACTIONS) expect(script).to.match(new RegExp(`'${action}:[A-Z][^']+'`));
    expect(script).to.include(`_describe -V -t preset 'preset' values`);
    for (const preset of NOW_PRESETS) expect(script).to.match(new RegExp(`'${preset}:[A-Z][^']+'`));
    expect(script).to.include(`_values -s , 'word effect' 'none[No effects]' '${WORD_EFFECTS[0]}[`);
    expect(script).to.include(`'--word-effects[with display: effects over the word style, commas between]:effects: _sleeve_kind_word_effect_list'`);
    expect(script).to.include(`_sleeve_kind_provider lrclib musixmatch netease'`);
    expect(script).to.include('_sleeve_cache_clear()');
    // Options described whole, in one quoted word (two side by side are a quote under rc_quotes): colons and
    // parentheses kept, brackets escaped, the values and default left to the menu and the help
    expect(script).to.include("'--no-mpris[leave MPRIS players (Spotify) out]'");
    expect(script).to.not.match(/[^\\]''\[/);
    // Commands under the tag command, with their line-1 summaries, and the context naming the command for fzf-tab
    expect(script).to.include("_describe -t commands command commands");
    expect(script).to.include("'lyrics:Find lyrics for a file or an artist and title, as LRC'");
    expect(script).to.include('curcontext="${curcontext%:*:*}:sleeve-$line[1]:"');
    expect(script).to.include('[MPD as host, host:port, password@host:port, \\[IPv6 address\\]:port or ...]');
    expect(script).to.include('[with nudge or offset: the offset shared by every player without its...]');
    if (!has('zsh')) this.skip();
    expect(spawnSync('zsh', ['-n'], { input: script }).status).to.equal(0);
  });

  it('complete the user\'s own presets, read as they complete, each with its description, and help explains one', async function () {
    if (!has('zsh') || !has('bash')) this.skip();
    savePreset('my-blue', { description: 'Blue, as I like "it"', styles: { colors: 'blue' } });
    try {
      const { XDG_CONFIG_HOME, PATH } = process.env;
      const env = { XDG_CONFIG_HOME, PATH, HISTFILE: '' };
      const zsh = `${zshCompletion(program()).replace(/^if \[\[.*$/m, '')}\n_describe() { print -l -- \${(P)@[-1]} }\n_sleeve_own_presets; print --; _sleeve_kind_look`;
      const [own, every] = spawnSync('zsh', ['-f', '-c', zsh], { encoding: 'utf8', env }).stdout.split('\n\n');
      expect(own).to.match(/^my-blue:Blue, as I like /);
      expect(every).to.include('my-blue:').and.to.include('karaoke:');
      const bash = `${bashCompletion(program())}\nCOMP_WORDS=(sleeve presets delete my); COMP_CWORD=3; _sleeve; echo "\${COMPREPLY[@]}"; COMP_WORDS=(sleeve presets show ka); _sleeve; echo "\${COMPREPLY[@]}"; COMP_WORDS=(sleeve presets show my); _sleeve; echo "\${COMPREPLY[@]}"`;
      expect(spawnSync('bash', ['--norc', '-c', bash], { encoding: 'utf8', env }).stdout).to.equal('my-blue\nkaraoke\nmy-blue\n');
      const page = helpPage(program(), ['my-blue'], { strict: true });
      expect(page).to.deep.include({ title: 'sleeve my-blue', passing: true, arguments: [['colors', 'blue']] });
    } finally {
      deletePreset('my-blue');
    }
  });

  it('complete the user\'s own styles where a style of that kind goes, and help explains one', function () {
    if (!has('zsh') || !has('bash')) this.skip();
    saveStyle('colors', 'my-rust', { summary: 'Rust on sand', display: { style: { '--lyrics-color': '#b7410e' } } });
    try {
      const { XDG_CONFIG_HOME, PATH } = process.env;
      const env = { XDG_CONFIG_HOME, PATH, HISTFILE: '' };
      const zsh = `${zshCompletion(program()).replace(/^if \[\[.*$/m, '')}\n_describe() { print -l -- \${(P)@[-1]} }\n_sleeve_kind_style_colors; print -- --; _sleeve_kind_style_words`;
      const [colors, words] = spawnSync('zsh', ['-f', '-c', zsh], { encoding: 'utf8', env }).stdout.split('--\n');
      expect(colors).to.match(/^my-rust:Rust on sand$/m).and.to.match(/^blue:/m);
      expect(words).to.not.include('my-rust');
      const bash = `${bashCompletion(program())}\nfor kind in colors words; do COMP_WORDS=(sleeve presets show karaoke --$kind my-); COMP_CWORD=5; _sleeve; echo "\${COMPREPLY[@]}"; done`;
      expect(spawnSync('bash', ['--norc', '-c', bash], { encoding: 'utf8', env }).stdout).to.equal('my-rust\n\n');
      for (const topic of [['my-rust'], ['style-colors', 'my-rust']]) expect(helpPage(program(), topic, { strict: true })).to.deep.include({ title: `sleeve ${topic.join(' ')}`, summary: 'A colors style of your own', passing: true });
      expect(() => helpPage(program(), ['style-words', 'my-rust'], { strict: true })).to.throw('Unknown command or topic');
    } finally {
      deleteStyle('colors', 'my-rust');
    }
  });

  describe('bash', () => {
    let dir: string;
    before(async function () {
      if (!has('bash')) this.skip();
      dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-completion-'));
      writeFileSync(path.join(dir, 'sleeve.bash'), bashCompletion(program()));
    });
    after(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

    // What _sleeve offers for the words typed, the last being the one completed
    const complete = (...words: string[]) => {
      const script = `source ${JSON.stringify(path.join(dir, 'sleeve.bash'))}\nCOMP_WORDS=(${words.map(word => JSON.stringify(word)).join(' ')}); COMP_CWORD=${words.length - 1}; _sleeve; printf '%s\\n' "\${COMPREPLY[@]}"`;
      const result = spawnSync('bash', ['--norc', '--noprofile'], { input: script, encoding: 'utf8', env: { PATH: process.env.PATH, HISTFILE: '' } });
      expect(result.stderr).to.equal('');
      return result.stdout.split('\n').filter(Boolean);
    };

    it('completes commands, subcommands, actions and options', () => {
      expect(complete('sleeve', 'c')).to.deep.equal(['ctl', 'check', 'cache', 'completion']);
      expect(complete('sleeve', 'ctl', '')).to.deep.equal([...CTL_ACTIONS]);
      expect(complete('sleeve', 'cache', '')).to.deep.equal(['clear', 'history', 'fill']);
      expect(complete('sleeve', 'cache', 'clear', '--n')).to.deep.equal(['--not-found']);
      expect(complete('sleeve', 'completion', '')).to.deep.equal(['zsh', 'bash']);
    });

    it('completes sleeve help\'s commands and topics, then subcommands, actions and values', () => {
      expect(complete('sleeve', 'help', 'pr')).to.deep.equal(['presets', 'provider', 'preset']);
      expect(complete('sleeve', 'help', 'preset', '')).to.deep.equal([...NOW_PRESETS]);
      expect(complete('sleeve', 'help', 'ctl', 'n')).to.deep.equal(['nudge']);
      expect(complete('sleeve', 'help', 'cache', '')).to.deep.equal(['clear', 'history', 'fill']);
    });

    it('completes values, past the values of the options before them', () => {
      expect(complete('sleeve', 'ctl', '--preset', '')).to.deep.equal([...NOW_PRESETS]);
      // full is --preset's value, not the action
      expect(complete('sleeve', 'ctl', '--preset', 'full', 'di')).to.deep.equal(['display']);
      expect(complete('sleeve', 'ctl', 'display', '--word-effects', 'pulse,r')).to.deep.equal(['pulse,ripple', 'pulse,rise']);
      expect(complete('sleeve', 'shell', '--now-position', 'bottom-')).to.deep.equal(['bottom-left', 'bottom-center', 'bottom-right']);
      expect(complete('sleeve', 'lyrics', '-f', '')).to.deep.equal(['lrc', 'plain']);
    });

    it('completes ctl\'s arguments by its action, and only stored providers for cache clear', () => {
      expect(complete('sleeve', 'ctl', 'mark', '')).to.deep.equal(['none', 'instrumental']);
      expect(complete('sleeve', 'ctl', '--preset', 'full', 'offset', 'r')).to.deep.equal(['reset']);
      expect(complete('sleeve', 'ctl', 'nudge', '')).to.deep.equal([]);
      expect(complete('sleeve', 'cache', 'clear', '-p', '')).to.deep.equal(['lrclib', 'musixmatch', 'netease']);
      expect(complete('sleeve', 'lyrics', '-p', 's')).to.deep.equal(['sidecar']);
    });
  });
});
