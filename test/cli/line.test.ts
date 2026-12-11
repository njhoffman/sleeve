import { expect } from 'chai';
import { getEventListeners } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { LyricsResult, ScoredCandidate } from '../../src/core/types.ts';
import { lineCommand } from '../../src/cli/line.ts';
import { SleeveDaemon } from '../../src/daemon/server.ts';
import { NowPlaying } from '../../src/now/session.ts';
import { monotonic } from '../../src/players/clock.ts';
import { PlayerHub } from '../../src/players/hub.ts';
import type { Playback } from '../../src/players/types.ts';
import { until } from '../helpers/fakeMpd.ts';
import { fakePlayer, type FakePlayer } from '../helpers/players.ts';

const candidate: ScoredCandidate = {
  provider: 'fake', id: '1', track: { artist: 'A', title: 'T' }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null },
  lyrics: { synced: true, instrumental: false, lines: [{ time: 0, text: 'first' }, { time: 60, text: 'second' }, { time: 120, text: 'second' }, { time: 180, text: 'third' }] }
};
const result: LyricsResult = { best: candidate, candidates: [candidate], rejected: [], errors: [], pinned: false, offsetMs: 0 };
const playing = (positionMs: number): Playback => ({
  player: 'mpd', state: 'playing', positionMs, at: monotonic(), rate: 1, changedAt: 0, track: { key: 'k', artist: 'A', title: 'T', durationMs: 200_000 }
});

