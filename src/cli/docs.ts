// The help, the manpage, the shell completions and the README's usage, all made from one spec: the program itself
// (buildProgram's commands, summaries, options and arguments), the shell's options (SHELL_HELP), the values each switch
// takes (below) and helpSpec.ts (usage forms, argument rows, examples). docs/sleeve.1 is this manpage, checked in (a
// test keeps it current: just man writes it again); `sleeve completion zsh|bash` prints the completions, which just
// install-docs puts in place; just readme writes the README's usage again (a test keeps it current too).
import type { Preset } from '../presets/catalogue.ts';
import { STYLE_KINDS, type StyleKind } from '../presets/kinds.ts';
import { ownPresets } from '../presets/own.ts';
import { ownStyles } from '../presets/ownStyles.ts';
import type { PresetStyle } from '../presets/styles.ts';
import type { Argument, Command, Option } from 'commander';
import type { HelpPage, Row } from './helpFormat.ts';
import { COMMAND_HELP, CTL_ACTION_PAGES, HELP_COMMAND, MUSIXMATCH_METHOD_PAGES, PROGRAM_HELP, type ActionHelp, type CommandHelp } from './helpSpec.ts';
import { kindNamed, VALUE_KINDS, VALUE_USES, type ValueKind } from './helpValues.ts';
import { UsageError } from './usage.ts';
import { DEFAULT_PROVIDERS } from '../core/fetchLyrics.ts';
import { SHELL_HELP } from '../shell/layout.ts';
import { CTL_ACTION_HELP, CTL_ACTIONS } from './ctl.ts';
import { MUSIXMATCH_METHOD_HELP, MUSIXMATCH_METHODS } from './musixmatch.ts';

// What a value completes to: the values of a kind (helpValues.ts; only some of them, or several with commas between),
// the words a command takes first (ctl's actions, each with a page of its own), files, directories, or nothing; after:
// a kind by the command's first argument (ctl's action), for an argument that follows it. A preset's are the user's own
// too, which the shell reads from their directory as it completes (own-presets: only those; own-styles: those of the kind given first)
export type Completion =
  | { kind: string; only?: readonly string[]; commas?: boolean }
  | { actions: readonly Row[] }
  | { after: Record<string, string> }
  | 'files' | 'directories' | 'own-presets' | 'own-styles' | null;

// Only these have stored answers: the file's own lyrics are read each time
const ONLINE_PROVIDERS = DEFAULT_PROVIDERS.filter(provider => !provider.local).map(provider => provider.name);

// The words a command takes first that have pages of their own (sleeve ctl nudge --help), by command
interface Actions {
  pages: Record<string, ActionHelp>;
  // The action's row in the command's Arguments: its usage and what it does
  row: (action: string) => Row;
  // The command's switches the action takes
  switches: (action: string, options: OptionDoc[]) => OptionDoc[];
  // Its usage after `sleeve PATH`
  usage: (action: string) => string;
}
const ACTIONS: Record<string, Actions> = {
  ctl: {
    pages: CTL_ACTION_PAGES,
    row: action => CTL_ACTION_HELP[action as typeof CTL_ACTIONS[number]],
    switches: (action, options) => action === 'display'
      ? options.filter(option => option.description.startsWith('with display'))
      : (CTL_ACTION_PAGES[action as typeof CTL_ACTIONS[number]].switches ?? []).map(long => options.find(option => option.long === long)!),
    usage: action => {
      const label = CTL_ACTION_HELP[action as typeof CTL_ACTIONS[number]][0];
      return action === 'display' || CTL_ACTION_PAGES[action as typeof CTL_ACTIONS[number]].switches ? `${label} [switches]` : label;
    }
  },
  musixmatch: {
    pages: MUSIXMATCH_METHOD_PAGES,
    row: action => [action, MUSIXMATCH_METHOD_HELP[action as typeof MUSIXMATCH_METHODS[number]]],
    switches: (action, options) => options.filter(option => MUSIXMATCH_METHOD_PAGES[action as typeof MUSIXMATCH_METHODS[number]].switches?.includes(option.long)),
    usage: action => `${action} [NAME=VALUE ...]${MUSIXMATCH_METHOD_PAGES[action as typeof MUSIXMATCH_METHODS[number]].switches ? ' [switches]' : ''}`
  }
};
const actionRows = (command: string): Row[] => Object.entries(ACTIONS[command].pages).map(([action, page]) => [action, page.summary] as const);

// The values a switch takes, by command: COMMAND_OPTION_VALUES for one command's switch, else OPTION_VALUES by its long
// name. The help lists exactly these after the switch's description, and the completions offer exactly these (a test
// checks both, command by command).
// An option's values in one command, where they differ from OPTION_VALUES', by command and long name
const COMMAND_OPTION_VALUES: Record<string, Completion> = {
  'demo --start': { kind: 'look' },
  ...Object.fromEntries(['show', 'apply', 'save', 'save-style'].flatMap(command => STYLE_KINDS.map(kind => [`presets ${command} --${kind}`, { kind: `style-${kind}` }]))),
  'cache clear --provider': { kind: 'provider', only: ONLINE_PROVIDERS }
};

