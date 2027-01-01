import { stylesheetDefaults } from '../presets/catalogue.ts';
import { styleNameError, type StyleVariables } from '../protocol/messages.ts';
import type { Io } from './output.ts';

// `sleeve styles`: every stylesheet variable a page takes (--style, display's style), with the stylesheet's default for
// it, so a client such as backdrop can restore one, or list them, without copying sleeve's stylesheet. The page's own
// options (lyricsArea and the like) and the variables it works out itself are left out, as a page refuses them.

export interface StylesOptions {
  json?: boolean;
}

export function styleDefaults(defaults: StyleVariables = stylesheetDefaults()): StyleVariables {
  return Object.fromEntries(Object.entries(defaults).filter(([name]) => styleNameError(name) === null));
}

export function stylesCommand(options: StylesOptions, io: Io): number {
  const defaults = styleDefaults();
  if (options.json) {
    io.out(JSON.stringify(defaults, null, 2));
    return 0;
  }
  const width = Math.max(...Object.keys(defaults).map(name => name.length));
  io.out(Object.entries(defaults).map(([name, value]) => `${name.padEnd(width)}  ${value}`).join('\n'));
  return 0;
}
