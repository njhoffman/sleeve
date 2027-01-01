import type { DemoControl, DisplayRequest } from '../daemon/server.ts';
import { Listeners } from '../players/types.ts';
import { ShownSong } from '../demo/shownSong.ts';
import type { DemoMessage, DemoSong } from '../protocol/messages.ts';
import { lookOf, presetNamed, presetOptions, propertyDefaults, stylesheetDefaults, type Preset, type Styles } from './catalogue.ts';
import { partOf, STYLE_KINDS, type Look, type StyleKind } from './kinds.ts';
import { PRESET_NAME, type OwnPreset } from './own.ts';
import { PROPERTIES, valueIn, withValue } from './properties.ts';
import { stylesKey, type Rating } from './ratings.ts';
import { STYLES, stylesOf } from './styles.ts';

// The preset gallery's state (docs/specs/presets.md): the presets, the styles chosen over each, their ratings, which one
// the window shows, and the tour. src/cli/gallery.ts puts an fzf list in front of it and a window behind it; this knows
// of neither. It is also what the window's own keys move (DemoControl).

type DemoState = Omit<DemoMessage, 'type'>;

export interface GalleryDeps {
  // Every preset as it is now, read again after a save or a delete
  presets: () => Preset[];
  save: (name: string, preset: OwnPreset) => void;
  remove: (name: string) => boolean;
  // The names of the user's own
  own: () => ReadonlySet<string>;
  ratings: {
    all(): Map<string, Map<string, Rating>>;
    rate(preset: string, chosen: Styles, rating: Rating | null): void;
    saved(preset: string, rating: Rating | null): void;
    forget(preset: string): void;
  };
  display: (request: DisplayRequest) => void;
  useSong?: (song: DemoSong) => Promise<void>;
  // The window, opened at the first preset shown; `closed` comes back through windowClosed()
  openWindow: () => void;
  closeWindow: () => void;
  // The tour, or a key in the window, went to another preset
  onMove?: (name: string) => void;
  intervalMs: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export interface GalleryEntry {
  preset: Preset;
  chosen: Styles;
  rating: Rating | null;
  own: boolean;
  shown: boolean;
}

// The preset with the styles chosen over it, as one to keep: a style chosen takes the place of all it had of that kind
export function presetMadeOf(preset: Preset, chosen: Styles): OwnPreset {
  const kept = STYLE_KINDS.filter(kind => chosen[kind] === undefined);
  const display = kept.reduce<Look>((look, kind) => {
    const part = partOf(preset.own, kind);
    return { ...look, ...part, ...(look.style || part.style ? { style: { ...look.style, ...part.style } } : {}) };
  }, {});
  const changes = STYLE_KINDS.filter(kind => chosen[kind]).map(kind => `${kind} ${chosen[kind]}`).join(', ');
  return { description: changes ? `${preset.description}, with ${changes}` : preset.description, styles: { ...preset.styles, ...chosen }, ...(Object.keys(display).length ? { display } : {}) };
}

// A look a page shows, as a preset: its style of each kind where it is just that, and the rest as settings. What a window
// does by itself is left out
export function presetOfLook(look: Look): Omit<OwnPreset, 'description'> {
  const defaults = propertyDefaults();
  let display = PROPERTIES.reduce((rest, { name }) => valueIn(rest, name) === defaults[name] ? withValue(rest, name, undefined) : rest, look);
  const styles: Styles = {};
  const text = (part: Look) => JSON.stringify(PROPERTIES.map(({ name }) => valueIn(part, name) ?? null));
  for (const kind of STYLE_KINDS) {
    const part = partOf(display, kind);
    const style = Object.keys(part).length ? stylesOf(kind).find(each => text(each.look) === text(part)) : undefined;
    if (!style) continue;
    styles[kind] = style.name;
    display = partOf(display, kind, true);
  }
  return { styles, ...(Object.keys(display).length ? { display } : {}) };
}

export class Gallery implements DemoControl {
  kind: StyleKind = 'background';
  showHidden = false;
  // The preset in the window; null while there is none
  shown: string | null = null;
  touring = false;
  private deps: GalleryDeps;
  private presets: Preset[];
  private owned: ReadonlySet<string>;
  private rated: Map<string, Map<string, Rating>>;
  private chosen = new Map<string, Styles>();
  private defaults = stylesheetDefaults();
  private listeners = new Listeners<DemoState>();
  private timer: unknown = null;
  private shownSong: ShownSong;

