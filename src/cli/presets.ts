import { DaemonClient, SleevedNotRunning } from '../daemon/client.ts';
import { defaultSocketPath } from '../daemon/paths.ts';
import { everywhere, lookOf, presetNamed, presetOptions, propertyDefaults, type Preset, type Styles } from '../presets/catalogue.ts';
import { partOf, STYLE_KINDS, type Look, type StyleKind } from '../presets/kinds.ts';
import { PROPERTIES, propertyNamed, withValue, type Control } from '../presets/properties.ts';
import { hardWith } from '../presets/readable.ts';
import { sinceOf } from '../presets/since.ts';
import { allPresets, deletePreset, ownPresets, PRESET_NAME, savePreset } from '../presets/own.ts';
import { deleteStyle, OWN_NAME, OWN_NAME_RULE, ownStyles, saveStyle } from '../presets/ownStyles.ts';
import { PresetRatings, stylesKey } from '../presets/ratings.ts';
import { presetMadeOf, presetOfLook } from '../presets/gallery.ts';
import { DEFAULT_STYLES, isOwnStyle, styleNamed, stylesOf, useOwnStyles } from '../presets/styles.ts';
import type { DisplayCommand, PageLook } from '../protocol/messages.ts';
import { presetSummary } from './helpValues.ts';
import { done, outStyle, warn, type Io } from './output.ts';
import { paint } from './style.ts';
import { UsageError } from './usage.ts';

// `sleeve presets`: the looks the page can take (src/presets/), listed, shown with what makes them, and applied to the
// pages open now through sleeved, the user's own among them (own.ts), saved and deleted here. show, apply and save take a
// style for any kind in place of the preset's own. With no subcommand in a terminal it is the gallery (gallery.ts).

export interface PresetListOptions {
  all?: boolean;
  json?: boolean;
}

export type PresetStyleOptions = Partial<Record<StyleKind, string>>;

export interface PresetShowOptions extends PresetStyleOptions {
  json?: boolean;
}

export interface PresetApplyOptions extends PresetStyleOptions {
  instance?: string;
  socket?: string;
}

export interface PresetSaveOptions extends PresetStyleOptions {
  description?: string;
  force?: boolean;
}

function named(name: string): Preset {
  const preset = allPresets().find(each => each.name === name);
  if (!preset) throw new UsageError(`No preset ${name} (sleeve presets list --all)`);
  return preset;
}

export function chosenStyles(options: PresetStyleOptions): Styles {
  const chosen: Styles = {};
  for (const kind of STYLE_KINDS) {
    const name = options[kind];
    if (name === undefined) continue;
    if (!styleNamed(kind, name)) throw new UsageError(`No ${kind} style ${name} (${stylesOf(kind).map(style => style.name).join(', ')})`);
    chosen[kind] = name;
  }
  return chosen;
}

// What a look has of a kind, in words: its style, its own settings over one, or its own alone
export function kindText(preset: Preset, chosen: Styles, kind: StyleKind): string {
  if (chosen[kind] !== undefined) return chosen[kind];
  const own = Object.keys(partOf(preset.own, kind)).length > 0;
  const style = preset.styles[kind];
  if (style === undefined) return own ? 'its own' : DEFAULT_STYLES[kind];
  return own ? `${style}, and its own changes` : style;
}

const columns = (rows: ReadonlyArray<readonly [string, string]>, accent: (text: string) => string, indent = '') => {
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows.map(([name, text]) => `${indent}${accent(name)}${' '.repeat(width - name.length)}  ${text}`);
};

export function presetsListCommand(options: PresetListOptions, io: Io): number {
  const { presets: own, problems } = ownPresets();
  for (const text of problems) warn(io, `left out: ${text}`);
  const list = allPresets(own).filter(preset => options.all || preset.of === null);
  if (options.json) {
    io.out(JSON.stringify(list.map(({ name, description, of, styles, change }) => ({ name, description, of, styles, display: change })), null, 2));
    return 0;
  }
  const { cyan } = paint(outStyle(io));
  for (const line of columns(list.map(preset => [preset.name, presetSummary(preset)]), cyan)) io.out(line);
  return 0;
}

