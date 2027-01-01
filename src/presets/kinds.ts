import type { DisplayChange, StyleVariables } from '../protocol/messages.ts';

// The five kinds of style a preset is made of (docs/specs/presets.md), and the kind of each thing a look can set: the
// page's own settings (a display change's keys) and its stylesheet variables. Each belongs to exactly one kind, so one
// kind's style can take another's place and leave the rest of the look alone.

export const STYLE_KINDS = ['layout', 'background', 'colors', 'lettering', 'words'] as const;
export type StyleKind = typeof STYLE_KINDS[number];

// What a look sets: a display change, but for showing and hiding the page
export type Look = Omit<DisplayChange, 'visible' | 'replace'>;
type Setting = Exclude<keyof Look, 'style'>;

export const SETTING_KINDS: Record<Setting, StyleKind> = {
  preset: 'layout', position: 'layout', align: 'layout', direction: 'layout', lyricsArea: 'layout', nowArea: 'layout',
  background: 'background', lyricsBackground: 'background',
  words: 'words', wordEase: 'words', wordEffects: 'words'
};

// The first that matches a variable's name says its kind. A test holds every variable of the stylesheet to one of them.
const VARIABLE_KINDS: ReadonlyArray<readonly [RegExp, StyleKind]> = [
  // How words move and when: their size and lift as sung, the effects, backing vocals, the count-in, a change of song
  [/^--lyrics-(?:word-(?:scale|lift)|pulse-glow|swell-size|effects-opacity|backing-(?:size|opacity)|count-in(?:-opacity)?)$|^--(?:song-fade|motion)$/, 'words'],
  // The window's cover or color, and what the lyrics and the panel stand on
  [/^--(?:lyrics-)?(?:art|flow|swirl)-|^--background-opacity$|^--(?:lyrics|now)-(?:background|halo)|^--lyrics-(?:mask|scrim|current-background)/, 'background'],
  [/^--(?:lyrics|now)-(?:font|case|letter-spacing|line-gap|outline|shadow-opacity|weight|current-weight|title-weight|rest-(?:scale|blur))/, 'lettering'],
  [/^--(?:lyrics|now)-(?:[a-z-]*-)?(?:color|glow|opacity)(?:-|$)/, 'colors'],
  [/^--lyrics-(?:scale|tilt|margin|anchor|row-gap|fade-(?:top|bottom|side)|clear-(?:top|bottom))$|^--now-(?:scale|margin|text-scale|cover-(?:scale|radius|shadow|spin)|art)$/, 'layout']
];

export function kindOfVariable(name: string): StyleKind | null {
  return VARIABLE_KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

// The part of a look that is of one kind, or with `without`, the rest of it
export function partOf(look: Look, kind: StyleKind, without = false): Look {
  const { style, ...settings } = look;
  const kept = Object.entries(settings).filter(([key]) => (SETTING_KINDS[key as Setting] === kind) !== without);
  const variables = Object.entries(style ?? {}).filter(([name]) => (kindOfVariable(name) === kind) !== without);
  return { ...Object.fromEntries(kept), ...(variables.length ? { style: Object.fromEntries(variables) } : {}) };
}

// One look over another, its variables name by name
export function over(base: Look, top: Look): Look {
  const style: StyleVariables = { ...base.style, ...top.style };
  return { ...base, ...top, ...(Object.keys(style).length ? { style } : {}) };
}

// A style of some kinds, by name: those a preset is made of, or those chosen over them
export type Styles = Partial<Record<StyleKind, string>>;

// The styles chosen over a preset's own, as one text; '' for none
export const stylesKey = (chosen: Styles): string => STYLE_KINDS.filter(kind => chosen[kind]).map(kind => `${kind}=${chosen[kind]}`).join(' ');

// What the user thinks of a preset with the styles chosen for it: 1 to 3, or 0 to hide it
export type Rating = 0 | 1 | 2 | 3;

// How heavy a look is to draw (src/presets/costs.ts)
export type Cost = 'light' | 'medium' | 'heavy';
