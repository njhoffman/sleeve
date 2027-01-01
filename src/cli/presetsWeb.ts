import { spawn } from 'node:child_process';
import { DemoStage } from '../demo/stage.ts';
import type { Styles } from '../presets/catalogue.ts';
import { PresetsWeb, type PresetsWebDeps } from '../presets/web.ts';
import { allPresets, deletePreset, ownPresets, savePreset } from '../presets/own.ts';
import { deleteStyle, saveStyle } from '../presets/ownStyles.ts';
import { PresetRatings } from '../presets/ratings.ts';
import pkg from '../../package.json' with { type: 'json' };
import { parsePort, signalled, systemSession, type OpenPlaying } from './demo.ts';
import { costsHere, type Costs } from './costsHere.ts';
import { done, warn, type Io } from './output.ts';
import { applyLook } from './presets.ts';

// `sleeve presets web`: the preset page (src/web/, its server's side in src/presets/web.ts) on a demo server of its own,
// until Ctrl-C. The gallery opens the same with Alt-e.

export interface PresetsWebOptions {
  open?: boolean;
  port?: string;
}

export interface OpenedPage {
  // An address that opens the page once, within a minute
  address: (at?: { name?: string; chosen?: Styles }) => string;
  close: () => Promise<void>;
}

export interface PageDeps {
  ratings: PresetsWebDeps['ratings'];
  costs?: Costs;
  apply?: typeof applyLook;
  onChange?: () => void;
  port?: number;
  // The session over the system's players
  openPlaying?: OpenPlaying;
}

export async function openPresetsPage({ ratings, costs = costsHere(), apply = applyLook, onChange, port = 0, openPlaying = systemSession }: PageDeps): Promise<OpenedPage> {
  let web: PresetsWeb | null = null;
  const stage = new DemoStage({
    port, openPlaying,
    pages: given => (web = new PresetsWeb({
      ...given, version: pkg.version, costs, ratings, onChange, apply: look => apply(look),
      presets: () => allPresets(), own: () => new Set(ownPresets().presets.map(preset => preset.name)), problems: () => ownPresets().problems, save: savePreset, remove: deletePreset, saveStyle, removeStyle: deleteStyle
    }))
  });
  await stage.open();
  return { address: at => new URL(web!.admit(at), stage.url).href, close: () => stage.close() };
}

// Hands an address to the user's browser; rejects when there is nothing to open it with
export function openInBrowser(address: string, run: typeof spawn = spawn): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = run('xdg-open', [address], { stdio: 'ignore', detached: true });
    child.once('error', error => reject(new Error(`xdg-open did not start: ${error.message}`)));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export async function presetsWebCommand(options: PresetsWebOptions, io: Io, deps: { stop?: Promise<void>; listening?: (page: OpenedPage) => void; openBrowser?: typeof openInBrowser; openPlaying?: OpenPlaying } = {}): Promise<number> {
  const port = parsePort(options.port);
  const ratings = new PresetRatings();
  try {
    const page = await openPresetsPage({ ratings, port, openPlaying: deps.openPlaying });
    try {
      for (const problem of ownPresets().problems) warn(io, `left out: ${problem}`);
      const address = page.address();
      io.out(address);
      deps.listening?.(page);
      if (options.open) await (deps.openBrowser ?? openInBrowser)(address).catch((error: unknown) => warn(io, error instanceof Error ? error.message : String(error)));
      done(io, 'The address opens the page once, within a minute; Ctrl-C ends it');
      await (deps.stop ?? signalled());
    } finally {
      await page.close();
    }
  } finally {
    ratings.close();
  }
  return 0;
}
