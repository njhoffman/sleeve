import { expect } from 'chai';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const entry = path.resolve(import.meta.dirname, '../../src/cli/index.ts');
// Says each file loaded on stderr
const SPY = `data:text/javascript,${encodeURIComponent('import { registerHooks } from "node:module"; registerHooks({ load(url, context, next) { process.stderr.write("loaded " + url + "\\n"); return next(url, context); } });')}`;

describe('starting a command', function () {
  this.timeout(20_000);
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-startup-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  async function start(args: string[], node: string[] = []): Promise<{ code: number; stderr: string; ms: number }> {
    const began = performance.now();
    const env = { ...process.env, XDG_CACHE_HOME: path.join(dir, 'cache'), XDG_DATA_HOME: path.join(dir, 'data'), XDG_CONFIG_HOME: path.join(dir, 'config') };
    const { code, stderr } = await run(process.execPath, [...node, entry, ...args], { env })
      .then(({ stderr }) => ({ code: 0, stderr }), (error: { code: number; stderr: string }) => ({ code: error.code, stderr: error.stderr }));
    return { code, stderr, ms: performance.now() - began };
  }

  it('loads neither the lookup nor the database for the commands that only talk to sleeved, nor for --version', async () => {
    const socket = path.join(dir, 'none.sock');
    const commands: Array<[string[], number]> = [[['--version'], 0], [['ctl', 'version', '--socket', socket], 3], [['ctl', 'nudge', '100', '--socket', socket], 3]];
    for (const [args, wanted] of commands) {
      const { code, stderr } = await start(args, ['--import', SPY]);
      expect(code, `${args.join(' ')}: ${stderr}`).to.equal(wanted);
      const loaded = [...stderr.matchAll(/^loaded (.*)$/gm)].map(match => match[1]);
      expect(loaded.some(url => url.endsWith('/src/cli/program.ts')), 'the spy saw nothing').to.equal(true);
      expect(loaded.filter(url => /fetchLyrics|\/core\/(db|cache|prefs|tagger)\.ts|music-metadata|node:sqlite|\/cli\/(demo|tag|lyrics|docs)\.ts/.test(url)), args.join(' ')).to.deep.equal([]);
    }
  });

  it('starts sleeve ctl quickly once Node has compiled it: a warning above 300 ms, a failure above 2 s', async () => {
    const args = ['ctl', 'version', '--socket', path.join(dir, 'none.sock')];
    await start(args);
    const { ms } = await start(args);
    if (ms > 300) console.warn(`      sleeve ctl started in ${Math.round(ms)} ms`);
    expect(ms).to.be.below(2000);
  });
});
