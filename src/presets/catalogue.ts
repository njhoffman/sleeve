import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { StyleVariables } from '../protocol/messages.ts';
import { displaySettings, type DisplaySettings } from '../renderer/view.ts';
import { over, partOf, STYLE_KINDS, type Look, type Styles } from './kinds.ts';
import { PROPERTIES } from './properties.ts';
import { styleNamed, stylesOf } from './styles.ts';

// The presets: whole looks the page can take, each made of a style of each kind it cares about (styles.ts) and settings
// of its own over them. sleeve presets lists and applies them, and sleeve demo shows them in turn, in this order.
// Together they go through the panels and where they stand, the alignments, every word style, ease and effect, the
// window's backgrounds and the cover's animations, what the lyrics and the panel stand on, and the stylesheet variables
// that change the most, with the looks backdrop's presets and covers have (its src/visualizer/presets.js and
// SLEEVE_COVERS). Each sets only what differs from a window's defaults (a test holds them to it), so what it sets is what
// makes it look as it does.
//
// A variant (`of`) is a preset with other styles, under a name of its own: what was a preset before styles were (0.113.0)
// keeps its name and its exact look (a test holds them to test/fixtures/presets/looks-0.112.1.json).

export type { Styles };

interface Entry {
  name: string;
  of?: string;
  description: string;
  styles: Styles;
  own?: Look;
}

export interface Preset {
  name: string;
  description: string;
  // The preset it is a variant of; null for one of its own
  of: string | null;
  styles: Styles;
  // What it sets over its styles
  own: Look;
  // The whole look
  change: Look;
}

