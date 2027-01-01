import { expect } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fetchLyrics } from '../../src/core/fetchLyrics.ts';
import { TrackPrefs } from '../../src/core/prefs.ts';
import { RemoteSession } from '../../src/daemon/remoteSession.ts';
import { SleeveDaemon } from '../../src/daemon/server.ts';
import { DemoStage } from '../../src/demo/stage.ts';
import { NowPlaying, type NowState } from '../../src/now/session.ts';
import { PlayerHub } from '../../src/players/hub.ts';
import type { Playback } from '../../src/players/types.ts';
import { until } from '../helpers/fakeMpd.ts';
import { fakePlayer, type FakePlayer } from '../helpers/players.ts';

const playing = (title: string): Playback => ({ player: 'mpd', state: 'playing', track: { key: title, artist: 'A', title, durationMs: 200_000 }, positionMs: 1000, at: performance.now(), rate: 1, changedAt: performance.now() });

describe('a session of sleeved\'s, followed from another server', () => {
  let dir: string, socketPath: string, player: FakePlayer, searches: string[], closing: Array<() => unknown>;
  const startSleeved = async () => {
    const hub = new PlayerHub([player]);
    hub.start();
    const prefs = new TrackPrefs(path.join(dir, 'sleeve.db'));
    const provider = {
      name: 'lrclib', local: false,
      search: async ({ title }: { title: string }) => {
        searches.push(title);
        return ['1', '2'].map(id => ({ provider: 'lrclib', id, track: { artist: 'A', title, durationMs: 200_000 }, lyrics: { synced: true, instrumental: false, lines: [{ time: 1000, text: `${title} ${id}` }, { time: 90_000, text: 'two' }] } }));
      }
    };
    const session = new NowPlaying(hub, { providers: [provider], lookup: fetchLyrics, prefs });
    session.start();
    await session.settled();
    const daemon = new SleeveDaemon(session, { port: null, socketPath });
    await daemon.listen();
    const close = async () => {
      session.close();
      await daemon.close();
      prefs.close();
    };
    return { session, close };
  };
  const follow = async () => {
    const remote = await RemoteSession.open({ socketPath, retryMs: 20 });
    if (!remote) throw new Error('no session');
    closing.push(() => remote.close());
    return remote;
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-remote-'));
    socketPath = path.join(dir, 'sleeved.sock');
    player = fakePlayer('mpd', { playback: playing('One') });
    searches = [];
    closing = [];
  });
  afterEach(async () => {
    for (const close of closing.reverse()) await close();
    await rm(dir, { recursive: true, force: true });
  });

  it('is none without a sleeved', async () => {
    expect(await RemoteSession.open({ socketPath })).to.equal(null);
  });

  it('shows what sleeved has, a new track never with the last one\'s lyrics', async () => {
    const sleeved = await startSleeved();
    closing.push(sleeved.close);
    const remote = await follow();
    expect(remote.current().result?.best?.lyrics.lines[0].text).to.equal('One 1');
    expect(remote.position()).to.be.closeTo(sleeved.session.position(), 50);
    expect(remote.line().index).to.equal(0);
    const states: NowState[] = [];
    remote.onChange(state => states.push(state));
    player.set(playing('Two'));
    await until(() => remote.current().result?.best?.lyrics.lines[0].text === 'Two 1');
    expect(states.filter(({ playback, result }) => playback?.track?.title === 'Two' && result?.best?.lyrics.lines[0].text.startsWith('One'))).to.deep.equal([]);
  });

  it('passes the commands on', async () => {
    const sleeved = await startSleeved();
    closing.push(sleeved.close);
    const remote = await follow();
    expect(await remote.nudge(100)).to.equal(100);
    expect(remote.offsetNow()).to.deep.equal({ offsetMs: 100, scope: 'player', player: 'mpd' });
    expect(await remote.setOffset(300, 'shared')).to.equal(100);
    expect((await remote.offsets()).shared?.ms).to.equal(300);
    expect(await remote.unoffset()).to.equal(300);
    expect(await remote.unoffset('shared')).to.equal(0);
    expect((await remote.tap()).line).to.equal('One 1');
    expect(await remote.pick({ provider: 'lrclib', id: '2' })).to.deep.equal({ provider: 'lrclib', id: '2' });
    expect(sleeved.session.current().result?.best?.id).to.equal('2');
    expect(await remote.unpick()).to.equal(true);
    expect(await remote.report('wrong')).to.deep.equal({ kind: 'wrong', ref: 'lrclib:1', next: 'lrclib:2', untimed: false });
    expect(await remote.unreport()).to.equal(true);
    expect(await remote.seek(5000)).to.equal(5000);
    expect((await remote.candidates()).candidates).to.have.length(2);
    let refused = '';
    await remote.pick({ provider: 'lrclib', id: 'none' }).catch((error: Error) => { refused = error.message; });
    expect(refused).to.contain('No candidate lrclib:none');
  });

  it('has nothing playing while sleeved is gone, and takes it up again', async () => {
    const first = await startSleeved();
    const remote = await follow();
    await first.close();
    await until(() => remote.current().playback === null);
    const second = await startSleeved();
    closing.push(second.close);
    await until(() => remote.current().playback?.track?.title === 'One');
  });

  it('serves the demo\'s page without looking anything up again', async () => {
    const sleeved = await startSleeved();
    closing.push(sleeved.close);
    const before = searches.length;
    const stages = [1, 2].map(() => new DemoStage({ env: { XDG_RUNTIME_DIR: dir }, openPlaying: async () => { const session = await follow(); return { session, close: () => session.close() }; } }));
    for (const stage of stages) {
      closing.push(() => stage.close());
      await stage.open();
    }
    player.set(playing('Two'));
    await until(() => searches.length > before);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(searches.slice(before)).to.deep.equal(['Two']);
  });
});