// The values an option of the program takes, by its long name (only options that take a value)
const OPTION_VALUES: Record<string, Completion> = {
  '--format': { kind: 'format' },
  '--providers': { kind: 'provider', commas: true },
  '--provider': { kind: 'provider' },
  '--preset': { kind: 'preset' },
  '--position': { kind: 'place' },
  '--align': { kind: 'align' },
  '--direction': { kind: 'direction' },
  '--words': { kind: 'word-style' },
  '--word-ease': { kind: 'word-ease' },
  '--word-effects': { kind: 'word-effect', commas: true },
  '--music-dir': 'directories',
  '--socket': 'files'
};

// The kind of value each of the shell's options with choices takes (a test holds the choices to the kind's values)
export const SHELL_KINDS: Record<string, Completion> = {
  mode: { kind: 'mode' },
  position: { kind: 'layer' },
  stack: { kind: 'stack' },
  now: { kind: 'preset' },
  'now-position': { kind: 'place' },
  'lyrics-align': { kind: 'align' },
  'lyrics-direction': { kind: 'direction' },
  'lyrics-words': { kind: 'word-style' },
  'lyrics-word-ease': { kind: 'word-ease' },
  'lyrics-word-effects': { kind: 'word-effect', commas: true }
};

// What a command's arguments complete to, by command and argument name; any other argument completes to nothing
const ARGUMENT_VALUES: Record<string, Completion> = {
  'ctl action': { actions: actionRows('ctl') },
  'musixmatch method': { actions: actionRows('musixmatch') },
  'ctl args': { after: { mark: 'mark', offset: 'offset-reset' } },
  'lyrics file': 'files',
  'reports file': 'files',
  'check paths': 'files',
  'review paths': 'files',
  'tag paths': 'files',
  'cache fill paths': 'files',
  'pick args': 'files',
  'offset args': 'files',
  'presets show preset': { kind: 'look' },
  'presets apply preset': { kind: 'look' },
  'presets save preset': { kind: 'look' },
  'presets delete name': 'own-presets',
  'presets save-style preset': { kind: 'look' },
  'presets save-style kind': { kind: 'style-kind' },
  'presets delete-style kind': { kind: 'style-kind' },
  'presets delete-style name': 'own-styles',
  'presets styles kind': { kind: 'style-kind' },
  'presets properties kind': { kind: 'style-kind' },
  'completion shell': { kind: 'completion-shell' }
};

const kindOf = (name: string): ValueKind => {
  const kind = kindNamed(name);
  if (!kind) throw new Error(`No kind of value named ${name} (helpValues.ts)`);
  return kind;
};

// The values a completion offers with their summaries, in the kind's order; none for files, directories or nothing
export function completionRows(completion: Completion): Row[] {
  if (!completion || typeof completion !== 'object' || 'after' in completion) return [];
  if ('actions' in completion) return [...completion.actions];
  const { values } = kindOf(completion.kind);
  return completion.only ? values.filter(([value]) => completion.only!.includes(value)) : [...values];
}

// Commands the help does not list are left out here too
const shown = (command: Command) => !(command as Command & { _hidden?: boolean })._hidden;

// The words a completion offers, for the help to name; none for files, directories or no fixed values
export const completionWords = (completion: Completion): readonly string[] => completionRows(completion).map(([value]) => value);

// A description with the values it takes and its default last, in one parenthesis: (a, b; default: a)
export function withValues(description: string, words: readonly string[]): string {
  if (!words.length) return description;
  const fallback = / \(default: ([^)]*)\)$/.exec(description);
  const list = words.join(', ');
  return fallback ? `${description.slice(0, fallback.index)} (${list}; default: ${fallback[1]})` : `${description} (${list})`;
}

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

// What the help, the manpage and the zsh completion say of an option: its description, then its values and default
export const describeOption = (doc: OptionDoc) => withValues(doc.description, completionWords(doc.completion));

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
  // Line 1 of its help, and its entry in the lists of commands
  summary: string;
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
    description: help.description,
    repeats: name === 'style',
    completion: SHELL_KINDS[name] ?? null
  }));
}

