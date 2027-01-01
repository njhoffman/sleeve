import { DaemonClient, SleevedNotRunning } from '../daemon/client.ts';
import { defaultSocketPath } from '../daemon/paths.ts';
import { everywhere, lookOf, presetNamed, presetOptions, propertyDefaults, type Preset, type Styles } from '../presets/catalogue.ts';
import { partOf, STYLE_KINDS, type Look, type StyleKind } from '../presets/kinds.ts';
import { PROPERTIES, type Control } from '../presets/properties.ts';
import { hardWith } from '../presets/readable.ts';
import { sinceOf } from '../presets/since.ts';
import { allPresets, deletePreset, ownPresets, PRESET_NAME, savePreset } from '../presets/own.ts';
import { ownStyles } from '../presets/ownStyles.ts';
import { PresetRatings, stylesKey } from '../presets/ratings.ts';
import { presetMadeOf } from '../presets/gallery.ts';
import { DEFAULT_STYLES, isOwnStyle, styleNamed, stylesOf, useOwnStyles } from '../presets/styles.ts';
import type { DisplayCommand } from '../protocol/messages.ts';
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
    const command: Omit<DisplayCommand, 'id'> = { type: 'display', replace: true, ...(instance ? { instance } : {}), ...everywhere(look) };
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

export function presetsSaveCommand(from: string, name: string, options: PresetSaveOptions, io: Io): number {
  const chosen = chosenStyles(options);
  const made = presetMadeOf(named(from), chosen);
  if (!PRESET_NAME.test(name)) throw new UsageError(`Not a name for a preset: ${name} (small letters, digits and hyphens, at most 40)`);
  if (!options.force) {
    if (ownPresets().presets.some(preset => preset.name === name)) throw new UsageError(`You have a preset ${name} already: --force replaces it`);
    if (presetNamed(name)) throw new UsageError(`${name} is one of sleeve's presets: --force has yours take its place`);
  }
  const file = savePreset(name, { ...made, ...(options.description ? { description: options.description } : {}) });
  const ratings = new PresetRatings();
  try {
    ratings.saved(name, ratings.all().get(from)?.get(stylesKey(chosen)) ?? null);
  } finally {
    ratings.close();
  }
  done(io, `Saved ${name} in ${file}`);
  return 0;
}

export function presetsDeleteCommand(name: string, io: Io): number {
  if (!deletePreset(name)) throw new UsageError(presetNamed(name) ? `${name} is one of sleeve's presets, not yours (the gallery can hide it)` : `You have no preset ${name}`);
  // Its ratings go with it, but for a preset of sleeve's it stood in for
  if (!presetNamed(name)) {
    const ratings = new PresetRatings();
    try {
      ratings.forget(name);
    } finally {
      ratings.close();
    }
  }
  done(io, `Deleted ${name}${presetNamed(name) ? '; sleeve\'s own is back' : ''}`);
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
