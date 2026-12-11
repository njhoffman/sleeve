import { expect } from 'chai';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The watchdog in test/helpers/watchdog.ts, in a mocha of its own loading test/helpers/setup.ts as every run does
const mocha = createRequire(import.meta.url).resolve('mocha/bin/mocha.js');
const setup = fileURLToPath(new URL('../helpers/setup.ts', import.meta.url));

describe('the test watchdog', () => {
  let folder: string;
  beforeEach(async () => { folder = await mkdtemp(path.join(os.tmpdir(), 'sleeve-watchdog-')); });
  afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

  async function run(test: string, onOutput: (output: string, pid: number) => void = () => {}) {
    const file = path.join(folder, 'one.test.cjs');
    await writeFile(file, `describe('a suite', () => {\n${test}\n});\n`);
    const child = spawn(process.execPath, [mocha, '--no-config', '--require', setup, file], { env: { ...process.env, SLEEVE_TEST_BLOCKED_S: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; onOutput(output, child.pid!); });
    const ended = await new Promise<{ code: number | null; signal: string | null }>(resolve => child.on('close', (code, signal) => resolve({ code, signal })));
    return { ...ended, output };
  }

  it('kills a run whose test blocks, naming the test, though the run handles SIGTERM', async function () {
    this.timeout(30_000);
    const { signal, output } = await run(`
      it('never ends', () => { process.on('SIGTERM', () => {}); console.log('blocking'); for (;;); });
    `, (said, pid) => { if (said.includes('blocking')) process.kill(pid, 'SIGTERM'); });
    expect(signal).to.equal('SIGKILL');
    expect(output).to.include('Tests blocked for 1 s, killed. Running: a suite never ends');
  });

  it('leaves a slow test alone, and lets the run end by itself', async function () {
    this.timeout(30_000);
    const { code, output } = await run(`
      it('waits', function (done) { this.timeout(10_000); setTimeout(done, 2500); });
    `);
    expect(code).to.equal(0);
    expect(output).to.include('1 passing');
  });
});