const ENTRIES: readonly Entry[] = [
  { name: 'defaults', description: 'A window as it starts: the song on one line at the top left, words filling in as they are sung, over the blurred cover', styles: {} },
  { name: 'word', of: 'defaults', description: 'Each word lights up whole as it starts, rather than filling in', styles: { words: 'whole' } },
  { name: 'pop', of: 'defaults', description: 'The word sung grows a little and drops back', styles: { words: 'popping' } },
  { name: 'underline-steps', of: 'defaults', description: 'A line runs under the words, moving in steps, one for every two letters', styles: { words: 'bar-steps' } },
  { name: 'gradient-glow', of: 'defaults', description: 'The fill eases in and out, in a gradient that glows', styles: { colors: 'blue', words: 'smooth' } },
  { name: 'no-word-times', description: 'Whole lines, without following the words', styles: { colors: 'glow', words: 'lines' } },
  { name: 'pulse-ripple', of: 'defaults', description: 'A flash as each word starts, and a ring going out from it', styles: { words: 'rings' } },
  { name: 'wave', of: 'defaults', description: 'The letters of the word sung rise and fall in a wave, the lyrics centered', styles: { layout: 'centered', words: 'waving' } },
  { name: 'swell-spotlight', of: 'defaults', description: 'The word sung swells, and the rest of the line dims around it', styles: { words: 'swelling' } },
  { name: 'bounce', of: 'defaults', description: 'A ball bounces from word to word, karaoke style', styles: { layout: 'centered', words: 'ball' } },
  { name: 'rise-trail', of: 'defaults', description: 'Words to come wait low and rise as they are sung, leaving a glow behind; the fill eases out', styles: { words: 'rising' } },
  { name: 'ticker', description: 'The whole song in one row running right to left, the word sung held in the middle', styles: { layout: 'ticker' } },
  { name: 'ticker-bounce', of: 'ticker', description: 'The row along the bottom, the word sung held a third in, a ball hopping along it, the song on a strip above', styles: { layout: 'ticker-low', words: 'ball' } },
  { name: 'ticker-band', description: 'The row on a dark band across the middle, the word sung held two thirds in and lifted in warm colors, faded far at the sides', styles: { layout: 'ticker', colors: 'ember', words: 'popping' }, own: { align: 'right', lyricsArea: '100%x24%+0+38%', lyricsBackground: '#05070cb0', style: { '--lyrics-fade-side': '18%', '--lyrics-row-gap': '4em' } } },
  { name: 'karaoke', description: 'Large centered lyrics in gold, a ball on the words and the rest of the line dimmed, a halo behind', styles: { layout: 'centered', colors: 'gold', words: 'ball-spotlight' }, own: { style: { '--lyrics-scale': '1.3', '--lyrics-halo': '0.6' } } },
  { name: 'word-look', description: 'The word sung in a color, glow, size and lift of its own', styles: { colors: 'ice', words: 'lift' } },
  { name: 'card-left', description: 'A card with the cover and the seek bar on the left, the lyrics on the right', styles: { layout: 'card-left' } },
  { name: 'full-bottom-right', description: 'The cover, title, artist and album with the seek bar at the bottom right', styles: { layout: 'panel-corner' } },
  { name: 'strip', description: 'The song and its seek bar on a strip along the bottom, the lyrics centered above it', styles: { layout: 'strip' } },
  { name: 'lyrics-only', description: 'Nothing but the lyrics, right aligned, on a solid color with colors of their own', styles: { layout: 'lyrics-right', background: 'navy', colors: 'slate' } },
  { name: 'swirl', description: 'The cover turning slowly behind everything, its colors tinting the page', styles: { background: 'swirl' } },
  { name: 'flow', description: 'The cover\'s colors flowing like ink in water (WebGL)', styles: { background: 'flow' } },
  { name: 'drift', description: 'The cover drifting and zooming slowly, sharper and brighter', styles: { background: 'drift' } },
  { name: 'whole-cover', description: 'The whole cover, sharp, beside the lyrics', styles: { background: 'whole-cover' }, own: { lyricsArea: '55%x100%+45%+0' } },
  { name: 'lyrics-panel', description: 'The lyrics on a rounded panel of their own in the middle of the window', styles: { layout: 'inset', background: 'panel' } },
  { name: 'big-and-bold', description: 'Larger lyrics, light around the line sung, which is bolder than the rest', styles: { lettering: 'bold' }, own: { style: { '--lyrics-scale': '1.4', '--lyrics-current-glow': '14px' } } },
  { name: 'faded-edges', description: 'Lines fade out well before the edges, and past and coming lines dim', styles: { colors: 'faded' }, own: { style: { '--lyrics-fade-top': '40%', '--lyrics-fade-bottom': '40%' } } },
  { name: 'minimal-right', description: 'The song on one line at the bottom right, the lyrics right aligned, a bar easing out under the words', styles: { words: 'bar' }, own: { position: 'bottom-right', align: 'right' } },
  { name: 'panel-backed', description: 'The full panel on a dark rounded backing at the bottom left, each word sung lifting with a flash', styles: { words: 'pop-flash' }, own: { preset: 'full', position: 'bottom-left', style: { '--now-background': '#0b0f18c0', '--now-background-radius': '16px' } } },
  { name: 'cover-ellipse', description: 'The lyrics on a soft oval of their own cover, fading out with it before its edge, the window\'s cover darker around it', styles: { layout: 'centered', background: 'cover-oval' }, own: { lyricsArea: '64%x80%+18%+10%', style: { '--lyrics-margin': '20cqw', '--lyrics-anchor': '48%' } } },
  { name: 'spotlit-oval', description: 'A dark oval under the lyrics, its color running out from the middle, with a glow around it', styles: { layout: 'centered' }, own: { lyricsArea: '70%x84%+15%+8%', lyricsBackground: '#0a0e1cb0', style: { '--lyrics-margin': '18cqw', '--lyrics-background-shape': 'ellipse', '--lyrics-background-edge': '30%', '--lyrics-background-falloff': 'smooth', '--lyrics-background-gradient': 'radial-gradient(closest-side, #4a2a6ac0, #1a1f4a60 60%, #0a0e1c00)', '--lyrics-background-shadow': '0 0 60px #8a6affa0' } } },
  { name: 'side-fade', description: 'A dark panel from the left edge that thins out along a gradient of its own, and the lyrics with it', styles: { background: 'side-fade' }, own: { lyricsArea: '62%x100%+0+0', style: { '--lyrics-margin': '6cqw' } } },
  { name: 'frosted-card', description: 'Frosted glass: the cover blurred and brightened behind a thin bordered panel, its shadow on the window', styles: { layout: 'centered', background: 'frosted' }, own: { lyricsArea: '56%x70%+22%+15%' } },
  { name: 'sunken-panel', description: 'A panel running from blue to nothing, dark inside its edges, the lyrics fading well before them', styles: { layout: 'centered' }, own: { lyricsArea: '60%x76%+20%+12%', lyricsBackground: '#0b0f1890', style: { '--lyrics-background-radius': '36px', '--lyrics-background-gradient': 'linear-gradient(180deg, #16306ad0, #0b0f1800 85%)', '--lyrics-background-inner-shadow': '0 0 70px 12px #000000c0', '--lyrics-background-edge': '10%', '--lyrics-background-falloff': 'smooth', '--lyrics-mask': 'on' } } },
  { name: 'panel-glass', description: 'The panel on frosted glass with a gradient, a border and a shadow, its cover round and turning like a record', styles: { layout: 'panel-corner' }, own: { position: 'bottom-left', style: { '--now-scale': '1.4', '--now-cover-radius': '50%', '--now-cover-spin': '8s', '--now-background': '#10182880', '--now-background-radius': '20px', '--now-background-blur': '14px', '--now-background-gradient': 'linear-gradient(120deg, #ff6a8850, #2a3a8a30 70%)', '--now-background-border': '1px solid #ffffff38', '--now-background-shadow': '0 12px 30px #000000a0' } } },
  { name: 'panel-melt', description: 'The card on a soft oval melting into the window, its text in a hierarchy of opacities', styles: { layout: 'panel-left' }, own: { preset: 'card', nowArea: '42%x100%+0+0', lyricsArea: '58%x100%+42%+0', style: { '--now-background': '#05070cc0', '--now-background-shape': 'ellipse', '--now-background-edge': '70%', '--now-background-falloff': 'smooth', '--now-background-padding': '7em', '--now-artist-opacity': '0.8', '--now-album-opacity': '0.5', '--now-times-opacity': '0.5', '--now-seek-opacity': '0.7' } } },
  { name: 'sharp', description: 'The cover itself, sharp across the window, a scrim behind the lyrics', styles: { background: 'sharp' } },
  { name: 'sharp-stage', description: 'The sharp cover darkened into its corners, the panel over it and the lyrics on the left', styles: { layout: 'panel-corner', background: 'sharp-dark' }, own: { lyricsArea: '50%x100%+0+0', style: { '--now-scale': '1.5' } } },
  { name: 'sharp-lyrics', description: 'The sharp cover behind the lyrics alone, over the blurred one in the window', styles: { layout: 'centered' }, own: { lyricsArea: '50%x80%+25%+10%', lyricsBackground: 'cover', style: { '--lyrics-art-size': '512', '--lyrics-art-blur': '0', '--lyrics-art-scale': '1', '--lyrics-art-dim': '0.6', '--lyrics-background-radius': '18px', '--lyrics-background-shadow': '0 14px 44px #000000d0', '--lyrics-mask': 'on', '--lyrics-mask-edge': '10%' } } },
  { name: 'sharp-turning', description: 'Sharp copies of the cover turning evenly through each other at half strength, untinted', styles: { layout: 'centered', background: 'turning' } },
  { name: 'sharp-tinted', of: 'sharp-turning', description: 'The same sharp copies, tinted by the cover\'s dark accent', styles: { background: 'turning-tinted' } },
  { name: 'sharp-bright', of: 'sharp-turning', description: 'The sharp copies brightened into a collage, inverting each other hard; more for watching than reading', styles: { background: 'turning-bright' } },
  { name: 'sharp-bright-tinted', of: 'sharp-turning', description: 'That collage calmed by the cover\'s dark accent', styles: { background: 'turning-bright-tinted' } },
  { name: 'sharp-duotone', of: 'sharp-turning', description: 'The sharp copies in one fixed blue, the same for every song', styles: { background: 'turning-blue' } },
  { name: 'sunamu', description: 'Sunamu\'s background as Sunamu draws it, two blurred copies of the cover turning, its card on the left and lyrics on the right', styles: { layout: 'panel-left', background: 'sunamu' } },
  { name: 'sunamu-tinted', of: 'sunamu', description: 'The same in one rich tone of the cover\'s dark accent', styles: { background: 'sunamu-tinted' } },
  { name: 'sunamu-offset', of: 'sunamu', description: 'The second copy half a turn behind, the two meeting at opposite angles for stronger colors', styles: { layout: 'centered', background: 'sunamu-offset' } },
  { name: 'sunamu-vivid', of: 'sunamu', description: 'Its colors pushed much richer, for pale covers', styles: { layout: 'centered', background: 'sunamu-vivid' } },
  { name: 'soft', description: 'The turning copies less blurred and brighter, soft shapes with edges that keep forming', styles: { layout: 'centered', background: 'soft' } },
  { name: 'soft-tinted', of: 'soft', description: 'Those soft shapes in the cover\'s dark accent, the song on a strip along the bottom', styles: { layout: 'strip-wide', background: 'soft-tinted' } },
  { name: 'swirl-lively', of: 'swirl', description: 'The shader\'s swirl of smaller, sharper copies, a turn every 35 seconds', styles: { layout: 'centered', background: 'swirl-lively' } },
  { name: 'veil', description: 'Backdrop\'s veil, which over a wallpaper lets it show through (a window is opaque): the panel above the lyrics on the left', styles: { layout: 'column', background: 'veil' } },
  { name: 'blend', description: 'The cover at part strength, blended with the wallpaper where there is one, the song on a strip above centered lyrics', styles: { layout: 'strip-top', background: 'blend' }, own: { lyricsArea: '60%x80%+20%+10%' } },
  { name: 'cover-only', description: 'No lyrics: the panel as a large card in the middle, over soft tinted swirls', styles: { layout: 'cover-card', background: 'soft-tinted' } },
  { name: 'depth', description: 'Every line but the one sung small, blurred and faint, as if out of focus', styles: { lettering: 'depth' }, own: { style: { '--lyrics-scale': '1.15', '--lyrics-coming-opacity': '0.8', '--lyrics-past-opacity': '0.5' } } },
  { name: 'crawl', description: 'The lyrics leaning back into the distance in gold capitals, like a film\'s opening crawl', styles: { layout: 'centered', background: 'black', colors: 'film-gold', lettering: 'capitals' }, own: { style: { '--lyrics-tilt': '28deg', '--lyrics-anchor': '62%', '--lyrics-margin': '20cqw' } } },
  { name: 'book', description: 'An italic serif, widely spaced, each line breathing, the panel in the same face', styles: { layout: 'centered', lettering: 'book' } },
  { name: 'outlined', description: 'Letters outlined in black with no shadow, for any background, over the bare sharp cover', styles: { background: 'sharp', lettering: 'outlined', words: 'whole' }, own: { style: { '--lyrics-scrim': '0', '--art-dim': '0', '--lyrics-color': '#ffffff', '--lyrics-color-coming': '#b8c4d8', '--lyrics-sung-color': '#ffe14a' } } },
  { name: 'neon', description: 'Each word flickers on like a neon tube and glows', styles: { colors: 'neon', words: 'flickering' }, own: { background: '#07060d' } },
  { name: 'jitter', description: 'Each word shakes as it lands', styles: { layout: 'centered', lettering: 'heavy', words: 'shaking' } },
  { name: 'typed', description: 'The words come in letter by letter as they are sung, as if typed', styles: { lettering: 'mono', words: 'typing' }, own: { style: { '--lyrics-scale': '0.9' } } },
  { name: 'focus', of: 'defaults', description: 'Lines blur the further they are from the one sung', styles: { layout: 'centered', words: 'focusing' } },
  { name: 'blend-screen', description: 'The lyrics\' own sharp cover screened over the window\'s in a soft oval', styles: { layout: 'centered' }, own: { lyricsArea: '70%x86%+15%+7%', lyricsBackground: 'cover@0.7', style: { '--lyrics-margin': '18cqw', '--lyrics-background-blend': 'screen', '--lyrics-background-shape': 'ellipse', '--lyrics-background-edge': '50%', '--lyrics-background-falloff': 'smooth', '--lyrics-art-size': '512', '--lyrics-art-blur': '0', '--lyrics-art-scale': '1' } } },
  { name: 'current-plate', description: 'A plate fading out at both sides behind the line sung, the words still to come fainter', styles: { layout: 'centered', background: 'line-plate' }, own: { style: { '--lyrics-ahead-opacity': '0.6', '--lyrics-past-opacity': '0.5' } } },
  { name: 'ghost', description: 'Everything faint: the lyrics, the panel and the effects at a fraction of their strength, over a dark vignette', styles: { colors: 'faint' }, own: { preset: 'full', position: 'bottom-right', wordEffects: 'pulse ripple', style: { '--art-vignette': '0.9', '--lyrics-effects-opacity': '0.4' } } },
  { name: 'breathe-strip-top', description: 'The cover breathing slowly, the song on a strip along the top, a ring and an afterglow on each word', styles: { layout: 'strip-top', background: 'breathe', words: 'echo' } },
  { name: 'halo', description: 'A soft dark halo behind each line, so it reads over a bright cover', styles: { background: 'halo' } },
  { name: 'artist-wall', description: 'The artist across the window, the song at the bottom right on a soft dark backing and the lyrics large on the left', styles: { layout: 'panel-corner', background: 'artist' }, own: { lyricsArea: '60%x86%+0+0', style: { '--now-halo': '0.55', '--lyrics-scale': '1.2', '--lyrics-halo': '0.35' } } },
  { name: 'artist-card', description: 'The artist\'s portrait, round, over the song on the left, sharp turning covers in the cover\'s dark accent behind', styles: { layout: 'artist-card', background: 'turning-tinted' } },
  { name: 'blue-show', description: 'Everything in blue over sharp turning covers, heavy letters, every word with a flash, a swell and a bounce', styles: { layout: 'panel-left', background: 'turning-blue', colors: 'sky', lettering: 'heavy', words: 'show' } },
  { name: 'mint-strip', description: 'Sharp turning covers in blue, the words sung popping in mint, the song on a strip below', styles: { layout: 'strip', background: 'turning-blue', colors: 'mint', words: 'popping-smooth' } },
  { name: 'framed-cover', description: 'The whole cover like a print on a wall, rounded with a deep shadow, the lyrics beside it', styles: { background: 'framed', lettering: 'spaced' }, own: { lyricsArea: '52%x90%+48%+5%' } },
  { name: 'slow-ink', description: 'Large soft shapes in the cover\'s colors, hardly moving, a few light wide-set lines in the middle', styles: { layout: 'inset', background: 'flow-slow', lettering: 'spaced', words: 'smooth' } },
  { name: 'busy-ink', description: 'Fine folds of richer color racing behind capitals that pop', styles: { layout: 'strip', background: 'flow-busy', lettering: 'capitals', words: 'popping' } },
  { name: 'duet', description: 'Backing vocals small and faint beside the lead, in rose, the song on the right glowing too', styles: { layout: 'panel-right', colors: 'rose', words: 'duet' } },
  { name: 'paper', description: 'A page of a book: dark serif on warm paper, the words turning red as they are sung', styles: { layout: 'centered', background: 'paper', colors: 'ink', lettering: 'book' } },
  { name: 'tall', description: 'For a monitor on its side: the card in the upper half and the lyrics below it, over the cover in soft turning shapes', styles: { layout: 'tall', background: 'soft' } },
  { name: 'subtitles', description: 'A few outlined lines low on the screen, nothing else, the desktop showing through on the overlay', styles: { layout: 'low-band', background: 'clear', lettering: 'outlined' } },
  { name: 'focus-pull', description: 'The cover turning in and out of focus behind the lyrics', styles: { layout: 'centered', background: 'focus-pull' } },
  { name: 'focus-trade', description: 'Two copies of the cover trading focus, one sharpening as the other melts', styles: { layout: 'centered', background: 'focus-trade' } },
  { name: 'sharp-over-soft', description: 'A sharp cover turning over a soft one, deep in color', styles: { layout: 'centered', background: 'sharp-over-soft' } },
  { name: 'focus-rim', description: 'The cover sharp at the edges and soft under the lyrics', styles: { layout: 'centered', background: 'focus-rim' } },
  { name: 'focus-sweep', description: 'A band of focus drifting across the soft cover', styles: { layout: 'centered', background: 'focus-sweep' } },
  { name: 'develop', description: 'The cover developing like a photograph, from color to sharp, each song', styles: { layout: 'centered', background: 'develop' } }
];

