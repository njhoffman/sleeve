import { expect } from 'chai';
import { createServer } from 'node:net';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pageAddress } from '../../src/daemon/server.ts';
import { readOrCreateToken, readToken, tokenMatches } from '../../src/daemon/token.ts';
import { hashWithoutToken, pageToken, socketAddress } from '../../src/renderer/view.ts';
import { askToken } from '../../src/shell/pageToken.ts';
import { withToken } from '../../src/shell/layout.ts';

describe('the WebSocket token', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-token-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('is made once, readable by the user alone, and kept until its file goes', async () => {
    const token = readOrCreateToken(path.join(dir, 'run'));
    const file = path.join(dir, 'run', 'token');
    expect((await stat(file)).mode & 0o777).to.equal(0o600);
    expect((await stat(path.join(dir, 'run'))).mode & 0o777).to.equal(0o700);
    expect(readOrCreateToken(path.join(dir, 'run'))).to.equal(token);
    // A file opened up to others is closed again
    await chmod(file, 0o644);
    expect(readOrCreateToken(path.join(dir, 'run'))).to.equal(token);
    expect((await stat(file)).mode & 0o777).to.equal(0o600);
    // One that holds no token is replaced
    await writeFile(file, 'short\n');
    const made = readOrCreateToken(path.join(dir, 'run'));
    expect(made).not.to.equal(token);
    expect((await readFile(file, 'utf8')).trim()).to.equal(made);
    expect(readToken(path.join(dir, 'missing'))).to.equal(null);
  });

  it('matches only itself', () => {
    expect(tokenMatches('abc', 'abc')).to.equal(true);
    expect(tokenMatches('abd', 'abc')).to.equal(false);
    expect(tokenMatches('abcd', 'abc')).to.equal(false);
    expect(tokenMatches(null, 'abc')).to.equal(false);
    expect(tokenMatches(undefined, 'abc')).to.equal(false);
  });

  it('goes in the page\'s fragment, which the page takes into its WebSocket\'s address and out of its own', () => {
    expect(pageAddress('127.0.0.1', 6620, 'T')).to.equal('http://127.0.0.1:6620/#token=T');
    expect(pageAddress('0.0.0.0', 6620, 'T')).to.equal('http://127.0.0.1:6620/#token=T');
    expect(pageAddress('::', 6620, 'T')).to.equal('http://[::1]:6620/#token=T');
    expect(pageAddress('::1', 6620, 'T')).to.equal('http://[::1]:6620/#token=T');
    expect(pageAddress('192.168.1.5', 6620, 'T')).to.equal('http://192.168.1.5:6620/#token=T');
    expect(withToken('http://127.0.0.1:6620/?mode=overlay', 'T')).to.equal('http://127.0.0.1:6620/?mode=overlay#token=T');
    expect(withToken('http://127.0.0.1:6620/', null)).to.equal('http://127.0.0.1:6620/');
    expect(pageToken('#token=T', 'old')).to.equal('T');
    expect(pageToken('', 'old')).to.equal('old');
    expect(pageToken('#other=1', null)).to.equal(null);
    expect(hashWithoutToken('#token=T')).to.equal('');
    expect(hashWithoutToken('#token=T&other=1')).to.equal('#other=1');
    expect(socketAddress({ protocol: 'http:', host: '127.0.0.1:6620' }, 'a+b')).to.equal('ws://127.0.0.1:6620/ws?token=a%2Bb');
    expect(socketAddress({ protocol: 'https:', host: 'x:1' }, null)).to.equal('wss://x:1/ws');
  });

  describe('as the shell asks for it', () => {
    async function serving(hello: string): Promise<{ socket: string; close: () => Promise<void> }> {
      const socket = path.join(dir, 'sleeved.sock');
      const server = createServer(connection => connection.end(hello));
      await new Promise<void>(resolve => server.listen(socket, resolve));
      return { socket, close: () => new Promise(resolve => server.close(() => resolve())) };
    }

    it('takes it from hello over the socket, or none when sleeved wants none', async () => {
      let served = await serving(`${JSON.stringify({ type: 'hello', protocol: 1, version: '0.105.0', token: 'abcdefghijklmnopqrstuvwx' })}\n{"type":"playback"}\n`);
      expect(await askToken(served.socket)).to.deep.equal({ known: true, token: 'abcdefghijklmnopqrstuvwx' });
      await served.close();
      served = await serving(`${JSON.stringify({ type: 'hello', protocol: 1, version: '0.104.0' })}\n`);
      expect(await askToken(served.socket)).to.deep.equal({ known: true, token: null });
      await served.close();
    });

    it('reads the file beside the socket when nothing answers there, and knows nothing without it', async () => {
      const socket = path.join(dir, 'sleeved.sock');
      expect(await askToken(socket)).to.deep.equal({ known: false, token: null });
      const token = readOrCreateToken(dir);
      expect(await askToken(socket)).to.deep.equal({ known: true, token });
      const served = await serving('not json\n');
      expect(await askToken(served.socket)).to.deep.equal({ known: true, token });
      await served.close();
    });

    it('gives up on a socket that says nothing', async () => {
      const socket = path.join(dir, 'sleeved.sock');
      const server = createServer(() => {});
      await new Promise<void>(resolve => server.listen(socket, resolve));
      try {
        expect(await askToken(socket, { timeoutMs: 50 })).to.deep.equal({ known: false, token: null });
      } finally {
        server.close();
      }
    });
  });
});
