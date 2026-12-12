#!/usr/bin/env node
// sleeve's entry. Help asked for again comes from the help cache (helpCache.ts) before the program loads, as fzf-tab's
// previews need it fast; anything else loads the program (program.ts) and runs it.
import { cachedHelp, helpColor, helpWidth, storeHelp, type HelpContext } from './helpCache.ts';
import { streamStyle } from './style.ts';

const args = process.argv.slice(2);
const context: HelpContext = {
  env: process.env,
  width: helpWidth(process.env, process.stdout.columns),
  color: helpColor(process.env, streamStyle(process.stdout).depth > 1)
};
const cached = cachedHelp(args, context);
if (cached !== null) {
  process.stdout.write(cached);
} else {
  const { main } = await import('./program.ts');
  process.exitCode = await main(args, undefined, { help: context, onHelp: text => storeHelp(args, text, context) });
}
