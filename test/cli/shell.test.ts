import { expect } from 'chai';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { shellCommand } from '../../src/cli/shell.ts';

describe('sleeve shell', () => {
  let root: string, out: string[], err: string[];
  const io = { out: (text: string) => out.push(text), err: (text: string) => err.push(text) };

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'sleeve-shell-'));
    out = [];
    err = [];
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it('prints its own options for --help, without starting Electron', async () => {
    const fake = fakeSpawn({ code: 0 });
    expect(await shellCommand(['--help'], io, { root, spawn: fake.spawn, sandboxBlocked: () => false })).to.equal(0);
    expect(fake.started).to.deep.equal([]);
    const help = out.join('\n');
    expect(help).to.match(/^Usage: sleeve shell/);
    for (const option of ['--mode <mode>', '--managed', '--lyrics-word-effects <effects>', '--style <name=value>']) expect(help).to.include(option);
    // The choices a description does not name, after it
    expect(help).to.match(/--now <preset> +what shows besides the lyrics: lyrics, minimal, full, card, strip/);
    expect(help.split('\n').every(line => line.length <= 100), help).to.equal(true);
    out = [];
    expect(await shellCommand(['-h'], io, { root, spawn: fake.spawn })).to.equal(0);
    expect(out.join('\n')).to.equal(help);
  });

  const install = async () => {
    await mkdir(path.join(root, 'node_modules/.bin'), { recursive: true });
    await writeFile(path.join(root, 'node_modules/.bin/electron'), '');
  };

  // A child that ends as the test says, and what it was started with and sent
  function fakeSpawn(end: { code?: number | null; signal?: string | null; error?: Error }) {
    const started: Array<{ file: string; args: string[] }> = [];
    const signals: string[] = [];
    const envs: NodeJS.ProcessEnv[] = [];
    const spawn = (file: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
      started.push({ file, args });
      envs.push(options.env);
      const child = Object.assign(new EventEmitter(), { kill: (signal: string) => { signals.push(signal); return true; } });
      setImmediate(() => {
        if (end.error) child.emit('error', end.error);
        else child.emit('exit', end.code ?? null, end.signal ?? null);
      });
      return child as unknown as ChildProcess;
    };
    return { spawn, started, signals, envs };
  }

  it('says how to install the shell when it is not there', async () => {
    expect(await shellCommand([], io, { root })).to.equal(2);
    expect(err[0]).to.include('just shell-install');
  });

  it('passes its arguments to Electron and exits with its status', async () => {
    await install();
    const fake = fakeSpawn({ code: 3 });
    expect(await shellCommand(['--managed', '--geometry', '800x600+0+0'], io, { root, spawn: fake.spawn, sandboxBlocked: () => false })).to.equal(3);
    expect(fake.started).to.deep.equal([{ file: path.join(root, 'node_modules/.bin/electron'), args: [root, '--managed', '--geometry', '800x600+0+0'] }]);
    // Its own pid, for the shell to go when it is killed outright
    expect(fake.envs[0].SLEEVE_SHELL_WRAPPER).to.equal(String(process.pid));
  });

  it('counts being stopped by a signal as a clean stop', async () => {
    await install();
    expect(await shellCommand([], io, { root, spawn: fakeSpawn({ signal: 'SIGTERM' }).spawn, sandboxBlocked: () => false })).to.equal(0);
  });

  it('refuses when the sandbox would abort, unless told to go without it', async () => {
    await install();
    const fake = fakeSpawn({ code: 0 });
    expect(await shellCommand([], io, { root, spawn: fake.spawn, sandboxBlocked: () => true })).to.equal(2);
    expect(err[0]).to.include('just shell-sandbox');
    expect(fake.started).to.deep.equal([]);
    expect(await shellCommand(['--no-sandbox'], io, { root, spawn: fake.spawn, sandboxBlocked: () => true })).to.equal(0);
  });

  it('reports a shell that cannot start', async () => {
    await install();
    expect(await shellCommand([], io, { root, spawn: fakeSpawn({ error: new Error('nope') }).spawn, sandboxBlocked: () => false })).to.equal(1);
    expect(err[0]).to.include('nope');
  });
});
