import { expect } from 'chai';
import { positionAt, clockTime } from '../../src/players/clock.ts';
import { choosePlayback, PlayerHub } from '../../src/players/hub.ts';
import type { Playback } from '../../src/players/types.ts';
import { fakePlayer } from '../helpers/players.ts';

const playback = (player: string, state: Playback['state'], changedAt = 0): Playback => ({
  player, state, changedAt, positionMs: 1000, at: 0, rate: 1, track: { key: player, artist: 'A', title: 'T', durationMs: 5000 }
});

describe('choosePlayback', () => {
  it('takes the one playing, Spotify when several are', () => {
    expect(choosePlayback([playback('mpd', 'playing'), playback('spotify', 'playing')])?.player).to.equal('spotify');
    expect(choosePlayback([playback('mpd', 'playing'), playback('spotify', 'paused', 9)])?.player).to.equal('mpd');
    // Soloist before the app, which mirrors it
    expect(choosePlayback([playback('spotify', 'playing', 9), playback('soloist', 'playing')])?.player).to.equal('soloist');
    expect(choosePlayback([playback('spotify', 'playing'), playback('soloist', 'paused', 9)])?.player).to.equal('spotify');
    // Neither Spotify: the one started last, wherever it is listed
    expect(choosePlayback([playback('mpd', 'playing', 1), playback('vlc', 'playing', 5)])?.player).to.equal('vlc');
    expect(choosePlayback([playback('mpd', 'playing', 7), playback('vlc', 'playing', 5)])?.player).to.equal('mpd');
  });

  it('else the one paused most recently, never a stopped one or one without a track', () => {
    expect(choosePlayback([playback('mpd', 'paused', 5), playback('spotify', 'paused', 3)])?.player).to.equal('mpd');
    expect(choosePlayback([playback('mpd', 'stopped'), null])).to.equal(null);
    expect(choosePlayback([{ ...playback('mpd', 'playing'), track: null }])).to.equal(null);
  });
});

describe('PlayerHub', () => {
  it('passes on every change with the active playback and lists problems', async () => {
    const mpd = fakePlayer('mpd');
    const spotify = fakePlayer('spotify', { problem: 'spotify is not running' });
    const hub = new PlayerHub([mpd, spotify]);
    const seen: Array<string | null> = [];
    hub.onChange(active => seen.push(active?.player ?? null));
    hub.start();
    await hub.ready();
    mpd.set(playback('mpd', 'paused'));
    spotify.set(playback('spotify', 'playing'));
    spotify.set(null);
    expect(seen).to.deep.equal(['mpd', 'spotify', 'mpd']);
    expect(hub.problems()).to.deep.equal([{ player: 'spotify', problem: 'spotify is not running' }]);
    await hub.close();
    expect(mpd.closed && spotify.closed).to.equal(true);
  });

  it('moves the active playback back by its player\'s latency, and passes a change of it on', async () => {
    const mpd = fakePlayer('mpd');
    const hub = new PlayerHub([mpd], { latency: { mpd: 200, spotify: 50 } });
    const seen: Array<number | null> = [];
    hub.onChange(active => seen.push(active?.positionMs ?? null));
    hub.start();
    mpd.set(playback('mpd', 'playing'));
    expect(hub.active()?.positionMs).to.equal(800);
    expect(hub.activePlayer()).to.equal('mpd');
    hub.setLatency('mpd', 0);
    // Another player's: nothing to pass on
    hub.setLatency('spotify', 100);
    expect(seen).to.deep.equal([800, 1000]);
    expect(hub.latency('spotify')).to.equal(100);
    await hub.close();
  });

  it('reads the active player\'s position again, with its latency, and refuses with none to read', async () => {
    const mpd = fakePlayer('mpd');
    const vlc = fakePlayer('vlc');
    const hub = new PlayerHub([mpd, vlc], { latency: { mpd: 150 } });
    hub.start();
    await hub.probe().then(() => expect.fail('read'), error => expect(error.message).to.equal('Nothing playing'));
    mpd.set(playback('mpd', 'playing'));
    let sample: { errorMs: number; roundTripMs: number } | null = { errorMs: 12, roundTripMs: 3 };
    mpd.probe = async () => sample;
    expect(await hub.probe()).to.deep.equal({ player: 'mpd', errorMs: 12, roundTripMs: 3, latencyMs: 150 });
    sample = null;
    await hub.probe().then(() => expect.fail('read'), error => expect(error.message).to.equal('mpd is not playing'));
    mpd.set(null);
    vlc.set(playback('vlc', 'playing'));
    await hub.probe().then(() => expect.fail('read'), error => expect(error.message).to.equal('vlc cannot be read again'));
    await hub.close();
  });
});

describe('positionAt', () => {
  it('runs on at the rate while playing, stays put otherwise, within the track', () => {
    expect(positionAt(playback('mpd', 'playing'), 500)).to.equal(1500);
    expect(positionAt({ ...playback('mpd', 'playing'), rate: 2 }, 500)).to.equal(2000);
    expect(positionAt(playback('mpd', 'paused'), 500)).to.equal(1000);
    expect(positionAt(playback('mpd', 'playing'), 60_000)).to.equal(5000);
    expect(clockTime(65_999)).to.equal('1:05');
  });
});
