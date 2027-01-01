import { LyricsCache } from '../../src/core/cache.ts';
import { expect } from 'chai';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { daemonCommand } from '../../src/cli/daemon.ts';
import { main } from '../../src/cli/program.ts';
import { applyLook } from '../../src/cli/presets.ts';
import type { Io } from '../../src/cli/output.ts';
import { ctlCommand, parseLatencyArgs } from '../../src/cli/ctl.ts';
import { presetsApplyCommand } from '../../src/cli/presets.ts';
import { DaemonClient } from '../../src/daemon/client.ts';
import { nowCommand } from '../../src/cli/now.ts';
import { shapesSession } from '../../src/cli/session.ts';
import type { SleeveDaemon } from '../../src/daemon/server.ts';
import type { Playback } from '../../src/players/types.ts';
import { until } from '../helpers/fakeMpd.ts';
import { fakeFetch, fixture } from '../helpers/fetch.ts';
import { fakePlayer } from '../helpers/players.ts';
import { pageSocket, wsClient } from '../helpers/ws.ts';
import { readToken } from '../../src/daemon/token.ts';
import pkg from '../../package.json' with { type: 'json' };
import { lastStopFile, notifyArgs, RESTART_WINDOW_MS, startNotice, type Notice } from '../../src/daemon/notice.ts';