// The look of a preset with some of its styles replaced. A style chosen takes the place of all the preset has of its
// kind, its own settings too.
export function lookOf(preset: Pick<Preset, 'styles' | 'own'>, chosen: Styles = {}): Look {
  let look: Look = {};
  for (const kind of STYLE_KINDS) {
    const name = chosen[kind] ?? preset.styles[kind];
    if (name !== undefined) {
      const style = styleNamed(kind, name);
      if (!style) throw new Error(`No ${kind} style ${name} (${stylesOf(kind).map(each => each.name).join(', ')})`);
      look = over(look, style.look);
    }
    if (chosen[kind] === undefined) look = over(look, partOf(preset.own, kind));
  }
  return look;
}

export const PRESETS: readonly Preset[] = ENTRIES.map(({ name, of = null, description, styles, own = {} }) => {
  const base = of === null ? null : ENTRIES.find(entry => entry.name === of)!;
  // A variant's styles stand in its preset's; what its preset sets itself goes with the kinds it leaves alone
  const made = base
    ? { styles: { ...base.styles, ...styles }, own: STYLE_KINDS.filter(kind => styles[kind] === undefined).reduce<Look>((look, kind) => over(look, partOf(base.own ?? {}, kind)), {}) }
    : { styles, own };
  return { name, description, of, ...made, change: lookOf(made) };
});