export function presetsShowCommand(name: string, options: PresetShowOptions, io: Io): number {
  const preset = named(name);
  const chosen = chosenStyles(options);
  const look = lookOf(preset, chosen);
  if (options.json) {
    io.out(JSON.stringify({ name: preset.name, description: preset.description, of: preset.of, styles: { ...preset.styles, ...chosen }, display: look }, null, 2));
    return 0;
  }
  const { cyan, bold } = paint(outStyle(io));
  io.out(`${bold(preset.name)}: ${preset.description}`);
  if (preset.of) io.out(`  ${preset.of} with other styles`);
  io.out('');
  for (const line of columns(STYLE_KINDS.map(kind => [kind, kindText(preset, chosen, kind)]), cyan, '  ')) io.out(line);
  io.out('');
  const shown = presetOptions({ change: look });
  for (const option of shown.length ? shown : ['(the defaults)']) io.out(`  ${option}`);
  return 0;
}

// Gives the pages sleeved serves a look; throws when sleeved does not run or refuses it
export async function applyLook(look: Look, { instance, socket: socketPath = defaultSocketPath() }: { instance?: string; socket?: string } = {}): Promise<void> {
  const client = await DaemonClient.connect(socketPath);
  if (!client) throw new SleevedNotRunning(socketPath);
  try {
    // In place of the page's start options, so the look is the same whatever they were
    // For every page, sleeved has it again after a restart
    const command: Omit<DisplayCommand, 'id'> = { type: 'display', replace: true, ...(instance ? { instance } : { keep: true }), ...everywhere(look) };
    const reply = await client.send(command, 30_000);
    if (!reply.ok) throw new Error(reply.error ?? 'Failed');
  } finally {
    client.close();
  }
}

export async function presetsApplyCommand(name: string, options: PresetApplyOptions, io: Io): Promise<number> {
  const preset = named(name);
  const { instance, socket } = options;
  await applyLook(lookOf(preset, chosenStyles(options)), { instance, socket });
  done(io, `${preset.name} on ${instance ?? 'every page'}; sleeve ctl display${instance ? ` --instance ${instance}` : ''} --reset goes back`);
  return 0;
}

function checkNewPreset(name: string, force = false): void {
  if (!PRESET_NAME.test(name)) throw new UsageError(`Not a name for a preset: ${name} (small letters, digits and hyphens, at most 40)`);
  if (force) return;
  if (ownPresets().presets.some(preset => preset.name === name)) throw new UsageError(`You have a preset ${name} already: --force replaces it`);
  if (presetNamed(name)) throw new UsageError(`${name} is one of sleeve's presets: --force has yours take its place`);
}

export function presetsSaveCommand(from: string, name: string, options: PresetSaveOptions, io: Io): number {
  const chosen = chosenStyles(options);
  const made = presetMadeOf(named(from), chosen);
  checkNewPreset(name, options.force);
  const file = savePreset(name, { ...made, ...(options.description ? { description: options.description } : {}) });
  withRatings(ratings => ratings.saved(name, ratings.all().get(from)?.get(stylesKey(chosen)) ?? null));
  done(io, `Saved ${name} in ${file}`);
  return 0;
}

export interface PresetSaveShownOptions {
  page?: string;
  description?: string;
  force?: boolean;
  socket?: string;
}

const pageName = ({ instance, mode }: PageLook) => instance ?? mode;

