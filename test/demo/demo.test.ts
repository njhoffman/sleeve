import { expect } from 'chai';
import { inflateSync } from 'node:zlib';
import { rasterFormat } from '../../src/daemon/art.ts';
import { DemoArtist } from '../../src/demo/artist.ts';
import { DEMO_COVER_SIZE, demoCoverPng } from '../../src/demo/cover.ts';
import { DemoPlayer } from '../../src/demo/player.ts';
import { DEMO_DURATION_MS, DEMO_LINES, DEMO_TRACK, demoResult, timedLine } from '../../src/demo/song.ts';
import { DemoTour, type DemoState, type TourPreset } from '../../src/demo/tour.ts';
import type { DisplayRequest } from '../../src/daemon/server.ts';
import { positionAt } from '../../src/players/clock.ts';
import type { Playback } from '../../src/players/types.ts';

describe('the demo song', () => {
  it('shares a line\'s time among its words by their letters and weights, the words joined being the line', () => {
    const line = timedLine(1, 3, 'Hold on~3 me');
    expect(line.time).to.equal(1000);
    expect(line.end).to.equal(3000);
    expect(line.text).to.equal('Hold on me');
    expect(line.words!.map(word => word.text)).to.deep.equal(['Hold ', 'on ', 'me']);
    // Hold 4, on 2 x 3 = 6, me 2: 12 in all over 2 s
    expect(line.words!.map(word => word.time)).to.deep.equal([1000, 1667, 2667]);
  });

  it('has a time for every word, in order, within the song, with gaps long enough for the count-in and backing vocals', () => {
    let last = -1;
    for (const line of DEMO_LINES) {
      expect(line.words!.length, line.text).to.be.greaterThan(0);
      for (const word of line.words!) {
        expect(word.time, line.text).to.be.greaterThan(last);
        last = word.time;
      }
      expect(line.end!).to.be.greaterThan(last);
      expect(line.end!).to.be.at.most(DEMO_DURATION_MS);
    }
    expect(DEMO_LINES[0].time).to.be.at.least(5000);
    expect(DEMO_LINES.some(line => /\(.+\)/.test(line.text))).to.equal(true);
    const gaps = DEMO_LINES.slice(1).map((line, at) => line.time! - DEMO_LINES[at].end!);
    expect(gaps.filter(gap => gap >= 5000)).to.have.length.at.least(2);
  });

  it('answers as the only candidate, synced, with nothing to retry', () => {
    const result = demoResult();
    expect(result.best?.lyrics.synced).to.equal(true);
    expect(result.candidates).to.deep.equal([result.best]);
    expect(result.errors).to.deep.equal([]);
    expect(DEMO_TRACK.durationMs).to.equal(DEMO_DURATION_MS);
  });
});

describe('the demo artist', () => {
  it('has a wide picture and a portrait for the demo\'s song, and sleeved\'s own for any other', async function () {
    this.timeout(10_000);
    const artist = new DemoArtist({ pictures: () => [], lookup: async () => [] });
    for (const [kind, width, height] of [['background', 960, 540], ['portrait', 360, 360]] as const) {
      const picture = (await artist.picture(DEMO_TRACK, kind))!;
      expect(rasterFormat(picture.data)).to.equal('image/png');
      const data = Buffer.from(picture.data);
      expect([data.readUInt32BE(16), data.readUInt32BE(20)]).to.deep.equal([width, height]);
      expect(await artist.picture(DEMO_TRACK, kind)).to.equal(picture);
      expect(await artist.picture({ key: 'other', artist: 'Someone', title: 'Song' }, kind)).to.equal(null);
    }
  });
});

describe('the demo cover', () => {
  it('is a PNG of the size given that a page would be served', () => {
    const png = demoCoverPng(32);
    expect(rasterFormat(png)).to.equal('image/png');
    expect(png.readUInt32BE(16)).to.equal(32);
    expect(png.readUInt32BE(20)).to.equal(32);
    const idat = png.indexOf('IDAT');
    const rows = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    expect(rows.length).to.equal(32 * (32 * 3 + 1));
  });

  it('draws in more than one color', () => {
    const png = demoCoverPng();
    expect(png.readUInt32BE(16)).to.equal(DEMO_COVER_SIZE);
    const idat = png.indexOf('IDAT');
    const rows = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    const colors = new Set<string>();
    for (let at = 1; at < rows.length; at += 3 * 37) colors.add(rows.subarray(at, at + 3).toString('hex'));
    expect(colors.size).to.be.greaterThan(10);
  });
});

describe('the demo player', () => {
  it('plays from the start, again when the song ends, and seeks within it', async () => {
    let now = 100;
    const timers: Array<{ run: () => void; ms: number }> = [];
    const player = new DemoPlayer(DEMO_TRACK, { monotonic: () => now, setTimer: (run, ms) => { timers.push({ run, ms }); return timers.length; }, clearTimer: () => {} });
    const seen: Array<Playback | null> = [];
    player.onChange(playback => seen.push(playback));
    player.start();
    expect(seen.at(-1)).to.include({ player: 'demo', state: 'playing', positionMs: 0, at: 100, rate: 1 });
    expect(timers.at(-1)!.ms).to.equal(DEMO_DURATION_MS);
    now = 5000;
    await player.seek(70_000);
    expect(seen.at(-1)).to.include({ positionMs: 70_000, at: 5000 });
    expect(timers.at(-1)!.ms).to.equal(DEMO_DURATION_MS - 70_000);
    await player.seek(10_000_000);
    expect(seen.at(-1)!.positionMs).to.equal(DEMO_DURATION_MS - 1);
    timers.at(-1)!.run();
    expect(seen.at(-1)!.positionMs).to.equal(0);
    expect(player.active()).to.equal(seen.at(-1));
    // Held: still playing, but hardly moving, and it does not start again until the next seek
    const before = timers.length;
    player.hold(20_000);
    expect(seen.at(-1)).to.include({ state: 'playing', positionMs: 20_000 });
    expect(positionAt(seen.at(-1)!, now + 10_000)).to.be.closeTo(20_000, 20);
    expect(timers).to.have.length(before);
    await player.seek(0);
    expect(seen.at(-1)!.rate).to.equal(1);
  });
});