// Paused, so the position stays where it is whatever the clock
const deathCab: Playback = {
  player: 'spotify', state: 'paused', positionMs: 20_000, at: 0, rate: 1, changedAt: 0,
  track: { key: 'dc', artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', durationMs: 177_000 }
};

describe('sleeve daemon', () => {
  let out: string[], err: string[], io: Io, dir: string, socket: string;
  let stop: () => void, running: Promise<number>, daemon: SleeveDaemon | null, savedData: string | undefined;

  async function startDaemon(options: Parameters<typeof daemonCommand>[0] = {}, extra: Partial<Parameters<typeof daemonCommand>[2]> = {}) {
    const fake = fakeFetch([{ match: /\/api\/get\?/, body: fixture('lrclib/get-death-cab-interior-decorator.json') }]);
    const stopped = new Promise<void>(resolve => { stop = resolve; });
    running = daemonCommand({ socket, port: '0', providers: 'lrclib', ...options }, io, {
      players: [fakePlayer('spotify', { playback: deathCab })], musicman: () => null, fetch: fake.fetch,
      stop: stopped, listening: started => { daemon = started; }, notify: () => {}, ...extra
    });
    await until(() => daemon !== null || err.some(line => line.startsWith('Error')));
  }

  beforeEach(async () => {
    out = []; err = [];
    io = { out: text => out.push(text), err: text => err.push(text) };
    dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-daemon-cli-'));
    socket = path.join(dir, 'd.sock');
    daemon = null;
    // A database of its own, so no test finds an answer another stored
    savedData = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = path.join(dir, 'data');
  });
  afterEach(async () => {
    stop?.();
    await running?.catch(() => {});
    process.env.XDG_DATA_HOME = savedData;
    await rm(dir, { recursive: true, force: true });
  });

  it('has a look applied to every page again after a restart, and no other change, until a reset', async () => {
    const env = { ...process.env, XDG_STATE_HOME: path.join(dir, 'state') };
    const shown = async () => {
      const client = await DaemonClient.connect(socket);
      const look = { page: client!.mirror.displayFor(null), placed: client!.mirror.displayFor(null, true) };
      client!.close();
      return look;
    };
    const restart = async () => {
      stop();
      await running;
      daemon = null;
      await startDaemon({}, { env });
    };
    const reset = async () => {
      const client = await DaemonClient.connect(socket);
      await client!.send({ type: 'display', reset: true });
      client!.close();
    };
    await startDaemon({}, { env });
    await applyLook({ words: 'pop' }, { socket });
    const applied = { preset: 'minimal', background: 'cover', words: 'pop', replace: true };
    expect(await shown()).to.deep.equal({ page: applied, placed: applied });
    daemon!.display({ align: 'center' });
    daemon!.display({ instance: 'one', align: 'right' });
    await restart();
    expect(await shown()).to.deep.equal({ page: applied, placed: {} });
    await applyLook({ words: 'fill' }, { socket, instance: 'one' });
    await restart();
    expect((await shown()).page).to.deep.equal(applied);
    await reset();
    expect((await shown()).page).to.deep.equal({});
    await restart();
    expect((await shown()).page).to.deep.equal({});
  });

  it('serves the session until stopped, logging to stderr', async () => {
    await startDaemon();
    expect(err).to.include(`listening on ${socket}`);
    expect(err.some(line => /^listening on ws:\/\/127\.0\.0\.1:(\d+)\/ws, renderer at http:\/\/127\.0\.0\.1:\1\/$/.test(line))).to.equal(true);
    const token = readToken(path.join(dir, 'token'));
    const client = await wsClient(`ws://127.0.0.1:${daemon!.port}/ws?token=${token}`);
    const lyrics = await client.next(message => message.type === 'lyrics' && !message.loading);
    expect(lyrics).to.deep.include({ key: 'spotify:dc' });
    client.close();
    stop();
    expect(await running).to.equal(0);
    expect(err.at(-1)).to.equal('stopping');
  });

  it('sends a desktop notification as it starts, saying it restarted with the version when one stopped just before', async () => {
    const notices: Notice[] = [];
    let clock = 1_000_000;
    const extra = { notify: (notice: Notice) => notices.push(notice), now: () => clock };
    await startDaemon({}, extra);
    expect(notices).to.have.length(1);
    expect(notices[0].summary).to.equal(`sleeved ${pkg.version} started`);
    expect(notices[0].body).to.match(new RegExp(`^on 127\\.0\\.0\\.1:[1-9]\\d* and ${socket.replace(/[.]/g, '\\.')}$`));
    stop();
    await running;
    // Up again 5 s later: a restart
    daemon = null;
    clock += 5000;
    await startDaemon({}, extra);
    expect(notices[1]).to.deep.include({ summary: `sleeved ${pkg.version} restarted` });
    expect(notices[1].body).to.match(/^down 5 s, on /);
    stop();
    await running;
    // --no-notify sends none; a start long after the last stop is a start again
    daemon = null;
    await startDaemon({ notify: false }, extra);
    expect(notices).to.have.length(2);
    stop();
    await running;
    expect(startNotice('0.90.0', { version: '0.89.2', at: 0 }, 10_000, 'x')).to.deep.equal({ summary: 'sleeved 0.90.0 restarted', body: 'from 0.89.2, on x' });
    expect(startNotice('0.90.0', { version: '0.89.2', at: 0 }, RESTART_WINDOW_MS + 1, 'x').summary).to.equal('sleeved 0.90.0 started');
    // The last start never stopped: it crashed
    expect(startNotice('0.90.0', { version: '0.90.0', at: 0, running: true }, 10_000, 'x')).to.deep.equal({ summary: 'sleeved 0.90.0 restarted', body: 'after a crash, on x' });
    expect(startNotice('0.90.0', { version: '0.89.2', at: 0, running: true }, 10_000, 'x').body).to.equal('after a crash of 0.89.2, on x');
    // One file per sleeved: a dev one on another port keeps its own
    expect(lastStopFile('/run/s', '/run/s/sleeved.sock', 6620)).to.equal('/run/s/sleeved-sleeved.sock-6620.state');
    expect(lastStopFile('/run/s', '/run/s/sleeved.sock', 6621)).to.not.equal(lastStopFile('/run/s', '/run/s/sleeved.sock', 6620));
    expect(lastStopFile('/run/s', null, null)).to.equal('/run/s/sleeved-none.state');
    expect(notifyArgs({ summary: 's', body: 'b' })).to.include('--app-name=sleeve');
  });

  it('prunes the answers past their time once it listens', async () => {
    // Stored a year ago, in the database it is about to open
    const old = new LyricsCache(undefined, { now: () => Date.now() - 365 * 24 * 3600 * 1000 });
    old.put('netease', { artist: 'Gone', title: 'Long Ago', durationMs: 200_000 }, []);
    old.put('lrclib', { artist: 'Gone', title: 'Even Longer', durationMs: 200_000 }, []);
    old.close();
    await startDaemon();
    await until(() => err.includes('pruned 2 expired answers'));
    // The year-old ones gone (the song playing has its answer by now)
    const kept = new LyricsCache();
    expect(kept.database.db.prepare("SELECT count(*) AS n FROM answers WHERE artist_key = 'gone'").get()).to.deep.equal({ n: 0 });
    kept.close();
  });

  it('refuses to listen on nothing and bad ports', async () => {
    const refused = async (options: Parameters<typeof daemonCommand>[0]) =>
      (await daemonCommand(options, io, { players: [fakePlayer('spotify')], musicman: () => null, stop: Promise.resolve() }).catch(error => error)).message;
    expect(await refused({ websocket: false, socket: false })).to.equal('Nothing to listen on: leave the WebSocket or the socket on');
    expect(await refused({ port: '70000' })).to.equal('Invalid port: 70000');
    expect(await refused({ port: 'http' })).to.equal('Invalid port: http');
  });

  describe('sleeve now through it', () => {
    it('prints --once and --json from the daemon\'s session', async () => {
      await startDaemon();
      expect(await nowCommand({ once: true, socket }, io)).to.equal(0);
      expect(out).to.deep.equal([
        'spotify paused 0:20/2:57 Death Cab for Cutie - Death of an Interior Decorator',
        'lrclib: Death Cab for Cutie - Death of an Interior Decorator (Transatlanticism) 2:57, synced, 21 lines, score 1.00',
        '> You were the mother of three girls so sweet'
      ]);
      expect(await nowCommand({ once: true, json: true, daemon: true, socket }, io)).to.equal(0);
      const json = JSON.parse(out.at(-1)!);
      expect(json).to.deep.include({ player: 'spotify', state: 'paused', positionMs: 20_000, problems: [] });
      expect(json.line).to.deep.equal({ index: 0, timeMs: 18_730, text: 'You were the mother of three girls so sweet' });
    });

    it('follows it live and stops when the daemon does', async () => {
      await startDaemon();
      const following = nowCommand({ socket }, io, { tickMs: 10 });
      await until(() => out.includes('[0:18] You were the mother of three girls so sweet'));
      expect(out.slice(0, 2)).to.deep.equal(['\n== Death Cab for Cutie - Death of an Interior Decorator [spotify]', '-- lrclib: Death Cab for Cutie - Death of an Interior Decorator (Transatlanticism) 2:57, synced, 21 lines, score 1.00']);
      expect(err).to.include(`-- following sleeved (${socket})`);
      stop();
      expect(await following).to.equal(1);
      expect(err.at(-1)).to.equal('-- sleeved stopped');
    });

    it('quits with q, without saying sleeved stopped', async () => {
      await startDaemon();
      // A terminal's stdin, as far as the keys go
      const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => input }) as unknown as NodeJS.ReadStream;
      const following = nowCommand({ socket }, io, { tickMs: 10, input });
      await until(() => out.includes('[0:18] You were the mother of three girls so sweet'));
      input.write('q');
      expect(await following).to.equal(0);
      // The connection's end, after the quit closed it, is no news
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(err).to.not.include('-- sleeved stopped');
    });

    it('insists on the daemon with --daemon, and on its own session when options shape one', async () => {
      const failure = async (options: Parameters<typeof nowCommand>[0]) => (await nowCommand(options, io).catch(error => error)).message;
      expect(await failure({ once: true, daemon: true, socket })).to.equal(`sleeved is not running (nothing answers at ${socket})`);
      expect(await failure({ once: true, daemon: true, providers: 'lrclib', socket })).to.equal('--daemon takes no player, provider or store options: sleeved has its own');
      expect(shapesSession({})).to.equal(false);
      expect(shapesSession({ cache: true, prefs: true })).to.equal(false);
      for (const options of [{ mpd: false }, { mpris: 'vlc' }, { musicDir: '/m' }, { providers: 'lrclib' }, { timeout: '5' }, { cache: false }, { prefs: false }]) {
        expect(shapesSession(options), JSON.stringify(options)).to.equal(true);
      }
    });
  });

  it('wants a token on its WebSocket, kept 0600 beside the socket and said over the socket only', async () => {
    await startDaemon();
    const file = path.join(dir, 'token');
    expect((await stat(file)).mode & 0o777).to.equal(0o600);
    const token = readToken(file)!;
    expect(token).to.match(/^[\w-]{32}$/);
    const port = daemon!.port;
    expect(await wsClient(`ws://127.0.0.1:${port}/ws`).catch(error => error.message)).to.equal('WebSocket failed to open');
    expect(await wsClient(`ws://127.0.0.1:${port}/ws?token=${token.slice(1)}x`).catch(error => error.message)).to.equal('WebSocket failed to open');
    expect(err).to.include('refused a WebSocket without the token');
    // The cover and its colors want it too (0.108.0), the refusal said once per address
    const art = async (target: string) => (await fetch(`http://127.0.0.1:${port}${target}`)).status;
    expect(await art('/art/current?key=k')).to.equal(401);
    expect(await art('/art/colors?key=k')).to.equal(401);
    expect(await art(`/art/current?key=k&token=${token.slice(1)}x`)).to.equal(401);
    expect(err.filter(line => line.startsWith('refused /art/'))).to.have.length(1);
    // With it, the answer is the cover's own: nothing plays here
    expect(await art(`/art/current?key=k&token=${token}`)).to.equal(404);
    expect(await art(`/art/colors?key=k&token=${token}`)).to.equal(404);
    expect(err.join('\n')).not.to.include(token);
    // The page's address, for a browser
    expect(await ctlCommand('page', [], { socket }, io)).to.equal(0);
    expect(out.at(-1)).to.equal(`http://127.0.0.1:${port}/#token=${token}`);
    const page = await wsClient(pageSocket(out.at(-1)!));
    const hello = await page.next(message => message.type === 'hello');
    expect(hello).not.to.have.property('token');
    expect(hello).not.to.have.property('page');
    page.close();
    const client = await DaemonClient.connect(socket);
    expect(client!.mirror.token).to.equal(token);
    client!.close();
  });

  it('keeps its token through a restart, and with --no-token lets any client in, warning', async () => {
    await startDaemon();
    const token = readToken(path.join(dir, 'token'));
    stop();
    await running;
    daemon = null;
    await startDaemon();
    expect(readToken(path.join(dir, 'token'))).to.equal(token);
    stop();
    await running;
    daemon = null;
    err.length = 0;
    await startDaemon({ token: false });
    expect(err).to.include('the WebSocket takes commands from every user of this machine (--no-token)');
    const client = await wsClient(`ws://127.0.0.1:${daemon!.port}/ws`);
    await client.next(message => message.type === 'hello');
    client.close();
    // The cover too: 404 for nothing playing, not 401
    expect((await fetch(`http://127.0.0.1:${daemon!.port}/art/current?key=k`)).status).to.equal(404);
    expect(await ctlCommand('page', [], { socket }, io)).to.equal(1);
    expect(err.at(-1)).to.match(/^sleeved gives no page address/);
  });

  describe('sleeve ctl', () => {
    it('gives and sets a player\'s latency, which moves the position shown, and keeps it', async () => {
      const saved: Array<[string, number]> = [];
      await startDaemon({}, { config: { config: { latency: { spotify: 150 } }, problems: [] }, saveLatency: (player, ms) => saved.push([player, ms]) });
      const client = (await DaemonClient.connect(socket))!;
      try {
        await until(() => client.mirror.current().playback !== null);
        // Paused at 20 s, heard 150 ms late
        expect(client.mirror.current().playback?.positionMs).to.equal(19_850);
        expect(await ctlCommand('latency', [], { socket }, io)).to.equal(0);
        expect(await ctlCommand('latency', ['+50'], { socket }, io)).to.equal(0);
        expect(await ctlCommand('latency', ['mpd', '300'], { socket }, io)).to.equal(0);
        expect(await ctlCommand('latency', ['-500'], { socket }, io)).to.equal(0);
        expect(out).to.deep.equal(['spotify: latency 150 ms', 'spotify: latency 200 ms', 'mpd: latency 300 ms', 'spotify: latency 0 ms']);
        expect(saved).to.deep.equal([['spotify', 200], ['mpd', 300], ['spotify', 0]]);
        await until(() => client.mirror.current().playback?.positionMs === 20_000);
      } finally {
        client.close();
      }
      expect(() => parseLatencyArgs(['fast!'])).to.throw('Invalid latency: fast!');
      expect(parseLatencyArgs(['200', 'mpd'])).to.deep.equal({ ms: 200, player: 'mpd' });
    });

    it('says the running sleeved\'s version, beside its own with --json, and exits 3 when none runs', async () => {
      await startDaemon();
      expect(await ctlCommand('version', [], { socket }, io)).to.equal(0);
      expect(out.at(-1)).to.equal(pkg.version);
      expect(await ctlCommand('version', [], { socket, json: true }, io)).to.equal(0);
      expect(JSON.parse(out.at(-1)!)).to.deep.equal({ sleeved: pkg.version, sleeve: pkg.version });
      expect(await main(['ctl', 'version', '--socket', path.join(dir, 'none.sock')], io)).to.equal(3);
    });

    it('reads how far the player is from the lyrics\' clock, as text or JSON, and says why it cannot', async () => {
      const spotify = fakePlayer('spotify', { playback: { ...deathCab, state: 'playing' } });
      spotify.probe = async () => ({ errorMs: -8, roundTripMs: 2 });
      await startDaemon({}, { players: [spotify], config: { config: { latency: { spotify: 150 } }, problems: [] } });
      expect(await ctlCommand('sync', [], { socket }, io)).to.equal(0);
      expect(await ctlCommand('sync', [], { socket, json: true }, io)).to.equal(0);
      expect(out[0]).to.equal('spotify: off by -8 ms, round trip 2 ms, latency 150 ms');
      expect(JSON.parse(out.slice(1).join('\n'))).to.deep.equal({ player: 'spotify', errorMs: -8, roundTripMs: 2, latencyMs: 150 });
      spotify.probe = async () => null;
      expect(await ctlCommand('sync', [], { socket }, io)).to.equal(1);
      expect(err.at(-1)).to.include('spotify is not playing');
    });

    it('nudges, sets and removes the offset, and lists and picks candidates', async () => {
      await startDaemon();
      expect(await ctlCommand('nudge', ['+100'], { socket }, io)).to.equal(0);
      expect(await ctlCommand('nudge', ['-250'], { socket }, io)).to.equal(0);
      expect(await ctlCommand('offset', ['0'], { socket }, io)).to.equal(0);
      expect(out).to.deep.equal(['Offset +100ms (spotify)', 'Offset -150ms (spotify)', 'No offset']);
      out.length = 0;
      // The shared one, which spotify uses without its own; reset forgets spotify's own
      expect(await ctlCommand('offset', ['2.5s'], { socket, shared: true }, io)).to.equal(0);
      expect(await ctlCommand('nudge', ['+500'], { socket }, io)).to.equal(0);
      expect(await ctlCommand('offsets', [], { socket }, io)).to.equal(0);
      expect(out.slice(0, 2)).to.deep.equal(['Offset +2500ms (shared)', 'Offset +3000ms (spotify)']);
      expect(out.slice(2)).to.have.length(2);
      expect(out[2]).to.match(/^ {2}shared: \+2500ms for lrclib:\d+$/);
      expect(out[3]).to.match(/^\* spotify: \+3000ms for lrclib:\d+$/);
      out.length = 0;
      expect(await ctlCommand('offset', ['reset'], { socket }, io)).to.equal(0);
      expect(await ctlCommand('offsets', [], { socket, json: true }, io)).to.equal(0);
      expect(out[0]).to.equal('Offset +2500ms (shared)');
      expect(JSON.parse(out[1])).to.deep.include({ offsetMs: 2500, scope: 'shared', player: 'spotify', players: {} });
      expect(await ctlCommand('offset', ['reset'], { socket, shared: true }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('No offset');
      out.length = 0;
      expect(await ctlCommand('candidates', [], { socket }, io)).to.equal(0);
      expect(out[0]).to.match(/^\*\s*1\. lrclib:\d+  lrclib: Death Cab for Cutie - Death of an Interior Decorator/);
      out.length = 0;
      expect(await ctlCommand('pick', ['1'], { socket }, io)).to.equal(0);
      expect(out[0]).to.match(/^Picked lrclib:\d+$/);
      expect(await ctlCommand('unpick', [], { socket }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('Removed the pick');
      expect(await ctlCommand('mark', ['none'], { socket }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('Marked: no correct lyrics');
      expect(await ctlCommand('unpick', [], { socket }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('Removed the pick');
      await ctlCommand('mark', ['nope'], { socket }, io).then(() => expect.fail('marked'), error => expect(error.message).to.equal('Invalid mark: nope (none or instrumental)'));
      expect(await ctlCommand('pick', ['9'], { socket }, io)).to.equal(1);
      expect(err.at(-1)).to.equal('No candidate 9; list them with sleeve ctl candidates');
      expect(await ctlCommand('pick', ['nope:1'], { socket }, io)).to.equal(1);
      expect(err.at(-1)).to.match(/^No candidate nope:1 for /);
    });

    it('changes a page\'s stylesheet variables, and refuses ones a page does not take', async () => {
      await startDaemon();
      expect(await ctlCommand('display', [], { socket, instance: 'one', style: ['--art-size=512', '--art-animation=sleeve-art-swirl'] }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('Display of one changed');
      // Refused: status 1 (3 is for sleeved not running, backdrop's contract), the reason on stderr
      expect(await ctlCommand('display', [], { socket, style: ['--now-preset=full'] }, io)).to.equal(1);
      expect(err.at(-1)).to.match(/Invalid --style: --now-preset is not a stylesheet variable/);
      expect(await ctlCommand('display', [], { socket, style: ['--art-blur'] }, io)).to.equal(1);
      expect(err.at(-1)).to.match(/Invalid --style: --art-blur is not NAME=VALUE$/);
      expect(await ctlCommand('display', [], { socket, hide: true, show: true }, io)).to.equal(1);
      expect(err.at(-1)).to.match(/Give --hide or --show, not both$/);
    });

    it('sends a change that replaces the page\'s start options with --replace', async () => {
      await startDaemon();
      expect(await ctlCommand('display', [], { socket, instance: 'one', preset: 'full', align: 'center' }, io)).to.equal(0);
      expect(await ctlCommand('display', [], { socket, instance: 'one', words: 'pop', replace: true }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('Display of one changed');
      expect(daemon!.display({})).to.deep.equal({ one: { words: 'pop', replace: true } });
      expect(await ctlCommand('display', [], { socket, instance: 'one', replace: true }, io)).to.equal(0);
      expect(daemon!.display({})).to.deep.equal({ one: { replace: true } });
    });

    it('gives the pages a preset\'s look in place of their start options, with other styles when asked', async () => {
      await startDaemon();
      expect(await presetsApplyCommand('sunamu-tinted', { socket, instance: 'one', layout: 'strip-wide', colors: 'gold' }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('sunamu-tinted on one; sleeve ctl display --instance one --reset goes back');
      expect(daemon!.display({}).one).to.deep.equal({
        replace: true, preset: 'strip', position: 'bottom-center', align: 'center', background: 'cover',
        style: { '--art-animation': 'sleeve-art-swirl-css', '--art-dim': '0', '--art-saturation': '1.5', '--art-opacity': '1', '--swirl-tint': 'cover', '--lyrics-sung-color': '#ffd479' }
      });
      // What a window shows by default is said, for the overlay, which would show neither the song nor the cover
      expect(await presetsApplyCommand('defaults', { socket }, io)).to.equal(0);
      expect(daemon!.display({})['*']).to.deep.equal({ replace: true, preset: 'minimal', background: 'cover' });
      expect(await presetsApplyCommand('defaults', { socket, background: 'clear' }, io)).to.equal(0);
      expect(daemon!.display({})['*']).to.include({ background: 'transparent' });
    });

    it('sends how the lyrics run, and sleeved refuses a direction it does not know', async () => {
      await startDaemon();
      expect(await ctlCommand('display', [], { socket, instance: 'row', direction: 'horizontal', align: 'center' }, io)).to.equal(0);
      expect(daemon!.display({})).to.deep.include({ row: { align: 'center', direction: 'horizontal' } });
      expect(await ctlCommand('display', [], { socket, direction: 'diagonal' }, io)).to.equal(1);
      expect(err.at(-1)).to.include('direction to be vertical, horizontal');
    });

    it('lays a background behind the lyrics alone, and refuses one a page does not take', async () => {
      await startDaemon();
      expect(await ctlCommand('display', [], { socket, instance: 'one', lyricsBackground: 'cover@0.5' }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('Display of one changed');
      // sleeved refuses it: status 1, and its reason on stderr
      expect(await ctlCommand('display', [], { socket, lyricsBackground: 'auto' }, io)).to.equal(1);
      expect(err.at(-1)).to.include('lyricsBackground').and.include('auto');
    });

    it('reports the lyrics shown, says what shows now, and forgets it', async () => {
      await startDaemon();
      expect(await ctlCommand('mistimed', [], { socket }, io)).to.equal(0);
      expect(out.at(-1)).to.match(/^Wrong times: lrclib:\d+; showing the words without times$/);
      expect(await ctlCommand('mistimed', [], { socket }, io)).to.equal(1);
      expect(err.at(-1)).to.equal('These lyrics have no times');
      expect(await ctlCommand('unreport', [], { socket }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('Forgot what was reported');
      expect(await ctlCommand('wrong', [], { socket }, io)).to.equal(0);
      expect(out.at(-1)).to.match(/^Wrong lyrics: lrclib:\d+; no lyrics left$/);
      expect(await ctlCommand('wrong', [], { socket }, io)).to.equal(1);
      expect(err.at(-1)).to.equal('No lyrics shown');
      expect(await ctlCommand('unreport', [], { socket }, io)).to.equal(0);
      expect(await ctlCommand('unreport', [], { socket }, io)).to.equal(0);
      expect(out.at(-1)).to.equal('Nothing reported for this track');
    });

    it('says when there is nothing to move, and refuses bad usage and a missing daemon', async () => {
      const failure = async (action: string, args: string[]) => (await ctlCommand(action, args, { socket }, io).catch(error => error)).message;
      expect(await failure('nudge', ['+100'])).to.equal(`sleeved is not running (nothing answers at ${socket})`);
      expect(await failure('jump', [])).to.equal('Unknown action: jump (nudge, offset, offsets, tap, pick, mark, unpick, wrong, mistimed, words, unreport, refresh, candidates, display, latency, sync, version, page)');
      expect(await failure('wrong', ['x'])).to.equal('Usage: sleeve ctl wrong');
      expect(await failure('nudge', [])).to.equal('Usage: sleeve ctl nudge <ms | 2.5s>');
      expect(await failure('refresh', ['x'])).to.equal('Usage: sleeve ctl refresh');
      expect(await failure('offset', ['soon'])).to.match(/^Invalid offset: soon/);
      expect(await failure('pick', ['?'])).to.match(/^Invalid candidate: \?/);
    });
  });
});