function commandDoc(command: Command, path: string[]): CommandDoc {
  const name = path.join(' ');
  const passesOn = name === 'shell';
  const args = (command as Command & { registeredArguments: readonly Argument[] }).registeredArguments ?? [];
  return {
    path,
    usage: passesOn ? '[options] [chromium options]' : command.usage(),
    summary: command.summary() || command.description(),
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
export function describeProgram(program: Command): { version: OptionDoc[]; commands: CommandDoc[]; description: string; summary: string } {
  return {
    description: program.description(),
    summary: program.summary(),
    version: program.options.map(option => optionDoc(option)),
    commands: program.commands.filter(shown).map(command => commandDoc(command, [command.name()]))
  };
}

const HELP: OptionDoc = { long: '--help', short: '-h', description: 'print the help of sleeve or of a command and exit', repeats: false, completion: null };
const allCommands = (commands: CommandDoc[]): CommandDoc[] => commands.flatMap(command => [command, ...allCommands(command.commands)]);

// The help (help-format v1, laid out by helpFormat.ts)

// A value as the help writes it: --format=FORMAT, --style=NAME=VALUE
const placeholder = (value: string) => value.toUpperCase().replace(/[^A-Z0-9=+]+/g, '_');

// A switch's label: the short form first, a value as =VALUE (=[VALUE] when it may be left out, so --changes=[RUN]
// is still --changes to a reader that cuts the value at the =), a repeated one with ... after it
export function switchLabel(doc: OptionDoc): string {
  const value = doc.value ? doc.optional ? `=[${placeholder(doc.value)}]` : `=${placeholder(doc.value)}` : '';
  return `${doc.short ? `${doc.short}, ` : ''}${doc.long}${value}${doc.repeats ? ' ...' : ''}`;
}

// An argument as the usage writes it: FILE, [FILE], PATH ..., [ARG ...]
function argumentWord(argument: ArgumentDoc): string {
  const name = placeholder(argument.variadic ? argument.name.replace(/s$/, '') : argument.name);
  const word = argument.variadic ? `${name} ...` : name;
  return argument.required ? word : `[${word}]`;
}

const extras = (path: string[]): CommandHelp => COMMAND_HELP[path.join(' ')] ?? { examples: [] };

// The usage lines of a command, after `sleeve`
export function commandUsage(command: CommandDoc): string[] {
  const name = `sleeve ${command.path.join(' ')}`;
  const spec = extras(command.path).usage;
  if (spec) return spec.map(line => `${name} ${line}`);
  const args = command.arguments.map(argumentWord);
  return [[name, ...args, '[switches]'].join(' '), ...(command.commands.length ? [`${name} COMMAND [switches]`] : [])];
}

function argumentRows(command: CommandDoc): Row[] {
  return extras(command.path).arguments ?? command.arguments.map(argument => [argumentWord(argument).replace(/^\[|\]$/g, ''), argument.description] as const);
}

// The command path the words name: every word a command with help (strict), else the leading words that are, the rest
// being its arguments; [] for sleeve itself. A word a command takes first with a page of its own (ctl's nudge) is its
// action. An unknown command is a usage error.
function resolve(commands: CommandDoc[], words: string[], strict: boolean): { command: CommandDoc | null; action?: string } {
  let list = commands;
  let found: CommandDoc | null = null;
  for (const [at, word] of words.entries()) {
    const next = list.find(command => command.path.at(-1) === word);
    if (!next) {
      const actions = found && ACTIONS[found.path.join(' ')];
      if (actions && at === found!.path.length && Object.hasOwn(actions.pages, word)) {
        if (strict && at < words.length - 1) throw new UsageError(`Unknown command: sleeve ${[...found!.path, word, words[at + 1]].join(' ')} (sleeve ${found!.path.join(' ')} ${word} --help says what it takes)`);
        return { command: found, action: word };
      }
      if (!strict && found && !found.commands.length) break;
      throw new UsageError(`Unknown command: sleeve ${[...(found?.path ?? []), word].join(' ')} (sleeve --help lists them)`);
    }
    found = next;
    list = next.commands;
  }
  return { command: found };
}

// The kinds of value and where the program takes each (helpValues.ts): a switch's, an argument's, or an argument's
// after the command's first one (ctl mark's)
export interface ValueUseDoc {
  // `PATH --switch`, `PATH argument` or `PATH argument FIRST`, VALUE_USES' key
  key: string;
  path: string[];
  kind: ValueKind;
  // The kind's values it takes
  values: string[];
}

export function valueUses(commands: CommandDoc[]): ValueUseDoc[] {
  const uses: ValueUseDoc[] = [];
  const add = (path: string[], key: string, completion: Completion) => {
    if (!completion || typeof completion !== 'object') return;
    if ('after' in completion) {
      for (const [first, kind] of Object.entries(completion.after)) uses.push({ key: `${key} ${first}`, path, kind: kindOf(kind), values: kindOf(kind).values.map(([value]) => value) });
    } else if ('kind' in completion) {
      uses.push({ key, path, kind: kindOf(completion.kind), values: [...completionWords(completion)] });
    }
  };
  for (const command of allCommands(commands)) {
    const name = command.path.join(' ');
    for (const option of command.options) add(command.path, `${name} ${option.long}`, option.completion);
    for (const argument of command.arguments) add(command.path, `${name} ${argument.name}`, argument.completion);
  }
  return uses;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// A sentence's first letter in lower case, but for a name (LRC, NetEase)
const lowerFirst = (text: string) => /^[A-Z][a-z ]/.test(text) && !/^[A-Z][a-z]*[A-Z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
const sentence = (text: string) => `${capital(text)}${/[.!?]$/.test(text) ? '' : '.'}`;
const unique = <T>(list: T[]) => [...new Set(list)];
// "a, b or c"
const either = (words: string[]) => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;
// Up to 5 examples, one per use, then the next use's
const MAX_EXAMPLES = 5;

// The topics sleeve help takes besides commands: the kinds of value, and every value (helpValues.ts)
export function topicNames(): string[] {
  return unique([...VALUE_KINDS.map(kind => kind.name), ...VALUE_KINDS.flatMap(kind => kind.values.map(([value]) => value))]);
}

function kindPage(kind: ValueKind, uses: ValueUseDoc[]): HelpPage {
  const mine = uses.filter(use => use.kind === kind && VALUE_USES[use.key]);
  return {
    title: `sleeve ${kind.name}`,
    summary: kind.summary,
    usage: unique(mine.map(use => VALUE_USES[use.key].usage.replace(/VALUE/g, kind.placeholder))),
    description: [kind.description],
    arguments: [...kind.values],
    examples: mine.slice(0, MAX_EXAMPLES).map(use => {
      const value = use.values.includes(kind.sample) ? kind.sample : use.values[0];
      return [VALUE_USES[use.key].example.replace(/VALUE/g, value), VALUE_USES[use.key].text.replace(/VALUE/g, value)] as const;
    }),
    seeAlso: unique(mine.map(use => `sleeve ${use.path.join(' ')}`))
  };
}

// A value's page: what it is to each kind that has it, and where each takes it
function valuePage(value: string, kinds: ValueKind[], uses: ValueUseDoc[], title: string): HelpPage {
  const mine = uses.filter(use => kinds.includes(use.kind) && use.values.includes(value) && VALUE_USES[use.key]);
  const summaryIn = (kind: ValueKind) => kind.values.find(([name]) => name === value)![1];
  return {
    title,
    summary: kinds.length === 1 ? summaryIn(kinds[0]) : capital(either(kinds.map(kind => kind.noun))),
    usage: unique(mine.map(use => VALUE_USES[use.key].usage.replace(/VALUE/g, value))),
    description: kinds.map(kind => `${capital(kind.noun)} (sleeve help ${kind.name}): ${lowerFirst(sentence(kind.details?.[value] ?? summaryIn(kind)))}`),
    examples: mine.slice(0, MAX_EXAMPLES).map(use => [VALUE_USES[use.key].example.replace(/VALUE/g, value), VALUE_USES[use.key].text.replace(/VALUE/g, value)] as const),
    seeAlso: unique([...kinds.map(kind => `sleeve help ${kind.name}`), ...mine.map(use => `sleeve ${use.path.join(' ')}`)])
  };
}

// Not for the help cache: the file may change or go
const ownPresetPage = ({ name, description, styles }: Preset, title: string): HelpPage => ({
  title,
  summary: 'A preset of your own',
  usage: [`sleeve presets apply ${name} [switches]`, `sleeve presets show ${name} [switches]`, `sleeve presets delete ${name}`],
  description: [sentence(description)],
  arguments: Object.entries(styles).map(([kind, style]) => [kind, style] as const),
  examples: [[`sleeve presets apply ${name}`, 'Every open page takes the look']],
  seeAlso: ['sleeve presets show', 'sleeve help look'],
  passing: true
});

const ownStylePage = (kind: StyleKind, { name, summary }: PresetStyle, title: string): HelpPage => ({
  title,
  summary: `A ${kind} style of your own`,
  usage: [`sleeve presets apply PRESET --${kind} ${name}`, `sleeve presets show PRESET --${kind} ${name}`],
  description: [sentence(summary)],
  examples: [[`sleeve presets apply strip --${kind} ${name}`, 'The strip preset with this style']],
  seeAlso: [`sleeve presets styles ${kind}`, `sleeve help style-${kind}`],
  passing: true
});

// The kind of style a kind of value is (style-colors); null for any other
const styleKindOf = (name: string): StyleKind | null => STYLE_KINDS.find(kind => name === `style-${kind}`) ?? null;

// sleeve help TOPIC: a kind of value (sleeve help preset), a value (sleeve help card), or a kind's value (sleeve help
// preset lyrics, for a value that is also a command's name)
function topicPage(words: string[], commands: CommandDoc[]): HelpPage {
  const uses = valueUses(commands);
  const [first, second] = words;
  const kind = kindNamed(first);
  if (kind && words.length === 1) return kindPage(kind, uses);
  if (kind && words.length === 2 && kind.values.some(([value]) => value === second)) return valuePage(second, [kind], uses, `sleeve ${first} ${second}`);
  // One of the user's own, by its name or as sleeve help look NAME
  const own = (words.length === 1 || (words.length === 2 && first === 'look')) && ownPresets().presets.find(preset => preset.name === words.at(-1));
  if (own) return ownPresetPage(own, `sleeve ${words.join(' ')}`);
  // A style of the user's own, by its name or as sleeve help style-colors NAME
  const of = words.length === 2 ? styleKindOf(first) : null;
  if (words.length === 1 || of) {
    const { styles } = ownStyles();
    for (const each of of ? [of] : STYLE_KINDS) {
      const style = styles[each]?.find(({ name }) => name === words.at(-1));
      if (style) return ownStylePage(each, style, `sleeve ${words.join(' ')}`);
    }
  }
  const kinds = VALUE_KINDS.filter(each => each.values.some(([value]) => value === first));
  if (kinds.length && words.length === 1) return valuePage(first, kinds, uses, `sleeve ${first}`);
  throw new UsageError(`Unknown command or topic: sleeve ${words.join(' ')} (sleeve help --help lists them)`);
}

// The page of a word a command takes first (sleeve ctl nudge)
function actionPage(command: CommandDoc, action: string): HelpPage {
  const name = `sleeve ${command.path.join(' ')}`;
  const actions = ACTIONS[command.path.join(' ')];
  const page = actions.pages[action];
  const switches = actions.switches(action, command.options);
  return {
    title: `${name} ${action}`,
    summary: page.summary,
    usage: [`${name} ${actions.usage(action)}`],
    description: [sentence(actions.row(action)[1])],
    ...(page.arguments ? { arguments: page.arguments } : {}),
    ...(switches.length ? { switches: switches.map(doc => [switchLabel(doc), describeOption(doc)] as const) } : {}),
    globalSwitches: `${name} --help`,
    examples: page.examples,
    seeAlso: [name]
  };
}

// The page of help the words ask for (sleeve, sleeve lyrics, sleeve cache clear, sleeve ctl nudge, sleeve help, and
// with strict, as sleeve help asks, the topics: sleeve help preset, sleeve help card)
export function helpPage(program: Command, words: string[], { strict = false } = {}): HelpPage {
  const { summary, version, commands } = describeProgram(program);
  if (words[0] === 'help' && (strict || words.length === 1)) {
    return {
      title: 'sleeve help', summary: HELP_COMMAND.summary,
      usage: HELP_COMMAND.usage.map(line => `sleeve help ${line}`),
      arguments: [...HELP_COMMAND.arguments, ...VALUE_KINDS.map(kind => [kind.name, kind.summary] as const)],
      globalSwitches: 'sleeve --help', examples: HELP_COMMAND.examples
    };
  }
  if (strict && words.length && !commands.some(command => command.path[0] === words[0])) return topicPage(words, commands);
  const { command, action } = resolve(commands, words, strict);
  if (command && action) return actionPage(command, action);
  if (!command) {
    return {
      title: 'sleeve', summary,
      usage: PROGRAM_HELP.usage.map(line => `sleeve ${line}`),
      commands: [...commands.map(child => [child.path[0], child.summary] as const), ['help', HELP_COMMAND.summary]],
      switches: [...version, HELP].map(doc => [switchLabel(doc), describeOption(doc)] as const),
      examples: PROGRAM_HELP.examples,
      footer: 'Run sleeve COMMAND --help for details.'
    };
  }
  const spec = extras(command.path);
  const description = command.description && command.description !== command.summary ? [command.description] : [];
  return {
    title: `sleeve ${command.path.join(' ')}`,
    summary: command.summary,
    usage: commandUsage(command),
    description,
    commands: command.commands.map(child => [child.path.at(-1)!, child.summary] as const),
    arguments: argumentRows(command),
    switches: command.options.map(doc => [switchLabel(doc), describeOption(doc)] as const),
    globalSwitches: 'sleeve --help',
    ...(spec.environment ? { environment: spec.environment } : {}),
    ...(spec.files ? { files: spec.files } : {}),
    examples: spec.examples,
    ...(spec.seeAlso ? { seeAlso: spec.seeAlso } : {})
  };
}

// The README's usage: every command's examples, a comment over each, between the markers README.md holds
export const README_BEGIN = '<!-- usage: made by sleeve from its help (just readme) -->';
export const README_END = '<!-- usage end -->';
export function readmeUsage(program: Command): string {
  const { commands } = describeProgram(program);
  const lines = [PROGRAM_HELP.examples, ...allCommands(commands).map(command => extras(command.path).examples)]
    .flat()
    .filter(([line], index, every) => every.findIndex(([other]) => other === line) === index)
    .flatMap(([line, text]) => [`# ${text}`, line]);
  return [README_BEGIN, '', '```bash', ...lines, '```', '', README_END].join('\n');
}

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
  const { summary, version, commands } = describeProgram(program);
  const option = (doc: OptionDoc) => [
    '.TP',
    `.B ${roff([doc.short, doc.long].filter(Boolean).join(', '))}${doc.value ? doc.optional ? ` [\\fI${roff(doc.value)}\\fR]` : ` \\fI${roff(doc.value)}\\fR` : ''}${doc.repeats ? ' ...' : ''}`,
    roff(describeOption(doc))
  ];
  const examples = (rows: readonly Row[]) => rows.length ? ['.PP', 'Examples:', ...rows.flatMap(([line, text]) => ['.PP', '.RS 4', `.B ${roff(line)}`, '.br', roff(text), '.RE'])] : [];
  const section = (command: CommandDoc) => [
    `.SS "sleeve ${roff(command.path.join(' '))}"`,
    ...commandUsage(command).flatMap((line, index) => [...(index ? ['.br'] : []), `.B ${roff(line)}`]),
    '.PP',
    roff(command.summary === command.description || !command.description ? command.summary : command.description),
    ...argumentRows(command).filter(([, text]) => text).flatMap(([name, text]) => ['.TP', `.I ${roff(name)}`, roff(text)]),
    ...command.options.flatMap(option),
    ...examples(extras(command.path).examples)
  ];
  return [
    '.\\" Made by src/cli/docs.ts from the program; write it again with: just man',
    '.TH SLEEVE 1 "" "sleeve" "User Commands"',
    '.SH NAME',
    `sleeve \\- ${roff(summary.charAt(0).toLowerCase() + summary.slice(1))}`,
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
    `.SS "sleeve help"`,
    ...HELP_COMMAND.usage.flatMap((line, index) => [...(index ? ['.br'] : []), `.B ${roff(`sleeve help ${line}`)}`]),
    '.PP',
    roff(HELP_COMMAND.summary),
    ...examples(HELP_COMMAND.examples),
    '.SH VALUES',
    'The values switches and arguments take, by kind; sleeve help KIND and sleeve help VALUE say more of each.',
    ...VALUE_KINDS.flatMap(kind => [
      `.SS "${roff(kind.name)}"`,
      roff(`${kind.summary}. ${kind.description}`),
      ...kind.values.flatMap(([value, text]) => ['.TP', `.B ${roff(value)}`, roff(text)])
    ]),
    '.SH EXAMPLES',
    ...examples(PROGRAM_HELP.examples).slice(2),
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

// A command's summary for _describe's menu, its colon (the separator) escaped
const brief = (text: string) => text.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
// An option's description inside _arguments' [...]: colons and parentheses are fine there, only a bracket or a
// backslash needs escaping. The first clause, its values and default left out (the menu offers the values, the help
// says them).
const optionBrief = (text: string) => {
  const first = text.replace(/ \([^()]*\)$/, '').split('; ')[0];
  const short = first.length > 70 ? `${first.slice(0, 67)}...` : first;
  return short.replace(/[[\]\\]/g, match => `\\${match}`);
};
const quoted = (text: string) => `'${text.replace(/'/g, '\'\\\'\'')}'`;

// A kind's completion function: its values described (_describe), or with commas between (_values), under a tag of
// the kind's name, so fzf-tab shows them as a group of their own with their summaries
const kindFunction = (kind: string, commas = false) => `_sleeve_kind_${kind.replace(/-/g, '_')}${commas ? '_list' : ''}`;
const actionsFunction = (command: string) => `_sleeve_actions_${command.replace(/-/g, '_')}`;
// An item of _values: name[description], a bracket or a backslash in it escaped
const valuesItem = ([value, text]: Row) => `${value}[${text.replace(/[[\]\\:]/g, match => `\\${match}`)}]`;

function zshKindFunctions(): string[] {
  return VALUE_KINDS.flatMap(kind => {
    const label = kind.name.replace(/-/g, ' ');
    const items = kind.values.map(([value, text]) => quoted(`${value}:${text}`));
    return [
      `# ${kind.name}: ${kind.summary} (sleeve help ${kind.name}); only the values given, when given`,
      `${kindFunction(kind.name)}() {`,
      `  local -a values=(${items.join(' ')})`,
      '  (( $# )) && values=(${(M)values:#(${(j:|:)~@}):*})',
      ...(kind.name === 'look' ? ['  _sleeve_own_presets'] : styleKindOf(kind.name) ? [`  _sleeve_own_styles ${styleKindOf(kind.name)}`] : []),
      `  _describe -V -t ${kind.name} ${quoted(label)} values`,
      '}',
      `${kindFunction(kind.name, true)}() {`,
      `  _values -s , ${quoted(label)} ${kind.values.map(row => quoted(valuesItem(row))).join(' ')}`,
      '}'
    ];
  });
}

// The user's own presets and styles (src/presets/own.ts, ownStyles.ts), each with its file's description or summary line
const zshOwn = (name: string, comment: string, files: string, field: string, fallback: string, tag: string, label: string) => [
  `# ${comment}`,
  `${name}() {`,
  '  local file line; local -a own',
  `  for file in \${XDG_CONFIG_HOME:-$HOME/.config}/sleeve/${files}/*.json(N); do`,
  `    line=\${\${(M)\${(f)"$(<$file)"}:#*\\"${field}\\":*}[1]}`,
  `    line=\${\${line#*\\"${field}\\": \\"}%\\"*}`,
  `    own+=("\${file:t:r}:\${\${line:-${fallback}}[1,70]}")`,
  '  done',
  `  (( $#own )) && _describe -V -t ${tag} '${label}' own`,
  '}'
];
const ZSH_OWN_PRESETS = [
  ...zshOwn('_sleeve_own_presets', 'The presets in your config directory, a group of their own', 'presets', 'description', 'A preset of your own', 'own-presets', 'your own presets'),
  ...zshOwn('_sleeve_own_styles', 'Your styles of the kind given, the same way', 'styles/$1', 'summary', 'A style of your own', 'own-styles', 'your own styles')
];

function zshActionFunctions(): string[] {
  return Object.keys(ACTIONS).flatMap(command => [
    `${actionsFunction(command)}() {`,
    `  local -a actions=(${actionRows(command).map(([action, text]) => quoted(`${action}:${text}`)).join(' ')})`,
    `  _describe -V -t actions ${quoted(`sleeve ${command} action`)} actions`,
    '}'
  ]);
}

// An _arguments action: a word list starting with a space is run as it is (no compadd options added)
function zshAction(completion: Completion): string {
  if (completion === 'files') return '_files';
  if (completion === 'directories') return '_files -/';
  if (completion === 'own-presets') return ' _sleeve_own_presets';
  if (completion === 'own-styles') return ' _sleeve_own_styles $line[1]';
  if (!completion) return '';
  if ('after' in completion) {
    const cases = Object.entries(completion.after).map(([first, kind]) => `(${first}) ${kindFunction(kind)} ;;`);
    return `{case $line[1] in ${cases.join(' ')} esac}`;
  }
  if ('actions' in completion) return ` ${actionsFunction(Object.keys(ACTIONS).find(command => completion.actions.every(([action]) => Object.hasOwn(ACTIONS[command].pages, action)))!)}`;
  if (completion.commas) return ` ${kindFunction(completion.kind, true)}`;
  return ` ${[kindFunction(completion.kind), ...(completion.only ?? [])].join(' ')}`;
}

function zshOption(doc: OptionDoc): string[] {
  const value = doc.value ? `${doc.optional ? '::' : ':'}${doc.value.replace(/[:]/g, '')}:${zshAction(doc.completion)}` : '';
  const repeat = doc.repeats || doc.long === '--style' ? '*' : '';
  const spec = `[${optionBrief(doc.description)}]${value}`;
  if (doc.short) return [`'(${doc.short} ${doc.long})'{${doc.short},${doc.long}}${quoted(spec)}`];
  // One quoted word: two side by side ('--all''[...]') are a quote in them under the rc_quotes option
  return [quoted(`${repeat}${doc.long}${spec}`)];
}

function zshArguments(command: CommandDoc): string[] {
  return command.arguments.map((argument, at) => {
    const action = zshAction(argument.completion);
    if (argument.variadic) return quoted(`*:${argument.name}:${action}`);
    return quoted(`${at + 1}:${argument.name}:${action}`.replace(/^(\d+):/, argument.required ? '$1:' : '$1::'));
  });
}

function zshFunction(command: CommandDoc): string[] {
  const name = `_sleeve_${command.path.join('_').replace(/-/g, '_')}`;
  const specs = [...command.options.flatMap(zshOption), ...zshOption(HELP)];
  if (command.commands.length) {
    const subcommands = command.commands.map(child => quoted(`${child.path.at(-1)}:${brief(child.summary)}`));
    return [
      `${name}() {`,
      '  local curcontext=$curcontext state line',
      `  _arguments -C ${specs.join(' ')} '1: :->command' '*:: :->args'`,
      '  case $state in',
      `    command) local -a commands=(${subcommands.join(' ')}); _describe -t commands command commands ;;`,
      `    args) curcontext="\${curcontext%:*:*}:sleeve-${command.path.join('-')}-$line[1]:"; case $line[1] in ${command.commands.map(child => `${child.path.at(-1)}) _sleeve_${child.path.join('_').replace(/-/g, '_')} ;;`).join(' ')} esac ;;`,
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
  const listed = commands.map(command => quoted(`${command.path[0]}:${brief(command.summary)}`));
  const names = commands.map(command => quoted(`${command.path[0]}:${brief(command.summary)}`)).join(' ');
  return [
    '#compdef sleeve',
    '# Made by src/cli/docs.ts from the program (sleeve completion zsh)',
    '',
    ...commands.flatMap(zshFunction),
    ...ZSH_OWN_PRESETS,
    ...zshKindFunctions(),
    ...zshActionFunctions(),
    '',
    '# sleeve help: a command or a topic (a kind of value), then a subcommand, an action or a value',
    '_sleeve_help() {',
    `  local -a commands=(${names})`,
    `  local -a topics=(${VALUE_KINDS.map(kind => quoted(`${kind.name}:${brief(kind.summary)}`)).join(' ')})`,
    "  _arguments '1: :->command' '2: :->sub' && return",
    '  case $state in',
    '    command) _describe -t commands command commands; _describe -t topics topic topics ;;',
    `    sub) case $words[2] in ${[
      ...commands.filter(command => command.commands.length).map(command => `${command.path[0]}) local -a subs=(${command.commands.map(child => quoted(`${child.path.at(-1)}:${brief(child.summary)}`)).join(' ')}); _describe -t commands command subs ;;`),
      ...Object.keys(ACTIONS).map(command => `${command}) ${actionsFunction(command)} ;;`),
      ...VALUE_KINDS.map(kind => `${kind.name}) ${kindFunction(kind.name)} ;;`)
    ].join(' ')} esac ;;`,
    '  esac',
    '}',
    '',
    '_sleeve() {',
    '  local curcontext=$curcontext state line',
    `  _arguments -C ${[...version.flatMap(zshOption), ...zshOption(HELP)].join(' ')} '1: :->command' '*:: :->args'`,
    '  case $state in',
    `    command) local -a commands=(${listed.join(' ')} ${quoted(`help:${brief(HELP_COMMAND.summary)}`)}); _describe -t commands command commands ;;`,
    '    # the context names the command (sleeve-lyrics), as fzf-tab\'s help previews read it',
    `    args) curcontext="\${curcontext%:*:*}:sleeve-$line[1]:"; case $line[1] in ${commands.map(command => `${command.path[0]}) _sleeve_${command.path[0].replace(/-/g, '_')} ;;`).join(' ')} help) _sleeve_help ;; esac ;;`,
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
  if (completion === 'own-presets') return '_sleeve_words "$(_sleeve_own_presets)"';
  if (completion === 'own-styles') return '_sleeve_words "$(_sleeve_own_presets "styles/$first")"';
  if (!completion) return 'return 0';
  if ('after' in completion) {
    const cases = Object.entries(completion.after).map(([first, kind]) => `${first}) _sleeve_words '${bashWords(completionWords({ kind }))}' ;;`);
    return `case $first in ${cases.join(' ')} esac`;
  }
  const words = completionWords(completion);
  if ('kind' in completion && completion.kind === 'look') return `_sleeve_words '${bashWords(words)}'" $(_sleeve_own_presets)"`;
  if ('kind' in completion && styleKindOf(completion.kind)) return `_sleeve_words '${bashWords(words)}'" $(_sleeve_own_presets styles/${styleKindOf(completion.kind)})"`;
  return 'commas' in completion && completion.commas ? `_sleeve_list '${bashWords(words)}'` : `_sleeve_words '${bashWords(words)}'`;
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
    '# The presets in your config directory, or the styles of a kind (styles/colors)',
    '_sleeve_own_presets() {',
    '  local file',
    '  for file in "${XDG_CONFIG_HOME:-$HOME/.config}"/sleeve/"${1:-presets}"/*.json; do',
    '    [[ -e $file ]] && file=${file##*/} && echo "${file%.json}"',
    '  done',
    '}',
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
    `    help) if (( positional == 0 )); then _sleeve_words '${bashWords([...commands.map(command => command.path[0]), ...VALUE_KINDS.map(kind => kind.name)])}'; elif (( positional == 1 )); then case $first in ${[
      ...commands.filter(command => command.commands.length).map(command => `${command.path[0]}) _sleeve_words '${bashWords(command.commands.map(child => child.path.at(-1)!))}' ;;`),
      ...Object.keys(ACTIONS).map(command => `${command}) _sleeve_words '${bashWords(Object.keys(ACTIONS[command].pages))}' ;;`),
      ...VALUE_KINDS.map(kind => `${kind.name}) _sleeve_words '${bashWords(completionWords({ kind: kind.name }))}' ;;`)
    ].join(' ')} esac; fi ;;`,
    ...every.flatMap(bashCommand),
    '  esac',
    '  return 0',
    '}',
    'complete -F _sleeve sleeve',
    ''
  ].join('\n');
}
