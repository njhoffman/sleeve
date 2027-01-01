import { parseArgs } from 'node:util';
import { allPresets } from '../presets/own.ts';
import { presetLooks } from './looks.ts';
import { CLIP_MS, recordLooks, videosDir } from './videos.ts';

// `just preset-videos`: a clip of every preset, the user's own too (src/bench/videos.ts), or with --look of those with that
// in their name. --pages how many are recorded at once: more is faster, and less smooth.

const { values } = parseArgs({ options: {
  look: { type: 'string', multiple: true }, pages: { type: 'string', default: '2' }, out: { type: 'string', default: videosDir() }
} });

async function main(): Promise<number> {
  const pages = Number(values.pages);
  if (!Number.isInteger(pages) || pages < 1) {
    console.error(`--pages needs a whole number, 1 or more, not ${values.pages}`);
    return 2;
  }
  const looks = presetLooks(allPresets()).filter(({ name }) => !values.look || values.look.some(part => name.includes(part)));
  if (!looks.length) {
    console.error(`No preset with ${values.look!.join(' or ')} in its name`);
    return 2;
  }
  const started = Date.now();
  let done = 0;
  console.error(`${looks.length} presets, ${pages} at once, ${CLIP_MS / 1000} s each, into ${values.out}`);
  const recorded = await recordLooks(looks, { pages, out: values.out, onRecorded: ({ name, fps }) => console.log(`${++done}/${looks.length} ${name}: ${fps.toFixed(0)} frames a second drawn`) });
  if (!recorded) {
    console.error('No Chrome or Chromium, or no playwright-core (npm install)');
    return 2;
  }
  console.log(`${recorded.length} clips in ${values.out}, in ${Math.round((Date.now() - started) / 1000)} s`);
  return 0;
}

process.exit(await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  return 1;
}));
