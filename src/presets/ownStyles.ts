import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCommand } from '../protocol/messages.ts';
import { kindOfVariable, SETTING_KINDS, STYLE_KINDS, type Look, type StyleKind } from './kinds.ts';
import { STYLES, type OwnStyles, type PresetStyle } from './styles.ts';

// The user's own styles, a JSON file each in ~/.config/sleeve/styles/KIND (docs/specs/presets.md): a summary, and what it
// sets as a display change has it, of its kind only. None takes the name of one of sleeve's, whose names keep their look.

export const OWN_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const OWN_NAME_RULE = 'small letters, digits and hyphens, at most 40';

export const ownStylesDir = (env: NodeJS.ProcessEnv = process.env) => path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'sleeve', 'styles');

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// What a file holds as a style of the kind; throws on anything a page would refuse, and on what is of another kind
export function readOwnStyle(kind: StyleKind, name: string, text: string): PresetStyle {
  if (!OWN_NAME.test(name)) throw new Error(`a name has ${OWN_NAME_RULE}`);
  if (STYLES[kind].some(style => style.name === name)) throw new Error(`${name} is one of sleeve's own ${kind} styles`);
  const value: unknown = JSON.parse(text);
  if (!isObject(value)) throw new Error('not an object');
  const { summary = '', display = {} } = value;
  if (typeof summary !== 'string') throw new Error('summary is not text');
  if (!isObject(display) || (display.style !== undefined && !isObject(display.style))) throw new Error('display and its style are objects');
  for (const setting of Object.keys(display)) {
    if (setting !== 'style' && (!Object.hasOwn(SETTING_KINDS, setting) || SETTING_KINDS[setting as keyof typeof SETTING_KINDS] !== kind)) throw new Error(`${setting} is not a ${kind} setting`);
  }
  for (const variable of Object.keys(display.style ?? {})) if (kindOfVariable(variable) !== kind) throw new Error(`${variable} is not a ${kind} setting`);
  const parsed = parseCommand(JSON.stringify({ type: 'display', reset: true, ...display }));
  if (!('command' in parsed)) throw new Error(parsed.error);
  return { name, summary: summary || 'A style of your own', look: display as Look };
}

// The user's styles by kind, and what is wrong with the files that hold none
export function ownStyles(dir = ownStylesDir()): { styles: OwnStyles; problems: string[] } {
  const styles: Partial<Record<StyleKind, PresetStyle[]>> = {}, problems: string[] = [];
  for (const kind of STYLE_KINDS) {
    let files: string[];
    try {
      files = readdirSync(path.join(dir, kind)).filter(file => file.endsWith('.json')).sort();
    } catch {
      continue;
    }
    for (const file of files) {
      try {
        (styles[kind] ??= []).push(readOwnStyle(kind, file.slice(0, -'.json'.length), readFileSync(path.join(dir, kind, file), 'utf8')));
      } catch (error) {
        problems.push(`${path.join(dir, kind, file)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return { styles, problems };
}

// Whole or not at all: written beside the file, then moved over it
export function writeWhole(file: string, text: string | Buffer): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, text);
  renameSync(`${file}.new`, file);
}

export function saveStyle(kind: StyleKind, name: string, { summary, display }: { summary: string; display: Look }, dir = ownStylesDir()): string {
  const text = `${JSON.stringify({ summary, display }, null, 2)}\n`;
  readOwnStyle(kind, name, text);
  const file = path.join(dir, kind, `${name}.json`);
  writeWhole(file, text);
  return file;
}

// Deletes one of the user's; false when there is none of the name
export function deleteStyle(kind: StyleKind, name: string, dir = ownStylesDir()): boolean {
  const file = path.join(dir, kind, `${name}.json`);
  if (!OWN_NAME.test(name) || !existsSync(file)) return false;
  rmSync(file);
  return true;
}