describe('the demo tour', () => {
  const presets: TourPreset[] = [
    { name: 'a', description: 'A', change: {} },
    { name: 'b', description: 'B', change: { words: 'pop' } },
    { name: 'c', description: 'C', change: { align: 'center', style: { '--lyrics-scale': '1.4' } } }
  ];

  function tour(start = 0) {
    const applied: DisplayRequest[] = [];
    const timers = new Map<number, { run: () => void; ms: number }>();
    let id = 0;
    const states: DemoState[] = [];
    const made = new DemoTour(presets, {
      intervalMs: 5000, start, apply: request => applied.push(request),
      setTimer: (run, ms) => { const own = ++id; timers.set(own, { run: () => { timers.delete(own); run(); }, ms }); return own; },
      clearTimer: timer => { timers.delete(timer as number); }
    });
    made.onChange(state => states.push(state));
    return { made, applied, timers, states };
  }

  it('applies each preset whole over a reset, and moves on after the interval', () => {
    const { made, applied, timers, states } = tour();
    made.start();
    expect(applied).to.deep.equal([{ reset: true }]);
    expect(states.at(-1)).to.deep.equal({ index: 0, count: 3, name: 'a', description: 'A', options: [], intervalMs: 5000, paused: false, song: 'demo' });
    expect(timers.size).to.equal(1);
    [...timers.values()][0].run();
    expect(applied.at(-1)).to.deep.equal({ reset: true, words: 'pop' });
    expect(states.at(-1)).to.include({ index: 1, name: 'b' });
    expect(states.at(-1)!.options).to.deep.equal(['--lyrics-words pop']);
    expect(timers.size).to.equal(1);
  });

  it('steps either way, wrapping around, each step a whole interval', () => {
    const { made, applied, timers } = tour(1);
    made.start();
    made.step(-2);
    expect(made.current().index).to.equal(2);
    expect(applied.at(-1)).to.deep.equal({ reset: true, align: 'center', style: { '--lyrics-scale': '1.4' } });
    made.step(1);
    expect(made.current().index).to.equal(0);
    made.step(7);
    expect(made.current().index).to.equal(1);
    expect(timers.size).to.equal(1);
    expect([...timers.values()][0].ms).to.equal(5000);
  });

  it('stops the timer while paused and keeps stepping by hand', () => {
    const { made, timers, states } = tour();
    made.start();
    made.pause(true);
    expect(timers.size).to.equal(0);
    expect(states.at(-1)!.paused).to.equal(true);
    made.step(1);
    expect(timers.size).to.equal(0);
    expect(made.current()).to.include({ index: 1, paused: true });
    const before = states.length;
    made.pause(true);
    expect(states).to.have.length(before);
    made.pause(false);
    expect(timers.size).to.equal(1);
    made.close();
    expect(timers.size).to.equal(0);
  });

  it('switches the song in the order asked, stays on a refused one, and quits through its owner', async () => {
    const asked: string[] = [];
    let refuse = false;
    let quits = 0;
    const made = new DemoTour(presets, {
      intervalMs: 5000, apply: () => {}, onQuit: () => quits++,
      useSong: async song => {
        await new Promise(resolve => setTimeout(resolve, song === 'playing' ? 20 : 0));
        if (refuse) throw new Error('no players');
        asked.push(song);
      }
    });
    const states: DemoState[] = [];
    made.onChange(state => states.push(state));
    // A quick switch there and back ends on the second, each made in turn
    await Promise.all([made.song('playing'), made.song('demo')]);
    expect(asked).to.deep.equal(['playing', 'demo']);
    expect(made.current().song).to.equal('demo');
    expect(states.map(state => state.song)).to.deep.equal(['playing', 'demo']);
    // Already there: asked for all the same, since a song chosen stays, but nothing to tell
    await made.song('demo');
    expect(asked).to.have.length(3);
    expect(states).to.have.length(2);
    // The stage's own switch is told, and asks for nothing
    made.songChanged('playing');
    made.songChanged('playing');
    expect(states.map(state => state.song)).to.deep.equal(['playing', 'demo', 'playing']);
    expect(asked).to.have.length(3);
    made.songChanged('demo');
    refuse = true;
    const error = await made.song('playing').catch(caught => caught);
    expect(error).to.be.instanceOf(Error);
    expect(made.current().song).to.equal('demo');
    made.quit();
    expect(quits).to.equal(1);
  });

  it('starts where it is told, and needs a preset', () => {
    const { made } = tour(5);
    expect(made.current().index).to.equal(2);
    expect(() => new DemoTour([], { intervalMs: 1000, apply: () => {} })).to.throw('needs a preset');
  });
});
