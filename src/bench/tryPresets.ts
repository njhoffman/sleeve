import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { allPresets } from '../presets/own.ts';
import { picturesDir, savePicture } from '../presets/pictures.ts';
import { STYLE_KINDS, type StyleKind } from '../presets/kinds.ts';
import { colorPairs, everyCombination, MIXED_READABLE, presetLooks, READABLE, styleLooks, tryLooks } from './looks.ts';

// `just test-presets`: every preset and every style in headless Chrome, with a picture and the measured contrast of each,
// or with --all every preset with every style, or with --pairs every color style on every background. With
// --least N the contrast a look has to have, in place of 3, or 2 for looks put together. With
// --presets only the presets, the user's own too, and only the small picture each has on the preset page. Exits 1 when a look has a problem.

const { values } = parseArgs({ options: {
  presets: { type: 'boolean', default: false }, all: { type: 'boolean', default: false }, pairs: { type: 'boolean', default: false }, kind: { type: 'string', multiple: true }, look: { type: 'string', multiple: true }, pages: { type: 'string', default: '3' }, least: { type: 'string' },
  out: { type: 'string', default: picturesDir() }, 'no-pictures': { type: 'boolean', default: false }
} });

async function main(): Promise<number> {
  const unknown = (values.kind ?? []).filter(kind => !(STYLE_KINDS as readonly string[]).includes(kind));
  if (unknown.length) {
    console.error(`No kind of style ${unknown.join(', ')} (${STYLE_KINDS.join(', ')})`);
    return 2;
  }
  const kinds = values.kind as StyleKind[] | undefined;
  const looks = (values.presets ? presetLooks(allPresets()) : values.pairs ? colorPairs() : values.all ? everyCombination(kinds) : [...(kinds ? [] : presetLooks()), ...styleLooks(kinds)]).filter(({ name }) => !values.look || values.look.some(part => name.includes(part)));
  const pictures = !values['no-pictures'] && !values.presets;
  const mixed = values.all || values.pairs;
  if (pictures) mkdirSync(values.out, { recursive: true });
  const started = Date.now();
  let done = 0;
  console.error(`${looks.length} looks, ${values.pages} at once${pictures ? `, pictures${mixed ? ' of those with problems' : ''} in ${values.out}` : ''}`);
  const tried = await tryLooks(looks, { pages: Number(values.pages), pictures, small: values.presets, byColor: values.pairs, readable: values.least ? Number(values.least) : mixed ? MIXED_READABLE : READABLE, onTried: ({ name, picture, small, problems }) => {
    if (small) savePicture(name, looks.find(each => each.name === name)!.look, small);
    // Some 3400 pictures with --all: only those with a problem are kept
    if (picture && (!mixed || problems.length)) writeFileSync(path.join(values.out, `${name.replace(/ /g, '--')}.png`), picture);
    if (problems.length) console.log(`FAIL ${name}: ${problems.join('; ')}`);
    if (++done % 50 === 0) console.error(`${done}/${looks.length}, ${Math.round((Date.now() - started) / 1000)} s`);
  } });
  if (!tried) {
    console.error('No Chrome or Chromium, or no playwright-core (npm install)');
    return 2;
  }
  const failed = tried.filter(({ problems }) => problems.length).length;
  console.log(`${tried.length - failed} of ${tried.length} looks fine, ${failed} with problems, in ${Math.round((Date.now() - started) / 1000)} s`);
  return failed ? 1 : 0;
}

process.exit(await main());
