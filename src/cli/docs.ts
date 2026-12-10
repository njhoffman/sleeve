// The manpage and the shell completions, made from the program itself (buildProgram's commands, options and
// arguments) and the shell's options (SHELL_HELP), so neither can fall behind the help. docs/sleeve.1 is this
// manpage, checked in (a test keeps it current: just man writes it again); `sleeve completion zsh|bash` prints the
// completions, which just install-docs puts in place.
import type { Argument, Command, Option } from 'commander';
import { DEFAULT_PROVIDERS } from '../core/fetchLyrics.ts';
import { LYRICS_ALIGNS, LYRICS_DIRECTIONS, NOW_POSITIONS, NOW_PRESETS, WORD_EASES, WORD_EFFECTS, WORD_STYLES } from '../protocol/messages.ts';
import { describeShellOption, SHELL_HELP } from '../shell/layout.ts';
import { DEMO_PRESETS } from '../demo/presets.ts';
import { CTL_ACTIONS } from './ctl.ts';
import { MUSIXMATCH_METHODS } from './musixmatch.ts';
import { FORMATS } from './lyrics.ts';

// What a value completes to: a fixed list (one value, or several with commas between), files, directories, or nothing
// after: the words by the command's first argument (ctl's action), for an argument that follows it
export type Completion = { words: readonly string[]; commas?: boolean } | { after: Record<string, readonly string[]> } | 'files' | 'directories' | null;

const PROVIDERS = DEFAULT_PROVIDERS.map(provider => provider.name);
// Only these have stored answers: the file's own lyrics are read each time
const ONLINE_PROVIDERS = DEFAULT_PROVIDERS.filter(provider => !provider.local).map(provider => provider.name);

// An option's values in one command, where they differ from OPTION_VALUES', by command and long name
const COMMAND_OPTION_VALUES: Record<string, Completion> = {
  'demo --start': { words: DEMO_PRESETS.map(preset => preset.name) },
  'cache clear --provider': { words: ONLINE_PROVIDERS }
};

// The values an option of the program takes, by its long name (only options that take a value)
const OPTION_VALUES: Record<string, Completion> = {
  '--format': { words: FORMATS },
  '--providers': { words: PROVIDERS, commas: true },
  '--provider': { words: PROVIDERS },
  '--preset': { words: NOW_PRESETS },
  '--position': { words: NOW_POSITIONS },
  '--align': { words: LYRICS_ALIGNS },
  '--direction': { words: LYRICS_DIRECTIONS },
  '--words': { words: WORD_STYLES },
  '--word-ease': { words: WORD_EASES },
  '--word-effects': { words: ['none', ...WORD_EFFECTS], commas: true },
  '--music-dir': 'directories',
  '--socket': 'files'
};

// What a command's arguments complete to, by command and argument name; any other argument completes to nothing
const ARGUMENT_VALUES: Record<string, Completion> = {
  'ctl action': { words: CTL_ACTIONS },
  'musixmatch method': { words: MUSIXMATCH_METHODS },
  'ctl args': { after: { mark: ['none', 'instrumental'], offset: ['reset'] } },
  'lyrics file': 'files',
  'reports file': 'files',
  'review paths': 'files',
  'tag paths': 'files',
  'cache fill paths': 'files',
  'pick args': 'files',
  'offset args': 'files',
  'completion shell': { words: ['zsh', 'bash'] }
};

// Commands the help does not list (manpage) are left out here too
const shown = (command: Command) => !(command as Command & { _hidden?: boolean })._hidden;

// One option as the docs and completions see it
export interface OptionDoc {
  long: string;
  short?: string;
  value?: string;
  description: string;
  repeats: boolean;
  completion: Completion;
  // The value may be left out (--changes [run])
  optional?: boolean;
}

export interface ArgumentDoc {
  name: string;
  description: string;
  required: boolean;
  variadic: boolean;
  completion: Completion;
}

export interface CommandDoc {
  // The words after sleeve: ['cache', 'clear']
  path: string[];
  usage: string;
  description: string;
  options: OptionDoc[];
  arguments: ArgumentDoc[];
  commands: CommandDoc[];
  // Its options go on to another program (shell: Chromium's)
  passesOn: boolean;
}

