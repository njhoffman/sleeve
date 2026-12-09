import { expect } from 'chai';
import type { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { desktopNotify } from '../../src/daemon/notice.ts';

// A spawn whose children end as each program is told to: exit with a code, or fail to start
function fakeSpawn(ends: Record<string, { code?: number | null; error?: boolean }>) {
  const started: string[] = [];
  const run = ((file: string) => {
    started.push(file);
    const child = Object.assign(new EventEmitter(), { unref: () => {} });
    const end = ends[file] ?? { code: 0 };
    setImmediate(() => {
      if (end.error) {
        child.emit('error', new Error(`spawn ${file} ENOENT`));
        child.emit('exit', -2, null);
      } else {
        child.emit('exit', end.code ?? null, null);
      }
    });
    return child;
  }) as unknown as typeof spawn;
  return { run, started };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 5));

describe('the start notification', () => {
  const notice = { summary: 'sleeved 0.92.1 started', body: 'on 127.0.0.1:6620' };

  it('goes through notifyd, and notify-send only when notifyd is not there or fails, once', async () => {
    const sent = fakeSpawn({});
    desktopNotify({}, sent.run)(notice);
    await settle();
    expect(sent.started).to.deep.equal(['notifyd']);

    const missing = fakeSpawn({ notifyd: { error: true } });
    desktopNotify({}, missing.run)(notice);
    await settle();
    expect(missing.started).to.deep.equal(['notifyd', 'notify-send']);

    // There, but its server is not running
    const failing = fakeSpawn({ notifyd: { code: 1 } });
    desktopNotify({}, failing.run)(notice);
    await settle();
    expect(failing.started).to.deep.equal(['notifyd', 'notify-send']);
  });
});