// What a page shows now, its start options and every change made to it, as a preset of the user's own
export async function presetsSaveShownCommand(name: string, { page, description, force, socket: socketPath = defaultSocketPath() }: PresetSaveShownOptions, io: Io): Promise<number> {
  checkNewPreset(name, force);
  const client = await DaemonClient.connect(socketPath);
  if (!client) throw new SleevedNotRunning(socketPath);
  let pages: PageLook[];
  try {
    const reply = await client.send({ type: 'looks' });
    if (!reply.ok) throw new Error(reply.error ?? 'Failed');
    pages = reply.data as PageLook[];
  } finally {
    client.close();
  }
  if (!pages.length) throw new Error('No page is open that says how it looks');
  const names = [...new Set(pages.map(pageName))];
  if (page !== undefined && !names.includes(page)) throw new UsageError(`No page ${page} is open (${names.join(', ')})`);
  // Without a name, the user's own windows before those a program placed
  const own = pages.filter(each => !each.managed);
  const meant = page !== undefined ? pages.filter(each => pageName(each) === page) : own.length ? own : pages;
  if (new Set(meant.map(({ look }) => JSON.stringify(look))).size > 1) throw new UsageError(page === undefined ? `The open pages look different: say which with --page (${[...new Set(meant.map(pageName))].join(', ')})` : `Several pages are called ${page}, and they look different`);
  // The user's styles are read before it is taken apart into them
  ownPresets();
  const file = savePreset(name, { description: description?.trim() || `As shown on the ${pageName(meant[0])} page`, ...presetOfLook(meant[0].look) });
  withRatings(ratings => ratings.forget(name));
  done(io, `Saved ${name} in ${file}`);
  return 0;
}

export function presetsDeleteCommand(name: string, io: Io): number {
  if (!deletePreset(name)) throw new UsageError(presetNamed(name) ? `${name} is one of sleeve's presets, not yours (the gallery can hide it)` : `You have no preset ${name}`);
  // Its ratings go with it, but for a preset of sleeve's it stood in for
  if (!presetNamed(name)) withRatings(ratings => ratings.forget(name));
  done(io, `Deleted ${name}${presetNamed(name) ? '; sleeve\'s own is back' : ''}`);
  return 0;
}

export interface PresetSaveStyleOptions extends PresetStyleOptions {
  set?: string[];
  summary?: string;
  force?: boolean;
}

const withRatings = (use: (ratings: PresetRatings) => void): void => {
  const ratings = new PresetRatings();
  try {
    use(ratings);
  } finally {
    ratings.close();
  }
};

// The user's presets made with a style of theirs
const madeWith = (kind: StyleKind, name: string): string[] => ownPresets().presets.filter(preset => preset.styles[kind] === name).map(preset => preset.name);

