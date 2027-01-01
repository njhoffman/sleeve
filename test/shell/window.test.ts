import { expect } from 'chai';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

// The real window under Xvfb, as in exactSize.test.ts: where it is put, and where it goes as things change
const shell = path.resolve(import.meta.dirname, '../../shell');
const electron = path.join(shell, 'node_modules/.bin/electron');
const run = promisify(execFile);
const installed = async (tool: string) => run('which', [tool]).then(() => true, () => false);

const START = (args: string, name: string) => `
  "$ELECTRON" "$SHELL_ROOT" --no-sandbox --disable-gpu ${args} --url http://127.0.0.1:9/ >/dev/null 2>&1 &
  shell=$!
  trap 'kill $shell 2>/dev/null; wait $shell' EXIT
  place() { xwininfo -name "${name}" | awk '/Absolute upper-left X:/ { x = $4 } /Absolute upper-left Y:/ { y = $4 } /Width:/ { w = $2 } /Height:/ { h = $2 } END { print w "x" h "+" x "+" y }'; }
  for attempt in $(seq 300); do
    xwininfo -name "${name}" 2>/dev/null | grep -q IsViewable && break
    sleep 0.1
  done
  sleep 1
`;

describe('the shell\'s window', function () {
  // A few seconds each, over 20 on a busy machine
  this.timeout(70_000);
  let home: string;

  before(async function () {
    const tools = await Promise.all(['xvfb-run', 'xwininfo', 'xdotool'].map(installed));
    if (!existsSync(electron) || tools.includes(false)) this.skip();
  });
  beforeEach(async () => { home = await mkdtemp(path.join(os.tmpdir(), 'sleeve-shell-test-')); });
  afterEach(async () => { await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

  // Everything of its own, the runtime directory (backdrop's state) included
  async function onScreen(script: string): Promise<string[]> {
    const { stdout } = await run('xvfb-run', ['-a', '-s', '-screen 0 1280x720x24', 'sh', '-c', script], {
      env: {
        ...process.env, ELECTRON: electron, SHELL_ROOT: shell, HOME_DIR: home, XDG_RUNTIME_DIR: path.join(home, 'run'),
        XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache'), XDG_STATE_HOME: path.join(home, 'state')
      },
      timeout: 60_000
    });
    return stdout.trim().split('\n');
  }

  it('remembers where it was moved and how it was sized', async () => {
    await mkdir(path.join(home, 'run'));
    await onScreen(`${START('--window', 'sleeve')}
      id=$(xdotool search --name '^sleeve$' | tail -1)
      xdotool windowmove $id 200 100 windowsize $id 640 360
      sleep 1.5`);
    expect(JSON.parse(await readFile(path.join(home, 'state/sleeve/window.json'), 'utf8'))).to.deep.equal({ x: 200, y: 100, width: 640, height: 360 });
  });

  it('keeps its title and a place of its own with --title', async () => {
    await mkdir(path.join(home, 'run'));
    await onScreen(`${START('--window --title "sleeve demo"', 'sleeve demo')}
      id=$(xdotool search --name '^sleeve demo$' | tail -1)
      xdotool windowmove $id 200 100 windowsize $id 640 360
      sleep 1.5`);
    expect(JSON.parse(await readFile(path.join(home, 'state/sleeve/window-sleeve-demo.json'), 'utf8'))).to.deep.equal({ x: 200, y: 100, width: 640, height: 360 });
    expect(existsSync(path.join(home, 'state/sleeve/window.json'))).to.equal(false);
  });

  it('follows backdrop\'s visualizer and monitors with the overlay', async () => {
    const state = (height: number, top: number) => JSON.stringify({
      pid: process.pid, version: '3.33.0', monitors: [{ name: 'A', x: 0, y: 0, width: 1280, height, primary: true, visualizer: { geometry: `1280x${height - top}+0+${top}` } }]
    });
    await mkdir(path.join(home, 'run/backdrop'), { recursive: true });
    await writeFile(path.join(home, 'run/backdrop/state.json'), state(720, 600));
    await writeFile(path.join(home, 'taller.json'), state(720, 400));
    await writeFile(path.join(home, 'smaller.json'), state(600, 500));
    const places = await onScreen(`${START('--stack backdrop', 'sleeve overlay')}
      place
      cp "$HOME_DIR/taller.json" "$XDG_RUNTIME_DIR/backdrop/state.json"; sleep 1; place
      cp "$HOME_DIR/smaller.json" "$XDG_RUNTIME_DIR/backdrop/state.json"; sleep 1; place`);
    expect(places).to.deep.equal(['1280x480+0+108', '1280x280+0+108', '1280x398+0+90']);
  });
});
