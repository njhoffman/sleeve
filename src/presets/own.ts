import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCommand } from '../protocol/messages.ts';
import { lookOf, PRESETS, type Preset, type Styles } from './catalogue.ts';
import { kindOfVariable, SETTING_KINDS, STYLE_KINDS, type Look } from './kinds.ts';
import { styleNamed } from './styles.ts';

// The user's own presets, a JSON file each in ~/.config/sleeve/presets (docs/specs/presets.md): a description, the styles,
// and the settings over them as a display change has them. One named as a shipped preset takes its place.

export interface OwnPreset {
  description: string;
  styles: Styles;
  display?: Look;
}

export const PRESET_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const ownPresetsDir = (env: NodeJS.ProcessEnv = process.env) => path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'sleeve', 'presets');

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// What a file holds as a preset; throws on anything a page would refuse
export function readOwnPreset(name: string, text: string): Preset {
  const value: unknown = JSON.parse(text);
  if (!isObject(value)) throw new Error('not an object');
  const { description = '', styles = {}, display = {} } = value;
  if (typeof description !== 'string') throw new Error('description is not text');
  if (!isObject(styles) || !isObject(display)) throw new Error('styles and display are objects');
  for (const [kind, style] of Object.entries(styles)) {
    if (!(STYLE_KINDS as readonly string[]).includes(kind)) throw new Error(`no kind of style ${kind}`);
    if (typeof style !== 'string' || !styleNamed(kind as keyof Styles, style)) throw new Error(`no ${kind} style ${String(style)}`);
  }
  for (const name of ['type', 'id', 'instance', 'visible', 'reset', 'replace']) if (name in display) throw new Error(`display has no ${name} in a preset`);
  const own = display as Look;
  // lookOf passes over what is of no kind
  for (const setting of Object.keys(own)) if (setting !== 'style' && !(setting in SETTING_KINDS)) throw new Error(`display has no ${setting}`);
  for (const variable of Object.keys(isObject(own.style) ? own.style : {})) if (kindOfVariable(variable) === null) throw new Error(`${variable} is not a stylesheet variable a page takes`);
  const change = lookOf({ styles: styles as Styles, own });
  const parsed = parseCommand(JSON.stringify({ type: 'display', reset: true, ...change }));
  if (!('command' in parsed)) throw new Error(parsed.error);
  return { name, description: description || 'A preset of your own', of: null, styles: styles as Styles, own, change };
}

// The user's presets by name, and what is wrong with the files that hold none
export function ownPresets(dir = ownPresetsDir()): { presets: Preset[]; problems: string[] } {
  const presets: Preset[] = [], problems: string[] = [];
  let files: string[];
  try {
    files = readdirSync(dir).filter(file => file.endsWith('.json')).sort();
  } catch {
    return { presets, problems };
  }
  for (const file of files) {
    const name = file.slice(0, -'.json'.length);
    try {
      if (!PRESET_NAME.test(name)) throw new Error('a name has small letters, digits and hyphens');
      presets.push(readOwnPreset(name, readFileSync(path.join(dir, file), 'utf8')));
    } catch (error) {
      problems.push(`${path.join(dir, file)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { presets, problems };
}

// Every preset there is: the shipped ones in their order, those of the user's with the same name in their place, then the
// rest of the user's
export function allPresets(own: readonly Preset[] = ownPresets().presets): Preset[] {
  const mine = new Map(own.map(preset => [preset.name, preset]));
  const shipped = PRESETS.map(preset => mine.get(preset.name) ?? preset);
  return [...shipped, ...own.filter(({ name }) => !PRESETS.some(preset => preset.name === name))];
}

export function savePreset(name: string, { description, styles, display }: OwnPreset, dir = ownPresetsDir()): string {
  if (!PRESET_NAME.test(name)) throw new Error(`Not a name for a preset: ${name} (small letters, digits and hyphens, at most 40)`);
  const text = `${JSON.stringify({ description, styles, ...(display && Object.keys(display).length ? { display } : {}) }, null, 2)}\n`;
  readOwnPreset(name, text);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  // Whole or not at all: written beside it, then moved over it
  writeFileSync(`${file}.new`, text);
  renameSync(`${file}.new`, file);
  return file;
}

// Deletes one of the user's; false when there is none of the name
export function deletePreset(name: string, dir = ownPresetsDir()): boolean {
  const file = path.join(dir, `${name}.json`);
  if (!PRESET_NAME.test(name) || !existsSync(file)) return false;
  rmSync(file);
  return true;
}
