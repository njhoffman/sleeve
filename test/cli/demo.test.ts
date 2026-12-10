import { expect } from 'chai';
import { request } from 'node:http';
import { PassThrough } from 'node:stream';
import { demoCommand, describeStep, listPresets, parseInterval, terminalKey, type KeyInput } from '../../src/cli/demo.ts';
import { UsageError } from '../../src/cli/usage.ts';
import { SleeveDaemon } from '../../src/daemon/server.ts';
import { DEMO_PRESETS } from '../../src/demo/presets.ts';
import type { DemoTour } from '../../src/demo/tour.ts';
import { NowPlaying } from '../../src/now/session.ts';
import { SessionMirror } from '../../src/protocol/mirror.ts';
import { parseCommand, type DemoMessage, type ServerMessage } from '../../src/protocol/messages.ts';
import { demoCount, demoKey } from '../../src/renderer/view.ts';
import { until } from '../helpers/fakeMpd.ts';
import { wsClient } from '../helpers/ws.ts';

function get(url: string): Promise<{ status: number; type: string | undefined; body: Buffer }> {
  return new Promise((resolve, reject) => {
    request(url, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode!, type: response.headers['content-type'], body: Buffer.concat(chunks) }));
    }).on('error', reject).end();
  });
}

describe('sleeve demo', () => {
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (text: string) => out.push(text), err: (text: string) => err.push(text) };
  beforeEach(() => {
    out.length = 0;
    err.length = 0;
  });

  it('lists its presets, numbered, with the options that make each', async () => {
    expect(await demoCommand({ list: true }, io)).to.equal(0);
    const text = out.join('\n');
    expect(text).to.match(/^1\. defaults: /);
    expect(text).to.include('     (the defaults)');
    expect(text).to.include('. pop: ');
    expect(text).to.include('     --lyrics-words pop');
    expect(text).to.equal(listPresets());
  });

  it('refuses an interval under a second, an unknown preset and a bad port', async () => {
    for (const options of [{ interval: '0.5' }, { interval: 'soon' }, { start: 'nope' }, { start: '0' }, { port: '70000' }]) {
      const error = await demoCommand({ browser: true, ...options }, io).catch(caught => caught);
      expect(error, JSON.stringify(options)).to.be.instanceOf(UsageError);
    }
    expect(parseInterval(undefined)).to.equal(8000);
    expect(parseInterval('2.5')).to.equal(2500);
  });

  it('serves the page, its cover and the tour, the look as display changes, and leaves the user\'s stylesheet out', async () => {
    let stop!: () => void;
    const stopped = new Promise<void>(resolve => { stop = resolve; });
    let url = '';
    let tour: DemoTour | null = null;
    const running = demoCommand({ browser: true, interval: '30', start: 'pop' }, io, { stop: stopped, listening: (at, made) => { url = at; tour = made; } });
    await until(() => !!url);
    try {
      expect(out).to.include(url);
      expect(err.join('\n')).to.include('Left and Right step through the presets');
      const client = await wsClient(`${url.replace('http', 'ws')}ws`);
      const greeting: ServerMessage[] = [];
      await client.next(message => {
        greeting.push(message);
        return message.type === 'players';
      });
      const types = greeting.map(message => message.type);
      expect(types.indexOf('display')).to.be.lessThan(types.indexOf('demo'));
      const demo = greeting.find(message => message.type === 'demo') as DemoMessage;
      expect(demo).to.include({ name: 'pop', intervalMs: 30_000, paused: false, count: DEMO_PRESETS.length });
      expect(demo.options).to.deep.equal(['--lyrics-words pop']);
      const display = greeting.find(message => message.type === 'display') as Extract<ServerMessage, { type: 'display' }>;
      expect(display.displays).to.deep.equal({ '*': { words: 'pop' } });
      const lyrics = greeting.find(message => message.type === 'lyrics') as Extract<ServerMessage, { type: 'lyrics' }>;
      expect(lyrics.result?.best?.provider).to.equal('demo');

      client.send({ type: 'demo', step: -1, id: 1 });
      // Its broadcasts come before its reply
      const shown = await client.next(message => message.type === 'display') as Extract<ServerMessage, { type: 'display' }>;
      expect(shown.displays).to.deep.equal({ '*': { words: 'word' } });
      const next = await client.next(message => message.type === 'demo') as DemoMessage;
      expect(next.name).to.equal('word');
      const reply = await client.next(message => message.type === 'reply') as Extract<ServerMessage, { type: 'reply' }>;
      expect(reply.ok).to.equal(true);
      expect(reply.data).to.include({ name: 'word', index: 1 });
      client.send({ type: 'demo', paused: true, id: 2 });
      expect(((await client.next(message => message.type === 'reply')) as Extract<ServerMessage, { type: 'reply' }>).data).to.include({ paused: true });
      expect(tour!.current().paused).to.equal(true);
      expect(out.some(line => line.startsWith(`2/${DEMO_PRESETS.length} word (paused): `))).to.equal(true);
      client.close();

      const cover = await get(`${url}art/current?key=sleeve-demo`);
      expect(cover.status).to.equal(200);
      expect(cover.type).to.equal('image/png');
      const css = await get(`${url}user.css`);
      expect(css.status).to.equal(200);
      expect(css.body.length).to.equal(0);
      expect((await get(url)).body.toString()).to.include('id="demo"');
    } finally {
      stop();
    }
    expect(await running).to.equal(0);
  });

  it('opens the shell\'s window on its page and stops when the window closes; the terminal\'s keys step', async () => {
    const input = new PassThrough() as PassThrough & KeyInput;
    const raw: boolean[] = [];
    input.isTTY = true;
    input.setRawMode = (on: boolean) => raw.push(on);
    let close!: (code: number) => void;
    let shellArgs: string[] = [];
    let tour: DemoTour | null = null;
    const running = demoCommand({}, io, {
      input,
      listening: (_url, made) => { tour = made; },
      openShell: args => {
        shellArgs = args;
        return new Promise(resolve => { close = resolve; });
      }
    });
    await until(() => !!close);
    expect(shellArgs.slice(0, 2)).to.deep.equal(['--window', '--url']);
    expect(shellArgs[2]).to.match(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(raw).to.deep.equal([true]);
    input.write('\x1b[C');
    await until(() => tour!.current().index === 1);
    input.write(' ');
    await until(() => tour!.current().paused);
    input.write('\x1b[D');
    await until(() => tour!.current().index === 0);
    close(0);
    expect(await running).to.equal(0);
    expect(raw).to.deep.equal([true, false]);
  });

  it('reads the terminal\'s keys', () => {
    expect(terminalKey('\x1b[C')).to.deep.equal({ step: 1 });
    expect(terminalKey('n')).to.deep.equal({ step: 1 });
    expect(terminalKey('\x1b[D')).to.deep.equal({ step: -1 });
    expect(terminalKey(' ')).to.deep.equal({ pause: true });
    for (const key of ['q', '\x1b', '\x03']) expect(terminalKey(key)).to.deep.equal({ quit: true });
    expect(terminalKey('z')).to.equal(null);
  });

  it('describes a step for the terminal', () => {
    const state = { index: 0, count: 3, name: 'a', description: 'A look', options: [], intervalMs: 1000, paused: false };
    expect(describeStep(state)).to.equal('1/3 a: A look\n     (the defaults)');
    expect(describeStep({ ...state, options: ['--now card', '--lyrics-align center'], paused: true })).to.equal('1/3 a (paused): A look\n     --now card --lyrics-align center');
  });
});

