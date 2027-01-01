import { LYRICS_ALIGNS, LYRICS_DIRECTIONS, NOW_POSITIONS, NOW_PRESETS, WORD_EASES, WORD_EFFECTS, WORD_STYLES } from '../protocol/messages.ts';
import { kindOfVariable, SETTING_KINDS, type Look, type StyleKind } from './kinds.ts';

// Everything a look can set, with the control the preset page (sleeve presets web) gives it: the page's own settings and
// every stylesheet variable of src/renderer/style.css, which says more of each. A test holds the two to each other. Free of
// Node, as the page imports it. A slider's range is where looks are made, not what is accepted: a typed value may go past it.

export type Control =
  // A slider: the number, its unit after it, and the words that stand in its place (auto)
  | { type: 'number'; min: number; max: number; step: number; unit: string; words?: readonly string[] }
  // #rrggbb; `alpha` also #rrggbbaa, `gradient` also 2 to 4 stops with an angle before them
  | { type: 'color'; alpha?: boolean; gradient?: boolean; words: readonly string[] }
  | { type: 'choice'; values: readonly string[] }
  // Some of them, commas between; none for none
  | { type: 'several'; values: readonly string[] }
  | { type: 'text'; example: string; words?: readonly string[] };

export interface Property {
  // A display setting (lyricsArea) or a stylesheet variable (--lyrics-scale)
  name: string;
  kind: StyleKind;
  // What the page calls it, and a line of help (at most 110 characters, no final period)
  label: string;
  help: string;
  control: Control;
}

const number = (min: number, max: number, step: number, unit = '', ...words: string[]): Control => ({ type: 'number', min, max, step, unit, ...(words.length ? { words } : {}) });
const share = number(0, 1, 0.05);
const px = (max: number, ...words: string[]) => number(0, max, 1, 'px', ...words);
const percent = (max: number, ...words: string[]) => number(0, max, 1, '%', ...words);
const choice = (...values: string[]): Control => ({ type: 'choice', values });
const text = (example: string, ...words: string[]): Control => ({ type: 'text', example, ...(words.length ? { words } : {}) });
const gradient: Control = { type: 'color', gradient: true, words: ['auto'] };
const plain: Control = { type: 'color', words: ['auto'] };
const weight = number(100, 900, 100);
const SHAPES = choice('rect', 'ellipse'), FALLOFFS = choice('linear', 'smooth');
const MASK = text('linear-gradient(to right, #000 55%, transparent)', 'auto');
const FILL = text('linear-gradient(160deg, #1b2a4ae0, #0b0f1800 80%)', 'none');
const SHADOW = text('0 16px 48px #000000c0', 'none'), INNER = text('0 0 80px 10px #000000a0', 'none'), BORDER = text('1px solid #ffffff30', 'none');

type Row = readonly [name: string, label: string, help: string, control: Control];

const SETTINGS: ReadonlyArray<readonly [name: keyof typeof SETTING_KINDS, label: string, help: string, control: Control]> = [
  ['preset', 'Song panel', 'What shows of the song: nothing, a line, the full panel, a card with a large cover, or a strip along an edge', choice(...NOW_PRESETS)],
  ['position', 'Panel position', 'Where the panel stands in its area', choice(...NOW_POSITIONS)],
  ['nowArea', 'Panel area', 'The part of the window the panel stands in, as WxH+X+Y in pixels or percent', text('40%x100%+0+0')],
  ['lyricsArea', 'Lyrics area', 'The part of the window the lyrics fill, as WxH+X+Y in pixels or percent, or none for no lyrics', text('60%x100%+40%+0', 'none')],
  ['align', 'Alignment', 'Which side the lines keep to', choice(...LYRICS_ALIGNS)],
  ['direction', 'Direction', 'Line under line, or the whole song in one row running to the left', choice(...LYRICS_DIRECTIONS)],
  ['background', 'Window background', 'transparent, #rrggbb, #rrggbbaa, cover, cover@0.6 or artist', text('cover@0.6', 'cover', 'artist', 'transparent')],
  ['lyricsBackground', 'Lyrics background', 'Behind the lyrics alone, over the window\'s: none, #rrggbbaa (a veil), cover or cover@0.6', text('#0a0f1ab0', 'none', 'cover')],
  ['words', 'Words', 'How the words of the line show as they are sung', choice(...WORD_STYLES)],
  ['wordEase', 'Fill easing', 'How the fill moves through a word', choice(...WORD_EASES)],
  ['wordEffects', 'Word effects', 'What else a word does as it is sung', { type: 'several', values: WORD_EFFECTS }]
];