export const presetNamed = (name: string): Preset | null => PRESETS.find(preset => preset.name === name) ?? null;

// A look for any page, the overlay too: what a window shows by default and the overlay does not (the line naming the
// song, the cover), said
export const everywhere = (look: Look): Look => ({ preset: 'minimal', background: 'cover', ...look });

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

// What each property is in a window that no look changes
export function propertyDefaults(stylesheet = stylesheetDefaults()): Record<string, string> {
  const settings = displaySettings(() => '', { get: () => null }, false, {});
  // null there is what a window does by itself
  const unset: Record<string, string> = { background: 'cover', lyricsBackground: 'none', lyricsArea: '', nowArea: '', wordEffects: 'none' };
  return Object.fromEntries(PROPERTIES.map(({ name }) => {
    const own = /^var\((--[a-z0-9-]+)\)$/.exec(stylesheet[name] ?? '');
    return [name, name.startsWith('--') ? (own ? stylesheet[own[1]] : stylesheet[name]) ?? '' : unset[name] ?? String(settings[name as keyof typeof settings])];
  }));
}

const NO_PARAMS = { get: () => null };
const settingsFor = (change: Look): DisplaySettings => displaySettings(() => '', NO_PARAMS, false, change);

// The sleeve shell option for each setting, in the order shown
const OPTIONS: Array<[keyof DisplaySettings, string]> = [
  ['preset', '--now'], ['position', '--now-position'], ['align', '--lyrics-align'], ['direction', '--lyrics-direction'], ['words', '--lyrics-words'],
  ['wordEase', '--lyrics-word-ease'], ['wordEffects', '--lyrics-word-effects'], ['lyricsArea', '--lyrics-area'],
  ['nowArea', '--now-area'], ['background', '--background'], ['lyricsBackground', '--lyrics-background']
];

// A value as a shell takes it: quoted when it holds anything but plain characters
export function shellWord(text: string): string {
  return /^[a-zA-Z0-9%+,./:=@_-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

// What a preset sets that a window does not have by default, as the sleeve shell options that give it
export function presetOptions(preset: { change: Look }, defaults: StyleVariables = stylesheetDefaults()): string[] {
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
export function findPreset(text: string, presets: ReadonlyArray<{ name: string }> = PRESETS): number | null {
  const byName = presets.findIndex(preset => preset.name === text.trim());
  if (byName >= 0) return byName;
  const number = Number(text);
  return Number.isInteger(number) && number >= 1 && number <= presets.length ? number - 1 : null;
}
