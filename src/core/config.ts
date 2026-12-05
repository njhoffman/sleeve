import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// sleeve's settings file, $XDG_CONFIG_HOME/sleeve/config.json, for what is set once rather than per run. Every field is
// optional; an unknown field is ignored, so an older sleeve reads a newer file.
//
//   {
//     "latency": { "mpd": 200, "spotify": 0 },
//     "musixmatch": { "dailyCalls": 20000, "dailyLyricsCalls": 2000 }
//   }
//
// latency: milliseconds each player's sound reaches the ears late (Bluetooth, MPD's httpd, a relay), by player name
// (mpd, or an MPRIS name such as spotify); lines and words are shown that much later on top of the track's offset.
// musixmatch: the plan's daily limits (Grow's by default): calls in all, and lyrics calls (lyrics, subtitles, richsync).

export interface SleeveConfig {
  latency?: Record<string, number>;
  musixmatch?: { dailyCalls?: number; dailyLyricsCalls?: number };
}

export function configFile(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'sleeve', 'config.json');
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

// The settings in text, the fields of the wrong type dropped, with what was wrong
export function parseConfig(text: string): { config: SleeveConfig; problems: string[] } {
  const problems: string[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { config: {}, problems: [`not JSON: ${(error as Error).message}`] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { config: {}, problems: ['not a JSON object'] };
  const given = raw as Record<string, unknown>;
  const config: SleeveConfig = {};
  if (given.latency !== undefined) {
    if (given.latency && typeof given.latency === 'object' && !Array.isArray(given.latency)) {
      const latency: Record<string, number> = {};
      for (const [player, ms] of Object.entries(given.latency)) {
        if (finite(ms)) latency[player] = Math.round(ms);
        else problems.push(`latency.${player} is not a number of milliseconds`);
      }
      config.latency = latency;
    } else problems.push('latency is not an object of players and milliseconds');
  }
  if (given.musixmatch !== undefined) {
    const musixmatch = given.musixmatch as Record<string, unknown> | null;
    if (musixmatch && typeof musixmatch === 'object' && !Array.isArray(musixmatch)) {
      config.musixmatch = {};
      for (const name of ['dailyCalls', 'dailyLyricsCalls'] as const) {
        const value = musixmatch[name];
        if (value === undefined) continue;
        if (finite(value) && value >= 0) config.musixmatch[name] = Math.floor(value);
        else problems.push(`musixmatch.${name} is not a count`);
      }
    } else problems.push('musixmatch is not an object');
  }
  return { config, problems };
}

// The settings file read now: {} with no problem when there is none, {} or the good fields with the problems otherwise
export function readConfig(file: string = configFile()): { config: SleeveConfig; problems: string[] } {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { config: {}, problems: [] };
    return { config: {}, problems: [`cannot read ${file}: ${(error as Error).message}`] };
  }
  const parsed = parseConfig(text);
  return { config: parsed.config, problems: parsed.problems.map(problem => `${file}: ${problem}`) };
}

// Sets one player's latency in the settings file, keeping everything else in it (a file that is not a JSON object is
// refused rather than replaced); 0 removes the entry
export function saveLatency(player: string, ms: number, file: string = configFile()): void {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object; not changing it`);
    raw = parsed as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error instanceof SyntaxError ? new Error(`${file} is not JSON; not changing it`) : error;
  }
  const latency = raw.latency && typeof raw.latency === 'object' && !Array.isArray(raw.latency) ? { ...raw.latency as Record<string, unknown> } : {};
  if (ms) latency[player] = ms;
  else delete latency[player];
  raw.latency = latency;
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(raw, null, 2)}\n`);
  renameSync(temporary, file);
}
