import type { StyleKind, Styles } from './kinds.ts';

// The color styles that are hard to read on a background: a color it gives the lyrics has a contrast under 2 with what is
// behind the line sung, measured in Chrome over the demo's cover with `just test-presets --pairs`. Dark ink is for paper,
// and every light color for all the others. Another cover can be kinder or worse, and an outline or a soft layer helps, so it
// is a mark beside a choice, never a refusal. The page imports this, so nothing here needs Node.

const DARK_BACKGROUNDS = ('blurred clear veil blend navy black sharp sharp-dark whole-cover framed artist artist-blurred drift breathe flow ' +
  'flow-slow flow-busy swirl swirl-lively sunamu sunamu-tinted sunamu-offset sunamu-vivid soft soft-tinted turning ' +
  'turning-tinted turning-blue focus-pull focus-trade sharp-over-soft sharp-in-haze sharp-in-shadow bokeh focus-rim ' +
  'focus-lens focus-sweep develop turning-bright turning-bright-tinted panel frosted cover-oval side-fade halo ' +
  'line-plate').split(' ');

export const HARD_TO_READ: Readonly<Record<string, readonly string[]>> = {
  paper: ['blue', 'sky', 'pale-blue', 'mint', 'gold', 'ember', 'film-gold', 'slate', 'neon', 'rose', 'ice'],
  ...Object.fromEntries(DARK_BACKGROUNDS.map(name => [name, ['ink']]))
};

// The styles of the other kind that a background or a color style is hard to read with
export function hardWith(kind: StyleKind, name: string): readonly string[] {
  if (kind === 'background') return HARD_TO_READ[name] ?? [];
  return kind === 'colors' ? Object.keys(HARD_TO_READ).filter(background => HARD_TO_READ[background].includes(name)) : [];
}

// Whether the styles chosen over a preset make such a pair: the background and the colors, or null. One as it ships was
// looked at as a whole, and what is changed by hand (`changed`, the kinds) is no style to know
export function hardPair({ styles, changed }: { styles: Styles; changed: readonly StyleKind[] }, chosen: Styles, defaults: { background: string; colors: string }): { background: string; colors: string } | null {
  if (!chosen.background && !chosen.colors) return null;
  const known = (kind: 'background' | 'colors') => chosen[kind] ?? (changed.includes(kind) ? null : styles[kind] ?? defaults[kind]);
  const background = known('background'), colors = known('colors');
  return background && colors && HARD_TO_READ[background]?.includes(colors) ? { background, colors } : null;
}