function optionDoc(option: Option, command = ''): OptionDoc {
  const value = /[<[]([^>\]]+)[>\]]/.exec(option.flags)?.[1];
  const fallback = option.defaultValue !== undefined && typeof option.defaultValue !== 'boolean' && !option.description.includes('(default')
    ? ` (default: ${String(option.defaultValue)})` : '';
  return {
    long: option.long ?? option.flags,
    ...(option.short ? { short: option.short } : {}),
    ...(value ? { value: value.replace(/\.\.\.$/, '') } : {}),
    ...(value && option.optional ? { optional: true } : {}),
    description: `${option.description}${fallback}`,
    repeats: option.variadic,
    completion: value ? COMMAND_OPTION_VALUES[`${command} ${option.long}`] ?? OPTION_VALUES[option.long ?? ''] ?? null : null
  };
}

function shellOptions(): OptionDoc[] {
  return Object.entries(SHELL_HELP).map(([name, help]) => ({
    long: `--${name}`,
    ...(help.value ? { value: help.value } : {}),
    description: describeShellOption(help),
    repeats: name === 'style',
    completion: help.choices ? { words: help.choices, commas: name === 'lyrics-word-effects' } : null
  }));
}

function commandDoc(command: Command, path: string[]): CommandDoc {
  const name = path.join(' ');
  const passesOn = name === 'shell';
  const args = (command as Command & { registeredArguments: readonly Argument[] }).registeredArguments ?? [];
  return {
    path,
    usage: passesOn ? '[options] [chromium options]' : command.usage(),
    description: command.description(),
    options: passesOn ? shellOptions() : command.options.filter(option => !option.hidden).map(option => optionDoc(option, name)),
    arguments: args.map(argument => ({
      name: argument.name(), description: argument.description, required: argument.required, variadic: argument.variadic,
      completion: ARGUMENT_VALUES[`${name} ${argument.name()}`] ?? null
    })),
    commands: command.commands.filter(shown).map(child => commandDoc(child, [...path, child.name()])),
    passesOn
  };
}

// The program as a tree of commands, each with --help (every command takes it)
export function describeProgram(program: Command): { version: OptionDoc[]; commands: CommandDoc[]; description: string } {
  return {
    description: program.description(),
    version: program.options.map(option => optionDoc(option)),
    commands: program.commands.filter(shown).map(command => commandDoc(command, [command.name()]))
  };
}

const HELP: OptionDoc = { long: '--help', short: '-h', description: 'display help for the command', repeats: false, completion: null };
const allCommands = (commands: CommandDoc[]): CommandDoc[] => commands.flatMap(command => [command, ...allCommands(command.commands)]);

// The manpage, in roff