  constructor(deps: GalleryDeps) {
    this.deps = deps;
    this.shownSong = new ShownSong(async song => { await deps.useSong?.(song); }, () => this.listeners.emit(this.current()));
    this.presets = deps.presets();
    this.owned = deps.own();
    this.rated = deps.ratings.all();
  }

  entry(name: string): GalleryEntry | null {
    const preset = this.presets.find(each => each.name === name);
    if (!preset) return null;
    const chosen = this.chosen.get(name) ?? {};
    return { preset, chosen, rating: this.ratingOf(name, chosen), own: this.owned.has(name), shown: this.shown === name };
  }

  // The list: without the presets hidden as they come, unless asked for
  entries(): GalleryEntry[] {
    return this.presets.filter(({ name }) => this.showHidden || this.ratingOf(name, {}) !== 0).map(({ name }) => this.entry(name)!);
  }

  look(name: string): Look | null {
    const entry = this.entry(name);
    return entry && lookOf(entry.preset, entry.chosen);
  }

  options(name: string): string[] {
    const look = this.look(name);
    return look ? presetOptions({ change: look }, this.defaults) : [];
  }

  // Shows it in the window, opened when there is none
  show(name: string): void {
    const look = this.look(name);
    if (!look) return;
    const open = this.shown !== null;
    this.shown = name;
    this.deps.display({ reset: true, ...look });
    if (!open) this.deps.openWindow();
    this.schedule();
    this.listeners.emit(this.current());
  }

  // Shows it, or closes the window when it is the one showing. Either way the tour ends
  toggle(name: string): void {
    const showing = this.shown === name && !this.touring;
    this.touring = false;
    if (showing) this.close();
    else this.show(name);
  }

  close(): void {
    const open = this.shown !== null;
    this.windowClosed();
    if (open) this.deps.closeWindow();
  }

  // The window is gone, by its own doing too
  windowClosed(): void {
    this.shown = null;
    this.touring = false;
    this.schedule();
  }

  tour(name: string): void {
    this.touring = !this.touring;
    if (this.touring) this.show(name);
    else {
      this.schedule();
      this.listeners.emit(this.current());
    }
  }

  nextKind(delta: number): void {
    this.kind = STYLE_KINDS[(STYLE_KINDS.indexOf(this.kind) + delta + STYLE_KINDS.length) % STYLE_KINDS.length];
  }

  // The styles of the kind a preset steps through: its own first, then the others; those rated 0 with the rest as chosen
  // are passed over
  styleChoices(name: string): Array<string | undefined> {
    const entry = this.entry(name);
    if (!entry) return [];
    const { preset, chosen } = entry;
    // With settings of its own over the style, the plain style is another look
    const plain = Object.keys(partOf(preset.own, this.kind)).length === 0;
    const own = preset.styles[this.kind];
    const others = stylesOf(this.kind).map(style => style.name).filter(style => !(plain && style === (own ?? STYLES[this.kind][0].name)));
    return [undefined, ...others].filter(style => style === chosen[this.kind] || style === undefined || this.showHidden || this.ratingOf(name, this.withStyle(chosen, style)) !== 0);
  }

  stepStyle(name: string, delta: number): void {
    const entry = this.entry(name);
    if (!entry) return;
    const choices = this.styleChoices(name);
    const at = choices.indexOf(entry.chosen[this.kind]);
    this.choose(name, this.withStyle(entry.chosen, choices[(at + delta + choices.length) % choices.length]));
  }

  // Back to the preset as it is
  drop(name: string): void {
    this.choose(name, {});
  }

  rate(name: string, rating: Rating | null): void {
    const entry = this.entry(name);
    if (!entry) return;
    this.deps.ratings.rate(name, entry.chosen, rating);
    this.rated = this.deps.ratings.all();
  }

  // The name a save starts from
  nameFor(name: string): string {
    return this.owned.has(name) ? name : `my-${name}`.slice(0, 40);
  }

