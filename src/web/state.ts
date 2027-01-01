import { STYLE_KINDS, partOf, type Look, type StyleKind, type Styles } from '../presets/kinds.ts';
import { hardPair } from '../presets/readable.ts';
import { PROPERTIES, valueIn, withValue, type Control, type Property } from '../presets/properties.ts';
import type { Catalogue, Made, PresetShown } from './api.ts';

// What the preset page is at: the preset chosen, and for each preset touched the styles and single settings over it,
// with a history to go back in. No DOM here: src/web/main.ts draws it, and test/web/state.test.ts tests it.

interface Draft {
  chosen: Styles;
  edits: Look;
}
// The changes not saved, by preset, as they are kept over a reload
export type Kept = Array<[string, Draft]>;
const UNTOUCHED: Draft = { chosen: {}, edits: {} };

export const isTouched = ({ chosen, edits }: Draft): boolean => Object.keys(chosen).length > 0 || Object.keys(edits).length > 0;
const HISTORY = 200;

export class Editor {
  name: string;
  private drafts = new Map<string, Draft>();
  private past: Array<{ name: string; draft: Draft }> = [];
  private future: Array<{ name: string; draft: Draft }> = [];
  // The setting being dragged: its steps are one in the history
  private dragging: string | null = null;

  constructor(name: string, chosen: Styles = {}) {
    this.name = name;
    if (Object.keys(chosen).length) this.drafts.set(name, { chosen, edits: {} });
  }

  get draft(): Draft {
    return this.drafts.get(this.name) ?? UNTOUCHED;
  }

  get made(): Made {
    return { name: this.name, ...this.draft };
  }

  touched(name: string): boolean {
    return isTouched(this.drafts.get(name) ?? UNTOUCHED);
  }

  // The presets with changes not saved
  get unsaved(): string[] {
    return [...this.drafts.keys()].filter(name => this.touched(name));
  }

  kept(): Kept {
    return [...this.drafts];
  }

  // What kept() gave before a reload, but for presets and styles deleted since; the history starts anew
  restore(kept: Kept, catalogue: Catalogue): void {
    this.drafts.clear();
    for (const [name, { chosen, edits }] of kept) {
      if (!catalogue.presets.some(preset => preset.name === name)) continue;
      const there = Object.entries(chosen).filter(([kind, style]) => catalogue.styles[kind as StyleKind]?.some(each => each.name === style));
      this.keep(name, { chosen: Object.fromEntries(there), edits });
    }
  }

  select(name: string): void {
    this.name = name;
    this.dragging = null;
  }

  // A style takes the place of all of its kind, the settings changed by hand too; undefined: the preset's own
  style(kind: StyleKind, style: string | undefined): void {
    const { [kind]: _, ...rest } = this.draft.chosen;
    this.put({ chosen: style === undefined ? rest : { ...rest, [kind]: style }, edits: partOf(this.draft.edits, kind, true) });
  }

  // undefined: back to what the preset and its styles have. `drag`: one of many on the way, until settle()
  set(property: string, value: string | undefined, drag = false): void {
    const same = drag && this.dragging === property;
    this.put({ chosen: this.draft.chosen, edits: withValue(this.draft.edits, property, value) }, !same);
    this.dragging = drag ? property : null;
  }

  settle(): void {
    this.dragging = null;
  }

