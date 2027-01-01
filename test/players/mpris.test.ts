import { expect } from 'chai';
import { positionAt } from '../../src/players/clock.ts';
import { MprisPlayer, NO_TRACK, sameIdOtherSong, spotifyIdOf, trackFromMetadata, type MprisBus, type MprisProxy, type Properties } from '../../src/players/mpris.ts';
import type { Playback } from '../../src/players/types.ts';
import { until } from '../helpers/fakeMpd.ts';

const metadata = (id: string, title = 'California') => ({
  'mpris:trackid': `/com/spotify/track/${id}`, 'mpris:length': 258_004_000, 'xesam:album': 'California',
  'xesam:artist': ['The Lagoons'], 'xesam:title': title, 'xesam:url': `https://open.spotify.com/track/${id}`
});
const ID1 = '68Ipi52o5m2zBeQVn9Tezf';
const ID2 = '08OTqB3xjsLa5EZb9Fu2Lw';

// A session bus with one player whose properties, position and name owner the test controls
function fakeBus(initial: Properties) {
  let owned = true;
  let positionUs = Number(initial.Position ?? 0);
  const props: Properties = { ...initial };
  let nameListener: (owned: boolean) => void = () => {};
  // Every MPRIS bus name there (for a wildcard), what comes and goes, and the names opened
  let names: string[] = [];
  let namesListener: (name: string, owned: boolean) => void = () => {};
  const opened: string[] = [];
  const changed: Array<(changed: Properties) => void> = [];
  const seeked: Array<(positionUs: number) => void> = [];
  const setPositions: Array<{ trackId: string; us: number }> = [];
  // How position() answers: at once (as a local player mostly does), never (late: held until the test lets it go), or
  // with an error
  let answer: 'now' | 'late' | 'fail' = 'now';
  const held: Array<() => void> = [];
  // properties() held too, when a test asks, to let the owner go while attach waits on it
  let holdProperties = false;
  const heldProperties: Array<{ answer: () => void; fail: () => void }> = [];
  const bus: MprisBus = {
    async watchName(_name, listener) { nameListener = listener; return owned; },
    async watchNames(listener) { namesListener = listener; return [...names]; },
    async open(name): Promise<MprisProxy> {
      opened.push(name);
      return {
        properties: () => holdProperties
          ? new Promise<Properties>((resolve, reject) => {
            heldProperties.push({ answer: () => resolve({ ...props, Position: positionUs }), fail: () => reject(new Error('org.freedesktop.DBus.Error.ServiceUnknown')) });
          })
          : Promise.resolve({ ...props, Position: positionUs }),
        position: () => answer === 'now' ? Promise.resolve(positionUs)
          : answer === 'fail' ? Promise.reject(new Error('no position'))
          : new Promise<number>(resolve => { held.push(() => resolve(positionUs)); }),
        setPosition: async (trackId, us) => {
          setPositions.push({ trackId, us });
          positionUs = us;
        },
        onChanged: listener => { changed.push(listener); },
        onSeeked: listener => { seeked.push(listener); },
        close: () => { changed.length = 0; seeked.length = 0; }
      };
    },
    close() {}
  };
  return {
    bus,
    setPositions,
    setPosition(us: number) { positionUs = us; },
    answer(how: 'now' | 'late' | 'fail') { answer = how; },
    release() { for (const resolve of held.splice(0)) resolve(); },
    holdProperties() { holdProperties = true; },
    propertiesAsked: () => heldProperties.length,
    answerProperties() { holdProperties = false; for (const each of heldProperties.splice(0)) each.answer(); },
    failProperties() { holdProperties = false; for (const each of heldProperties.splice(0)) each.fail(); },
    change(values: Properties) { Object.assign(props, values); for (const listener of changed) listener(values); },
    seek(us: number) { positionUs = us; for (const listener of seeked) listener(us); },
    owner(now: boolean) { owned = now; nameListener(now); },
    opened,
    setNames(list: string[]) { names = list; },
    appear(name: string) { names.push(name); namesListener(name, true); },
    vanish(name: string) { names = names.filter(each => each !== name); namesListener(name, false); }
  };
}

