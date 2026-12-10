import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DisplayChange, StyleVariables } from '../protocol/messages.ts';
import { displaySettings, type DisplaySettings } from '../renderer/view.ts';

// sleeve demo's presets: each a look the page can take, shown in turn over the demo song. Together they go through the
// panels and where they stand, the alignments, every word style, ease and effect, the window's backgrounds and the
// cover's animations, the lyrics' own background, and the stylesheet variables that change the most. Each sets only
// what differs from a window's defaults (a test holds them to it), so what it sets is what makes it look as it does.

export interface DemoPreset {
  name: string;
  description: string;
  change: Omit<DisplayChange, 'visible'>;
}

export const DEMO_PRESETS: readonly DemoPreset[] = [
  { name: 'defaults', description: 'A window as it starts: the song on one line at the top left, words filling in as they are sung, over the blurred cover', change: {} },
  { name: 'word', description: 'Each word lights up whole as it starts, rather than filling in', change: { words: 'word' } },
  { name: 'pop', description: 'The word sung grows a little and drops back', change: { words: 'pop' } },
  { name: 'underline-steps', description: 'A line runs under the words, moving in steps, one for every two letters', change: { words: 'underline', wordEase: 'steps' } },
  { name: 'gradient-glow', description: 'The fill eases in and out, in a gradient that glows', change: { wordEase: 'ease-in-out', style: { '--lyrics-sung-color': '#89f7fe #66a6ff', '--lyrics-sung-glow': '8px' } } },
  { name: 'no-word-times', description: 'Whole lines, without following the words', change: { words: 'none', style: { '--lyrics-current-glow': '10px' } } },
  { name: 'pulse-ripple', description: 'A flash as each word starts, and a ring going out from it', change: { wordEffects: 'pulse ripple', style: { '--lyrics-pulse-glow': '22px' } } },
  { name: 'wave', description: 'The letters of the word sung rise and fall in a wave, the lyrics centered', change: { align: 'center', wordEffects: 'wave' } },
  { name: 'swell-spotlight', description: 'The word sung swells, and the rest of the line dims around it', change: { wordEffects: 'swell spotlight', style: { '--lyrics-swell-size': '0.35' } } },
  { name: 'bounce', description: 'A ball bounces from word to word, karaoke style', change: { align: 'center', words: 'word', wordEffects: 'bounce' } },
  { name: 'rise-trail', description: 'Words to come wait low and rise as they are sung, leaving a glow behind; the fill eases out', change: { wordEase: 'ease-out', wordEffects: 'rise trail' } },
  { name: 'card-left', description: 'A card with the cover and the seek bar on the left, the lyrics on the right', change: { preset: 'card', position: 'center-left', nowArea: '40%x100%+0+0', lyricsArea: '60%x100%+40%+0', style: { '--now-scale': '1.6' } } },
  { name: 'full-bottom-right', description: 'The cover, title, artist and album with the seek bar at the bottom right', change: { preset: 'full', position: 'bottom-right', style: { '--now-scale': '1.3' } } },
  { name: 'strip', description: 'The song and its seek bar on a strip along the bottom, the lyrics centered above it', change: { preset: 'strip', position: 'bottom-center', align: 'center', lyricsArea: '70%x86%+15%+0' } },
  { name: 'lyrics-only', description: 'Nothing but the lyrics, right aligned, on a solid color with colors of their own', change: { preset: 'lyrics', align: 'right', background: '#101826', style: { '--lyrics-color': '#8aa4c8', '--lyrics-current-color': '#ffffff', '--lyrics-sung-color': '#ffd479' } } },
  { name: 'swirl', description: 'The cover turning slowly behind everything, its colors tinting the page', change: { style: { '--art-animation': 'sleeve-art-swirl', '--swirl-tint': 'cover' } } },
  { name: 'flow', description: 'The cover\'s colors flowing like ink in water (WebGL)', change: { style: { '--art-animation': 'sleeve-art-flow', '--flow-speed': '1.5' } } },
  { name: 'drift', description: 'The cover drifting and zooming slowly, sharper and brighter', change: { style: { '--art-animation': 'sleeve-art-drift', '--art-blur': '2', '--art-dim': '0.25' } } },
  { name: 'whole-cover', description: 'The whole cover, sharp, beside the lyrics', change: { lyricsArea: '55%x100%+45%+0', style: { '--art-fit': 'contain' } } },
  { name: 'lyrics-panel', description: 'The lyrics on a rounded panel of their own in the middle of the window', change: { align: 'center', lyricsArea: '56%x64%+22%+18%', lyricsBackground: '#0b0f18c8', style: { '--lyrics-background-radius': '24px' } } },
  { name: 'big-and-bold', description: 'Larger lyrics, light around the line sung, which is bolder than the rest', change: { style: { '--lyrics-scale': '1.4', '--lyrics-weight': '500', '--lyrics-current-weight': '800', '--lyrics-current-glow': '14px' } } },
  { name: 'faded-edges', description: 'Lines fade out well before the edges, and past and coming lines dim', change: { style: { '--lyrics-fade-top': '40%', '--lyrics-fade-bottom': '40%', '--lyrics-past-opacity': '0.4', '--lyrics-coming-opacity': '0.6' } } },
  { name: 'halo', description: 'A soft dark halo behind each line, so it reads over a bright cover', change: { style: { '--lyrics-halo': '0.7', '--lyrics-halo-size': '0.5em', '--art-dim': '0' } } }
];

