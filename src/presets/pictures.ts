import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Look } from './kinds.ts';
import { writeWhole } from './ownStyles.ts';

// The pictures of the presets, for the preset page's list: taken in Chrome by `just preset-pictures` (src/bench/tryPresets.ts),
// kept in ~/.cache/sleeve/presets. A picture's name has the look it was taken of in it, so a preset whose look has changed
// has no picture rather than an old one.

export const picturesDir = (env: NodeJS.ProcessEnv = process.env) => path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'sleeve', 'presets');

// The same look is the same text, in whatever order it was put together
export const lookKey = (look: Look): string => JSON.stringify(Object.entries({ ...look, style: Object.entries(look.style ?? {}).sort() }).sort());

export const pictureName = (preset: string, look: Look): string => `${preset}-${createHash('sha256').update(lookKey(look)).digest('hex').slice(0, 12)}.jpg`;

// The names of the pictures there are
export function picturesHere(dir = picturesDir()): ReadonlySet<string> {
  try {
    return new Set(readdirSync(dir).filter(file => file.endsWith('.jpg')));
  } catch {
    return new Set();
  }
}

export function readPicture(name: string, dir = picturesDir()): Buffer | null {
  try {
    return readFileSync(path.join(dir, path.basename(name)));
  } catch {
    return null;
  }
}

// Keeps a preset's picture in place of those of looks it had
export function savePicture(preset: string, look: Look, picture: Buffer, dir = picturesDir()): string {
  mkdirSync(dir, { recursive: true });
  const name = pictureName(preset, look);
  writeWhole(path.join(dir, name), picture);
  for (const file of picturesHere(dir)) if (file !== name && file.startsWith(`${preset}-`) && /^[0-9a-f]{12}\.jpg$/.test(file.slice(preset.length + 1))) rmSync(path.join(dir, file));
  return path.join(dir, name);
}