const ART: readonly Row[] = [
  ['--art-background', 'Show the cover', 'The cover behind everything, in a window', choice('on', 'off')],
  ['--art-animation', 'Cover animation', 'How the cover moves; flow and swirl are drawn by the GPU, and swirl-css costs the most', choice('none', 'sleeve-art-flow', 'sleeve-art-swirl', 'sleeve-art-swirl-css', 'sleeve-art-drift', 'sleeve-art-breathe')],
  ['--art-duration', 'Animation length', 'How long one round of drift or breathe takes', number(5, 600, 5, 's')],
  ['--art-timing', 'Animation easing', 'How drift or breathe moves through a round', choice('linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out')],
  ['--art-delay', 'Animation delay', 'How long drift or breathe waits before it starts', number(0, 60, 1, 's')],
  ['--art-iteration', 'Animation repeats', 'How many rounds drift or breathe makes', number(1, 20, 1, '', 'infinite')],
  ['--art-direction', 'Animation direction', 'Which way drift or breathe runs; alternate goes there and back', choice('normal', 'reverse', 'alternate', 'alternate-reverse')],
  ['--art-scale', 'Cover size', 'The size of the cover\'s layer; 1.42 or more keeps its corners out of sight when it turns', number(1, 3, 0.05)],
  ['--art-opacity', 'Cover opacity', 'How much of the cover shows over the page\'s own color', share],
  ['--art-dim', 'Cover dimming', 'How much black lies over the cover', share],
  ['--art-saturation', 'Cover saturation', 'How rich the cover\'s colors are; 1 as they are, 0 gray', number(0, 3, 0.05)],
  ['--art-vignette', 'Darker corners', 'How much darker the cover gets toward its corners', share],
  ['--art-size', 'Cover detail', 'The side the cover is drawn at, in pixels: higher is sharper; from the next song on', number(16, 1024, 16)],
  ['--art-blur', 'Cover blur', 'The blur of the cover as it is drawn, in its own pixels; costs nothing', number(0, 40, 0.5)],
  ['--art-fade', 'Cover cross-fade', 'How long the next song\'s cover takes to replace this one', number(0, 5000, 100, 'ms')],
  ['--art-release', 'Keep unused shaders', 'How long a shader not in use keeps its memory', number(0, 300, 5, 's')],
  ['--art-fit', 'Whole cover', 'contain also shows the whole cover, sharp, over the background', choice('cover', 'contain')],
  ['--art-fit-position', 'Whole cover position', 'Where the whole cover stands; auto takes the larger free side', choice('auto', 'left', 'center', 'right')],
  ['--art-fit-margin', 'Whole cover margin', 'The space around the whole cover', percent(40)],
  ['--art-fit-radius', 'Whole cover corners', 'How round the whole cover\'s corners are', px(80)],
  ['--art-fit-shadow', 'Whole cover shadow', 'The shadow under the whole cover', text('0 30px 90px rgba(0, 0, 0, 0.7)', 'none')],
  ['--art-fit-opacity', 'Whole cover opacity', 'How much of the whole cover shows', share],
  ['--art-soft', 'Soft focus', 'With flow or swirl: 0 as the cover is drawn, 1 its broad colors only', share],
  ['--art-soft-second', 'Second copy\'s focus', 'The soft focus of the swirl\'s second copy; auto as the first', number(0, 1, 0.05, '', 'auto')],
  ['--art-soft-to', 'Focus goes to', 'Where the soft focus moves to and back from; none keeps it still', number(0, 1, 0.05, '', 'none')],
  ['--art-soft-period', 'Focus round', 'How many seconds the focus takes there and back', number(2, 300, 1)],
  ['--art-soft-phase', 'Second copy behind', 'How far the second copy\'s focus is behind: at 0.5 one sharpens as the other softens', share],
  ['--art-soft-repeat', 'Focus repeats', 'Over and over, or once as each song starts', choice('infinite', 'once')],
  ['--art-soft-shape', 'Focus shape', 'Where it is sharp: all over, the middle, the edges, or a band crossing the picture', choice('even', 'lens', 'rim', 'sweep')],
  ['--art-soft-edge', 'Focus outside the shape', 'How soft the picture is outside that shape', share],
  ['--flow-speed', 'Flow speed', 'How fast flow and swirl move; 0 stops them, below 0 runs backward', number(-5, 5, 0.1)],
  ['--flow-amount', 'Flow bend', 'How far flow bends the cover', number(0, 5, 0.1)],
  ['--flow-detail', 'Flow detail', 'How many waves cross the cover: higher is busier', number(0.1, 10, 0.1)],
  ['--flow-zoom', 'Flow zoom', 'How far into the cover flow looks', number(1, 6, 0.1)],
  ['--flow-resolution', 'Shader resolution', 'The share of the window\'s size flow and swirl are drawn at: the main cost', number(0.05, 1, 0.05)],
  ['--flow-fps', 'Shader frames', 'How many frames a second flow and swirl are drawn at', number(1, 60, 1)],
  ['--swirl-period', 'Swirl turn', 'How many seconds a copy takes to turn once', number(1, 600, 1)],
  ['--swirl-delay', 'Second copy trails', 'How many seconds the second copy is behind the first', number(0, 120, 1)],
  ['--swirl-size', 'Swirl size', 'The size of each copy: lower shows more of the cover', number(0.5, 6, 0.1)],
  ['--swirl-brightness', 'Swirl brightness', 'How bright each copy is before the two are mixed', number(0, 2, 0.05)],
  ['--swirl-timing', 'Swirl easing', 'How each turn moves', choice('ease-in-out', 'linear', 'ease', 'ease-in', 'ease-out')],
  ['--swirl-blur', 'Swirl blur', 'The blur of each copy, with swirl-css only; costs GPU', px(300)],
  ['--swirl-blend', 'Swirl mixing', 'How the two copies mix, with swirl drawn by the GPU', choice('exclusion', 'screen', 'lighten', 'multiply', 'average', 'overlay')],
  ['--swirl-tint', 'Swirl tint', 'A color each copy is multiplied with: none, cover (its own dark accent) or a color', { type: 'color', words: ['none', 'cover'] }],
  ['--background-opacity', 'Window background opacity', 'How much of the window\'s color or cover shows', share]
];

