// The --help cache. fzf-tab's preview runs `sleeve SUB --help` on every cursor move, and loading the program takes most
// of a second, so the help rendered once is kept in $XDG_CACHE_HOME/sleeve/help/ and read by index.ts before anything
// else loads. Keyed by the code (where it is, the version, and when the files the help comes from last changed), the
// words asked about, the width and the color; only the current code's entries are kept. Only node: modules here.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HELP_SWITCHES = ['--help', '-h'];
const MAX_WIDTH = 100;
const DEFAULT_WIDTH = 80;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

// What the help is made of besides src/cli/: the values its switches take, the shell's options, the version
const SOURCES = ['package.json', 'src/shell/layout.ts', 'src/protocol/messages.ts', 'src/presets/catalogue.ts', 'src/presets/styles.ts', 'src/presets/kinds.ts', 'src/core/fetchLyrics.ts',
  'src/core/defaults.ts', 'src/daemon/paths.ts'];

export interface HelpRequest {
  // The words after sleeve naming what help is asked about ([] for sleeve's own), as given: the program resolves them
  words: string[];
  // Nothing but those words and one help switch (or help WORDS): the help can be cached under the words
  simple: boolean;
}

// The help args ask for: `--help` or `-h` anywhere, or `help [WORDS]` first; null when they ask for none. The words are
// the leading ones before the first switch (after help, every one).
export function helpRequest(args: readonly string[]): HelpRequest | null {
  if (args[0] === 'help') {
    const rest = args.slice(1);
    // help --help: the help of help
    if (rest.length && rest.every(arg => HELP_SWITCHES.includes(arg))) return { words: ['help'], simple: true };
    return { words: rest.filter(arg => !HELP_SWITCHES.includes(arg)), simple: rest.every(arg => !arg.startsWith('-') || HELP_SWITCHES.includes(arg)) };
  }
  const at = args.findIndex(arg => HELP_SWITCHES.includes(arg));
  if (at < 0) return null;
  const first = args.findIndex(arg => arg.startsWith('-'));
  const words = args.slice(0, first);
  return { words, simple: first === at && at === args.length - 1 };
}

// How wide the help is: FZF_PREVIEW_COLUMNS, then COLUMNS, then the terminal's, at most 100; 80 when none is known
export function helpWidth(env: NodeJS.ProcessEnv, columns: number | null | undefined): number {
  const known = [env.FZF_PREVIEW_COLUMNS, env.COLUMNS, columns].map(Number).find(value => value > 0);
  return known ? Math.min(Math.floor(known), MAX_WIDTH) : DEFAULT_WIDTH;
}

// Whether the help is colored: never with NO_COLOR; always with CLICOLOR_FORCE (a preview pipes it); otherwise when the
// stream shows color (a terminal, or FORCE_COLOR)
export function helpColor(env: NodeJS.ProcessEnv, streamColor: boolean): boolean {
  if (env.NO_COLOR) return false;
  if (env.CLICOLOR_FORCE && env.CLICOLOR_FORCE !== '0') return true;
  return streamColor;
}

const cacheRoot = (env: NodeJS.ProcessEnv) => path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'sleeve', 'help');

// The code the help comes from: where it is, and when its files changed (the version is in package.json's time)
function codeKey(): string {
  let cli: string[] = [];
  try {
    cli = readdirSync(HERE).filter(file => file.endsWith('.ts')).map(file => `src/cli/${file}`);
  } catch {
    // no listing: the other files still key it
  }
  const stamps = [...SOURCES, ...cli].map(file => {
    try {
      return statSync(path.join(ROOT, file)).mtimeMs;
    } catch {
      return 0;
    }
  });
  return createHash('sha1').update([ROOT, ...stamps].join('\n')).digest('hex').slice(0, 16);
}

export interface HelpContext {
  env: NodeJS.ProcessEnv;
  width: number;
  color: boolean;
}

// Kept under the words: commands, topics and actions (cache clear, card, ctl nudge), Musixmatch's methods
// (musixmatch artist.get); not files and other arguments
function cacheFile(args: readonly string[], { env, width, color }: HelpContext): string | null {
  const request = helpRequest(args);
  if (!request?.simple || request.words.some(word => !/^[a-z][a-z0-9-]*$/.test(word) && !/^[a-z][a-z.]*\.(get|search)$/.test(word))) return null;
  // help WORDS apart from WORDS --help: it takes topics, and is strict about the words (help lyrics nope fails)
  const name = ['sleeve', ...(args[0] === 'help' ? ['help'] : []), ...request.words].join('-');
  return path.join(cacheRoot(env), codeKey(), `${name}-${width}-${color ? 'color' : 'plain'}.txt`);
}

// The help kept for args, or null (none kept, or not a help request that is cached)
export function cachedHelp(args: readonly string[], context: HelpContext): string | null {
  const file = cacheFile(args, context);
  if (!file) return null;
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

// Keeps the help printed for args; the entries of other code go. A failure to write is no error: the help was printed.
export function storeHelp(args: readonly string[], text: string, context: HelpContext): boolean {
  const file = cacheFile(args, context);
  if (!file) return false;
  try {
    const directory = path.dirname(file);
    if (!existsSync(directory)) {
      const root = path.dirname(directory);
      if (existsSync(root)) for (const entry of readdirSync(root)) rmSync(path.join(root, entry), { recursive: true, force: true });
      mkdirSync(directory, { recursive: true });
    }
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, text);
    renameSync(temporary, file);
    return true;
  } catch {
    return false;
  }
}
