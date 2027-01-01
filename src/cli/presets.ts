import { DaemonClient, SleevedNotRunning } from '../daemon/client.ts';
import { defaultSocketPath } from '../daemon/paths.ts';
import { everywhere, lookOf, presetNamed, presetOptions, PRESETS, type Preset, type Styles } from '../presets/catalogue.ts';
import { partOf, STYLE_KINDS, type StyleKind } from '../presets/kinds.ts';
import { DEFAULT_STYLES, STYLES, styleNamed } from '../presets/styles.ts';
import type { DisplayCommand } from '../protocol/messages.ts';
import { presetSummary } from './helpValues.ts';
import { done, outStyle, problem, type Io } from './output.ts';
import { paint } from './style.ts';
import { UsageError } from './usage.ts';

// `sleeve presets`: the looks the page can take (src/presets/), listed, shown with what makes them, and applied to the
// pages open now through sleeved. show and apply take a style for any kind in place of the preset's own.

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

function named(name: string): Preset {
  const preset = presetNamed(name);
  if (!preset) throw new UsageError(`No preset ${name} (sleeve presets list --all)`);
  return preset;
}

export function chosenStyles(options: PresetStyleOptions): Styles {
  const chosen: Styles = {};
  for (const kind of STYLE_KINDS) {
    const name = options[kind];
    if (name === undefined) continue;
    if (!styleNamed(kind, name)) throw new UsageError(`No ${kind} style ${name} (${STYLES[kind].map(style => style.name).join(', ')})`);
    chosen[kind] = name;
  }
  return chosen;
}

// What a look has of a kind, in words: its style, its own settings over one, or its own alone
function kindText(preset: Preset, chosen: Styles, kind: StyleKind): string {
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
  const list = PRESETS.filter(preset => options.all || preset.of === null);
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

export async function presetsApplyCommand(name: string, options: PresetApplyOptions, io: Io): Promise<number> {
  const preset = named(name);
  const look = lookOf(preset, chosenStyles(options));
  const socketPath = options.socket ?? defaultSocketPath();
  const client = await DaemonClient.connect(socketPath);
  if (!client) throw new SleevedNotRunning(socketPath);
  try {
    // In place of the page's start options, so the look is the same whatever they were
    const command: Omit<DisplayCommand, 'id'> = { type: 'display', replace: true, ...(options.instance ? { instance: options.instance } : {}), ...everywhere(look) };
    const reply = await client.send(command, 30_000);
    if (!reply.ok) {
      problem(io, reply.error ?? 'Failed');
      return 1;
    }
    done(io, `${preset.name} on ${options.instance ?? 'every page'}; sleeve ctl display${options.instance ? ` --instance ${options.instance}` : ''} --reset goes back`);
    return 0;
  } finally {
    client.close();
  }
}

export function presetsStylesCommand(kind: string | undefined, options: { json?: boolean }, io: Io): number {
  if (kind !== undefined && !(STYLE_KINDS as readonly string[]).includes(kind)) throw new UsageError(`No kind of style ${kind} (${STYLE_KINDS.join(', ')})`);
  const kinds = kind === undefined ? STYLE_KINDS : [kind as StyleKind];
  if (options.json) {
    io.out(JSON.stringify(Object.fromEntries(kinds.map(each => [each, STYLES[each].map(({ name, summary, look }) => ({ name, summary, display: look }))])), null, 2));
    return 0;
  }
  const { cyan, bold } = paint(outStyle(io));
  kinds.forEach((each, at) => {
    if (kinds.length > 1) io.out(`${at ? '\n' : ''}${bold(each)}`);
    for (const line of columns(STYLES[each].map(style => [style.name, style.summary]), cyan, kinds.length > 1 ? '  ' : '')) io.out(line);
  });
  return 0;
}