describe('sleeve line', () => {
  let folder: string, socketPath: string, stopped: AbortController, out: string[], err: string[], events: string[], running: Promise<number>;
  let daemon: SleeveDaemon | null = null, session: NowPlaying | null = null, player: FakePlayer;

  // Paused unless at the end: the lines must not run before the client is connected, however busy the machine
  async function startDaemon(position = 0, answer = result) {
    player = fakePlayer('mpd', { playback: { ...playing(position), state: 'paused' } });
    const hub = new PlayerHub([player]);
    hub.start();
    session = new NowPlaying(hub, { lookup: async () => answer });
    session.start();
    daemon = new SleeveDaemon(session, { port: null, socketPath });
    await daemon.listen();
    await session.settled();
  }

  async function stopDaemon() {
    await daemon?.close();
    session?.close();
    daemon = session = null;
  }

  const start = (between?: string) => {
    running = lineCommand({ socket: socketPath, ...(between === undefined ? {} : { between }) }, { out: text => out.push(text), err: text => err.push(text) }, { signal: stopped.signal, reconnectMs: 10, seen: event => events.push(event) });
  };

  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'sleeve-line-'));
    socketPath = path.join(folder, 'sleeved.sock');
    stopped = new AbortController();
    out = [];
    err = [];
    events = [];
  });

  afterEach(async () => {
    stopped.abort();
    await running;
    await stopDaemon();
    await rm(folder, { recursive: true, force: true });
  });

  it('prints each line as it starts, a repeated line once, and ends with the signal', async () => {
    await startDaemon();
    start();
    await until(() => out.includes('first'));
    player.set(playing(0));
    await until(() => out.includes('third'));
    expect(out).to.deep.equal(['first', 'second', 'third']);
    stopped.abort();
    expect(await running).to.equal(0);
  });

  describe('with --between', () => {
    const later = (lines: ScoredCandidate['lyrics']['lines'], synced = true): LyricsResult => {
      const best = { ...candidate, lyrics: { synced, instrumental: false, lines } };
      return { ...result, best, candidates: [best] };
    };

    it('prints it before the first line of synced lyrics', async () => {
      await startDaemon(0, later([{ time: 60_000, text: 'much later' }]));
      start('~');
      await until(() => out.length > 0);
      expect(out).to.deep.equal(['~']);
    });

    it('prints it for a blank line, and the lines around it as usual', async () => {
      await startDaemon(0, later([{ time: 0, text: 'first' }, { time: 50, text: ' ' }, { time: 100, text: 'second' }]));
      start('~');
      await until(() => out.includes('first'));
      player.set(playing(0));
      await until(() => out.includes('second'));
      expect(out).to.deep.equal(['first', '~', 'second']);
    });

    it('prints an empty line for unsynced lyrics and for none', async () => {
      await startDaemon(0, later([{ time: null, text: 'plain' }], false));
      start('~');
      await until(() => out.length > 0);
      expect(out).to.deep.equal(['']);
      await stopDaemon();
      const before = events.filter(event => event === 'reply').length;
      await startDaemon(0, { ...result, best: null, candidates: [] });
      // The new sleeved answered the subscription (after its whole greeting), and still nothing more printed
      await until(() => events.filter(event => event === 'reply').length > before);
      expect(out).to.deep.equal(['']);
    });

    it('prints an empty line without it, as ever', async () => {
      await startDaemon(0, later([{ time: 60_000, text: 'much later' }]));
      start();
      await until(() => out.length > 0);
      expect(out).to.deep.equal(['']);
    });
  });

  it('prints the word being sung with --word, and the line for lines without word times', async function () {
    this.timeout(5000);
    const lines = [
      // Each 400 ms, eight ticks: a busy machine still sees every one
      { time: 0, text: 'one two', words: [{ time: 0, text: 'one ' }, { time: 400, text: 'two' }] },
      { time: 800, text: 'plain line' },
      { time: 1200, text: 'three', words: [{ time: 1200, text: 'three' }] }
    ];
    const best = { ...candidate, lyrics: { synced: true, instrumental: false, lines } };
    await startDaemon(0, { ...result, best, candidates: [best] });
    running = lineCommand({ socket: socketPath, word: true }, { out: text => out.push(text), err: text => err.push(text) }, { signal: stopped.signal, reconnectMs: 10 });
    await until(() => out.includes('one'));
    player.set(playing(0));
    await until(() => out.includes('three'), 3000);
    expect(out).to.deep.equal(['one', 'two', 'plain line', 'three']);
  });

  it('splits the line at the word being sung with --split, saying how the lyrics are timed', async function () {
    this.timeout(5000);
    const lines = [
      { time: 0, text: 'one\ttwo', words: [{ time: 0, text: 'one\t' }, { time: 400, text: 'two' }] },
      { time: 800, text: 'plain line' },
      { time: 1200, text: 'three', words: [{ time: 1200, text: 'three' }] }
    ];
    const best = { ...candidate, lyrics: { synced: true, instrumental: false, lines } };
    await startDaemon(0, { ...result, best, candidates: [best] });
    running = lineCommand({ socket: socketPath, split: true }, { out: text => out.push(text), err: text => err.push(text) }, { signal: stopped.signal, reconnectMs: 10 });
    await until(() => out.length > 0);
    player.set(playing(0));
    await until(() => out.includes('words\tthree\t'), 3000);
    // Tabs in the lyrics as spaces; a line without word times all rest, though the lyrics have some
    expect(out).to.deep.equal(['words\tone \ttwo', 'words\tone two\t', 'words\t\tplain line', 'words\tthree\t']);
    const handlers = process.listenerCount('SIGTERM');
    await lineCommand({ split: true, word: true }, { out: () => {}, err: () => {} }).then(() => expect.fail('ran'), error => expect(error.message).to.equal('--split and --word do not go together'));
    expect(process.listenerCount('SIGTERM')).to.equal(handlers);
  });

  it('gives lines-only lyrics as lines with --split, --between\'s text before the first, and nothing for unsynced ones', async function () {
    this.timeout(5000);
    await startDaemon(0, { ...result, best: { ...candidate, lyrics: { ...candidate.lyrics, lines: [{ time: 100_000, text: 'late' }] } } });
    running = lineCommand({ socket: socketPath, split: true, between: '...' }, { out: text => out.push(text), err: text => err.push(text) }, { signal: stopped.signal, reconnectMs: 10 });
    await until(() => out.length > 0);
    player.set(playing(100_500));
    await until(() => out.length > 1);
    expect(out).to.deep.equal(['lines\t\t...', 'lines\t\tlate']);
    await stopDaemon();
    stopped.abort();
    await running;
    stopped = new AbortController();
    out.length = 0;
    const plain = { ...candidate, lyrics: { synced: false, instrumental: false, lines: [{ time: null, text: 'words' }] } };
    await startDaemon(0, { ...result, best: plain, candidates: [plain] });
    running = lineCommand({ socket: socketPath, split: true }, { out: text => out.push(text), err: text => err.push(text) }, { signal: stopped.signal, reconnectMs: 10, seen: event => events.push(event) });
    await until(() => events.includes('reply'));
    expect(out.filter(Boolean)).to.deep.equal([]);
  });

  it('waits for sleeved, saying so once, and clears the line when it goes away and follows it back', async () => {
    start();
    await until(() => err.length > 0);
    // Three tries more, said once
    await until(() => events.filter(event => event === 'retry').length >= 4);
    expect(err).to.have.length(1);
    expect(err[0]).to.include(socketPath);
    expect(out).to.deep.equal([]);

    await startDaemon(190);
    await until(() => out.includes('third'));
    await stopDaemon();
    await until(() => out.at(-1) === '');

    await startDaemon(190);
    await until(() => out.at(-1) === 'third');
    // One listener on the stop signal, the live connection's: none left from the one before
    expect(getEventListeners(stopped.signal, 'abort')).to.have.length(1);
  });
});
