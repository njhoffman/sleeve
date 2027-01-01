import { expect } from 'chai';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { endOnClosedPipe } from '../../src/cli/pipe.ts';

describe('a closed pipe', () => {
  it('ends a command quietly', async () => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../../src/cli/index.ts'), 'manpage'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    // The reader gone before anything is written
    child.stdout.destroy();
    expect(await new Promise(resolve => child.on('close', resolve))).to.equal(0);
    expect(errors).to.not.match(/EPIPE|at .*node:/);
  }).timeout(20_000);

  it('ends sleeved with 1, for systemd to start it again, and hides no other error', () => {
    const stream = new EventEmitter();
    const codes: number[] = [];
    endOnClosedPipe(['daemon'], [stream], code => codes.push(code));
    stream.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
    expect(codes).to.deep.equal([1]);
    expect(() => stream.emit('error', Object.assign(new Error('no space'), { code: 'ENOSPC' }))).to.throw('no space');
  });
});