describe('MprisPlayer', () => {
  let time: number, player: MprisPlayer;
  beforeEach(() => { time = 100; });
  afterEach(async () => { await player?.close(); });

  const open = async (bus: MprisBus) => {
    player = new MprisPlayer(bus, 'spotify', { now: () => time, resyncMs: 0, settleMs: 0 });
    player.start();
    await player.ready();
    await until(() => player.current() !== null);
  };

  it('reads the position once against the running clock, leaving the clock alone, only while playing', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 10_000_000 });
    await open(fake.bus);
    // 2 s on the player is at 12.050 s; the answer takes 10 ms, so the clock's 12.005 s at its middle
    time = 2100;
    fake.setPosition(12_050_000);
    fake.answer('late');
    const probed = player.probe();
    await Promise.resolve();
    time = 2110;
    fake.release();
    expect(await probed).to.deep.equal({ errorMs: 45, roundTripMs: 10 });
    expect(player.current()).to.include({ positionMs: 10_000, at: 100 });
    fake.answer('now');
    fake.change({ PlaybackStatus: 'Paused' });
    expect(await player.probe()).to.equal(null);
  });

  it('reads the track, state and position of a running player', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 121_644_000 });
    await open(fake.bus);
    expect(player.current()).to.deep.equal({
      player: 'spotify', state: 'playing', positionMs: 121_644, at: 100, rate: 1, changedAt: 100,
      track: { key: `/com/spotify/track/${ID1}`, artist: 'The Lagoons', title: 'California', album: 'California', durationMs: 258_004, spotifyId: ID1 }
    });
  });

  it('keeps the clock where it was on pause, resume and rate changes, before the player answers or when it fails', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 10_000_000 });
    await open(fake.bus);
    fake.answer('late');
    // Paused 4 s after the sample: at 14 s, not back at 10 s
    time = 4_100;
    fake.change({ PlaybackStatus: 'Paused' });
    expect(player.current()).to.include({ state: 'paused', positionMs: 14_000, at: 4_100 });
    // Resumed after 2 minutes paused: still 14 s, not 2 minutes on
    time = 124_100;
    fake.change({ PlaybackStatus: 'Playing' });
    expect(positionAt(player.current()!, 124_100)).to.equal(14_000);
    expect(positionAt(player.current()!, 126_100)).to.equal(16_000);
    // Double speed from 18 s on: the 4 s before at the old rate
    time = 128_100;
    fake.change({ Rate: 2 });
    expect(player.current()).to.include({ positionMs: 18_000, rate: 2 });
    expect(positionAt(player.current()!, 129_100)).to.equal(20_000);
    // A failed resync leaves it right
    fake.answer('fail');
    time = 130_100;
    fake.change({ PlaybackStatus: 'Paused' });
    await new Promise(resolve => setImmediate(resolve));
    expect(player.current()).to.include({ state: 'paused', positionMs: 22_000 });
    // The player's own answer, when it comes, still wins
    fake.setPosition(22_500_000);
    fake.release();
    await until(() => player.current()!.positionMs === 22_500);
  });

  it('stamps a resync at the middle of its round trip, and leaves the clock alone for jitter under 30 ms', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 10_000_000 });
    player = new MprisPlayer(fake.bus, 'spotify', { now: () => time, resyncMs: 0, settleMs: 0 });
    player.start();
    await player.ready();
    await until(() => player.current() !== null);
    const resync = (player as unknown as { resync(): Promise<void> }).resync.bind(player);
    // 20 ms of jitter: kept as it was
    time = 1100;
    fake.setPosition(11_020_000);
    await resync();
    expect(player.current()).to.include({ positionMs: 10_000, at: 100 });
    // 200 ms off, the answer taking 100 ms: stamped at its middle
    fake.answer('late');
    time = 2100;
    fake.setPosition(12_200_000);
    const pending = resync();
    await new Promise(resolve => setImmediate(resolve));
    time = 2200;
    fake.release();
    await pending;
    expect(player.current()).to.include({ positionMs: 12_200, at: 2150 });
  });

  it('seeks with the track id in microseconds, and reads the position back', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 1_000_000 });
    await open(fake.bus);
    time = 200;
    await player.seek(61_500);
    expect(fake.setPositions).to.deep.equal([{ trackId: `/com/spotify/track/${ID1}`, us: 61_500_000 }]);
    expect(player.current()).to.include({ positionMs: 61_500, at: 200 });
  });

  it('refuses to seek when the player says it cannot, or has no track id', async () => {
    const refused = async () => player.seek(1000).then(() => '', error => String(error));
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), CanSeek: false });
    await open(fake.bus);
    expect(await refused()).to.include('cannot seek');
    fake.change({ CanSeek: true, Metadata: { 'xesam:title': 'No id' } });
    expect(await refused()).to.include('no track to seek in');
    expect(fake.setPositions).to.deep.equal([]);
  });

  it('follows seeks, pauses and new tracks, reading the position again', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 1_000_000 });
    await open(fake.bus);
    const seen: Array<Playback | null> = [];
    player.onChange(playback => seen.push(playback));
    time = 200;
    fake.seek(90_000_000);
    expect(seen.at(-1)).to.deep.include({ positionMs: 90_000, at: 200, changedAt: 100 });

    time = 300;
    fake.setPosition(95_000_000);
    fake.change({ PlaybackStatus: 'Paused' });
    await until(() => seen.at(-1)?.positionMs === 95_000);
    expect(seen.at(-1)).to.deep.include({ state: 'paused', changedAt: 300 });

    time = 400;
    fake.setPosition(0);
    fake.change({ PlaybackStatus: 'Playing', Metadata: metadata(ID2, 'Hot Blur') });
    await until(() => seen.at(-1)?.track?.spotifyId === ID2);
    expect(seen.at(-1)).to.deep.include({ state: 'playing', positionMs: 0, changedAt: 400 });
  });

  it('has no playback while the player is not running, and picks it up when it starts', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Metadata: metadata(ID1) });
    fake.owner(false);
    player = new MprisPlayer(fake.bus, 'spotify', { now: () => time, resyncMs: 0, settleMs: 0 });
    player.start();
    await player.ready();
    expect(player.current()).to.equal(null);
    expect(player.problem()).to.equal('spotify is not running');
    // A player followed unasked
    const other = fakeBus({});
    other.owner(false);
    const extra = new MprisPlayer(other.bus, 'soloist', { optional: true });
    extra.start();
    await extra.ready();
    expect(extra.problem()).to.equal(null);
    await extra.close();
    fake.owner(true);
    await until(() => player.current() !== null);
    expect(player.problem()).to.equal(null);
    fake.owner(false);
    expect(player.current()).to.equal(null);
  });

  it('follows the newest player a wildcard name matches, and the next newest when it goes', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    const first = 'org.mpris.MediaPlayer2.firefox.instance_1_10';
    const second = 'org.mpris.MediaPlayer2.firefox.instance_1_88';
    fake.setNames(['org.mpris.MediaPlayer2.spotify', first, 'org.mpris.MediaPlayer2.playerctld']);
    player = new MprisPlayer(fake.bus, 'firefox*', { now: () => time, resyncMs: 0, settleMs: 0 });
    expect(player.name).to.equal('firefox');
    player.start();
    await player.ready();
    expect(fake.opened).to.deep.equal([first]);
    expect(player.current()).to.deep.include({ player: 'firefox', state: 'playing' });

    // A newer one: the one followed stays, until it goes
    fake.appear(second);
    await new Promise(resolve => setImmediate(resolve));
    expect(fake.opened).to.deep.equal([first]);
    fake.vanish(first);
    await until(() => fake.opened.length === 2);
    expect(fake.opened[1]).to.equal(second);
    await until(() => player.current()?.state === 'playing');

    // Others are not followed, and none left is no playback
    fake.appear('org.mpris.MediaPlayer2.vlc');
    fake.vanish(second);
    await until(() => player.current() === null);
    expect(player.problem()).to.equal('no firefox* is running');
    expect(fake.opened).to.have.length(2);
  });

  it('passes a wildcard\'s newest match that fails to attach over for an older one that answers', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    const older = 'org.mpris.MediaPlayer2.firefox.instance_1_10';
    const newer = 'org.mpris.MediaPlayer2.firefox.instance_1_88';
    fake.setNames([older, newer]);
    fake.holdProperties();
    player = new MprisPlayer(fake.bus, 'firefox*', { now: () => time, resyncMs: 0, settleMs: 0, attachRetryMs: 2 });
    player.start();
    await until(() => fake.propertiesAsked() === 1);
    fake.failProperties();
    await until(() => player.current() !== null);
    expect(fake.opened).to.deep.equal([newer, older]);
  });

  it('stays detached when the player goes while it is being read, whether the read answers or fails', async () => {
    for (const ending of ['answerProperties', 'failProperties'] as const) {
      const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
      fake.holdProperties();
      const emitted: unknown[] = [];
      player = new MprisPlayer(fake.bus, 'spotify', { now: () => time, resyncMs: 1000, settleMs: 0 });
      player.onChange(playback => emitted.push(playback));
      player.start();
      await until(() => fake.propertiesAsked() === 1);
      fake.owner(false);
      fake[ending]();
      await player.ready();
      await new Promise(resolve => setImmediate(resolve));
      expect(player.current()).to.equal(null);
      expect(player.problem()).to.equal('spotify is not running');
      expect(emitted.filter(Boolean)).to.deep.equal([]);
      await player.close();
    }
  });

  it('attaches again to a plain name that went and came back while it was read, or whose read failed', async () => {
    // Gone and back while properties() is out: the attach the return joined goes stale, and one more follows
    const back = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    back.holdProperties();
    player = new MprisPlayer(back.bus, 'spotify', { now: () => time, resyncMs: 0, settleMs: 0, attachRetryMs: 10 });
    player.start();
    await until(() => back.propertiesAsked() === 1);
    back.owner(false);
    back.owner(true);
    back.answerProperties();
    await until(() => player.current() !== null);
    expect(player.current()!.state).to.equal('playing');
    await player.close();
    // A read that fails while the name is still owned (a player starting up) is tried again
    const slow = fakeBus({ PlaybackStatus: 'Paused', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    slow.holdProperties();
    player = new MprisPlayer(slow.bus, 'spotify', { now: () => time, resyncMs: 0, settleMs: 0, attachRetryMs: 10 });
    player.start();
    await until(() => slow.propertiesAsked() === 1);
    slow.failProperties();
    await until(() => player.current() !== null);
    expect(player.current()!.state).to.equal('paused');
    expect(slow.opened).to.have.length(2);
  });

  it('stops trying a player that never answers after a few tries, and starts again when it comes back', async () => {
    const stuck = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    player = new MprisPlayer(stuck.bus, 'spotify', { now: () => time, resyncMs: 0, settleMs: 0, attachRetryMs: 2 });
    // Each read failed, and the next one held at once (before any retry can run) to be failed in turn
    const fail = async () => {
      await until(() => stuck.propertiesAsked() === 1);
      stuck.failProperties();
      stuck.holdProperties();
    };
    stuck.holdProperties();
    player.start();
    for (let tries = 0; tries < 5; tries++) await fail();
    // Waits of 2, 4, 8 and 16 ms between them, and none after the fifth
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(stuck.opened).to.have.length(5);
    expect(stuck.propertiesAsked()).to.equal(0);
    expect(player.current()).to.equal(null);
    // Gone and back: tried again
    stuck.answerProperties();
    stuck.owner(false);
    stuck.owner(true);
    await until(() => player.current() !== null);
    expect(stuck.opened).to.have.length(6);
  });

  it('goes on to the next match when the one being read goes', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    const first = 'org.mpris.MediaPlayer2.firefox.instance_1_10';
    const second = 'org.mpris.MediaPlayer2.firefox.instance_1_88';
    fake.setNames([second, first]);
    fake.holdProperties();
    player = new MprisPlayer(fake.bus, 'firefox*', { now: () => time, resyncMs: 0, settleMs: 0 });
    player.start();
    await until(() => fake.propertiesAsked() === 1);
    expect(fake.opened).to.deep.equal([first]);
    fake.vanish(first);
    fake.answerProperties();
    await until(() => fake.opened.length === 2);
    expect(fake.opened[1]).to.equal(second);
    await until(() => player.current()?.state === 'playing');
    expect(player.problem()).to.equal(null);
  });

  it('sends no playback for a change to nothing a playback holds', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0, Volume: 1, CanSeek: true });
    await open(fake.bus);
    const emitted: unknown[] = [];
    player.onChange(playback => emitted.push(playback));
    fake.change({ Volume: 0.4 });
    fake.change({ CanSeek: false, Shuffle: true });
    await new Promise(resolve => setImmediate(resolve));
    expect(emitted).to.deep.equal([]);
    fake.change({ PlaybackStatus: 'Paused' });
    await until(() => emitted.length > 0);
    expect(emitted.at(-1)).to.deep.include({ state: 'paused' });
  });

  it('starts with no match and takes the first to appear', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Paused', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    player = new MprisPlayer(fake.bus, 'chromium*', { now: () => time, resyncMs: 0, settleMs: 0 });
    player.start();
    await player.ready();
    expect(player.problem()).to.equal('no chromium* is running');
    fake.appear('org.mpris.MediaPlayer2.chromium.instance42');
    await until(() => player.current()?.state === 'paused');
    expect(player.problem()).to.equal(null);
  });

  it('reports a bus it cannot reach', async () => {
    const bus = { watchName: async () => { throw new Error('no session bus'); } } as unknown as MprisBus;
    player = new MprisPlayer(bus, 'spotify');
    player.start();
    await player.ready();
    expect(player.problem()).to.equal('no session bus');
  });

  it('asks what plays next again when it gave nothing or failed, once, and keeps the answer', async () => {
    for (const first of [async () => null, async () => { throw new Error('musicman failed'); }]) {
      const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
      let asked = 0;
      const each = new MprisPlayer(fake.bus, 'spotify', {
        now: () => time, resyncMs: 0, settleMs: 0, nextDelayMs: 0, nextRetryMs: 20,
        next: () => (++asked === 1 ? first() : Promise.resolve({ key: 'n', artist: 'A', title: 'Next' }))
      });
      try {
        each.start();
        await until(() => each.current()?.next?.title === 'Next');
        expect(asked).to.equal(2);
      } finally {
        await each.close();
      }
    }
  });

  it('asks what plays next again near the end, when the queue may have changed', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    let asked = 0;
    player = new MprisPlayer(fake.bus, 'spotify', {
      now: () => time, resyncMs: 0, settleMs: 0, nextDelayMs: 0, nextEndMs: 30_000,
      next: async () => ({ key: `n${++asked}`, artist: 'A', title: `Next ${asked}` })
    });
    player.start();
    await until(() => player.current()?.next?.title === 'Next 1');
    const durationMs = player.current()!.track!.durationMs!;
    // Into the last 30 s: the seek is when it is planned anew
    time += 60_000;
    fake.seek((durationMs - 20_000) * 1000);
    await until(() => player.current()?.next?.title === 'Next 2');
    fake.seek((durationMs - 10_000) * 1000);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(asked).to.equal(2);
  });

  it('asks nothing for tracks skipped past', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    const asked: string[] = [];
    player = new MprisPlayer(fake.bus, 'spotify', {
      now: () => time, resyncMs: 0, settleMs: 0, nextDelayMs: 150,
      next: async track => { asked.push(track.key); return null; }
    });
    player.start();
    await player.ready();
    fake.change({ Metadata: metadata(ID2, 'Other') });
    await until(() => asked.length > 0);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(asked).to.deep.equal([`/com/spotify/track/${ID2}`]);
  });

  it('gives what plays next with the playback once asked, once per track, and drops an answer for a track gone', async () => {
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: metadata(ID1), Position: 0 });
    const asked: string[] = [];
    const answers = new Map<string, (track: { key: string; artist: string; title: string; isrc?: string } | null) => void>();
    player = new MprisPlayer(fake.bus, 'spotify', {
      now: () => time, resyncMs: 0, settleMs: 0, nextDelayMs: 0,
      next: track => { asked.push(track.key); return new Promise(resolve => answers.set(track.key, resolve)); }
    });
    player.start();
    await player.ready();
    await until(() => answers.has(`/com/spotify/track/${ID1}`));
    expect(player.current()!.next).to.equal(undefined);
    answers.get(`/com/spotify/track/${ID1}`)!({ key: `/com/spotify/track/${ID2}`, artist: 'A', title: 'Next', isrc: 'GBAYE0000351' });
    expect(player.current()!.track!.isrc).to.equal(undefined);
    await until(() => player.current()?.next?.title === 'Next');
    // A change that is not a new track keeps it, and does not ask again
    fake.change({ PlaybackStatus: 'Paused' });
    await until(() => player.current()?.state === 'paused');
    expect(player.current()!.next?.title).to.equal('Next');
    expect(asked).to.have.length(1);

    // The next track: with the ISRC the queue gave for it, which MPRIS does not; asked again; the old answer, coming
    // late, is dropped
    fake.change({ PlaybackStatus: 'Playing', Metadata: metadata(ID2, 'Other') });
    await until(() => answers.has(`/com/spotify/track/${ID2}`));
    expect(player.current()!.next).to.equal(undefined);
    expect(player.current()!.track!.isrc).to.equal('GBAYE0000351');
    const shown: Array<string | undefined> = [];
    player.onChange(playback => shown.push(playback?.next?.title));
    answers.get(`/com/spotify/track/${ID1}`)!({ key: 'late', artist: 'A', title: 'Late' });
    // The current track's answer after it: once that shows, the late one has been handled before it, and dropped
    answers.get(`/com/spotify/track/${ID2}`)!({ key: 'now', artist: 'A', title: 'Now' });
    await until(() => player.current()?.next !== undefined);
    expect(player.current()!.next?.title).to.equal('Now');
    expect(shown).to.not.include('Late');
    expect(asked).to.deep.equal([`/com/spotify/track/${ID1}`, `/com/spotify/track/${ID2}`]);
  });

  it('tells songs apart by their url, or artist and title, when the player sends one track id for all', async () => {
    // As a browser might: one id, whatever plays
    const song = (title: string, url?: string) => ({ 'mpris:trackid': '/org/example/Track/1', 'xesam:title': title, 'xesam:artist': ['A'], ...(url ? { 'xesam:url': url } : {}) });
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: song('First', 'https://example.com/1'), Position: 0 });
    await open(fake.bus);
    expect(player.current()!.track!.key).to.equal('/org/example/Track/1');
    const seen: Array<Playback | null> = [];
    player.onChange(playback => seen.push(playback));
    time = 200;
    fake.change({ Metadata: song('Second', 'https://example.com/2') });
    await until(() => seen.at(-1)?.track?.title === 'Second');
    expect(seen.at(-1)).to.deep.include({ changedAt: 200 });
    expect(seen.at(-1)!.track!.key).to.equal('https://example.com/2 A - Second');
    // From then on by the song: a third without a url, by artist and title
    time = 300;
    fake.change({ Metadata: song('Third') });
    await until(() => seen.at(-1)?.track?.title === 'Third');
    expect(seen.at(-1)).to.deep.include({ changedAt: 300 });
    expect(seen.at(-1)!.track!.key).to.equal('A - Third');
    // Internet radio: one id and one url, the song in the title
    time = 400;
    fake.change({ Metadata: song('Fourth', 'https://radio/stream') });
    await until(() => seen.at(-1)?.track?.title === 'Fourth');
    fake.change({ Metadata: song('Fifth', 'https://radio/stream') });
    await until(() => seen.at(-1)?.track?.title === 'Fifth');
    expect(seen.at(-1)!.track!.key).to.equal('https://radio/stream A - Fifth');
  });

  it('waits for a song told apart by its fields to settle, so one that comes in pieces is one track', async () => {
    const piece = (fields: Record<string, unknown>) => ({ 'mpris:trackid': NO_TRACK, 'xesam:url': 'https://radio/stream', ...fields });
    const fake = fakeBus({ PlaybackStatus: 'Playing', Rate: 1, Metadata: piece({ 'xesam:title': 'One', 'xesam:artist': ['A'] }), Position: 0 });
    player = new MprisPlayer(fake.bus, 'radio', { now: () => time, resyncMs: 0, settleMs: 30 });
    player.start();
    await player.ready();
    await until(() => player.current() !== null);
    const keys: Array<string | undefined> = [];
    player.onChange(playback => keys.push(playback?.track?.key));
    fake.change({ Metadata: piece({ 'xesam:title': 'Two' }) });
    fake.change({ Metadata: piece({ 'xesam:title': 'Two', 'xesam:artist': ['B'] }) });
    await until(() => player.current()?.track?.title === 'Two');
    expect(keys.filter(key => key !== 'https://radio/stream A - One')).to.deep.equal(['https://radio/stream B - Two']);
  });

  it('reads NoTrack as no id, and one id for one song as its key', () => {
    expect(trackFromMetadata({ 'mpris:trackid': NO_TRACK, 'xesam:title': 'T', 'xesam:url': 'https://example.com/t' })!.key).to.equal('https://example.com/t T');
    expect(trackFromMetadata({ 'mpris:trackid': NO_TRACK, 'xesam:title': 'T', 'xesam:artist': 'A' })!.key).to.equal('A - T');
    expect(trackFromMetadata({ 'mpris:trackid': NO_TRACK, 'xesam:title': 'T', 'xesam:url': 'file:///music/t.mp3' })!.key).to.equal('file:///music/t.mp3');
    expect(trackFromMetadata(metadata(ID1), false)!.key).to.match(new RegExp(`^https://open.spotify.com/track/${ID1} `));
    expect(sameIdOtherSong(metadata(ID1), metadata(ID1, 'Renamed'))).to.equal(true);
    expect(sameIdOtherSong(metadata(ID1), metadata(ID2))).to.equal(false);
    expect(sameIdOtherSong(metadata(ID1), { ...metadata(ID1), 'mpris:artUrl': 'https://i.scdn.co/image/x' })).to.equal(false);
    expect(sameIdOtherSong({ 'mpris:trackid': NO_TRACK, 'xesam:title': 'A' }, { 'mpris:trackid': NO_TRACK, 'xesam:title': 'B' })).to.equal(false);
  });

  it('reads metadata from other players: local files, missing fields', () => {
    expect(trackFromMetadata({ 'xesam:url': 'file:///music/a%20b.flac', 'xesam:title': 'AB', 'xesam:artist': ['X', 'Y'] }))
      .to.deep.equal({ key: 'file:///music/a%20b.flac', artist: 'X, Y', title: 'AB', file: '/music/a b.flac' });
    expect(trackFromMetadata({})).to.equal(null);
    expect(trackFromMetadata(null)).to.equal(null);
    // The cover, when the player names one over https or as a file
    expect(trackFromMetadata({ 'xesam:title': 'T', 'mpris:artUrl': 'https://i.scdn.co/image/ab67' })!.artUrl).to.equal('https://i.scdn.co/image/ab67');
    expect(trackFromMetadata({ 'xesam:title': 'T', 'mpris:artUrl': 'file:///tmp/cover.png' })!.artUrl).to.equal('file:///tmp/cover.png');
    expect(trackFromMetadata({ 'xesam:title': 'T', 'mpris:artUrl': 'http://example.com/a.jpg' })!.artUrl).to.equal(undefined);
    expect(spotifyIdOf(`spotify:track:${ID1}`)).to.equal(ID1);
    expect(spotifyIdOf('/org/mpris/MediaPlayer2/TrackList/NoTrack')).to.equal(undefined);
  });
});
