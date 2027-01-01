import { expect } from 'chai';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { connect, createServer, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { TrackPrefs } from '../../src/core/prefs.ts';
import type { LyricsResult, ScoredCandidate, TrackQuery } from '../../src/core/types.ts';
import { DaemonClient, SleevedNotAnswering } from '../../src/daemon/client.ts';
import { hostAllowed, originAllowed, SleeveDaemon, untrustedDirectory } from '../../src/daemon/server.ts';
import { requestUrl, type StaticFiles } from '../../src/daemon/static.ts';
import { NowPlaying } from '../../src/now/session.ts';
import { monotonic } from '../../src/players/clock.ts';
import { PlayerHub } from '../../src/players/hub.ts';
import type { Playback, PlayingTrack } from '../../src/players/types.ts';
import type { LineMessage, LyricsMessage, ServerMessage } from '../../src/protocol/messages.ts';
import { SessionMirror } from '../../src/protocol/mirror.ts';
import { until } from '../helpers/fakeMpd.ts';
import { fakePlayer, type FakePlayer } from '../helpers/players.ts';
import { rawClient, wsClient } from '../helpers/ws.ts';

const lines = (...times: number[]) => times.map((time, index) => ({ time, text: `line ${index}` }));
const candidate = (provider: string, id: string, times: number[], score = 1): ScoredCandidate => ({
  provider, id, track: { artist: 'A', title: 'T' }, score, detail: { title: 1, artist: 1, album: null, duration: null },
  lyrics: { synced: true, instrumental: false, lines: lines(...times) }
});
const track: PlayingTrack = { key: 'k1', artist: 'A', title: 'T', durationMs: 200_000 };

describe('originAllowed', () => {
  it('lets in local pages, file:// and clients that send no Origin, and no one else unless allowed', () => {
    for (const origin of [undefined, 'http://localhost:3000', 'http://127.0.0.1', 'https://[::1]:8443', 'file://']) {
      expect(originAllowed(origin), String(origin)).to.equal(true);
    }
    for (const origin of ['https://evil.example', 'http://localhost.evil.example', 'null', 'chrome-extension://abc', 'garbage']) {
      expect(originAllowed(origin), origin).to.equal(false);
    }
    expect(originAllowed('https://mine.example', ['https://mine.example'])).to.equal(true);
    expect(originAllowed('null', ['*'])).to.equal(true);
  });

  it('lets in a page from the host and port the request names, as a page sleeved served on the LAN is', () => {
    expect(originAllowed('http://192.168.1.20:6620', [], '192.168.1.20:6620')).to.equal(true);
    expect(originAllowed('http://[fe80::1]:6620', [], '[fe80::1]:6620')).to.equal(true);
    // Another port or host on the same machine is another site
    expect(originAllowed('http://192.168.1.20:8080', [], '192.168.1.20:6620')).to.equal(false);
    expect(originAllowed('http://192.168.1.21:6620', [], '192.168.1.20:6620')).to.equal(false);
    expect(originAllowed('https://evil.example', [], '192.168.1.20:6620')).to.equal(false);
    expect(originAllowed('http://192.168.1.20:6620')).to.equal(false);
  });
});

describe('sleeved', () => {
  let dir: string, prefs: TrackPrefs, player: FakePlayer, session: NowPlaying, daemon: SleeveDaemon;
  let answer: LyricsResult, problems: Array<{ player: string; problem: string }>;
  // What a lookup waits for before it answers: a case holds it open to see sleeved while one runs
  let lookupHeld: Promise<void> = Promise.resolve();
  const sockets: Socket[] = [];
  const closers: Array<() => void> = [];

  const playing = (positionMs = 0, extra: Partial<Playback> = {}): Playback => ({
    player: 'spotify', state: 'playing', track, positionMs, at: monotonic(), rate: 1, changedAt: 0, ...extra
  });

  // When the playback in start() began: positions may run on from 150 s by as long as has passed since
  let startedAt = 0;
  // (plus 2 ms: the wire stamp is whole wall-clock milliseconds)
  const elapsed = () => Math.ceil(monotonic() - startedAt) + 2;

  async function start(options: ConstructorParameters<typeof SleeveDaemon>[1] = {}) {
    startedAt = monotonic();
    player = fakePlayer('spotify', { playback: playing(150_000) });
    const hub = new PlayerHub([player]);
    hub.start();
    session = new NowPlaying(hub, {
      prefs,
      lookup: async (query: TrackQuery, options = {}) => {
        await lookupHeld;
        const pick = prefs.get(query)?.pick;
        if (pick) return { ...answer, best: { ...candidate('netease', '9', [0]), ...pick }, pinned: true };
        return options.all ? { ...answer, rejected: [candidate('netease', '9', [0], 0.3)] } : answer;
      }
    });
    session.start();
    await session.settled();
    daemon = new SleeveDaemon(session, { port: 0, socketPath: path.join(dir, 'd.sock'), problems: () => problems, ...options });
    await daemon.listen();
  }

  // A Unix socket client keeping every message
  async function unixClient() {
    const socket = connect(daemon.socketPath!);
    sockets.push(socket);
    const messages: ServerMessage[] = [];
    let pending = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      pending += chunk;
      const parts = pending.split('\n');
      pending = parts.pop()!;
      for (const part of parts) messages.push(JSON.parse(part));
    });
    await new Promise(resolve => socket.once('connect', resolve));
    return { socket, messages, send: (value: unknown) => socket.write(`${JSON.stringify(value)}\n`) };
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'sleeved-'));
    prefs = new TrackPrefs(':memory:');
    answer = { best: candidate('lrclib', '1', [1000, 2000]), candidates: [candidate('lrclib', '1', [1000, 2000])], rejected: [], errors: [], pinned: false, offsetMs: 0 };
    problems = [];
    lookupHeld = Promise.resolve();
  });
  afterEach(async () => {
    for (const close of closers.splice(0)) close();
    for (const socket of sockets.splice(0)) socket.destroy();
    await daemon?.close();
    session?.close();
    prefs.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('greets a WebSocket client with the state, then sends what changes', async () => {
    await start();
    const before = Date.now();
    const client = await wsClient(`ws://127.0.0.1:${daemon.port}/ws`);
    closers.push(() => client.close());
    expect(await client.next()).to.deep.include({ type: 'hello', protocol: 1 });
    const first = await client.next();
    expect(first.type).to.equal('playback');
    const wire = (first as Extract<ServerMessage, { type: 'playback' }>).playback!;
    expect(wire).to.deep.include({ player: 'spotify', state: 'playing', rate: 1, track });
    expect(wire.positionMs).to.be.within(150_000, 150_000 + elapsed());
    expect(wire.at).to.be.within(before - 1, Date.now() + 1);
    expect(await client.next()).to.deep.include({ type: 'lyrics', key: 'spotify:k1', trackKey: 'k1', loading: false, error: null, result: answer });
    expect(await client.next()).to.deep.equal({ type: 'players', problems: [] });

    player.set(playing(10_000, { state: 'paused' }));
    const paused = await client.next();
    expect(paused).to.deep.include({ type: 'playback' });
    expect((paused as Extract<ServerMessage, { type: 'playback' }>).playback).to.deep.include({ state: 'paused', positionMs: 10_000 });
    // The same track: no lyrics message. Messages come in order, so the next one being the next track's playback
    // shows none came between
    player.set(playing(0, { track: { ...track, key: 'k2', title: 'U' } }));
    expect(await client.next()).to.deep.include({ type: 'playback' });
    expect(await client.next()).to.deep.include({ type: 'lyrics', key: 'spotify:k2', loading: true, result: null });
    expect(await client.next()).to.deep.include({ type: 'lyrics', key: 'spotify:k2', trackKey: 'k2', loading: false, result: answer });
  });

  it('sends a position before the song\'s start as it is, so a client\'s clock waits out the latency too', async () => {
    await start();
    const client = await wsClient(`ws://127.0.0.1:${daemon.port}/ws`);
    closers.push(() => client.close());
    for (let at = 0; at < 4; at++) await client.next();
    // As the hub gives a song just started on a player heard 60 s late
    player.set(playing(-60_000));
    const { playback } = await client.next() as Extract<ServerMessage, { type: 'playback' }>;
    expect(playback!.positionMs).to.be.within(-60_000, -60_000 + elapsed());
    const mirror = new SessionMirror({ wall: () => playback!.at + 61_000, monotonic: () => 0 });
    mirror.apply({ type: 'playback', playback });
    expect(mirror.position(0)).to.equal(playback!.positionMs + 61_000);
    const early = new SessionMirror({ wall: () => playback!.at + 1000, monotonic: () => 0 });
    early.apply({ type: 'playback', playback });
    expect(early.position(0)).to.equal(0);
  });

  it('stops with a connection open that never sent a request', async () => {
    await start();
    const silent = connect(daemon.port!, '127.0.0.1');
    sockets.push(silent);
    silent.on('error', () => {});
    await new Promise(resolve => silent.once('connect', resolve));
    const stopped = await Promise.race([daemon.close().then(() => true), new Promise(resolve => setTimeout(resolve, 1500, false))]);
    expect(stopped).to.equal(true);
  });

  it('sets the offset from a tap at the moment it was pressed, and refuses one too old or with nothing near', async () => {
    answer = { ...answer, best: candidate('lrclib', '1', [100_000, 149_000, 170_000]) };
    await start();
    const client = await wsClient(`ws://127.0.0.1:${daemon.port}/ws`);
    closers.push(() => client.close());
    await client.next(message => message.type === 'players');
    // Pressed a second ago, at about 149 s: line 1 starts there, so next to nothing moves (a second, without at)
    client.send({ type: 'tap', at: Date.now() - 1000, id: 1 });
    const reply = await client.next(message => message.type === 'reply');
    expect(reply).to.deep.include({ type: 'reply', id: 1, ok: true });
    const data = (reply as { data: { offsetMs: number; line: string } }).data;
    expect(data.line).to.equal('line 1');
    expect(data.offsetMs).to.be.within(0, elapsed());
    expect(prefs.get({ artist: 'A', title: 'T', durationMs: 200_000 })?.players?.spotify?.ms ?? 0).to.equal(data.offsetMs);

    client.send({ type: 'tap', at: Date.now() - 60_000, id: 2 });
    expect(await client.next(message => message.type === 'reply')).to.deep.equal({ type: 'reply', id: 2, ok: false, error: 'That tap is too old' });
    // Nothing starts within 10 s of 190 s
    player.set(playing(190_000));
    await client.next(message => message.type === 'playback');
    client.send({ type: 'tap', id: 3 });
    expect(await client.next(message => message.type === 'reply')).to.deep.equal({ type: 'reply', id: 3, ok: false, error: 'No line starts near here' });
  });

  it('reads taps and greets clients by the clocks it was given', async () => {
    answer = { ...answer, best: candidate('lrclib', '1', [100_000, 149_000, 170_000]) };
    const wall = 5_000_000;
    await start({ wall: () => wall });
    const client = await wsClient(`ws://127.0.0.1:${daemon.port}/ws`);
    closers.push(() => client.close());
    expect(await client.next()).to.deep.include({ type: 'hello', now: wall });
    await client.next(message => message.type === 'players');
    // A second ago by that clock (decades ago by the real one)
    client.send({ type: 'tap', at: wall - 1000, id: 1 });
    expect(await client.next(message => message.type === 'reply')).to.deep.include({ type: 'reply', id: 1, ok: true });
  });

  it('answers commands, sending only the offset after a nudge', async () => {
    await start();
    const client = await wsClient(`ws://127.0.0.1:${daemon.port}/ws`);
    closers.push(() => client.close());
    await client.next(message => message.type === 'players');
    client.send({ type: 'nudge', ms: 100, id: 1 });
    expect(await client.next()).to.deep.equal({ type: 'offset', offsetMs: 100, offsetScope: 'player' });
    expect(await client.next()).to.deep.equal({ type: 'reply', id: 1, ok: true, data: { offsetMs: 100, scope: 'player', player: 'spotify' } });
    client.send({ type: 'offset', ms: 0, id: 2 });
    expect(await client.next(message => message.type === 'reply')).to.deep.equal({ type: 'reply', id: 2, ok: true, data: { offsetMs: 0, scope: null, player: 'spotify' } });
    client.send({ type: 'pick', ref: 'garbage', id: 3 });
    expect(await client.next(message => message.type === 'reply')).to.deep.equal({ type: 'reply', id: 3, ok: false, error: 'Invalid candidate: garbage (use provider:id)' });
    client.send('{"type":"teleport","id":4}');
    expect(await client.next(message => message.type === 'reply')).to.deep.equal({ type: 'reply', id: 4, ok: false, error: 'Unknown command: teleport' });
    client.send({ type: 'state', id: 5 });
    expect((await client.next()).type).to.equal('playback');
    expect((await client.next()).type).to.equal('lyrics');
    expect((await client.next()).type).to.equal('players');
    expect(await client.next()).to.deep.equal({ type: 'reply', id: 5, ok: true });
  });

  it('serves the same protocol on the Unix socket, picks included', async () => {
    await start();
    const client = await unixClient();
    await until(() => client.messages.some(message => message.type === 'players'));
    expect(client.messages.map(message => message.type)).to.deep.equal(['hello', 'playback', 'lyrics', 'players']);
    client.messages.length = 0;
    client.send({ type: 'candidates', id: 'c' });
    await until(() => client.messages.some(message => message.type === 'reply'));
    const listed = client.messages.find(message => message.type === 'reply') as Extract<ServerMessage, { type: 'reply' }>;
    expect((listed.data as LyricsResult).rejected[0]).to.deep.include({ provider: 'netease', id: '9' });

    client.messages.length = 0;
    client.send({ type: 'pick', ref: 'netease:9', id: 'p' });
    await until(() => client.messages.some(message => message.type === 'reply'));
    const lyrics = client.messages.filter(message => message.type === 'lyrics') as Array<Extract<ServerMessage, { type: 'lyrics' }>>;
    // Kept on screen while it reloads, then the pick
    expect(lyrics.map(message => [message.loading, message.result?.best?.provider])).to.deep.equal([[true, 'lrclib'], [false, 'netease']]);
    expect(client.messages.at(-1)).to.deep.equal({ type: 'reply', id: 'p', ok: true, data: { ref: 'netease:9' } });
  });

  it('answers only requests for localhost or an IP address, so a rebound domain cannot read it', async () => {
    expect(['127.0.0.1:6620', 'localhost:9000', '[::1]:6620', '192.168.1.5', 'app.localhost'].map(host => hostAllowed(host))).to.deep.equal([true, true, true, true, true]);
    expect(['evil.example:6620', 'localhost.evil.example', '', undefined].map(host => hostAllowed(host))).to.deep.equal([false, false, false, false]);
    expect(hostAllowed('box.lan:6620', 'box.lan')).to.equal(true);
    await start();
    const status = (host: string) => new Promise<{ code: number | undefined; corp: unknown }>((resolve, reject) => {
      request({ host: '127.0.0.1', port: daemon.port!, path: '/art/colors?key=k1', headers: { Host: host } }, response => {
        response.resume();
        resolve({ code: response.statusCode, corp: response.headers['cross-origin-resource-policy'] });
      }).on('error', reject).end();
    });
    expect(await status('evil.example')).to.deep.include({ code: 421 });
    expect(await status(`localhost:${daemon.port}`)).to.deep.include({ code: 404 });
    const refused = await rawClient(daemon.port!, { headers: { Host: 'evil.example' } }).catch(error => error);
    expect(String(refused.response ?? refused.message)).to.match(/421/);
  });

  // What sleeved answers to bytes sent as they are, on a connection of its own (fetch would refuse such targets)
  const raw = (port: number, text: string) => new Promise<string>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    let answer = '';
    const timer = setTimeout(() => { socket.destroy(); reject(new Error(`no answer to ${JSON.stringify(text)}`)); }, 3000);
    socket.on('data', chunk => { answer += chunk; });
    socket.on('error', reject);
    socket.on('close', () => { clearTimeout(timer); resolve(answer); });
    socket.end(text);
  });

  it('reads a request target that is no URL as none', () => {
    const target = (url: string) => requestUrl({ url } as Parameters<typeof requestUrl>[0]);
    expect(target('/art/current?key=a')?.pathname).to.equal('/art/current');
    expect(target('//[/')).to.equal(null);
    expect(target('http://[bad/')).to.equal(null);
  });

  it('answers a request target that is no URL with 400, and goes on answering', async () => {
    const logged: string[] = [];
    await start({ log: text => logged.push(text) });
    const upgrade = 'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n';
    for (const target of ['//[/', 'http://[bad/']) {
      expect(await raw(daemon.port!, `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`), target).to.match(/^HTTP\/1\.1 400 /);
      expect(await raw(daemon.port!, `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\n${upgrade}\r\n`), `${target}, upgrading`).to.match(/^HTTP\/1\.1 400 /);
    }
    // Still up: the page, and a WebSocket
    expect((await fetch(`http://127.0.0.1:${daemon.port}/`)).status).to.equal(200);
    const client = await wsClient(`ws://127.0.0.1:${daemon.port}/ws`);
    await until(() => client.messages.some(message => message.type === 'hello'));
    client.close();
    expect(logged.filter(line => /failed/.test(line))).to.deep.equal([]);
  });

  it('answers 500 when serving a request throws, and goes on answering', async () => {
    const logged: string[] = [];
    let calls = 0;
    const renderer = { serve: async () => { calls++; if (calls === 1) throw new Error('disk gone'); return false; } } as unknown as StaticFiles;
    await start({ renderer, log: text => logged.push(text) });
    expect((await fetch(`http://127.0.0.1:${daemon.port}/`)).status).to.equal(500);
    expect(logged.some(line => line.includes('failed to answer GET /: disk gone')), logged.join('\n')).to.equal(true);
    expect((await fetch(`http://127.0.0.1:${daemon.port}/nothing`)).status).to.equal(404);
  });

  it('keeps the first page\'s cover colors for the track playing, hands them on, and drops them on the next track', async () => {
    await start();
    const client = await unixClient();
    await until(() => client.messages.some(message => message.type === 'players'));
    const colors = { background: '#402030', main: [{ color: '#802040', share: 0.6 }, { color: '#101010', share: 0.4 }], darkVibrant: '#5a1a30' };
    const replies = (id: number) => client.messages.find(message => message.type === 'reply' && message.id === id) as Extract<ServerMessage, { type: 'reply' }> | undefined;
    const served = async (key: string) => {
      const response = await fetch(`http://127.0.0.1:${daemon.port}/art/colors?key=${key}`);
      return { status: response.status, body: response.status === 200 ? await response.json() : (await response.text()).trim() };
    };
    expect(await served('k1')).to.deep.equal({ status: 404, body: 'no colors yet' });
    // Another track's are refused
    client.send({ type: 'coverColors', key: 'k0', colors, id: 1 });
    await until(() => !!replies(1));
    expect(replies(1)).to.deep.include({ ok: false, error: 'Not the track playing' });
    client.send({ type: 'coverColors', key: 'k1', colors, id: 2 });
    await until(() => client.messages.some(message => message.type === 'cover'));
    expect(client.messages.find(message => message.type === 'cover')).to.deep.equal({ type: 'cover', key: 'k1', colors });
    // A second page's are ignored: the first stands, and nothing more is sent
    client.send({ type: 'coverColors', key: 'k1', colors: { ...colors, background: '#ffffff' }, id: 3 });
    await until(() => !!replies(3));
    expect(client.messages.filter(message => message.type === 'cover')).to.have.length(1);
    expect(await served('k1')).to.deep.equal({ status: 200, body: colors });
    expect(await served('k0')).to.deep.equal({ status: 404, body: 'not the track playing' });
    // A client connecting later gets them in its greeting
    const later = await unixClient();
    await until(() => later.messages.some(message => message.type === 'players'));
    expect(later.messages.find(message => message.type === 'cover')).to.deep.include({ key: 'k1' });
    player.set(playing(0, { track: { ...track, key: 'k2', title: 'U' } }));
    await until(() => client.messages.some(message => message.type === 'playback' && message.playback?.track?.key === 'k2'));
    expect(await served('k2')).to.deep.equal({ status: 404, body: 'no colors yet' });
  });

  it('passes display changes to every client, keeps them for those who connect later, and forgets them on a reset', async () => {
    await start();
    const client = await unixClient();
    const displays = () => (client.messages.filter(message => message.type === 'display') as Array<Extract<ServerMessage, { type: 'display' }>>).at(-1)?.displays;
    await until(() => client.messages.some(message => message.type === 'players'));
    expect(displays()).to.equal(undefined);
    client.send({ type: 'display', instance: 'one', preset: 'full', id: 1 });
    await until(() => displays()?.one?.preset === 'full');
    client.send({ type: 'display', instance: 'one', position: 'bottom-left', visible: false, id: 2 });
    client.send({ type: 'display', align: 'center', id: 3 });
    await until(() => displays()?.['*']?.align === 'center');
    expect(displays()).to.deep.equal({ one: { preset: 'full', position: 'bottom-left', visible: false }, '*': { align: 'center' } });

    const later = await unixClient();
    await until(() => later.messages.some(message => message.type === 'players'));
    const greeting = later.messages.map(message => message.type);
    expect(greeting.indexOf('display')).to.be.lessThan(greeting.indexOf('players')).and.greaterThan(-1);

    client.send({ type: 'display', instance: 'one', style: { '--art-size': '512', '--art-blur': '0' }, id: 6 });
    await until(() => displays()?.one?.style?.['--art-size'] === '512');
    client.send({ type: 'display', instance: 'one', style: { '--art-blur': '', '--swirl-period': '30' }, id: 7 });
    await until(() => displays()?.one?.style?.['--swirl-period'] === '30');
    expect(displays()?.one?.style).to.deep.equal({ '--art-size': '512', '--swirl-period': '30' });
    client.send({ type: 'display', instance: 'one', lyricsBackground: 'cover@0.5', id: 8 });
    await until(() => displays()?.one?.lyricsBackground === 'cover@0.5');

    // A replacing change drops the instance's earlier one, and later ones merge over it as it stays replaced
    client.send({ type: 'display', instance: 'one', words: 'pop', replace: true, id: 9 });
    await until(() => displays()?.one?.replace === true);
    expect(displays()?.one).to.deep.equal({ words: 'pop', replace: true });
    client.send({ type: 'display', instance: 'one', align: 'right', id: 10 });
    await until(() => displays()?.one?.align === 'right');
    expect(displays()?.one).to.deep.equal({ words: 'pop', replace: true, align: 'right' });

    client.send({ type: 'display', instance: 'one', reset: true, id: 4 });
    await until(() => displays()?.one === undefined);
    expect(displays()).to.deep.equal({ '*': { align: 'center' } });
    client.send({ type: 'display', reset: true, id: 5 });
    await until(() => Object.keys(displays()!).length === 0);
  });

  it('seeks in the player for a client, and replies with the failure when it cannot', async () => {
    await start();
    const client = await unixClient();
    client.send({ type: 'seek', ms: 61_500, id: 1 });
    await until(() => client.messages.some(message => message.type === 'reply' && message.id === 1));
    expect(client.messages.find(message => message.type === 'reply' && message.id === 1)).to.deep.include({ ok: true, data: { positionMs: 61_500 } });
    expect(player.seeks).to.deep.equal([61_500]);
    player.seek = async () => { throw new Error('refused'); };
    client.send({ type: 'seek', ms: 1, id: 2 });
    await until(() => client.messages.some(message => message.type === 'reply' && message.id === 2));
    expect(client.messages.find(message => message.type === 'reply' && message.id === 2)).to.deep.include({ ok: false, error: 'refused' });
  });

  it('sends subscribers each line as it comes due, offset included', async () => {
    answer = { ...answer, best: candidate('lrclib', '1', [40, 80, 120]) };
    await start();
    // Subscribed while paused at the start, so every line is still to come when playback starts
    player.set(playing(0, { state: 'paused' }));
    await session.settled();
    const client = await unixClient();
    client.send({ type: 'subscribe', lines: true, id: 1 });
    await until(() => client.messages.some(message => message.type === 'reply' && message.id === 1));
    player.set(playing(0));
    const seen = () => (client.messages.filter(message => message.type === 'line') as LineMessage[]).map(message => message.line.index);
    await until(() => seen().includes(2), 2000);
    // In order, each once; a timer held up by a busy machine may skip a line that is already over
    const indexes = seen();
    expect(indexes[0]).to.equal(-1);
    expect(indexes.at(-1)).to.equal(2);
    expect(indexes.every((index, at) => at === 0 || index > indexes[at - 1])).to.equal(true);

    client.messages.length = 0;
    client.send({ type: 'offset', ms: 1000, id: 2 });
    await until(() => client.messages.some(message => message.type === 'line'));
    expect((client.messages.find(message => message.type === 'line') as LineMessage).line).to.deep.equal({ index: -1, text: null, timeMs: null });
    expect(client.messages.find(message => message.type === 'line')).to.deep.include({ key: 'spotify:k1', trackKey: 'k1' });

    client.send({ type: 'subscribe', lines: false, id: 3 });
    client.messages.length = 0;
    client.send({ type: 'offset', ms: 0, id: 4 });
    await until(() => client.messages.some(message => message.type === 'reply' && message.id === 4));
    expect(client.messages.some(message => message.type === 'line')).to.equal(false);
  });

  it('sends lyrics with only the best to a client that subscribed to lyrics best, and whole again for all', async () => {
    answer = { ...answer, candidates: [answer.best!, candidate('netease', '2', [1000])], rejected: [candidate('netease', '9', [0], 0.3)] };
    await start();
    player.set(playing(0));
    await session.settled();
    const light = await unixClient();
    const whole = await unixClient();
    const lyrics = (client: typeof light) => client.messages.filter(message => message.type === 'lyrics') as LyricsMessage[];
    light.send({ type: 'subscribe', lyrics: 'best', id: 1 });
    await until(() => light.messages.some(message => message.type === 'reply' && message.id === 1));
    for (const client of [light, whole]) client.messages.length = 0;
    light.send({ type: 'state', id: 2 });
    whole.send({ type: 'refresh', id: 3 });
    await until(() => lyrics(light).length > 0 && lyrics(whole).some(message => message.result && !message.loading));
    const shown = lyrics(light)[0].result!;
    expect(shown.best).to.deep.include({ provider: 'lrclib', id: '1' });
    expect([shown.candidates, shown.rejected]).to.deep.equal([[], []]);
    expect(lyrics(whole).at(-1)!.result!.candidates).to.have.length(2);
    expect(lyrics(light).at(-1)!.result!.candidates).to.deep.equal([]);
    // Lines left alone by a subscribe that names only lyrics, and all sends them whole again
    light.send({ type: 'subscribe', lyrics: 'all', id: 4 });
    await until(() => light.messages.some(message => message.type === 'reply' && message.id === 4));
    light.messages.length = 0;
    light.send({ type: 'state', id: 5 });
    await until(() => lyrics(light).length > 0);
    expect(lyrics(light)[0].result!.candidates).to.have.length(2);
    expect(light.messages.some(message => message.type === 'line')).to.equal(false);
    // Neither given, or a value it does not know: refused
    light.send({ type: 'subscribe', id: 6 } as never);
    light.send({ type: 'subscribe', lyrics: 'some', id: 7 } as never);
    await until(() => light.messages.filter(message => message.type === 'reply' && (message.id === 6 || message.id === 7)).length === 2);
    expect(light.messages.filter(message => message.type === 'reply' && (message.id === 6 || message.id === 7)).map(message => (message as { ok: boolean }).ok)).to.deep.equal([false, false]);
  });

  it('goes on sending lines while a lookup runs with the lyrics shown, as a refresh does', async () => {
    answer = { ...answer, best: candidate('lrclib', '1', [40, 80, 120]) };
    await start();
    player.set(playing(0, { state: 'paused' }));
    await session.settled();
    const client = await unixClient();
    client.send({ type: 'subscribe', lines: true, id: 1 });
    await until(() => client.messages.some(message => message.type === 'reply' && message.id === 1));
    let release = () => {};
    lookupHeld = new Promise(resolve => { release = resolve; });
    try {
      client.send({ type: 'refresh', id: 2 });
      await until(() => session.current().loading);
      expect(session.current().result?.best?.id).to.equal('1');
      player.set(playing(0));
      const seen = () => (client.messages.filter(message => message.type === 'line') as LineMessage[]).map(message => message.line.index);
      await until(() => seen().includes(2), 1000);
      expect(session.current().loading).to.equal(true);
    } finally {
      release();
    }
    await session.settled();
  });

  it('sends the last line when it comes due between working out the line and the next one', async () => {
    answer = { ...answer, best: candidate('lrclib', '1', [40, 80, 120]) };
    let reads = -1;
    // Stands still until reads starts counting, then only the first read is before the last line
    await start({ monotonic: () => reads < 0 ? 1000 : reads++ === 0 ? 1119.9 : 1120.1 });
    const client = await unixClient();
    player.set(playing(0, { at: 1000 }));
    await session.settled();
    reads = 0;
    client.send({ type: 'subscribe', lines: true, id: 1 });
    await until(() => client.messages.some(message => message.type === 'line' && message.line.index === 2), 1000);
  });

  it('logs the track it looks up ahead', async () => {
    const logs: string[] = [];
    await start({ log: text => logs.push(text) });
    player.set(playing(1000, { next: { ...track, key: 'k9', title: 'Next' } }));
    await until(() => logs.includes('prefetch: spotify:k9'));
  });

  it('passes on player problems as they change', async () => {
    await start();
    const client = await unixClient();
    await until(() => client.messages.some(message => message.type === 'players'));
    problems = [{ player: 'mpd', problem: 'connect ECONNREFUSED' }];
    player.set(playing(1000));
    await until(() => client.messages.filter(message => message.type === 'players').length === 2);
    expect(client.messages.filter(message => message.type === 'players').at(-1)).to.deep.equal({ type: 'players', problems });
  });

  it('refuses a line on the Unix socket past 1 MiB, and hangs up', async () => {
    await start();
    const client = await unixClient();
    const ended = new Promise(resolve => client.socket.once('end', resolve));
    // No newline: a line that never ends
    client.socket.write('x'.repeat((1 << 20) + 10));
    await ended;
    expect(client.messages.find(message => message.type === 'reply')).to.deep.equal({ type: 'reply', ok: false, error: 'Line too long' });
  });

  it('refuses WebSockets from other sites and on other paths', async () => {
    await start({ allowOrigins: ['https://mine.example'] });
    expect((await rawClient(daemon.port!, { headers: { Origin: 'https://evil.example' } })).response).to.match(/^HTTP\/1\.1 403/);
    expect((await rawClient(daemon.port!, { path: '/' })).response).to.match(/^HTTP\/1\.1 404/);
    const allowed = await rawClient(daemon.port!, { headers: { Origin: 'https://mine.example' } });
    expect(allowed.response).to.match(/^HTTP\/1\.1 101/);
    allowed.socket.destroy();
    const local = await wsClient(`ws://127.0.0.1:${daemon.port}/ws`, { origin: 'http://localhost:5173' });
    local.close();
    // A page sleeved served on the LAN (--host 0.0.0.0), reached by its address: its origin is the request's own host
    const lan = `192.168.1.20:${daemon.port}`;
    const served = await rawClient(daemon.port!, { headers: { Host: lan, Origin: `http://${lan}` } });
    expect(served.response).to.match(/^HTTP\/1\.1 101/);
    served.socket.destroy();
    expect((await rawClient(daemon.port!, { headers: { Host: lan, Origin: 'http://192.168.1.20:8080' } })).response).to.match(/^HTTP\/1\.1 403/);
  });

  it('will not start twice on one socket, nor on a path too long for one', async () => {
    await start();
    const second = new SleeveDaemon(session, { port: null, socketPath: daemon.socketPath! });
    await second.listen().then(() => expect.fail('started'), error => expect(error.message).to.match(/^sleeved is already running/));
    expect(existsSync(daemon.socketPath!)).to.equal(true);
    const long = new SleeveDaemon(session, { port: null, socketPath: path.join(dir, 'x'.repeat(120)) });
    await long.listen().then(() => expect.fail('started'), error => expect(error.message).to.match(/^Socket path too long/));
  });

  it('leaves a running sleeved\'s socket alone when a second one cannot have its port', async () => {
    await start();
    const second = new SleeveDaemon(session, { port: daemon.port!, socketPath: daemon.socketPath! });
    await second.listen().then(() => expect.fail('started'), error => expect(error.code).to.equal('EADDRINUSE'));
    const client = await DaemonClient.connect(daemon.socketPath!);
    expect(client).to.not.equal(null);
    client!.close();
  });

  it('will not listen in a socket directory another user could write to', async () => {
    await start();
    const uid = process.getuid!();
    const open = path.join(dir, 'open');
    mkdirSync(open, { mode: 0o700 });
    chmodSync(open, 0o777);
    expect(untrustedDirectory(open, uid)).to.equal(`${open} can be written by other users`);
    chmodSync(open, 0o1777);
    expect(untrustedDirectory(open, uid)).to.equal(null);
    chmodSync(open, 0o700);
    expect(untrustedDirectory(open, uid)).to.equal(null);
    expect(untrustedDirectory(open, uid + 1)).to.equal(`${open} belongs to another user (uid ${uid})`);
    const link = path.join(dir, 'link');
    symlinkSync(open, link);
    expect(untrustedDirectory(link, uid)).to.equal(null);
    chmodSync(open, 0o777);
    expect(untrustedDirectory(link, uid)).to.equal(`${link} can be written by other users`);
    chmodSync(open, 0o700);
    const refused = new SleeveDaemon(session, { port: null, socketPath: path.join(open, 'sub', 'd.sock') });
    chmodSync(open, 0o777);
    await refused.listen().then(() => expect.fail('started'), error => expect(error.message).to.equal(`Not listening on ${path.join(open, 'sub', 'd.sock')}: ${open} can be written by other users`));
  });

  it('leaves the socket of a sleeved started while it stops', async () => {
    await start();
    const socketPath = daemon.socketPath!;
    // A connection that has sent nothing holds the stop up
    const held = connect(daemon.port!, '127.0.0.1');
    await new Promise(resolve => held.once('connect', resolve));
    const closing = daemon.close();
    const next = new SleeveDaemon(session, { port: null, socketPath });
    await next.listen();
    await closing;
    held.destroy();
    expect(existsSync(socketPath)).to.equal(true);
    await next.close();
    expect(existsSync(socketPath)).to.equal(false);
  });

  it('waits in parts for a line further off than a timer can wait, never spinning', async () => {
    const warnings: string[] = [];
    const warned = (warning: Error) => warnings.push(warning.name);
    process.on('warning', warned);
    try {
      await start();
      const client = await unixClient();
      const { result } = session.current();
      result!.best!.lyrics.lines = [{ time: 3e9, text: 'far' }];
      client.send({ type: 'subscribe', lines: true, id: 1 });
      await until(() => client.messages.some(message => message.type === 'reply'));
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(warnings).to.deep.equal([]);
    } finally {
      process.off('warning', warned);
    }
  });

  it('takes over a socket left behind, and removes its own on close', async () => {
    await start();
    const socketPath = daemon.socketPath!;
    await daemon.close();
    // A socket file nothing listens on, as a crash leaves it: a process killed while listening
    const script = `require('node:net').createServer().listen(${JSON.stringify(socketPath)}, () => process.kill(process.pid, 'SIGKILL'))`;
    spawnSync(process.execPath, ['-e', script]);
    expect(existsSync(socketPath)).to.equal(true);
    daemon = new SleeveDaemon(session, { port: null, socketPath });
    await daemon.listen();
    expect(await DaemonClient.connect(socketPath).then(client => { client?.close(); return !!client; })).to.equal(true);
    await daemon.close();
    expect(existsSync(socketPath)).to.equal(false);
  });

  it('mirrors the session for a DaemonClient and closes it when the daemon stops', async () => {
    await start();
    const client = (await DaemonClient.connect(daemon.socketPath!))!;
    expect(client.mirror.current().result).to.deep.equal(answer);
    expect(client.mirror.position()).to.be.within(150_000, 150_000 + elapsed());
    expect(await client.send({ type: 'nudge', ms: -50 })).to.deep.include({ ok: true, data: { offsetMs: -50, scope: 'player', player: 'spotify' } });
    expect(client.mirror.current().result!.offsetMs).to.equal(-50);
    let closed = false;
    client.onClose(() => { closed = true; });
    await daemon.close();
    await until(() => closed);
    expect(await client.send({ type: 'state' })).to.deep.equal({ type: 'reply', ok: false, error: 'sleeved closed the connection' });
    expect(await DaemonClient.connect(path.join(dir, 'none.sock'))).to.equal(null);
  });

  it('waits for a late greeting, and tells a sleeved that never sends one from none running', async () => {
    // Greets after 1.2 s, past the second a connection is given, or not at all
    let greet = true;
    const server = createServer(socket => {
      if (!greet) return;
      setTimeout(() => socket.write(`${JSON.stringify({ type: 'players', players: [], active: null })}\n`), 1200);
    });
    const socketPath = path.join(dir, 'slow.sock');
    await new Promise<void>(resolve => server.listen(socketPath, resolve));
    try {
      const client = await DaemonClient.connect(socketPath, { greetingMs: 3000 });
      expect(client).to.not.equal(null);
      client!.close();
      greet = false;
      let error: unknown;
      await DaemonClient.connect(socketPath, { greetingMs: 200 }).catch((thrown: unknown) => { error = thrown; });
      expect(error).to.be.instanceOf(SleevedNotAnswering);
      expect((error as Error).message).to.equal(`sleeved does not answer at ${socketPath} (no greeting in 0.2 s)`);
    } finally {
      server.close();
    }
  });

  it('gives up on a reply that does not come in time, and still takes one that does', async () => {
    // Greets at once, then answers nothing but a sync
    const server = createServer(socket => {
      socket.write(`${JSON.stringify({ type: 'players', players: [], active: null })}\n`);
      socket.on('data', data => {
        for (const line of String(data).split('\n').filter(Boolean)) {
          const command = JSON.parse(line) as { id: number; type: string };
          if (command.type === 'sync') socket.write(`${JSON.stringify({ type: 'reply', id: command.id, ok: true })}\n`);
        }
      });
    });
    const socketPath = path.join(dir, 'stalled.sock');
    await new Promise<void>(resolve => server.listen(socketPath, resolve));
    const client = (await DaemonClient.connect(socketPath))!;
    try {
      expect(await client.send({ type: 'refresh' }, 150)).to.deep.equal({ type: 'reply', ok: false, error: 'sleeved did not reply to refresh in 0.2 s' });
      expect(await client.send({ type: 'sync' }, 1000)).to.deep.include({ ok: true });
    } finally {
      client.close();
      server.close();
    }
  });
});