  // Back to the preset as it is
  clear(): void {
    if (this.touched(this.name)) this.put(UNTOUCHED);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(): void {
    this.move(this.past, this.future);
  }
  redo(): void {
    this.move(this.future, this.past);
  }

  // Saved under a name: what was changed is that preset now, and the one it came from is as it was. The steps before it
  // led to what no longer stands over either
  saved(as: string): void {
    for (const name of [this.name, as]) this.forget(name);
    this.select(as);
  }

  // Deleted: nothing of it is left to go back to
  forget(name: string): void {
    this.drafts.delete(name);
    this.past = this.past.filter(step => step.name !== name);
    this.future = this.future.filter(step => step.name !== name);
  }

  // A style deleted: no draft has it any more, nor a step that leads to one
  forgetStyle(kind: StyleKind, style: string): void {
    const has = ({ chosen }: Draft) => chosen[kind] === style;
    for (const [name, { chosen: { [kind]: _, ...chosen }, edits }] of [...this.drafts].filter(([, draft]) => has(draft))) this.keep(name, { chosen, edits });
    this.past = this.past.filter(({ draft }) => !has(draft));
    this.future = this.future.filter(({ draft }) => !has(draft));
  }

  private put(draft: Draft, step = true): void {
    if (step) {
      this.past.push({ name: this.name, draft: this.draft });
      if (this.past.length > HISTORY) this.past.shift();
    }
    this.future = [];
    this.dragging = null;
    this.keep(this.name, draft);
  }

  private keep(name: string, draft: Draft): void {
    if (isTouched(draft)) this.drafts.set(name, draft);
    else this.drafts.delete(name);
  }

  private move(from: typeof this.past, to: typeof this.past): void {
    const step = from.pop();
    if (!step) return;
    to.push({ name: step.name, draft: this.drafts.get(step.name) ?? UNTOUCHED });
    this.keep(step.name, step.draft);
    this.select(step.name);
  }
}

export const RATING_FILTERS = ['all', 'rated', 'liked', 'yours', 'hidden'] as const;
export type RatingFilter = typeof RATING_FILTERS[number];

// The presets a filter leaves: every word in the name, the description or a style's (background=flow for that kind
// alone), and the rating. Those hidden show only when asked for
export function filterPresets(presets: readonly PresetShown[], text: string, rating: RatingFilter, variants = true): PresetShown[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return presets.filter(preset => {
    const own = preset.ratings[''];
    const best = Math.max(0, ...Object.values(preset.ratings));
    if (rating === 'hidden' ? own !== 0 : own === 0) return false;
    if (rating === 'rated' && best === 0) return false;
    if (rating === 'liked' && best < 3) return false;
    if (rating === 'yours' && !preset.own) return false;
    if (!variants && preset.of !== null && !words.length) return false;
    const made = STYLE_KINDS.filter(kind => preset.styles[kind]).map(kind => `${kind}=${preset.styles[kind]}`);
    const all = [preset.name, preset.description.toLowerCase(), ...made].join(' ');
    return words.every(word => (word.includes('=') ? made.some(each => each.startsWith(word)) : all.includes(word)));
  });
}

// What a kind's picker says for the preset's own: its style there, and whether it has settings over it
export function ownStyleText(catalogue: Catalogue, preset: PresetShown, kind: StyleKind): string {
  const style = preset.styles[kind];
  const changed = preset.changed.includes(kind);
  if (!style) return changed ? 'its own' : catalogue.styles[kind][0].name;
  return changed ? `${style}, changed` : style;
}

// The background and colors chosen for a preset that are hard to read together, if they are; with one of the kinds and a
// style, as if that style were picked
export function hardHere(catalogue: Catalogue, preset: PresetShown, { chosen, edits }: Pick<Made, 'chosen' | 'edits'>, kind?: StyleKind, style?: string): { background: string; colors: string } | null {
  const edited = STYLE_KINDS.filter(each => each !== kind && Object.keys(partOf(edits, each)).length > 0);
  if (edited.includes('background') || edited.includes('colors')) return null;
  const { [kind ?? 'layout']: _, ...rest } = chosen;
  return hardPair(preset, kind ? { ...rest, ...(style ? { [kind]: style } : {}) } : chosen, { background: catalogue.styles.background[0].name, colors: catalogue.styles.colors[0].name });
}

export interface Row {
  property: Property;
  value: string;
  // What it is without the change by hand
  before: string;
  edited: boolean;
  // Not what a window has by default
  differs: boolean;
}

// The properties of a kind as they stand
export function rowsOf(kind: StyleKind, { look, base, edits, defaults }: { look: Look; base: Look; edits: Look; defaults: Record<string, string> }): Row[] {
  return PROPERTIES.filter(property => property.kind === kind).map(property => {
    const { name } = property;
    const value = valueIn(look, name) ?? defaults[name] ?? '';
    return { property, value, before: valueIn(base, name) ?? defaults[name] ?? '', edited: valueIn(edits, name) !== undefined, differs: value !== (defaults[name] ?? '') };
  });
}

// What a value of a property has to be, when a typed one is not; null for one it can be. A number may come without its
// unit: withUnit adds it
export function valueProblem(control: Control, value: string): string | null {
  const text = value.trim();
  if ('words' in control && control.words?.includes(text)) return null;
  const words = 'words' in control && control.words?.length ? `, or ${control.words.join(' or ')}` : '';
  if (control.type === 'number') return new RegExp(`^-?\\d*\\.?\\d+(?:${control.unit ? '[a-z%]*' : ''})$`, 'i').test(text) ? null : `a number${control.unit ? ` with its unit (${control.unit})` : ''}${words}`;
  if (control.type === 'color') return parseColor(text, control) ? null : `#rrggbb${control.alpha ? ' or #rrggbbaa' : ''}${control.gradient ? ', 2 to 4 of them for a gradient' : ''}${words}`;
  return /^[a-z0-9 .,%()#+-]{0,100}$/i.test(text) ? null : 'letters, digits and . , % ( ) # + - only, at most 100';
}

export const withUnit = (control: Control, value: string): string =>
  (control.type === 'number' && control.unit && /^-?\d*\.?\d+$/.test(value) && Number(value) !== 0 ? value + control.unit : value);

// A color, a color with its alpha, or a gradient's stops with their angle
export interface Colors {
  stops: string[];
  // 0 to 1, of the one color
  alpha: number;
  // null: left to right
  angle: number | null;
}

export function parseColor(text: string, { alpha = false, gradient = false }: { alpha?: boolean; gradient?: boolean } = {}): Colors | null {
  const one = /^(#[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text.trim());
  if (one) return one[2] && !alpha ? null : { stops: [one[1].toLowerCase()], alpha: one[2] ? Number.parseInt(one[2], 16) / 255 : 1, angle: null };
  if (!gradient) return null;
  const many = /^(?:(-?\d+(?:\.\d+)?)deg\s+)?((?:#[0-9a-f]{6}\s*){2,4})$/i.exec(text.trim());
  return many ? { stops: many[2].trim().toLowerCase().split(/\s+/), alpha: 1, angle: many[1] === undefined ? null : Number(many[1]) } : null;
}

export function colorText({ stops, alpha, angle }: Colors): string {
  if (stops.length > 1) return `${angle === null ? '' : `${angle}deg `}${stops.join(' ')}`;
  return `${stops[0]}${alpha < 1 ? Math.round(alpha * 255).toString(16).padStart(2, '0') : ''}`;
}

// The styles in the page's address (?preset=karaoke&background=flow), those there are
export function chosenIn(params: URLSearchParams, catalogue: Catalogue): Styles {
  const chosen: Styles = {};
  for (const kind of STYLE_KINDS) {
    const name = params.get(kind);
    if (name && catalogue.styles[kind].some(style => style.name === name)) chosen[kind] = name;
  }
  return chosen;
}

