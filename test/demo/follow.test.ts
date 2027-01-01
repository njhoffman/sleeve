import { expect } from 'chai';
import { SongFollower, GRACE_MS } from '../../src/demo/follow.ts';
import { demoResult } from '../../src/demo/song.ts';
import { DemoStage, type DemoStageOptions } from '../../src/demo/stage.ts';
import type { NowState } from '../../src/now/state.ts';
import type { DemoSong } from '../../src/protocol/messages.ts';
import { until } from '../helpers/fakeMpd.ts';
import { fakePlayers, noPlayers } from '../helpers/systemPlayers.ts';

const unsynced = () => {
  const result = demoResult();
  return { ...result, best: { ...result.best!, lyrics: { ...result.best!.lyrics, synced: false } } };
};

describe('the song the looks show over', () => {
  function follow(first: Partial<NowState> = {}) {
    const playback = fakePlayers().playback;
    let state: NowState = { playback, query: null, result: demoResult(), loading: false, error: null, ...first };
    let tell: (state: NowState) => void = () => {};
    const songs: DemoSong[] = [];
    const timers = new Map<number, { run: () => void; ms: number }>();
    let id = 0, decided = false;
    const follower = new SongFollower({ current: () => state, onChange: listener => { tell = listener; return () => { tell = () => {}; }; } }, {
      onSong: song => songs.push(song),
      setTimer: (run, ms) => { timers.set(++id, { run, ms }); return id; }, clearTimer: timer => { timers.delete(timer as number); }
    });
    void follower.decided.then(() => { decided = true; });
    const change = (next: Partial<NowState>) => { state = { ...state, ...next }; tell(state); };
    return { follower, songs, timers, change, playing: playback, paused: { ...playback, state: 'paused' as const }, decided: async () => { await Promise.resolve(); return decided; } };
  }

  it('is what plays, and the demo\'s some seconds after it stops, a short pause changing nothing', () => {
    const { songs, timers, change, paused, playing } = follow();
    expect(songs).to.deep.equal(['playing']);
    change({ playback: paused });
    expect([...timers.values()].map(({ ms }) => ms)).to.deep.equal([GRACE_MS]);
    change({ playback: paused });
    expect(timers.size, 'one wait, not begun again').to.equal(1);
    change({ playback: playing });
    expect(timers.size).to.equal(0);
    change({ playback: null });
    [...timers.values()][0].run();
    expect(songs).to.deep.equal(['playing', 'demo']);
    change({ playback: playing });
    expect(songs).to.deep.equal(['playing', 'demo', 'playing']);
  });

  it('is the demo\'s for a song without synced lyrics, once its lookup says so', () => {
    const { songs, timers, change } = follow();
    change({ result: null, loading: true });
    expect(songs).to.deep.equal(['playing']);
    change({ result: unsynced() });
    expect(songs, 'the synced ones may still come').to.deep.equal(['playing']);
    change({ loading: false });
    expect(songs).to.deep.equal(['playing', 'demo']);
    expect(timers.size).to.equal(0);
    change({ result: null });
    change({ result: demoResult() });
    expect(songs).to.deep.equal(['playing', 'demo', 'playing']);
  });

  it('is decided at once when nothing plays, else with the lookup, and never changes once closed', async () => {
    expect(await follow({ playback: null, result: null }).decided()).to.equal(true);
    const { follower, songs, change, decided } = follow({ result: null, loading: true });
    expect(await decided()).to.equal(false);
    change({ result: demoResult(), loading: false });
    expect(await decided()).to.equal(true);
    follower.close();
    change({ result: null });
    expect(songs).to.deep.equal(['playing']);
  });
});

describe('the demo\'s server with the system\'s players', () => {
  let stage: DemoStage | null = null;
  const songs: DemoSong[] = [];
  const open = async (options: DemoStageOptions) => {
    songs.length = 0;
    stage = new DemoStage({ onSong: song => songs.push(song), graceMs: 20, ...options });
    await stage.open();
    return stage;
  };
  afterEach(async () => {
    await stage?.close();
    stage = null;
  });

  it('starts over what plays, and follows it as it stops and starts', async () => {
    const players = fakePlayers();
    await open({ openPlaying: players.open });
    expect(songs, 'before the page is served').to.deep.equal(['playing']);
    players.turn('paused');
    await until(() => songs.length === 2);
    players.turn('playing');
    expect(songs).to.deep.equal(['playing', 'demo', 'playing']);
    await stage!.close();
    await stage!.close();
    expect([players.opened, players.closed]).to.deep.equal([1, 1]);
  });

  it('starts over its own song when nothing plays, or no player can be had', async () => {
    await open({ openPlaying: fakePlayers({ playing: false }).open });
    expect(songs).to.deep.equal([]);
    await stage!.close();
    await open({ openPlaying: noPlayers });
    expect(songs).to.deep.equal([]);
  });

  it('opens without waiting long for lyrics, which it shows once they are in', async () => {
    let found!: () => void;
    const players = fakePlayers({ result: () => new Promise(resolve => { found = () => resolve(demoResult()); }) });
    const began = performance.now();
    await open({ openPlaying: players.open });
    expect(performance.now() - began).to.be.within(900, 1900);
    expect(songs).to.deep.equal([]);
    found();
    await until(() => songs.length === 1);
    expect(songs).to.deep.equal(['playing']);
  });

  it('keeps a song chosen by hand, whatever the players do', async () => {
    const players = fakePlayers();
    await open({ openPlaying: players.open });
    await stage!.useSong('demo');
    players.turn('paused');
    players.turn('playing');
    await stage!.useSong('playing');
    players.turn('paused');
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(songs).to.deep.equal(['playing']);
  });
});
