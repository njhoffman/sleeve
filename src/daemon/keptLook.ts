import { readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeWhole } from '../presets/ownStyles.ts';
import { parseCommand, type DisplayChange } from '../protocol/messages.ts';

// The look applied to every page (sleeve presets apply, the gallery, the preset page), kept in the state directory so
// sleeved has it again after a restart, until a reset

export const keptLookFile = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'sleeve', 'look.json');

// null without one, or when this sleeve would refuse it
export function readKeptLook(file = keptLookFile()): DisplayChange | null {
  try {
    const parsed = parseCommand(JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')) as object, type: 'display', replace: true }));
    if (!('command' in parsed) || parsed.command.type !== 'display') return null;
    const { type: _type, id: _id, instance: _instance, reset: _reset, keep: _keep, ...look } = parsed.command;
    return look;
  } catch {
    return null;
  }
}

export function saveKeptLook(look: DisplayChange | null, file = keptLookFile()): void {
  if (look) writeWhole(file, `${JSON.stringify(look, null, 2)}\n`);
  else rmSync(file, { force: true });
}