const roff = (text: string) => text.replace(/\\/g, '\\e').replace(/-/g, '\\-').replace(/^([.'])/gm, '\\&$1');

const FILES = [
  ['$XDG_CONFIG_HOME/sleeve/style.css', 'your stylesheet over the page\'s (every variable, with its default, is in src/renderer/style.css)'],
  ['$XDG_CONFIG_HOME/sleeve/config.json', 'settings set once rather than per run'],
  ['$XDG_CONFIG_HOME/sleeve/musixmatch-api-key', 'the Musixmatch API key, its first line (MUSIXMATCH_API_KEY wins)'],
  ['$XDG_DATA_HOME/sleeve/sleeve.db', 'stored answers, picks, offsets and reports'],
  ['$XDG_RUNTIME_DIR/sleeve/sleeved.sock', 'sleeved\'s Unix socket']
];
const ENVIRONMENT = [
  ['MPD_HOST, MPD_PORT', 'where MPD is, when --mpd is not given (before musicman\'s paths.json)'],
  ['MUSIXMATCH_API_KEY', 'the Musixmatch API key'],
  ['XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_RUNTIME_DIR', 'where the files above are (~/.config, ~/.local/share, and the runtime directory)'],
  ['XDG_STATE_HOME', 'where musicman\'s paths.json is read from (~/.local/state/musicman/paths.json): the library and MPD'],
  ['NO_COLOR', 'set and not empty: no color in a terminal, the layout kept'],
  ['FORCE_COLOR', 'color and layout even down a pipe, 1, 2 or 3 for 16, 256 or 16 million colors (0 or false: as NO_COLOR)']
];
const EXIT_STATUS = [
  ['0', 'done: lyrics found, the command carried out, something playing'],
  ['1', 'not found or not done: no lyrics that fit (sleeve lyrics), nothing playing (sleeve now --once), sleeved refusing a command (sleeve ctl), or anything else that failed (a file or directory that cannot be opened, a port in use, a sleeved that does not answer; 2 before 0.90.0)'],
  ['2', 'a usage error: an unknown command or option, a missing or bad argument; or the shell not installed or blocked (sleeve shell)'],
  ['3', 'sleeved not running, for a command that needs it (sleeve ctl, sleeve now --daemon); 2 before 0.87.0'],
  ['4', 'sleeve musixmatch: no Musixmatch API key'],
  ['5', 'sleeve musixmatch: a method the plan does not include (Musixmatch\'s 403)'],
  ['6', 'sleeve musixmatch: a daily limit reached, sleeve\'s count (three quarters of each, the rest kept for lookups) or Musixmatch\'s (402); asked again the next UTC day']
];

export function manPage(program: Command): string {
  const { description, version, commands } = describeProgram(program);
  const option = (doc: OptionDoc) => [
    '.TP',
    `.B ${roff([doc.short, doc.long].filter(Boolean).join(', '))}${doc.value ? doc.optional ? ` [\\fI${roff(doc.value)}\\fR]` : ` \\fI${roff(doc.value)}\\fR` : ''}${doc.repeats ? ' ...' : ''}`,
    roff(doc.description)
  ];
  const section = (command: CommandDoc) => [
    `.SS "sleeve ${roff(command.path.join(' '))} ${roff(command.usage)}"`,
    roff(command.description),
    ...command.arguments.filter(argument => argument.description).flatMap(argument => ['.TP', `.I ${roff(argument.name)}`, roff(argument.description)]),
    ...command.options.flatMap(option),
    ...(command.passesOn ? ['.PP', 'Any other option goes to Chromium, as \\-\\-no\\-sandbox does.'] : [])
  ];
  return [
    '.\\" Made by src/cli/docs.ts from the program; write it again with: just man',
    '.TH SLEEVE 1 "" "sleeve" "User Commands"',
    '.SH NAME',
    `sleeve \\- ${roff(description.charAt(0).toLowerCase() + description.slice(1))}`,
    '.SH SYNOPSIS',
    '.B sleeve',
    '.I command',
    '[options] [arguments]',
    '.br',
    '.B sleeve',
    '[\\-V | \\-\\-version | \\-h | \\-\\-help]',
    '.SH DESCRIPTION',
    'sleeve finds synced lyrics for what MPD or Spotify plays, from several sources, and shows them in a terminal, a window or a desktop overlay.',
    'sleeved (sleeve daemon) follows the players and serves the lyrics to the page; sleeve ctl tells it what to do.',
    'Every command takes \\-h, \\-\\-help.',
    '.SH OPTIONS',
    ...version.flatMap(option),
    ...option(HELP),
    '.SH COMMANDS',
    ...allCommands(commands).flatMap(section),
    '.SH EXIT STATUS',
    ...EXIT_STATUS.flatMap(([code, text]) => ['.TP', `.B ${code}`, roff(text)]),
    '.SH FILES',
    ...FILES.flatMap(([file, text]) => ['.TP', `.I ${roff(file)}`, roff(text)]),
    '.SH ENVIRONMENT',
    ...ENVIRONMENT.flatMap(([name, text]) => ['.TP', `.B ${roff(name)}`, roff(text)]),
    '.SH SEE ALSO',
    'The README and docs/ in sleeve\'s checkout, and https://github.com/njhoffman/sleeve',
    ''
  ].join('\n');
}

// zsh

// A command's description for _describe's menu: the first clause, short, with no colon (its separator) or brackets
const brief = (text: string) => {
  const first = text.split(/; | \(|: /)[0].replace(/[[\]:\\]/g, '');
  return first.length > 70 ? `${first.slice(0, 67)}...` : first;
};
// An option's description inside _arguments' [...]: colons and parentheses are fine there, only a bracket or a
// backslash needs escaping. The first clause, its default left out (the menu is for picking, the manpage says it).
const optionBrief = (text: string) => {
  const first = text.replace(/ \(default: [^)]*\)/g, '').split('; ')[0];
  const short = first.length > 70 ? `${first.slice(0, 67)}...` : first;
  return short.replace(/[[\]\\]/g, match => `\\${match}`);
};
const quoted = (text: string) => `'${text.replace(/'/g, '\'\\\'\'')}'`;

function zshAction(completion: Completion, label: string): string {
  if (completion === 'files') return '_files';
  if (completion === 'directories') return '_files -/';
  if (!completion) return '';
  if ('after' in completion) {
    const cases = Object.entries(completion.after).map(([first, words]) => `(${first}) compadd -- ${words.join(' ')} ;;`);
    return `{case $line[1] in ${cases.join(' ')} esac}`;
  }
  return completion.commas ? `_values -s , ${label} ${completion.words.join(' ')}` : `(${completion.words.join(' ')})`;
}

function zshOption(doc: OptionDoc): string[] {
  const value = doc.value ? `${doc.optional ? '::' : ':'}${doc.value.replace(/[:]/g, '')}:${zshAction(doc.completion, doc.value.replace(/\W/g, ''))}` : '';
  const repeat = doc.repeats || doc.long === '--style' ? '*' : '';
  const spec = quoted(`[${optionBrief(doc.description)}]${value}`);
  if (doc.short) return [`'(${doc.short} ${doc.long})'{${doc.short},${doc.long}}${spec}`];
  return [`${quoted(`${repeat}${doc.long}`)}${spec}`];
}

function zshArguments(command: CommandDoc): string[] {
  return command.arguments.map((argument, at) => {
    const action = zshAction(argument.completion, argument.name);
    if (argument.variadic) return quoted(`*:${argument.name}:${action}`);
    return quoted(`${at + 1}:${argument.name}:${action}`.replace(/^(\d+):/, argument.required ? '$1:' : '$1::'));
  });
}

function zshFunction(command: CommandDoc): string[] {
  const name = `_sleeve_${command.path.join('_').replace(/-/g, '_')}`;
  const specs = [...command.options.flatMap(zshOption), ...zshOption(HELP)];
  if (command.commands.length) {
    const subcommands = command.commands.map(child => quoted(`${child.path.at(-1)}:${brief(child.description)}`));
    return [
      `${name}() {`,
      '  local curcontext=$curcontext state line',
      `  _arguments -C ${specs.join(' ')} '1: :->command' '*:: :->args'`,
      '  case $state in',
      `    command) local -a commands=(${subcommands.join(' ')}); _describe -t commands 'sleeve ${command.path.join(' ')} command' commands ;;`,
      `    args) case $line[1] in ${command.commands.map(child => `${child.path.at(-1)}) _sleeve_${child.path.join('_').replace(/-/g, '_')} ;;`).join(' ')} esac ;;`,
      '  esac',
      '}',
      ...command.commands.flatMap(zshFunction)
    ];
  }
  const rest = command.passesOn ? [quoted('*::chromium option:')] : zshArguments(command);
  return [`${name}() {`, `  _arguments -s ${[...specs, ...rest].join(' ')}`, '}'];
}

export function zshCompletion(program: Command): string {
  const { version, commands } = describeProgram(program);
  const listed = commands.map(command => quoted(`${command.path[0]}:${brief(command.description)}`));
  return [
    '#compdef sleeve',
    '# Made by src/cli/docs.ts from the program (sleeve completion zsh)',
    '',
    ...commands.flatMap(zshFunction),
    '',
    '_sleeve() {',
    '  local curcontext=$curcontext state line',
    `  _arguments -C ${[...version.flatMap(zshOption), ...zshOption(HELP)].join(' ')} '1: :->command' '*:: :->args'`,
    '  case $state in',
    `    command) local -a commands=(${listed.join(' ')} 'help:display help for a command'); _describe -t commands 'sleeve command' commands ;;`,
    `    args) case $line[1] in ${commands.map(command => `${command.path[0]}) _sleeve_${command.path[0].replace(/-/g, '_')} ;;`).join(' ')} esac ;;`,
    '  esac',
    '}',
    '',
    'if [[ $zsh_eval_context[-1] == loadautofunc ]]; then _sleeve "$@"; else compdef _sleeve sleeve; fi',
    ''
  ].join('\n');
}

// bash

const bashWords = (words: readonly string[]) => words.join(' ');

function bashValue(completion: Completion): string {
  if (completion === 'files') return '_sleeve_files';
  if (completion === 'directories') return '_sleeve_directories';
  if (!completion) return 'return 0';
  if ('after' in completion) {
    const cases = Object.entries(completion.after).map(([first, words]) => `${first}) _sleeve_words '${bashWords(words)}' ;;`);
    return `case $first in ${cases.join(' ')} esac`;
  }
  return completion.commas ? `_sleeve_list '${bashWords(completion.words)}'` : `_sleeve_words '${bashWords(completion.words)}'`;
}

function bashCommand(command: CommandDoc): string[] {
  const key = command.path.join(' ');
  const options = [...command.options, HELP];
  const flags = options.flatMap(option => [option.short, option.long].filter((flag): flag is string => !!flag));
  const valued = options.filter(option => option.value && !option.optional);
  const lines: string[] = [`    '${key}')`];
  if (valued.length) {
    lines.push('      case $prev in');
    for (const option of valued) lines.push(`        ${[option.short, option.long].filter(Boolean).join('|')}) ${bashValue(option.completion)}; return 0 ;;`);
    lines.push('      esac');
  }
  const children = command.commands.map(child => child.path.at(-1)!);
  lines.push(`      if [[ $cur == -* ]]; then _sleeve_words '${bashWords(flags)}'; return 0; fi`);
  if (children.length) lines.push(`      if (( positional == 0 )); then _sleeve_words '${bashWords(children)}'; return 0; fi`);
  const values = command.arguments.map(argument => [argument, bashValue(argument.completion)] as const);
  values.forEach(([argument, value], at) => {
    if (argument.variadic) lines.push(`      if (( positional >= ${at} )); then ${value}; return 0; fi`);
    else lines.push(`      if (( positional == ${at} )); then ${value}; return 0; fi`);
  });
  lines.push('      ;;');
  return lines;
}

export function bashCompletion(program: Command): string {
  const { version, commands } = describeProgram(program);
  const every = allCommands(commands);
  // Each command's own options that take a value, so their values are not counted as arguments
  const takesValue = every.map(command => `    '${command.path.join(' ')}') valued='${bashWords(command.options.filter(option => option.value && !option.optional).flatMap(option => [option.short, option.long].filter((flag): flag is string => !!flag)))}' ;;`);
  return [
    '# bash completion for sleeve',
    '# Made by src/cli/docs.ts from the program (sleeve completion bash)',
    '',
    '_sleeve_words() { local IFS=$\' \\t\\n\'; COMPREPLY=($(compgen -W "$1" -- "$cur")); }',
    '# A list with commas between: completes the word after the last comma',
    '_sleeve_list() {',
    '  local IFS=$\' \\t\\n\' done=""',
    '  [[ $cur == *,* ]] && done="${cur%,*},"',
    '  COMPREPLY=($(compgen -W "$1" -P "$done" -- "${cur##*,}"))',
    '  compopt -o nospace 2>/dev/null',
    '}',
    '_sleeve_files() { local IFS=$\'\\n\'; COMPREPLY=($(compgen -f -- "$cur")); compopt -o filenames 2>/dev/null; }',
    '_sleeve_directories() { local IFS=$\'\\n\'; COMPREPLY=($(compgen -d -- "$cur")); compopt -o filenames 2>/dev/null; }',
    '',
    '_sleeve() {',
    '  local cur=${COMP_WORDS[COMP_CWORD]} prev=${COMP_WORDS[COMP_CWORD-1]}',
    '  COMPREPLY=()',
    '  # The command (and a subcommand), how many arguments come before the word (past options and their values), the first',
    '  local path="" positional=0 first="" valued="" i word skip=0',
    '  for ((i = 1; i < COMP_CWORD; i++)); do',
    '    word=${COMP_WORDS[i]}',
    '    if (( skip )); then skip=0; continue; fi',
    '    if [[ $word == -* ]]; then',
    '      [[ " $valued " == *" $word "* ]] && skip=1',
    '      continue',
    '    fi',
    '    if [[ -z $path ]]; then path=$word',
    `    elif (( positional == 0 )) && [[ " ${every.filter(command => command.commands.length).map(command => command.path.join(' ')).join(' ')} " == *" $path "* ]]; then path="$path $word"`,
    '    else (( positional == 0 )) && first=$word; (( positional++ )); fi',
    '    case $path in',
    ...takesValue,
    '    esac',
    '  done',
    '  case $path in',
    `    '') if [[ $cur == -* ]]; then _sleeve_words '${bashWords([...version.flatMap(option => [option.short, option.long].filter((flag): flag is string => !!flag)), '-h', '--help'])}'; else _sleeve_words '${bashWords([...commands.map(command => command.path[0]), 'help'])}'; fi ;;`,
    `    help) (( positional == 0 )) && _sleeve_words '${bashWords(commands.map(command => command.path[0]))}' ;;`,
    ...every.flatMap(bashCommand),
    '  esac',
    '  return 0',
    '}',
    'complete -F _sleeve sleeve',
    ''
  ].join('\n');
}