  // Why this name cannot be taken without asking again; null when it can
  taken(name: string, from: string): string | null {
    if (this.owned.has(name)) return name === from ? null : `You have a ${name} already`;
    return presetNamed(name) ? `${name} is sleeve's own` : null;
  }

  // Keeps what is chosen over a preset under a name, its rating with it; throws on a name no preset can have
  save(from: string, name: string): void {
    const entry = this.entry(from);
    if (!entry) throw new Error(`No preset ${from}`);
    if (!PRESET_NAME.test(name)) throw new Error('A name has small letters, digits and hyphens, at most 40');
    this.deps.save(name, presetMadeOf(entry.preset, entry.chosen));
    this.deps.ratings.saved(name, entry.rating);
    this.chosen.delete(from);
    this.chosen.delete(name);
    this.reload();
    if (this.shown === from) this.show(name);
  }

  // Deletes one of the user's; a shipped preset it stood in for comes back. False for any other
  remove(name: string): boolean {
    if (!this.owned.has(name) || !this.deps.remove(name)) return false;
    this.chosen.delete(name);
    if (!presetNamed(name)) this.deps.ratings.forget(name);
    this.reload();
    if (this.shown === name) {
      if (this.entry(name)) this.show(name);
      else this.close();
    }
    return true;
  }

  // DemoControl: what the window shows, and what its keys do

  current(): DemoState {
    const list = this.tourList();
    const name = this.shown ?? list[0]?.preset.name ?? '';
    const entry = this.entry(name);
    const styles = entry ? stylesKey(entry.chosen) : '';
    return {
      index: Math.max(0, list.findIndex(each => each.preset.name === name)), count: Math.max(1, list.length), name: styles ? `${name}, ${styles}` : name,
      description: entry?.preset.description ?? '', options: this.options(name), intervalMs: this.deps.intervalMs, paused: !this.touring, song: this.shownSong.current(), card: this.touring
    };
  }

  onChange(listener: (state: DemoState) => void): () => void {
    return this.listeners.add(listener);
  }

  step(delta: number): void {
    const list = this.tourList();
    if (!list.length) return;
    const at = list.findIndex(each => each.preset.name === this.shown);
    const { name } = list[(((at + delta) % list.length) + list.length) % list.length].preset;
    this.show(name);
    this.deps.onMove?.(name);
  }

  pause(paused: boolean): void {
    if (paused === this.touring && this.shown !== null) this.tour(this.shown);
  }

  song(song: DemoSong): Promise<void> {
    return this.shownSong.choose(song);
  }

  // The stage switched by itself, with the players
  songChanged(song: DemoSong): void {
    this.shownSong.set(song);
  }

  quit(): void {
    this.close();
  }

  private tourList(): GalleryEntry[] {
    return this.entries().filter(({ rating, shown }) => rating !== 0 || shown || this.showHidden);
  }

  private ratingOf(name: string, chosen: Styles): Rating | null {
    return this.rated.get(name)?.get(stylesKey(chosen)) ?? null;
  }

  private withStyle(chosen: Styles, style: string | undefined): Styles {
    const { [this.kind]: _, ...rest } = chosen;
    return style === undefined ? rest : { ...rest, [this.kind]: style };
  }

  private choose(name: string, chosen: Styles): void {
    if (Object.keys(chosen).length) this.chosen.set(name, chosen);
    else this.chosen.delete(name);
    if (this.shown === name) this.show(name);
  }

  // What another hand saved, rated or deleted (the web page); one shown that is gone closes its window
  refresh(): void {
    this.reload();
    if (this.shown !== null && !this.entry(this.shown)) this.close();
  }

  private reload(): void {
    this.presets = this.deps.presets();
    this.owned = this.deps.own();
    this.rated = this.deps.ratings.all();
  }

  private schedule(): void {
    const clear = this.deps.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
    if (this.timer !== null) clear(this.timer);
    this.timer = null;
    if (!this.touring) return;
    this.timer = (this.deps.setTimer ?? ((run, ms) => setTimeout(run, ms)))(() => {
      this.timer = null;
      this.step(1);
    }, this.deps.intervalMs);
  }
}
