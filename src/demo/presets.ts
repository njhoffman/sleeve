import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DisplayChange, StyleVariables } from '../protocol/messages.ts';
import { displaySettings, type DisplaySettings } from '../renderer/view.ts';

// sleeve demo's presets: each a look the page can take, shown in turn over the demo song. Together they go through the
// panels and where they stand, the alignments, every word style, ease and effect, the window's backgrounds and the
// cover's animations, the lyrics' own background and the panel's, and the stylesheet variables that change the most, with
// the looks backdrop's presets and covers have (its src/visualizer/presets.js and SLEEVE_COVERS). Each sets only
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
  { name: 'ticker', description: 'The whole song in one row running right to left, the word sung held in the middle', change: { direction: 'horizontal', align: 'center' } },
  { name: 'ticker-bounce', description: 'The row along the bottom, the word sung held a third in, a ball hopping along it, the song on a strip above', change: { direction: 'horizontal', words: 'word', wordEffects: 'bounce', preset: 'strip', position: 'top-center', lyricsArea: '100%x30%+0+70%' } },
  { name: 'ticker-band', description: 'The row on a dark band across the middle, the word sung held two thirds in and lifted in warm colors, faded far at the sides', change: { direction: 'horizontal', align: 'right', words: 'pop', lyricsArea: '100%x24%+0+38%', lyricsBackground: '#05070cb0', style: { '--lyrics-sung-color': '#f6d365 #fda085', '--lyrics-fade-side': '18%', '--lyrics-row-gap': '4em' } } },
  { name: 'karaoke', description: 'Large centered lyrics in gold, a ball on the words and the rest of the line dimmed, a halo behind', change: { align: 'center', wordEffects: 'bounce spotlight', style: { '--lyrics-scale': '1.3', '--lyrics-sung-color': '#ffd479', '--lyrics-halo': '0.6' } } },
  { name: 'word-look', description: 'The word sung in a color, glow, size and lift of its own', change: { words: 'word', style: { '--lyrics-word-color': '#7ee8fa', '--lyrics-word-glow': '12px', '--lyrics-word-scale': '1.15', '--lyrics-word-lift': '0.08em' } } },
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
  { name: 'minimal-right', description: 'The song on one line at the bottom right, the lyrics right aligned, a bar easing out under the words', change: { position: 'bottom-right', align: 'right', words: 'underline', wordEase: 'ease-out' } },
  { name: 'panel-backed', description: 'The full panel on a dark rounded backing at the bottom left, each word sung lifting with a flash', change: { preset: 'full', position: 'bottom-left', words: 'pop', wordEffects: 'pulse', style: { '--now-background': '#0b0f18c0', '--now-background-radius': '16px' } } },
  { name: 'cover-ellipse', description: 'The lyrics on a soft oval of their own cover, fading out with it before its edge, the window\'s cover darker around it', change: { align: 'center', lyricsArea: '64%x80%+18%+10%', lyricsBackground: 'cover@0.8', style: { '--lyrics-art-dim': '0.35', '--lyrics-background-shape': 'ellipse', '--lyrics-background-edge': '45%', '--lyrics-background-falloff': 'smooth', '--lyrics-margin': '20cqw', '--lyrics-anchor': '48%', '--art-dim': '0.7' } } },
  // The containers: what the lyrics and the panel stand on, blended into what is around them
  { name: 'spotlit-oval', description: 'A dark oval under the lyrics, its color running out from the middle, with a glow around it', change: { align: 'center', lyricsArea: '70%x84%+15%+8%', lyricsBackground: '#0a0e1cb0', style: { '--lyrics-background-shape': 'ellipse', '--lyrics-background-edge': '30%', '--lyrics-background-falloff': 'smooth', '--lyrics-background-gradient': 'radial-gradient(closest-side, #4a2a6ac0, #1a1f4a60 60%, #0a0e1c00)', '--lyrics-background-shadow': '0 0 60px #8a6affa0', '--lyrics-margin': '18cqw' } } },
  { name: 'side-fade', description: 'A dark panel from the left edge that thins out along a gradient of its own, and the lyrics with it', change: { lyricsArea: '62%x100%+0+0', lyricsBackground: '#05070ce0', style: { '--lyrics-background-mask': 'linear-gradient(to right, #000 45%, #00000080 70%, transparent)', '--lyrics-margin': '6cqw' } } },
  { name: 'frosted-card', description: 'Frosted glass: the cover blurred and brightened behind a thin bordered panel, its shadow on the window', change: { align: 'center', lyricsArea: '56%x70%+22%+15%', lyricsBackground: '#ffffff14', style: { '--lyrics-background-radius': '28px', '--lyrics-background-blur': '18px', '--lyrics-background-saturate': '1.6', '--lyrics-background-brightness': '0.8', '--lyrics-background-border': '1px solid #ffffff40', '--lyrics-background-shadow': '0 18px 40px #000000b0', '--lyrics-background-gradient': 'linear-gradient(160deg, #ffffff30, #ffffff00 45%)', '--lyrics-mask': 'on', '--lyrics-mask-edge': '8%', '--art-blur': '0', '--art-size': '512', '--art-scale': '1' } } },
  { name: 'sunken-panel', description: 'A panel running from blue to nothing, dark inside its edges, the lyrics fading well before them', change: { align: 'center', lyricsArea: '60%x76%+20%+12%', lyricsBackground: '#0b0f1890', style: { '--lyrics-background-radius': '36px', '--lyrics-background-gradient': 'linear-gradient(180deg, #16306ad0, #0b0f1800 85%)', '--lyrics-background-inner-shadow': '0 0 70px 12px #000000c0', '--lyrics-background-edge': '10%', '--lyrics-background-falloff': 'smooth', '--lyrics-mask': 'on' } } },
  { name: 'panel-glass', description: 'The panel on frosted glass with a gradient, a border and a shadow, its cover round and turning like a record', change: { preset: 'full', position: 'bottom-left', style: { '--now-scale': '1.4', '--now-background': '#10182880', '--now-background-radius': '20px', '--now-background-blur': '14px', '--now-background-gradient': 'linear-gradient(120deg, #ff6a8850, #2a3a8a30 70%)', '--now-background-border': '1px solid #ffffff38', '--now-background-shadow': '0 12px 30px #000000a0', '--now-cover-radius': '50%', '--now-cover-spin': '8s' } } },
  { name: 'panel-melt', description: 'The card on a soft oval melting into the window, its text in a hierarchy of opacities', change: { preset: 'card', position: 'center-left', nowArea: '42%x100%+0+0', lyricsArea: '58%x100%+42%+0', style: { '--now-scale': '1.4', '--now-background': '#05070cc0', '--now-background-shape': 'ellipse', '--now-background-edge': '70%', '--now-background-falloff': 'smooth', '--now-background-padding': '7em', '--now-artist-opacity': '0.8', '--now-album-opacity': '0.5', '--now-times-opacity': '0.5', '--now-seek-opacity': '0.7' } } },
  // backdrop's covers: the cover as it is, and Sunamu's two turning copies of it, blurred, soft and sharp
  { name: 'sharp', description: 'The cover itself, sharp across the window, a scrim behind the lyrics', change: { style: { '--art-size': '512', '--art-blur': '0', '--art-scale': '1', '--art-opacity': '1', '--art-dim': '0.25' } } },
  { name: 'sharp-stage', description: 'The sharp cover darkened into its corners, the panel over it and the lyrics on the left', change: { preset: 'full', position: 'bottom-right', lyricsArea: '50%x100%+0+0', style: { '--now-scale': '1.5', '--art-size': '1024', '--art-blur': '0', '--art-scale': '1', '--art-opacity': '1', '--art-dim': '0.2', '--art-vignette': '0.85' } } },
  { name: 'sharp-lyrics', description: 'The sharp cover behind the lyrics alone, over the blurred one in the window', change: { align: 'center', lyricsArea: '50%x80%+25%+10%', lyricsBackground: 'cover', style: { '--lyrics-art-size': '512', '--lyrics-art-blur': '0', '--lyrics-art-scale': '1', '--lyrics-art-dim': '0.6', '--lyrics-background-radius': '18px', '--lyrics-background-shadow': '0 14px 44px #000000d0', '--lyrics-mask': 'on', '--lyrics-mask-edge': '10%' } } },
  { name: 'sharp-turning', description: 'Sharp copies of the cover turning evenly through each other at half strength, untinted', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-blur': '0px', '--swirl-brightness': '1', '--swirl-timing': 'linear' } } },
  { name: 'sharp-tinted', description: 'The same sharp copies, tinted by the cover\'s dark accent', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-blur': '0px', '--swirl-brightness': '1', '--swirl-timing': 'linear', '--swirl-tint': 'cover' } } },
  { name: 'sharp-bright', description: 'The sharp copies brightened into a collage, inverting each other hard; more for watching than reading', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-blur': '0px', '--swirl-brightness': '1.4', '--swirl-timing': 'linear' } } },
  { name: 'sharp-bright-tinted', description: 'That collage calmed by the cover\'s dark accent', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-blur': '0px', '--swirl-brightness': '1.4', '--swirl-timing': 'linear', '--swirl-tint': 'cover' } } },
  { name: 'sharp-duotone', description: 'The sharp copies in one fixed blue, the same for every song', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-blur': '0px', '--swirl-brightness': '1', '--swirl-timing': 'linear', '--swirl-tint': '#4a6a9a' } } },
  { name: 'sunamu', description: 'Sunamu\'s background as Sunamu draws it, two blurred copies of the cover turning, its card on the left and lyrics on the right', change: { preset: 'full', position: 'center-left', nowArea: '40%x100%+0+0', lyricsArea: '60%x100%+40%+0', style: { '--now-scale': '1.4', '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1.5', '--art-opacity': '1' } } },
  { name: 'sunamu-tinted', description: 'The same in one rich tone of the cover\'s dark accent', change: { preset: 'full', position: 'center-left', nowArea: '40%x100%+0+0', lyricsArea: '60%x100%+40%+0', style: { '--now-scale': '1.4', '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1.5', '--art-opacity': '1', '--swirl-tint': 'cover' } } },
  { name: 'sunamu-offset', description: 'The second copy half a turn behind, the two meeting at opposite angles for stronger colors', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1.5', '--art-opacity': '1', '--swirl-delay': '30' } } },
  { name: 'sunamu-vivid', description: 'Its colors pushed much richer, for pale covers', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '2.5', '--art-opacity': '1' } } },
  { name: 'soft', description: 'The turning copies less blurred and brighter, soft shapes with edges that keep forming', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1.25', '--art-opacity': '0.75', '--swirl-blur': '50px', '--swirl-brightness': '0.75' } } },
  { name: 'soft-tinted', description: 'Those soft shapes in the cover\'s dark accent, the song on a strip along the bottom', change: { preset: 'strip', position: 'bottom-center', align: 'center', style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1.25', '--art-opacity': '0.75', '--swirl-blur': '50px', '--swirl-brightness': '0.75', '--swirl-tint': 'cover' } } },
  { name: 'swirl-lively', description: 'The shader\'s swirl of smaller, sharper copies, a turn every 35 seconds', change: { align: 'center', style: { '--art-animation': 'sleeve-art-swirl', '--art-size': '160', '--art-blur': '2', '--art-opacity': '1', '--art-dim': '0', '--art-saturation': '1.5', '--swirl-period': '35', '--swirl-size': '1.2' } } },
  // backdrop's other layouts
  { name: 'veil', description: 'Backdrop\'s veil, which over a wallpaper lets it show through (a window is opaque): the panel above the lyrics on the left', change: { preset: 'full', nowArea: '45%x30%+0+0', lyricsArea: '45%x70%+0+30%', background: '#0a0f1ab0', style: { '--now-scale': '1.3' } } },
  { name: 'blend', description: 'The cover at part strength, blended with the wallpaper where there is one, the song on a strip above centered lyrics', change: { preset: 'strip', position: 'top-center', align: 'center', lyricsArea: '60%x80%+20%+10%', background: 'cover@0.6' } },
  { name: 'cover-only', description: 'No lyrics: the panel as a large card in the middle, over soft tinted swirls', change: { preset: 'card', position: 'center', lyricsArea: 'none', style: { '--now-scale': '1.8', '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1.25', '--art-opacity': '0.75', '--swirl-blur': '50px', '--swirl-brightness': '0.75', '--swirl-tint': 'cover' } } },
  // The lettering, the lines and their opacities
  { name: 'depth', description: 'Every line but the one sung small, blurred and faint, as if out of focus', change: { style: { '--lyrics-rest-scale': '0.82', '--lyrics-rest-blur': '3px', '--lyrics-coming-opacity': '0.8', '--lyrics-past-opacity': '0.5', '--lyrics-scale': '1.15' } } },
  { name: 'crawl', description: 'The lyrics leaning back into the distance in gold capitals, like a film\'s opening crawl', change: { align: 'center', background: '#05060a', style: { '--lyrics-tilt': '28deg', '--lyrics-case': 'uppercase', '--lyrics-color': '#ffd54a', '--lyrics-letter-spacing': '0.04em', '--lyrics-anchor': '62%', '--lyrics-margin': '20cqw' } } },
  { name: 'book', description: 'An italic serif, widely spaced, each line breathing, the panel in the same face', change: { align: 'center', style: { '--lyrics-font': 'Georgia, Noto Serif, serif', '--lyrics-font-style': 'italic', '--lyrics-weight': '400', '--lyrics-current-weight': '600', '--lyrics-line-gap': '0.5em', '--now-font': 'Georgia, Noto Serif, serif', '--now-letter-spacing': '0.04em' } } },
  { name: 'outlined', description: 'Letters outlined in black with no shadow, for any background, over the bare sharp cover', change: { words: 'word', style: { '--lyrics-outline': '0.16em #000000', '--lyrics-shadow-opacity': '0', '--lyrics-weight': '800', '--lyrics-scrim': '0', '--lyrics-color': '#ffffff', '--lyrics-color-coming': '#b8c4d8', '--lyrics-sung-color': '#ffe14a', '--art-size': '512', '--art-blur': '0', '--art-scale': '1', '--art-opacity': '1', '--art-dim': '0' } } },
  { name: 'neon', description: 'Each word flickers on like a neon tube and glows', change: { background: '#07060d', wordEffects: 'flicker trail', style: { '--lyrics-sung-color': '#ff4fd8', '--lyrics-sung-glow': '12px', '--lyrics-word-color': '#5ff4ff', '--lyrics-word-glow': '16px' } } },
  { name: 'jitter', description: 'Each word shakes as it lands', change: { align: 'center', words: 'pop', wordEffects: 'jitter', style: { '--lyrics-weight': '900' } } },
  { name: 'typed', description: 'The words come in letter by letter as they are sung, as if typed', change: { wordEase: 'steps', wordEffects: 'type', style: { '--lyrics-font': 'ui-monospace, monospace', '--lyrics-scale': '0.9' } } },
  { name: 'focus', description: 'Lines blur the further they are from the one sung', change: { align: 'center', wordEffects: 'focus' } },
  { name: 'blend-screen', description: 'The lyrics\' own sharp cover screened over the window\'s in a soft oval', change: { align: 'center', lyricsArea: '70%x86%+15%+7%', lyricsBackground: 'cover@0.7', style: { '--lyrics-background-blend': 'screen', '--lyrics-background-shape': 'ellipse', '--lyrics-background-edge': '50%', '--lyrics-background-falloff': 'smooth', '--lyrics-margin': '18cqw', '--lyrics-art-size': '512', '--lyrics-art-blur': '0', '--lyrics-art-scale': '1' } } },
  { name: 'current-plate', description: 'A plate fading out at both sides behind the line sung, the words still to come fainter', change: { align: 'center', style: { '--lyrics-current-background': 'linear-gradient(to right, #ffffff00, #ffffff28 30%, #ffffff28 70%, #ffffff00)', '--lyrics-ahead-opacity': '0.6', '--lyrics-past-opacity': '0.5' } } },
  { name: 'ghost', description: 'Everything faint: the lyrics, the panel and the effects at a fraction of their strength, over a dark vignette', change: { preset: 'full', position: 'bottom-right', wordEffects: 'pulse ripple', style: { '--lyrics-opacity': '0.7', '--lyrics-sung-opacity': '0.7', '--lyrics-effects-opacity': '0.4', '--now-opacity': '0.6', '--now-cover-opacity': '0.5', '--now-track-opacity': '0.15', '--art-vignette': '0.9' } } },
  { name: 'breathe-strip-top', description: 'The cover breathing slowly, the song on a strip along the top, a ring and an afterglow on each word', change: { preset: 'strip', position: 'top-center', align: 'center', wordEffects: 'ripple trail', style: { '--art-animation': 'sleeve-art-breathe' } } },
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
  ['preset', '--now'], ['position', '--now-position'], ['align', '--lyrics-align'], ['direction', '--lyrics-direction'], ['words', '--lyrics-words'],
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