describe('the demo protocol', () => {
  it('takes a demo command with a whole step and paused as a boolean', () => {
    expect(parseCommand('{"type":"demo","step":-3,"paused":false}')).to.have.property('command');
    expect(parseCommand('{"type":"demo"}')).to.have.property('command');
    for (const text of ['{"type":"demo","step":1.5}', '{"type":"demo","step":5000}', '{"type":"demo","paused":"yes"}']) {
      expect(parseCommand(text), text).to.have.property('error');
    }
  });

  it('is refused by a daemon that runs no tour', async () => {
    const session = new NowPlaying({ active: () => null, onChange: () => () => {} });
    const daemon = new SleeveDaemon(session, { host: '127.0.0.1', port: 0, socketPath: null, renderer: null });
    await daemon.listen();
    try {
      const client = await wsClient(`ws://127.0.0.1:${daemon.port}/ws`);
      const greeting: ServerMessage[] = [];
      await client.next(message => {
        greeting.push(message);
        return message.type === 'players';
      });
      expect(greeting.some(message => message.type === 'demo')).to.equal(false);
      client.send({ type: 'demo', step: 1, id: 7 });
      const reply = await client.next(message => message.type === 'reply') as Extract<ServerMessage, { type: 'reply' }>;
      expect(reply).to.include({ ok: false, id: 7 });
      expect(reply.error).to.include('sleeve demo');
      client.close();
    } finally {
      await daemon.close();
    }
  });

  it('is kept by the mirror until a daemon greets it again', () => {
    const mirror = new SessionMirror();
    const demo: DemoMessage = { type: 'demo', index: 2, count: 5, name: 'x', description: 'X', options: [], intervalMs: 1000, paused: false };
    mirror.apply(demo);
    expect(mirror.demo).to.equal(demo);
    mirror.apply({ type: 'hello', protocol: 1, version: '1', now: Date.now() });
    expect(mirror.demo).to.equal(null);
  });

  it('gives the page\'s keys their part in the tour', () => {
    expect(demoKey('ArrowRight', false)).to.deep.equal({ step: 1 });
    expect(demoKey('ArrowLeft', false)).to.deep.equal({ step: -1 });
    expect(demoKey(' ', false)).to.deep.equal({ paused: true });
    expect(demoKey(' ', true)).to.deep.equal({ paused: false });
    expect(demoKey('i', false)).to.deep.equal({ card: true });
    expect(demoKey('p', false)).to.equal(null);
    expect(demoCount(0, 23, false)).to.equal('sleeve demo · 1 of 23');
    expect(demoCount(4, 23, true)).to.equal('sleeve demo · 5 of 23 · paused');
  });
});