const LYRICS_BACKING: readonly Row[] = [
  ['--lyrics-background-opacity', 'Lyrics background opacity', 'How much of the lyrics background shows', share],
  ['--lyrics-background-edge', 'Lyrics background edge', 'How far in from each side it fades in; 0 is a hard edge', percent(50)],
  ['--lyrics-background-shape', 'Lyrics background shape', 'A rectangle, or the largest ellipse in the area', SHAPES],
  ['--lyrics-background-falloff', 'Lyrics background fade', 'How its edge fades: evenly, or easing in and out', FALLOFFS],
  ['--lyrics-background-radius', 'Lyrics background corners', 'How round its corners are', px(80)],
  ['--lyrics-background-blur', 'Lyrics background frost', 'The blur of what shows through it; costs GPU over a moving cover', px(60)],
  ['--lyrics-background-saturate', 'Frost saturation', 'How rich the colors are that show through the frost', number(0, 3, 0.05)],
  ['--lyrics-background-brightness', 'Frost brightness', 'How bright what shows through the frost is', number(0, 2, 0.05)],
  ['--lyrics-background-gradient', 'Lyrics background gradient', 'A CSS gradient over its fill', FILL],
  ['--lyrics-background-mask', 'Lyrics background mask', 'The fade drawn by hand: a CSS gradient, solid where the background shows', MASK],
  ['--lyrics-background-shadow', 'Lyrics background shadow', 'A shadow under it: x y blur color', SHADOW],
  ['--lyrics-background-inner-shadow', 'Lyrics background inner shadow', 'A shadow inside its edges: x y blur spread color', INNER],
  ['--lyrics-background-border', 'Lyrics background border', 'A line around it', BORDER],
  ['--lyrics-background-blend', 'Lyrics background mixing', 'How it mixes with the window behind it; leaves no frost', choice('normal', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light', 'color-dodge', 'color-burn', 'darken', 'lighten', 'difference', 'luminosity', 'color')],
  ['--lyrics-scrim', 'Soft layer', 'A soft layer behind the lyrics over a cover; auto follows how busy the cover is', number(0, 1, 0.05, '', 'auto')],
  ['--lyrics-scrim-blur', 'Soft layer frost', 'The blur of the cover behind that layer; costs GPU over a moving cover', px(60)],
  ['--lyrics-scrim-edge', 'Soft layer edge', 'How far in from each side that layer fades in', percent(50)],
  ['--lyrics-halo', 'Halo', 'A soft backing that hugs each row of text; 0 is none', share],
  ['--lyrics-halo-size', 'Halo size', 'How far past the text the halo reaches', number(0, 2, 0.05, 'em')],
  ['--lyrics-mask', 'Lyrics fade with it', 'The lyrics fade out at their background\'s edge; auto behind an ellipse or a mask', choice('auto', 'on', 'off')],
  ['--lyrics-mask-edge', 'Lyrics fade edge', 'How far in from the edge the lyrics start to fade', percent(50, 'auto')],
  ['--lyrics-current-background', 'Plate behind the line', 'A plate behind the line sung: a color or a CSS gradient', text('#00000080', 'none')]
];

const NOW_BACKING: readonly Row[] = [
  ['--now-background', 'Panel background', 'A backing behind the song panel', { type: 'color', alpha: true, words: ['none'] }],
  ['--now-background-opacity', 'Panel background opacity', 'How much of the panel\'s backing shows', share],
  ['--now-background-padding', 'Panel background reach', 'How far the backing reaches past the panel', number(0, 10, 0.05, 'em')],
  ['--now-background-radius', 'Panel background corners', 'How round its corners are', px(80)],
  ['--now-background-edge', 'Panel background edge', 'How far in from each side it fades in; 0 is a hard edge', percent(100)],
  ['--now-background-shape', 'Panel background shape', 'A rectangle, or the largest ellipse in its box', SHAPES],
  ['--now-background-falloff', 'Panel background fade', 'How its edge fades: evenly, or easing in and out', FALLOFFS],
  ['--now-background-blur', 'Panel background frost', 'The blur of what shows through it; costs GPU over a moving cover', px(60)],
  ['--now-background-saturate', 'Panel frost saturation', 'How rich the colors are that show through the frost', number(0, 3, 0.05)],
  ['--now-background-brightness', 'Panel frost brightness', 'How bright what shows through the frost is', number(0, 2, 0.05)],
  ['--now-background-gradient', 'Panel background gradient', 'A CSS gradient over its fill', FILL],
  ['--now-background-mask', 'Panel background mask', 'The fade drawn by hand: a CSS gradient, solid where the backing shows', MASK],
  ['--now-background-shadow', 'Panel background shadow', 'A shadow under it: x y blur color', SHADOW],
  ['--now-background-inner-shadow', 'Panel background inner shadow', 'A shadow inside its edges: x y blur spread color', INNER],
  ['--now-background-border', 'Panel background border', 'A line around it', BORDER],
  ['--now-halo', 'Panel halo', 'A soft backing that hugs the panel\'s text; 0 is none', share],
  ['--now-halo-size', 'Panel halo size', 'How far past the text that halo reaches', number(0, 2, 0.05, 'em')]
];

const LAYOUT: readonly Row[] = [
  ['--lyrics-scale', 'Text size', 'The size of the lyrics, over what their area\'s width gives them', number(0.4, 3, 0.05)],
  ['--lyrics-margin', 'Side margin', 'The space at either side of the lyrics in their area', number(0, 30, 0.5, 'cqw')],
  ['--lyrics-anchor', 'Line position', 'How far down the area the line sung stands', percent(100, 'auto')],
  ['--lyrics-tilt', 'Tilt', 'The lyrics leaning back into the distance, as a film\'s opening crawl', number(0, 60, 1, 'deg')],
  ['--lyrics-row-gap', 'Row gap', 'In one row: the space between one line and the next', number(0, 10, 0.1, 'em')],
  ['--lyrics-fade-top', 'Fade at the top', 'How far the lyrics take to fade out toward the top', percent(50)],
  ['--lyrics-fade-bottom', 'Fade at the bottom', 'How far the lyrics take to fade out toward the bottom', percent(50)],
  ['--lyrics-fade-side', 'Fade at the sides', 'In one row: how far it takes to fade out at either side', percent(50)],
  ['--lyrics-clear-top', 'Clear at the top', 'The empty strip above the fade at the top', percent(50)],
  ['--lyrics-clear-bottom', 'Clear at the bottom', 'The empty strip below the fade at the bottom', percent(50)],
  ['--now-scale', 'Panel size', 'The size of the song panel', number(0.4, 4, 0.05)],
  ['--now-text-scale', 'Panel text size', 'The size of its text, over the panel\'s', number(0.4, 3, 0.05)],
  ['--now-cover-scale', 'Panel cover size', 'The size of its cover, over the panel\'s', number(0.4, 3, 0.05)],
  ['--now-margin', 'Panel margin', 'How far the panel stands from the window\'s edge', px(200)],
  ['--now-art', 'Panel picture', 'What stands in the cover\'s place: the cover, or the artist\'s portrait', choice('cover', 'artist')],
  ['--now-cover-radius', 'Panel cover corners', 'How round its corners are; 50% is a circle', text('50%')],
  ['--now-cover-shadow', 'Panel cover shadow', 'The shadow under the panel\'s cover', text('0 4px 18px rgba(0, 0, 0, 0.4)', 'none')],
  ['--now-cover-spin', 'Panel cover spin', 'How long the cover takes to turn once, as a record does; 0 keeps it still', number(0, 60, 1, 's')]
];

const COLORS: readonly Row[] = [
  ['--lyrics-color', 'Lyrics color', 'The line sung, and the past ones fainter: auto, a color, or a gradient of 2 to 4', gradient],
  ['--lyrics-current-color', 'Current line color', 'The line being sung alone; auto as the lyrics', gradient],
  ['--lyrics-color-coming', 'Coming lines color', 'The lines and words still to come; auto as the lyrics, faded', gradient],
  ['--lyrics-sung-color', 'Sung words color', 'The words of the line as they are sung; auto as the line', gradient],
  ['--lyrics-word-color', 'Word being sung color', 'The word being sung alone; auto as the words sung', gradient],
  ['--lyrics-current-glow', 'Current line glow', 'How wide the line being sung glows', px(60)],
  ['--lyrics-sung-glow', 'Sung words glow', 'How wide the words sung glow', px(60)],
  ['--lyrics-word-glow', 'Word being sung glow', 'How wide the word being sung glows', px(60)],
  ['--lyrics-glow-opacity', 'Glow opacity', 'How strong the lyrics\' glows are', share],
  ['--lyrics-opacity', 'Lyrics opacity', 'All the lyrics together', share],
  ['--lyrics-current-opacity', 'Current line opacity', 'The line being sung', share],
  ['--lyrics-coming-opacity', 'Coming lines opacity', 'The lines still to come', share],
  ['--lyrics-past-opacity', 'Past lines opacity', 'The lines already sung', share],
  ['--lyrics-sung-opacity', 'Sung words opacity', 'The sung color over the line\'s own', share],
  ['--lyrics-word-opacity', 'Word being sung opacity', 'The word being sung', share],
  ['--lyrics-ahead-opacity', 'Coming words opacity', 'The words of the line still to come', share],
  ['--lyrics-translation-opacity', 'Translation opacity', 'The translation under a line', share],
  ['--lyrics-message-opacity', 'Message opacity', 'Messages in the lyrics\' place, such as No lyrics found', share],
  ['--now-color', 'Panel color', 'The title and the artist', plain],
  ['--now-color-dim', 'Panel second color', 'The album, the source, the seek bar and the times', plain],
  ['--now-glow', 'Panel glow', 'How wide the panel\'s text glows', px(60)],
  ['--now-opacity', 'Panel opacity', 'The whole panel', share],
  ['--now-cover-opacity', 'Panel cover opacity', 'The panel\'s cover', share],
  ['--now-text-opacity', 'Panel text opacity', 'The panel\'s text, seek bar and times', share],
  ['--now-title-opacity', 'Title opacity', 'The song\'s title', share],
  ['--now-artist-opacity', 'Artist opacity', 'The artist\'s name', share],
  ['--now-album-opacity', 'Album opacity', 'The album\'s name', share],
  ['--now-source-opacity', 'Source opacity', 'Where the lyrics are from', share],
  ['--now-seek-opacity', 'Seek bar opacity', 'The seek bar, its track included', share],
  ['--now-track-opacity', 'Seek track opacity', 'The part of the seek bar not played yet', share],
  ['--now-times-opacity', 'Times opacity', 'The time played and the length', share],
  ['--now-badge-opacity', 'Timing badge opacity', 'How the lyrics are timed, beside the times', share]
];

const LETTERING: readonly Row[] = [
  ['--lyrics-font', 'Font', 'Font names without quotes, the first one installed is used', text('Georgia, serif', 'inherit')],
  ['--lyrics-font-style', 'Slant', 'Upright or italic letters', choice('normal', 'italic')],
  ['--lyrics-weight', 'Weight', 'How heavy every line is', weight],
  ['--lyrics-current-weight', 'Current line weight', 'How heavy the line being sung is', weight],
  ['--lyrics-case', 'Capitals', 'The letters as written, or all in one case', choice('none', 'uppercase', 'lowercase', 'capitalize')],
  ['--lyrics-letter-spacing', 'Letter spacing', 'The space between letters', number(-0.1, 0.5, 0.01, 'em', 'normal')],
  ['--lyrics-line-gap', 'Line gap', 'The space above and below each line', number(0, 2, 0.02, 'em')],
  ['--lyrics-outline', 'Outline', 'A line around the letters: its width and color', text('3px #000000a0')],
  ['--lyrics-shadow-opacity', 'Shadow', 'How strong the text\'s shadow is, over what is worked out for it', share],
  ['--lyrics-rest-scale', 'Other lines size', 'The size of every line but the one sung', number(0.3, 1.5, 0.02)],
  ['--lyrics-rest-blur', 'Other lines blur', 'The blur of every line but the one sung', number(0, 12, 0.5, 'px')],
  ['--now-font', 'Panel font', 'Font names without quotes, for the panel', text('Georgia, serif', 'inherit')],
  ['--now-letter-spacing', 'Panel letter spacing', 'The space between the panel\'s letters', number(-0.1, 0.5, 0.01, 'em', 'normal')],
  ['--now-weight', 'Panel weight', 'How heavy the panel\'s text is', weight],
  ['--now-title-weight', 'Title weight', 'How heavy the title is', weight],
  ['--now-shadow-opacity', 'Panel shadow', 'How strong the panel text\'s shadow is', share]
];

const WORDS: readonly Row[] = [
  ['--lyrics-word-scale', 'Word size', 'The size of the word being sung against the line', number(0.5, 2, 0.01)],
  ['--lyrics-word-lift', 'Word lift', 'How far the word being sung rises', number(0, 1, 0.01, 'em')],
  ['--lyrics-pulse-glow', 'Pulse glow', 'How wide the pulse effect flashes', px(60)],
  ['--lyrics-swell-size', 'Swell size', 'How much the swell effect grows a word held long', number(0, 1, 0.05)],
  ['--lyrics-effects-opacity', 'Effects opacity', 'How strong the word effects\' flashes, ripples, trails and ball are', share],
  ['--lyrics-backing-size', 'Backing vocals size', 'The size of a line\'s parts in parentheses', number(0.3, 1.5, 0.05, 'em')],
  ['--lyrics-backing-opacity', 'Backing vocals opacity', 'How much of their color backing vocals show', share],
  ['--lyrics-count-in', 'Count-in', 'Three dots fill before a line that comes after a pause, over this long', number(0.5, 10, 0.5, 's', 'off')],
  ['--lyrics-count-in-opacity', 'Count-in opacity', 'How strong those dots are', share],
  ['--song-fade', 'Song change fade', 'How long the panel and the lyrics take to change with the song; 0 cuts', number(0, 5000, 100, 'ms')],
  ['--motion', 'Motion', 'auto keeps still when the system asks for less motion; full and reduced say so here', choice('auto', 'full', 'reduced')]
];

export const PROPERTIES: readonly Property[] = [
  ...SETTINGS.map(([name, label, help, control]) => ({ name, kind: SETTING_KINDS[name], label, help, control })),
  ...[...LAYOUT, ...ART, ...LYRICS_BACKING, ...NOW_BACKING, ...COLORS, ...LETTERING, ...WORDS].map(([name, label, help, control]) => ({ name, kind: kindOfVariable(name)!, label, help, control }))
];

export const propertyNamed = (name: string): Property | undefined => PROPERTIES.find(property => property.name === name);

// A property's value in a look; undefined where it sets none
export function valueIn(look: Look, name: string): string | undefined {
  return name.startsWith('--') ? look.style?.[name] : look[name as Exclude<keyof Look, 'style'>];
}

// A look with a property set, or with undefined left out
export function withValue(look: Look, name: string, value: string | undefined): Look {
  const { style = {}, ...settings } = look;
  const target = (name.startsWith('--') ? { ...style } : { ...settings }) as Record<string, string>;
  if (value === undefined) delete target[name];
  else target[name] = value;
  const variables = name.startsWith('--') ? target : style;
  return { ...(name.startsWith('--') ? settings : target), ...(Object.keys(variables).length ? { style: variables } : {}) };
}

// A slider's number read from a value as a look has it (0.28em), in the control's own unit; null for a word or another unit
export function numberOf(control: Extract<Control, { type: 'number' }>, value: string): number | null {
  const match = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  if (match[2] === control.unit || amount === 0) return amount;
  if (match[2] === 'ms' && control.unit === 's') return amount / 1000;
  if (match[2] === 's' && control.unit === 'ms') return amount * 1000;
  return null;
}