// A preset's settings of one kind, with those set here over them, as a style of the user's own
export function presetsSaveStyleCommand(from: string, kindName: string, name: string, options: PresetSaveStyleOptions, io: Io): number {
  const [kind] = kindsNamed(kindName);
  let look = partOf(lookOf(named(from), chosenStyles(options)), kind);
  for (const given of options.set ?? []) {
    const at = given.indexOf('='), setting = given.slice(0, at).trim(), value = given.slice(at + 1).trim();
    if (at < 1 || !value) throw new UsageError(`Not a setting and its value: ${given} (as --lyrics-color=#ffd479)`);
    if (propertyNamed(setting)?.kind !== kind) throw new UsageError(`No ${kind} setting ${setting} (sleeve presets properties ${kind})`);
    look = withValue(look, setting, value);
  }
  if (!OWN_NAME.test(name)) throw new UsageError(`Not a name for a style: ${name} (${OWN_NAME_RULE})`);
  if (styleNamed(kind, name) && !isOwnStyle(kind, name)) throw new UsageError(`${name} is one of sleeve's own ${kind} styles: take another name`);
  const had = isOwnStyle(kind, name);
  if (had && !options.force) {
    const users = madeWith(kind, name);
    throw new UsageError(`You have a ${kind} style ${name} already: --force replaces it${users.length ? `, and ${users.join(', ')} would change with it` : ''}`);
  }
  let file: string;
  try {
    file = saveStyle(kind, name, { summary: options.summary?.trim() || `From ${from}`, display: look });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  if (had) withRatings(ratings => ratings.forgetStyle(kind, name));
  useOwnStyles(ownStyles().styles);
  done(io, `Saved the ${kind} style ${name} in ${file}`);
  return 0;
}

export function presetsDeleteStyleCommand(kindName: string, name: string, io: Io): number {
  const [kind] = kindsNamed(kindName);
  const users = madeWith(kind, name);
  if (isOwnStyle(kind, name) && users.length) throw new UsageError(`${users.join(', ')} ${users.length > 1 ? 'are' : 'is'} made with ${name}: delete or save ${users.length > 1 ? 'those' : 'that'} without it first`);
  if (!deleteStyle(kind, name)) throw new UsageError(styleNamed(kind, name) ? `${name} is one of sleeve's ${kind} styles, not yours` : `You have no ${kind} style ${name}`);
  withRatings(ratings => ratings.forgetStyle(kind, name));
  useOwnStyles(ownStyles().styles);
  done(io, `Deleted the ${kind} style ${name}`);
  return 0;
}

// sleeve presets alone: the gallery in a terminal, the list anywhere else
export async function presetsCommand(io: Io, terminal = Boolean(process.stdin.isTTY && process.stderr.isTTY && outStyle(io).tty)): Promise<number> {
  if (!terminal) return presetsListCommand({}, io);
  const { galleryCommand, galleryLacks } = await import('./gallery.ts');
  const lacks = galleryLacks();
  if (lacks === null) return galleryCommand(io);
  warn(io, `the gallery needs ${lacks}; here is the list`);
  return presetsListCommand({}, io);
}

function kindsNamed(kind: string | undefined): readonly StyleKind[] {
  if (kind !== undefined && !(STYLE_KINDS as readonly string[]).includes(kind)) throw new UsageError(`No kind of style ${kind} (${STYLE_KINDS.join(', ')})`);
  return kind === undefined ? STYLE_KINDS : [kind as StyleKind];
}

// What a setting takes, in a few words
export function controlText(control: Control): string {
  const words = 'words' in control ? control.words ?? [] : [];
  switch (control.type) {
    case 'number': return [`${control.min} to ${control.max}${control.unit}`, ...words].join(', ');
    case 'color': return ['#rrggbb', ...(control.alpha ? ['#rrggbbaa'] : []), ...(control.gradient ? ['2 to 4 of them'] : []), ...words].join(', ');
    case 'choice': return control.values.join(', ');
    case 'several': return `some of ${control.values.join(', ')}, or none`;
    case 'text': return [`as ${control.example}`, ...words].join(', ');
  }
}

// Every setting a look can have: for a person, and with --json for programs (backdrop, by its docs/specs/sleeve.md)
export function presetsPropertiesCommand(kind: string | undefined, options: { json?: boolean }, io: Io): number {
  const kinds = kindsNamed(kind);
  const properties = PROPERTIES.filter(property => kinds.includes(property.kind));
  if (options.json) {
    const defaults = propertyDefaults();
    io.out(JSON.stringify(properties.map(({ name, kind: of, label, help, control }) => ({ name, kind: of, label, help, since: sinceOf(name), default: defaults[name], control })), null, 2));
    return 0;
  }
  const { cyan, bold, dim } = paint(outStyle(io));
  kinds.forEach((each, at) => {
    if (kinds.length > 1) io.out(`${at ? '\n' : ''}${bold(each)}`);
    const indent = kinds.length > 1 ? '  ' : '';
    for (const { name, help, control } of properties.filter(property => property.kind === each)) {
      io.out(`${indent}${cyan(name)}`);
      io.out(`${indent}    ${help}`);
      io.out(`${indent}    ${dim(controlText(control))}`);
    }
  });
  return 0;
}

export function presetsStylesCommand(kind: string | undefined, options: { json?: boolean }, io: Io): number {
  const kinds = kindsNamed(kind);
  const { styles: own, problems } = ownStyles();
  useOwnStyles(own);
  for (const text of problems) warn(io, `left out: ${text}`);
  if (options.json) {
    io.out(JSON.stringify(Object.fromEntries(kinds.map(each => [each, stylesOf(each).map(({ name, summary, look }) => ({ name, summary, ...(isOwnStyle(each, name) ? { own: true } : {}), ...(hardWith(each, name).length ? { hardToReadWith: hardWith(each, name) } : {}), display: look }))])), null, 2));
    return 0;
  }
  const { cyan, bold } = paint(outStyle(io));
  kinds.forEach((each, at) => {
    if (kinds.length > 1) io.out(`${at ? '\n' : ''}${bold(each)}`);
    for (const line of columns(stylesOf(each).map(style => [style.name, style.summary]), cyan, kinds.length > 1 ? '  ' : '')) io.out(line);
  });
  return 0;
}
