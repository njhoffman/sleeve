import type { Look, StyleKind } from './kinds.ts';

// The styles presets are made of, by kind. A style sets things of its kind only (kinds.ts; a test holds them to it), and
// only what differs from a window's defaults; the first of each kind sets nothing. Summaries are the completions' (at
// most 70 characters, no final period).

export interface PresetStyle {
  name: string;
  summary: string;
  look: Look;
}

// Two turning copies of the cover, in CSS as Sunamu draws them: blurred (sunamu), soft, or sharp at half strength
const copies = (style: Record<string, string>): Look => ({ style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', ...style } });
const sunamu = (style: Record<string, string> = {}) => copies({ '--art-saturation': '1.5', '--art-opacity': '1', ...style });
const soft = (style: Record<string, string> = {}) => copies({ '--art-saturation': '1.25', '--art-opacity': '0.75', '--swirl-blur': '50px', '--swirl-brightness': '0.75', ...style });
// A sharp cover for the soft focus to start from, drawn by the shader: two copies turning, or one slowly warping
const SHARP_DRAWN = { '--art-size': '1024', '--art-blur': '0', '--flow-resolution': '0.5', '--art-opacity': '0.9', '--art-dim': '0.2', '--art-saturation': '1.2' };
const focusTurning = (style: Record<string, string>): Look => ({ style: { '--art-animation': 'sleeve-art-swirl', ...SHARP_DRAWN, '--swirl-size': '1.2', ...style } });
const focusFlowing = (style: Record<string, string>): Look => ({ style: { '--art-animation': 'sleeve-art-flow', ...SHARP_DRAWN, '--flow-zoom': '1.2', ...style } });
const turning = (style: Record<string, string> = {}) => copies({ '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-blur': '0px', '--swirl-brightness': '1', '--swirl-timing': 'linear', ...style });
const SHARP = { '--art-size': '512', '--art-blur': '0', '--art-scale': '1', '--art-opacity': '1' };
const SERIF = 'Georgia, Noto Serif, serif';

export const STYLES: Record<StyleKind, readonly PresetStyle[]> = {
  layout: [
    { name: 'corner', summary: 'The song on one line at the top left, the lyrics on the left', look: {} },
    { name: 'centered', summary: 'Centered lyrics, the song on one line at the top left', look: { align: 'center' } },
    { name: 'inset', summary: 'Centered lyrics in the middle of the window, room all around', look: { align: 'center', lyricsArea: '56%x64%+22%+18%' } },
    { name: 'panel-left', summary: 'The full panel on the left, the lyrics on the right', look: { preset: 'full', position: 'center-left', nowArea: '40%x100%+0+0', lyricsArea: '60%x100%+40%+0', style: { '--now-scale': '1.4' } } },
    { name: 'panel-right', summary: 'The full panel on the right, the lyrics on the left', look: { preset: 'full', position: 'center-right', nowArea: '40%x100%+60%+0', lyricsArea: '60%x100%+0+0', style: { '--now-scale': '1.4' } } },
    { name: 'panel-corner', summary: 'The full panel at the bottom right, the lyrics on the left', look: { preset: 'full', position: 'bottom-right', style: { '--now-scale': '1.3' } } },
    { name: 'card-left', summary: 'A card with a large cover on the left, the lyrics on the right', look: { preset: 'card', position: 'center-left', nowArea: '40%x100%+0+0', lyricsArea: '60%x100%+40%+0', style: { '--now-scale': '1.6' } } },
    { name: 'artist-card', summary: 'The artist\'s round portrait over the song, left of the lyrics', look: { preset: 'card', position: 'center-left', nowArea: '40%x100%+0+0', lyricsArea: '60%x100%+40%+0', style: { '--now-scale': '1.6', '--now-art': 'artist', '--now-cover-radius': '50%', '--now-cover-shadow': '0 8px 40px rgba(0, 0, 0, 0.6)' } } },
    { name: 'column', summary: 'The full panel above the lyrics, down the left side', look: { preset: 'full', nowArea: '45%x30%+0+0', lyricsArea: '45%x70%+0+30%', style: { '--now-scale': '1.3' } } },
    { name: 'tall', summary: 'A card above centered lyrics, for a monitor on its side', look: { preset: 'card', position: 'center', align: 'center', nowArea: '100%x48%+0+0', lyricsArea: '90%x50%+5%+50%', style: { '--now-scale': '1.1' } } },
    { name: 'strip', summary: 'The song on a strip along the bottom, centered lyrics above it', look: { preset: 'strip', position: 'bottom-center', align: 'center', lyricsArea: '70%x86%+15%+0' } },
    { name: 'strip-wide', summary: 'The strip along the bottom, the lyrics as wide as the window', look: { preset: 'strip', position: 'bottom-center', align: 'center' } },
    { name: 'strip-top', summary: 'The song on a strip along the top, centered lyrics below it', look: { preset: 'strip', position: 'top-center', align: 'center' } },
    { name: 'lyrics-right', summary: 'Nothing but the lyrics, on the right', look: { preset: 'lyrics', align: 'right' } },
    { name: 'cover-card', summary: 'No lyrics: a large card with the cover in the middle', look: { preset: 'card', position: 'center', lyricsArea: 'none', style: { '--now-scale': '1.8' } } },
    { name: 'ticker', summary: 'The whole song in one row, the word sung held in the middle', look: { direction: 'horizontal', align: 'center' } },
    { name: 'ticker-low', summary: 'The row along the bottom, the song on a strip along the top', look: { direction: 'horizontal', preset: 'strip', position: 'top-center', lyricsArea: '100%x30%+0+70%' } },
    { name: 'low-band', summary: 'Nothing but a few centered lines, low in the window as subtitles are', look: { preset: 'lyrics', align: 'center', lyricsArea: '80%x30%+10%+66%', style: { '--lyrics-anchor': '50%' } } }
  ],
  background: [
    { name: 'blurred', summary: 'The cover, blurred and dimmed, as a window starts', look: {} },
    { name: 'clear', summary: 'Nothing: on the overlay, the desktop shows through', look: { background: 'transparent' } },
    { name: 'veil', summary: 'A dark veil, the wallpaper showing through it on the overlay', look: { background: '#0a0f1ab0' } },
    { name: 'blend', summary: 'The cover at part strength over the wallpaper', look: { background: 'cover@0.6' } },
    { name: 'navy', summary: 'One dark blue', look: { background: '#101826' } },
    { name: 'black', summary: 'Nearly black', look: { background: '#05060a' } },
    { name: 'paper', summary: 'Warm paper white, which turns the text dark', look: { background: '#efe6d2' } },
    { name: 'sharp', summary: 'The cover itself, sharp across the window', look: { style: { ...SHARP, '--art-dim': '0.25' } } },
    { name: 'sharp-dark', summary: 'The sharp cover, darkened into its corners', look: { style: { ...SHARP, '--art-size': '1024', '--art-dim': '0.2', '--art-vignette': '0.85' } } },
    { name: 'whole-cover', summary: 'The whole cover, sharp, where the lyrics leave room', look: { style: { '--art-fit': 'contain' } } },
    { name: 'framed', summary: 'The whole cover smaller, rounded, with a deep shadow under it', look: { style: { '--art-fit': 'contain', '--art-fit-margin': '16%', '--art-fit-radius': '28px', '--art-fit-shadow': '0 30px 90px rgba(0, 0, 0, 0.85)' } } },
    { name: 'artist', summary: 'A wide picture of the artist, the cover when there is none', look: { background: 'artist', style: { ...SHARP, '--art-size': '1024', '--art-dim': '0.35', '--art-vignette': '0.5' } } },
    { name: 'artist-blurred', summary: 'The artist\'s picture, blurred and dimmed as the cover is', look: { background: 'artist' } },
    { name: 'drift', summary: 'The cover drifting and zooming slowly', look: { style: { '--art-animation': 'sleeve-art-drift', '--art-blur': '2', '--art-dim': '0.25' } } },
    { name: 'breathe', summary: 'The cover growing and shrinking slowly', look: { style: { '--art-animation': 'sleeve-art-breathe' } } },
    { name: 'flow', summary: 'The cover\'s colors flowing like ink in water', look: { style: { '--art-animation': 'sleeve-art-flow', '--flow-speed': '1.5' } } },
    { name: 'flow-slow', summary: 'Large soft shapes of the cover\'s colors, hardly moving', look: { style: { '--art-animation': 'sleeve-art-flow', '--flow-speed': '0.5', '--flow-zoom': '2.2', '--flow-detail': '0.4', '--flow-amount': '1.5' } } },
    { name: 'flow-busy', summary: 'Many fine folds of the cover\'s colors, moving fast', look: { style: { '--art-animation': 'sleeve-art-flow', '--flow-speed': '2.5', '--flow-zoom': '1', '--flow-detail': '2', '--flow-amount': '1.6', '--art-saturation': '1.4' } } },
    { name: 'swirl', summary: 'The cover turning slowly, tinted by its own colors', look: { style: { '--art-animation': 'sleeve-art-swirl', '--swirl-tint': 'cover' } } },
    { name: 'swirl-lively', summary: 'Smaller, sharper turning copies, faster', look: { style: { '--art-animation': 'sleeve-art-swirl', '--art-size': '160', '--art-blur': '2', '--art-opacity': '1', '--art-dim': '0', '--art-saturation': '1.5', '--swirl-period': '35', '--swirl-size': '1.2' } } },
    { name: 'sunamu', summary: 'Two blurred copies of the cover turning, as Sunamu draws it', look: sunamu() },
    { name: 'sunamu-tinted', summary: 'Two blurred turning copies in the cover\'s dark accent', look: sunamu({ '--swirl-tint': 'cover' }) },
    { name: 'sunamu-offset', summary: 'Two blurred turning copies, half a turn apart', look: sunamu({ '--swirl-delay': '30' }) },
    { name: 'sunamu-vivid', summary: 'Two blurred turning copies in much richer colors', look: sunamu({ '--art-saturation': '2.5' }) },
    { name: 'soft', summary: 'Turning copies less blurred and brighter, in soft shapes', look: soft() },
    { name: 'soft-tinted', summary: 'Soft turning shapes in the cover\'s dark accent', look: soft({ '--swirl-tint': 'cover' }) },
    { name: 'turning', summary: 'Sharp copies of the cover turning evenly through each other', look: turning() },
    { name: 'turning-tinted', summary: 'Sharp turning copies in the cover\'s dark accent', look: turning({ '--swirl-tint': 'cover' }) },
    { name: 'turning-blue', summary: 'Sharp turning copies in one blue, whatever the cover', look: turning({ '--swirl-tint': '#4a6a9a' }) },
    // Soft focus: blurred as it is drawn, so it moves and differs over the picture and between the copies
    { name: 'focus-pull', summary: 'Two turning copies coming into focus and melting into color again', look: focusTurning({ '--swirl-brightness': '0.7', '--art-soft': '0.8', '--art-soft-to': '0', '--art-soft-period': '24' }) },
    { name: 'focus-trade', summary: 'The two copies trading focus, one sharpening as the other melts', look: focusTurning({ '--swirl-blend': 'average', '--swirl-brightness': '1.1', '--art-soft': '0.75', '--art-soft-to': '0', '--art-soft-phase': '0.5', '--art-soft-period': '24' }) },
    { name: 'sharp-over-soft', summary: 'A sharp copy turning over a soft one, deep in color', look: focusTurning({ '--swirl-blend': 'overlay', '--swirl-brightness': '1', '--art-soft': '0.7', '--art-soft-second': '0' }) },
    { name: 'sharp-in-haze', summary: 'A sharp copy showing through the light of a soft one', look: focusTurning({ '--swirl-blend': 'screen', '--swirl-brightness': '0.6', '--art-soft': '0.75', '--art-soft-second': '0.05' }) },
    { name: 'sharp-in-shadow', summary: 'A sharp copy lit and shaded by a soft one', look: focusTurning({ '--swirl-blend': 'multiply', '--swirl-brightness': '1.3', '--art-soft': '0.6', '--art-soft-second': '0.1' }) },
    { name: 'bokeh', summary: 'A sharp copy with the other\'s lights glowing soft over it', look: focusTurning({ '--swirl-blend': 'lighten', '--swirl-brightness': '0.8', '--art-soft': '0.7', '--art-soft-second': '0.1' }) },
    { name: 'focus-rim', summary: 'The turning copies sharp at the edges, soft under the lyrics', look: focusTurning({ '--swirl-blend': 'average', '--swirl-brightness': '1', '--art-soft-shape': 'rim', '--art-soft-edge': '0.85' }) },
    { name: 'focus-lens', summary: 'The cover sharp in the middle and soft around it', look: focusFlowing({ '--art-soft-shape': 'lens', '--art-soft-edge': '0.85' }) },
    { name: 'focus-sweep', summary: 'A band of focus drifting across the soft cover', look: focusFlowing({ '--art-soft-shape': 'sweep', '--art-soft-period': '24' }) },
    { name: 'develop', summary: 'The cover developing like a photograph, from color to sharp, each song', look: focusFlowing({ '--art-soft': '1', '--art-soft-to': '0', '--art-soft-repeat': 'once', '--art-soft-period': '24' }) },
    { name: 'turning-bright', summary: 'Sharp turning copies brightened into a collage', look: turning({ '--swirl-brightness': '1.4' }) },
    { name: 'turning-bright-tinted', summary: 'The bright collage in the cover\'s dark accent', look: turning({ '--swirl-brightness': '1.4', '--swirl-tint': 'cover' }) },
    { name: 'panel', summary: 'The lyrics on a dark rounded panel', look: { lyricsBackground: '#0b0f18c8', style: { '--lyrics-background-radius': '24px' } } },
    { name: 'frosted', summary: 'The lyrics on frosted glass over the sharp cover', look: { lyricsBackground: '#ffffff14', style: { '--lyrics-background-radius': '28px', '--lyrics-background-blur': '18px', '--lyrics-background-saturate': '1.6', '--lyrics-background-brightness': '0.8', '--lyrics-background-border': '1px solid #ffffff40', '--lyrics-background-shadow': '0 18px 40px #000000b0', '--lyrics-background-gradient': 'linear-gradient(160deg, #ffffff30, #ffffff00 45%)', '--lyrics-mask': 'on', '--lyrics-mask-edge': '8%', '--art-blur': '0', '--art-size': '512', '--art-scale': '1' } } },
    { name: 'cover-oval', summary: 'The lyrics on a soft oval of the cover, darker around it', look: { lyricsBackground: 'cover@0.8', style: { '--lyrics-art-dim': '0.35', '--lyrics-background-shape': 'ellipse', '--lyrics-background-edge': '45%', '--lyrics-background-falloff': 'smooth', '--art-dim': '0.7' } } },
    { name: 'side-fade', summary: 'A dark panel from the left edge that thins out', look: { lyricsBackground: '#05070ce0', style: { '--lyrics-background-mask': 'linear-gradient(to right, #000 45%, #00000080 70%, transparent)' } } },
    { name: 'halo', summary: 'A soft dark halo behind each line, over the brighter cover', look: { style: { '--lyrics-halo': '0.7', '--lyrics-halo-size': '0.5em', '--art-dim': '0' } } },
    { name: 'line-plate', summary: 'A plate fading out at both sides behind the line sung', look: { style: { '--lyrics-current-background': 'linear-gradient(to right, #ffffff00, #ffffff28 30%, #ffffff28 70%, #ffffff00)' } } }
  ],
  colors: [
    { name: 'auto', summary: 'Light or dark, by what is behind the text', look: {} },
    { name: 'glow', summary: 'Light or dark by what is behind, the line sung glowing', look: { style: { '--lyrics-current-glow': '10px' } } },
    { name: 'faded', summary: 'Lines sung and lines to come fainter than the one sung', look: { style: { '--lyrics-past-opacity': '0.4', '--lyrics-coming-opacity': '0.6' } } },
    { name: 'faint', summary: 'The lyrics and the panel at part strength', look: { style: { '--lyrics-opacity': '0.7', '--lyrics-sung-opacity': '0.7', '--now-opacity': '0.6', '--now-cover-opacity': '0.5', '--now-track-opacity': '0.15' } } },
    { name: 'blue', summary: 'Words sung in a glowing gradient of light blue', look: { style: { '--lyrics-sung-color': '#89f7fe #66a6ff', '--lyrics-sung-glow': '8px' } } },
    { name: 'sky', summary: 'Every line in a gradient of light blue, the one sung glowing', look: { style: { '--lyrics-color': '#89f7fe #66a6ff', '--lyrics-current-glow': '6px' } } },
    { name: 'pale-blue', summary: 'Every line in one pale blue, the one sung glowing', look: { style: { '--lyrics-color': '#b8dcff', '--lyrics-current-glow': '6px' } } },
    { name: 'mint', summary: 'Words sung in a glowing gradient from green through mint to blue', look: { style: { '--lyrics-sung-color': '#a8ff78 #78ffd6 #8ec5fc', '--lyrics-sung-glow': '6px' } } },
    { name: 'ember', summary: 'Words sung in a gradient from yellow to orange', look: { style: { '--lyrics-sung-color': '#f6d365 #fda085' } } },
    { name: 'gold', summary: 'Words sung in gold', look: { style: { '--lyrics-sung-color': '#ffd479' } } },
    { name: 'film-gold', summary: 'Every line in strong gold', look: { style: { '--lyrics-color': '#ffd54a' } } },
    { name: 'slate', summary: 'Blue-gray lines, the one sung white turning gold', look: { style: { '--lyrics-color': '#8aa4c8', '--lyrics-current-color': '#ffffff', '--lyrics-sung-color': '#ffd479' } } },
    { name: 'neon', summary: 'Words sung in glowing pink, the one being sung in cyan', look: { style: { '--lyrics-sung-color': '#ff4fd8', '--lyrics-sung-glow': '12px', '--lyrics-word-color': '#5ff4ff', '--lyrics-word-glow': '16px' } } },
    { name: 'ice', summary: 'The word being sung in glowing pale blue', look: { style: { '--lyrics-word-color': '#7ee8fa', '--lyrics-word-glow': '12px' } } },
    { name: 'rose', summary: 'Words sung in rose, and the panel too, glowing', look: { style: { '--lyrics-sung-color': '#ff9fb6', '--now-color': '#ffd0da', '--now-color-dim': '#d99aa9', '--now-glow': '10px' } } },
    { name: 'ink', summary: 'Dark ink with the words sung in red, for a light background', look: { style: { '--lyrics-color': '#2b2622', '--lyrics-sung-color': '#a5281b', '--now-color': '#2b2622', '--now-color-dim': '#6b6054' } } }
  ],
  lettering: [
    { name: 'plain', summary: 'The system\'s own font, in bold', look: {} },
    { name: 'bold', summary: 'Medium weight, the line sung much bolder', look: { style: { '--lyrics-weight': '500', '--lyrics-current-weight': '800' } } },
    { name: 'heavy', summary: 'The heaviest weight for every line', look: { style: { '--lyrics-weight': '900' } } },
    { name: 'outlined', summary: 'Heavy letters outlined in black, with no shadow', look: { style: { '--lyrics-outline': '0.16em #000000', '--lyrics-shadow-opacity': '0', '--lyrics-weight': '800' } } },
    { name: 'book', summary: 'An italic serif with room between the lines, the panel too', look: { style: { '--lyrics-font': SERIF, '--lyrics-font-style': 'italic', '--lyrics-weight': '400', '--lyrics-current-weight': '600', '--lyrics-line-gap': '0.5em', '--now-font': SERIF, '--now-letter-spacing': '0.04em' } } },
    { name: 'mono', summary: 'A fixed-width font', look: { style: { '--lyrics-font': 'ui-monospace, monospace' } } },
    { name: 'capitals', summary: 'Capitals, slightly spaced', look: { style: { '--lyrics-case': 'uppercase', '--lyrics-letter-spacing': '0.04em' } } },
    { name: 'spaced', summary: 'Light letters set wide apart, the panel too', look: { style: { '--lyrics-weight': '300', '--lyrics-current-weight': '500', '--lyrics-letter-spacing': '0.08em', '--now-title-weight': '400', '--now-weight': '300', '--now-letter-spacing': '0.06em' } } },
    { name: 'depth', summary: 'Every line but the one sung small and out of focus', look: { style: { '--lyrics-rest-scale': '0.82', '--lyrics-rest-blur': '3px' } } }
  ],
  words: [
    { name: 'sweep', summary: 'A color sweeps through each word as it is sung', look: {} },
    { name: 'smooth', summary: 'The sweep eases in and out of each word', look: { wordEase: 'ease-in-out' } },
    { name: 'whole', summary: 'Each word lights up whole as it starts', look: { words: 'word' } },
    { name: 'lift', summary: 'Each word lights up whole, larger and raised while sung', look: { words: 'word', style: { '--lyrics-word-scale': '1.15', '--lyrics-word-lift': '0.08em' } } },
    { name: 'popping', summary: 'The word sung grows a little and drops back', look: { words: 'pop' } },
    { name: 'popping-smooth', summary: 'The word sung grows a little as the color eases through it', look: { words: 'pop', wordEase: 'ease-in-out' } },
    { name: 'pop-flash', summary: 'The word sung grows a little, with a flash as it starts', look: { words: 'pop', wordEffects: 'pulse' } },
    { name: 'shaking', summary: 'The word sung grows and shakes as it lands', look: { words: 'pop', wordEffects: 'jitter' } },
    { name: 'bar', summary: 'A bar slides out under the words', look: { words: 'underline', wordEase: 'ease-out' } },
    { name: 'bar-steps', summary: 'A bar moves under the words in steps of two letters', look: { words: 'underline', wordEase: 'steps' } },
    { name: 'lines', summary: 'Whole lines, without following the words', look: { words: 'none' } },
    { name: 'rings', summary: 'A flash as each word starts, and a ring going out from it', look: { wordEffects: 'pulse ripple', style: { '--lyrics-pulse-glow': '22px' } } },
    { name: 'echo', summary: 'A ring from each word, and a glow left behind', look: { wordEffects: 'ripple trail' } },
    { name: 'waving', summary: 'The letters of the word sung rise and fall', look: { wordEffects: 'wave' } },
    { name: 'swelling', summary: 'The word sung swells, and the rest of the line dims', look: { wordEffects: 'swell spotlight', style: { '--lyrics-swell-size': '0.35' } } },
    { name: 'ball', summary: 'A ball bounces from word to word', look: { words: 'word', wordEffects: 'bounce' } },
    { name: 'ball-spotlight', summary: 'A ball bounces over the sweep, the rest of the line dimmed', look: { wordEffects: 'bounce spotlight' } },
    { name: 'show', summary: 'Everything at once: a flash and a swell on each word, and a ball', look: { wordEase: 'ease-in-out', wordEffects: 'pulse swell bounce' } },
    { name: 'rising', summary: 'Words rise into place as they are sung, leaving a glow', look: { wordEase: 'ease-out', wordEffects: 'rise trail' } },
    { name: 'flickering', summary: 'Each word flickers on like a neon tube', look: { wordEffects: 'flicker trail' } },
    { name: 'typing', summary: 'Words come in letter by letter, as if typed', look: { wordEase: 'steps', wordEffects: 'type' } },
    { name: 'focusing', summary: 'Lines blur the further they are from the one sung', look: { wordEffects: 'focus' } },
    { name: 'duet', summary: 'Backing vocals small and faint, and a long count-in after a break', look: { style: { '--lyrics-backing-size': '0.6em', '--lyrics-backing-opacity': '0.45', '--lyrics-count-in': '5s' } } }
  ]
};

export const DEFAULT_STYLES = Object.fromEntries(Object.entries(STYLES).map(([kind, [first]]) => [kind, first.name])) as Record<StyleKind, string>;

// The user's own (ownStyles.ts), as last read from their files: read again with the user's presets, which are made of them
export type OwnStyles = Partial<Record<StyleKind, readonly PresetStyle[]>>;
let own: OwnStyles = {};
export const useOwnStyles = (styles: OwnStyles): void => { own = styles; };

export const stylesOf = (kind: StyleKind): readonly PresetStyle[] => [...STYLES[kind], ...(own[kind] ?? [])];
export const isOwnStyle = (kind: StyleKind, name: string): boolean => own[kind]?.some(style => style.name === name) ?? false;

export function styleNamed(kind: StyleKind, name: string): PresetStyle | null {
  return stylesOf(kind).find(style => style.name === name) ?? null;
}