// The stylesheet's own values for its variables (src/renderer/style.css's :root), which a preset's style is set against
export function stylesheetDefaults(css: string = readFileSync(fileURLToPath(new URL('../renderer/style.css', import.meta.url)), 'utf8')): StyleVariables {
  const root = /(?:^|\})\s*:root\s*\{([^}]*)\}/.exec(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  const defaults: StyleVariables = {};
  for (const declaration of root?.[1].split(';') ?? []) {
    const match = /^\s*(--[a-z0-9-]+)\s*:\s*([\s\S]+?)\s*$/.exec(declaration);
    if (match) defaults[match[1]] = match[2].replace(/\s+/g, ' ');
  }
  return defaults;
}

const NO_PARAMS = { get: () => null };
const settingsFor = (change: DisplayChange): DisplaySettings => displaySettings(() => '', NO_PARAMS, false, change);

// The sleeve shell option for each setting, in the order shown
const OPTIONS: Array<[keyof DisplaySettings, string]> = [
  ['preset', '--now'], ['position', '--now-position'], ['align', '--lyrics-align'], ['words', '--lyrics-words'],
  ['wordEase', '--lyrics-word-ease'], ['wordEffects', '--lyrics-word-effects'], ['lyricsArea', '--lyrics-area'],
  ['nowArea', '--now-area'], ['background', '--background'], ['lyricsBackground', '--lyrics-background']
];

// A value as a shell takes it: quoted when it holds anything but plain characters
export function shellWord(text: string): string {
  return /^[a-zA-Z0-9%+,./:=@_-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

// What a preset sets that a window does not have by default, as the sleeve shell options that give it
export function presetOptions(preset: DemoPreset, defaults: StyleVariables = stylesheetDefaults()): string[] {
  const base = settingsFor({});
  const shown = settingsFor(preset.change);
  const options: string[] = [];
  for (const [key, option] of OPTIONS) {
    const value = shown[key], fallback = base[key];
    const text = Array.isArray(value) ? value.join(',') : value;
    if (text !== (Array.isArray(fallback) ? fallback.join(',') : fallback) && text !== null && text !== undefined) options.push(`${option} ${shellWord(String(text))}`);
  }
  for (const [name, value] of Object.entries(preset.change.style ?? {})) {
    if (defaults[name] !== value) options.push(`--style ${shellWord(`${name}=${value}`)}`);
  }
  return options;
}

// The preset a --start names: its name, or its number counted from 1
export function findPreset(text: string, presets: readonly DemoPreset[] = DEMO_PRESETS): number | null {
  const byName = presets.findIndex(preset => preset.name === text.trim());
  if (byName >= 0) return byName;
  const number = Number(text);
  return Number.isInteger(number) && number >= 1 && number <= presets.length ? number - 1 : null;
}
