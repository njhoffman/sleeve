import { expect } from 'chai';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fetchLyrics } from '../../src/core/fetchLyrics.ts';
import { TrackPrefs } from '../../src/core/prefs.ts';
import type { LyricsResult, ScoredCandidate, TrackQuery } from '../../src/core/types.ts';
import { lineAt, NowPlaying, queryForPlayback, takeLater, type NowState } from '../../src/now/session.ts';
import { PlayerHub } from '../../src/players/hub.ts';
import type { MusicmanLibrary } from '../../src/players/musicman.ts';
import type { Playback, PlayingTrack } from '../../src/players/types.ts';
import { until } from '../helpers/fakeMpd.ts';
import { writeTaggedMp3 } from '../helpers/id3.ts';
import { fakePlayer } from '../helpers/players.ts';

const best: ScoredCandidate = {
  provider: 'lrclib', id: '1', track: { artist: 'A', title: 'T' }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null },
  lyrics: { synced: true, instrumental: false, lines: [{ time: 1000, text: 'one' }, { time: 3000, text: 'two' }] }
};
const result = (offsetMs = 0): LyricsResult => ({ best, candidates: [best], rejected: [], errors: [], pinned: false, offsetMs });
const spotifyTrack: PlayingTrack = { key: 'sp1', artist: 'A', title: 'T', album: 'Al', durationMs: 200_000, spotifyId: 'sp1' };
const library = (durationMs?: number) => ({ fileFor: (id: string) => id === 'sp1' ? { file: '/nowhere/a.mp3', ...(durationMs ? { durationMs } : {}) } : null }) as unknown as MusicmanLibrary;

describe('queryForPlayback', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-now-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('asks for a local file by its own tags and length', async () => {
    const file = await writeTaggedMp3(path.join(dir, 'a.mp3'), { artist: 'Tagged', title: 'Song', isrc: 'USRC17607839' });
    const query = await queryForPlayback({ key: file, artist: 'MPD says', title: 'other', file });
    expect(query).to.deep.include({ artist: 'Tagged', title: 'Song', isrc: 'USRC17607839', path: file });
    expect(query!.durationMs).to.be.within(2900, 3100);
  });

  it('falls back to what the player says when the file cannot be read', async () => {
    expect(await queryForPlayback({ key: 'k', artist: 'A', title: 'T', durationMs: 1000, file: '/nowhere/a.mp3' }))
      .to.deep.equal({ artist: 'A', title: 'T', durationMs: 1000, path: '/nowhere/a.mp3' });
    expect(await queryForPlayback({ key: 'k', artist: '', title: 'T', file: '/nowhere/a.mp3' })).to.equal(null);
    expect(await queryForPlayback({ key: 'k', artist: '', title: 'T' })).to.equal(null);
  });

  it('asks for a Spotify track by the ISRC its queue gave, beside its id', async () => {
    expect(await queryForPlayback({ ...spotifyTrack, isrc: 'USA2P1912345' })).to.deep.include({ spotifyId: 'sp1', isrc: 'USA2P1912345' });
  });

  it('gives a Spotify track its library file only when the lengths agree', async () => {
    const plain = { artist: 'A', title: 'T', album: 'Al', durationMs: 200_000, spotifyId: 'sp1' };
    expect(await queryForPlayback(spotifyTrack)).to.deep.equal(plain);
    expect(await queryForPlayback(spotifyTrack, { library: library(201_500) })).to.deep.equal({ ...plain, path: '/nowhere/a.mp3' });
    expect(await queryForPlayback(spotifyTrack, { library: library(203_000) })).to.deep.equal(plain);
    expect(await queryForPlayback(spotifyTrack, { library: library() })).to.deep.equal({ ...plain, path: '/nowhere/a.mp3' });
  });
});

describe('lineAt', () => {
  it('finds the line playing, shifted by the offset', () => {
    expect(lineAt(result(), 500)).to.deep.equal({ index: -1, line: null, time: null });
    expect(lineAt(result(), 1000)).to.deep.include({ index: 0, time: 1000 });
    expect(lineAt(result(), 9000)).to.deep.include({ index: 1, time: 3000 });
    expect(lineAt(result(500), 1200)).to.deep.equal({ index: -1, line: null, time: null });
    expect(lineAt(result(-500), 2600)).to.deep.include({ index: 1, time: 2500 });
    expect(lineAt(null, 1000).index).to.equal(-1);
    expect(lineAt({ ...result(), best: { ...best, lyrics: { ...best.lyrics, synced: false } } }, 5000).index).to.equal(-1);
  });
});

describe('NowPlaying', () => {
  const playing = (track: PlayingTrack, positionMs = 0): Playback => ({ player: 'spotify', state: 'playing', track, positionMs, at: 0, rate: 1, changedAt: 0 });

  it('looks lyrics up once per track and drops a lookup overtaken by the next track', async () => {
    const player = fakePlayer('spotify');
    const hub = new PlayerHub([player]);
    hub.start();
    const asked: TrackQuery[] = [];
    let release: () => void = () => {};
    const lookup = async (query: TrackQuery) => {
      asked.push(query);
      if (query.title === 'Slow') await new Promise<void>(resolve => { release = resolve; });
      return result();
    };
    const session = new NowPlaying(hub, { lookup });
    session.start();
    expect(session.current()).to.deep.include({ playback: null, loading: false });

    player.set(playing({ ...spotifyTrack, key: 'slow', title: 'Slow' }));
    await until(() => asked.length === 1);
    player.set(playing({ ...spotifyTrack, key: 'fast', title: 'Fast' }));
    const state = await session.settled();
    expect(state).to.deep.include({ loading: false, result: result() });
    expect(state.query?.title).to.equal('Fast');
    release();
    await new Promise(resolve => setImmediate(resolve));
    expect(session.current().query?.title).to.equal('Fast');

    player.set(playing({ ...spotifyTrack, key: 'fast', title: 'Fast' }, 5000));
    expect(asked).to.have.length(2);
    expect(session.position(1000)).to.equal(6000);
    expect(session.line(0).index).to.equal(1);

    player.set(null);
    expect(session.current()).to.deep.include({ playback: null, query: null, result: null });
    session.close();
  });

  it('looks up again with a length that comes after the title, once', async () => {
    const bare = { key: 'k', artist: 'A', title: 'T' };
    const playback = (track: PlayingTrack): Playback => ({ player: 'mpris', state: 'playing', track, positionMs: 0, at: 0, rate: 1, changedAt: 0 });
    const player = fakePlayer('mpris', { playback: playback(bare) });
    const hub = new PlayerHub([player]);
    hub.start();
    const lengths: Array<number | undefined> = [];
    const session = new NowPlaying(hub, { lookup: async query => { lengths.push(query.durationMs); return result(); } });
    session.start();
    try {
      await session.settled();
      player.set(playback({ ...bare, durationMs: 200_000 }));
      await session.settled();
      expect(session.current().query?.durationMs).to.equal(200_000);
      player.set(playback({ ...bare, durationMs: 200_000 }));
      await session.settled();
      expect(lengths).to.deep.equal([undefined, 200_000]);
    } finally {
      session.close();
    }
  });

  it('nudges the offset for the track and remembers it', async () => {
    const prefs = new TrackPrefs(':memory:');
    const player = fakePlayer('spotify', { playback: playing(spotifyTrack) });
    const hub = new PlayerHub([player]);
    hub.start();
    const session = new NowPlaying(hub, { lookup: async () => result(), prefs });
    session.start();
    await session.settled();
    expect(session.nudge(100)).to.equal(100);
    expect(session.nudge(100)).to.equal(200);
    // The playing player's own
    expect(prefs.get(spotifyTrack as unknown as TrackQuery)).to.deep.include({ offset: null, players: { spotify: { ms: 200, provider: 'lrclib', id: '1' } } });
    expect(session.current().result).to.deep.include({ offsetMs: 200, offsetScope: 'player' });
    expect(session.line(0).index).to.equal(-1);
    session.nudge(-200);
    expect(prefs.get(spotifyTrack as unknown as TrackQuery)).to.equal(null);

    player.set(playing({ ...spotifyTrack, key: 'x', artist: '' }));
    await session.settled();
    expect(session.nudge(100)).to.equal(null);
    prefs.close();
  });

  it('keeps a failed lookup as an error', async () => {
    const player = fakePlayer('spotify', { playback: playing(spotifyTrack) });
    const session = new NowPlaying(new PlayerHub([player]), { lookup: async () => { throw new Error('disk full'); } });
    session.start();
    expect(await session.settled()).to.deep.include({ error: 'disk full', loading: false, result: null });
  });
});

describe('NowPlaying seek', () => {
  const playback = (player: string, state: Playback['state']): Playback => ({ player, state, track: spotifyTrack, positionMs: 0, at: 0, rate: 1, changedAt: 0 });

  it('seeks in the active player, kept within the track', async () => {
    const mpd = fakePlayer('mpd', { playback: playback('mpd', 'paused') });
    const spotify = fakePlayer('spotify', { playback: playback('spotify', 'playing') });
    const session = new NowPlaying(new PlayerHub([mpd, spotify]), { lookup: async () => result() });
    session.start();
    await session.settled();
    expect(await session.seek(61_500)).to.equal(61_500);
    expect(await session.seek(999_000)).to.equal(200_000);
    expect(spotify.seeks).to.deep.equal([61_500, 200_000]);
    expect(mpd.seeks).to.deep.equal([]);
    session.close();
  });

  it('refuses when nothing plays, and passes on a player\'s refusal', async () => {
    const player = fakePlayer('spotify');
    const session = new NowPlaying(new PlayerHub([player]), { lookup: async () => result() });
    session.start();
    await session.settled();
    const refusal = () => session.seek(1000).then(() => '', error => String(error));
    expect(await refusal()).to.include('Nothing playing');
    player.seek = async () => { throw new Error('spotify cannot seek in this track'); };
    (session as unknown as { state: NowState }).state = { ...session.current(), playback: playback('spotify', 'playing') };
    player.current = () => playback('spotify', 'playing');
    expect(await refusal()).to.include('cannot seek');
    session.close();
  });
});

describe('NowPlaying commands', () => {
  const playing = (track: PlayingTrack): Playback => ({ player: 'spotify', state: 'playing', track, positionMs: 0, at: 0, rate: 1, changedAt: 0 });
  const other: ScoredCandidate = { ...best, provider: 'netease', id: '9', score: 0.4 };
  let prefs: TrackPrefs;
  let calls: Array<{ all?: boolean; refresh?: boolean }>;
  // Answers as fetchLyrics would: the pick first when there is one, every candidate with all
  const lookup = async (query: TrackQuery, options: { all?: boolean; refresh?: boolean } = {}): Promise<LyricsResult> => {
    calls.push({ ...(options.all ? { all: true } : {}), ...(options.refresh ? { refresh: true } : {}) });
    const pick = prefs.get(query)?.pick;
    if (pick) return { ...result(), best: { ...other, ...pick }, pinned: true };
    return options.all ? { ...result(), rejected: [other] } : result();
  };
  const started = async (options: { prefs?: TrackPrefs | null } = {}) => {
    const session = new NowPlaying(new PlayerHub([fakePlayer('spotify', { playback: playing(spotifyTrack) })]), {
      lookup: lookup as never, ...(options.prefs === null ? {} : { prefs })
    });
    session.start();
    await session.settled();
    return session;
  };
  beforeEach(() => {
    prefs = new TrackPrefs(':memory:');
    calls = [];
  });
  afterEach(() => prefs.close());

  it('refreshes, keeping the lyrics shown until the new answer is in', async () => {
    const session = await started();
    const states: NowState[] = [];
    session.onChange(state => states.push(state));
    await session.refresh();
    expect(calls).to.deep.equal([{}, { refresh: true }]);
    expect(states[0]).to.deep.include({ loading: true, result: result() });
    expect(session.current()).to.deep.include({ loading: false, result: result() });
  });

  it('lists every candidate without changing what is shown', async () => {
    const session = await started();
    const all = await session.candidates();
    expect(all.rejected).to.deep.equal([other]);
    expect(calls.at(-1)).to.deep.equal({ all: true });
    expect(session.current().result).to.deep.equal(result());
  });

  it('picks a candidate, asking every provider when it is not among those shown, and forgets the pick', async () => {
    const session = await started();
    const picked = await session.pick({ provider: 'netease', id: '9' });
    expect(picked.provider).to.equal('netease');
    expect(calls).to.deep.equal([{}, { all: true }, {}]);
    expect(session.current().result).to.deep.include({ pinned: true });
    expect(session.current().result!.best!.provider).to.equal('netease');
    expect(prefs.get(spotifyTrack as unknown as TrackQuery)!.pick!.id).to.equal('9');

    // Shown now, so no second lookup with all
    await session.pick({ provider: 'netease', id: '9' });
    expect(calls).to.have.length(4);

    await session.pick({ provider: 'lrclib', id: 'nope' }).then(() => expect.fail('picked'), error => {
      expect(error.message).to.equal('No candidate lrclib:nope for A - T');
    });
    expect(await session.unpick()).to.equal(true);
    expect(session.current().result).to.deep.include({ pinned: false });
    expect(await session.unpick()).to.equal(false);

    await session.mark('none');
    expect(prefs.get(spotifyTrack as unknown as TrackQuery)!.mark).to.equal('none');
    expect(await session.unpick()).to.equal(true);
    expect(prefs.get(spotifyTrack as unknown as TrackQuery)).to.equal(null);
  });

  describe('reports', () => {
    const untimed: ScoredCandidate = { ...best, reported: 'mistimed', lyrics: { synced: false, instrumental: false, lines: [{ time: null, text: 'one' }] } };

    it('reports what is shown, shows what the lookup gives next, and forgets it again', async () => {
      const session = await started();
      const { reported, next } = await session.report('wrong');
      expect(reported.id).to.equal('1');
      expect(next?.id).to.equal('1');
      expect(prefs.get(spotifyTrack as unknown as TrackQuery)!.reports!.map(report => report.kind)).to.deep.equal(['wrong']);
      expect(calls).to.have.length(2);
      expect(await session.unreport()).to.equal(true);
      expect(calls).to.have.length(3);
      expect(await session.unreport()).to.equal(false);
      expect(calls).to.have.length(3);
    });

    it('refuses with nothing shown, without prefs, and times on lyrics that have none', async () => {
      const plain = await started();
      (plain as unknown as { state: NowState }).state = { ...plain.current(), result: { ...result(), best: untimed } };
      await plain.report('mistimed').then(() => expect.fail('reported'), error => expect(error.message).to.equal('These lyrics have no times'));
      await plain.report('words').then(() => expect.fail('reported'), error => expect(error.message).to.equal('These lyrics have no word times'));
      (plain as unknown as { state: NowState }).state = { ...plain.current(), result: { ...result(), best: null, candidates: [] } };
      await plain.report('wrong').then(() => expect.fail('reported'), error => expect(error.message).to.equal('No lyrics shown'));
      const off = await started({ prefs: null });
      await off.report('wrong').then(() => expect.fail('reported'), error => expect(error.message).to.equal('Picks are off (--no-prefs)'));
    });

    it('picks the lyrics themselves, not the words shown without times', async () => {
      const session = await started();
      const original = { ...best, reported: 'mistimed' as const };
      (session as unknown as { state: NowState }).state = { ...session.current(), result: { ...result(), best: untimed, candidates: [], rejected: [original] } };
      const picked = await session.pick({ provider: 'lrclib', id: '1' });
      expect(picked.lyrics.synced).to.equal(true);
      expect(prefs.get(spotifyTrack as unknown as TrackQuery)!.pick!.lyrics.synced).to.equal(true);
    });
  });

  it('refuses picks without prefs and odd offsets, and removes an offset set to 0', async () => {
    const session = await started({ prefs: null });
    await session.pick({ provider: 'lrclib', id: '1' }).then(() => expect.fail('picked'), error => {
      expect(error.message).to.equal('Picks are off (--no-prefs)');
    });
    expect(() => session.setOffset(1.5)).to.throw('Offset must be whole milliseconds: 1.5');

    const saved = await started();
    expect(saved.setOffset(-300)).to.equal(-300);
    expect(prefs.get(spotifyTrack as unknown as TrackQuery)!.players!.spotify.ms).to.equal(-300);
    expect(saved.setOffset(0)).to.equal(0);
    expect(prefs.get(spotifyTrack as unknown as TrackQuery)).to.equal(null);
  });

  describe('offsets per player', () => {
    const query = spotifyTrack as unknown as TrackQuery;

    it('saves the shared offset with --shared, which a player\'s own outranks', async () => {
      const session = await started();
      expect(session.setOffset(500, 'shared')).to.equal(500);
      expect(session.current().result).to.deep.include({ offsetMs: 500, offsetScope: 'shared' });
      expect(session.nudge(100)).to.equal(600);
      expect(session.offsetNow()).to.deep.equal({ offsetMs: 600, scope: 'player', player: 'spotify' });
      // The shared one changes, and what shows does not: spotify has its own
      expect(session.setOffset(900, 'shared')).to.equal(600);
      expect(prefs.get(query)).to.deep.include({ offset: { ms: 900, provider: 'lrclib', id: '1' }, players: { spotify: { ms: 600, provider: 'lrclib', id: '1' } } });
    });

    it('keeps a player\'s 0 against a shared offset, and falls back to the shared one on unoffset', async () => {
      const session = await started();
      session.setOffset(500, 'shared');
      expect(session.setOffset(0)).to.equal(0);
      expect(session.current().result).to.deep.include({ offsetMs: 0, offsetScope: 'player' });
      expect(prefs.get(query)!.players).to.deep.equal({ spotify: { ms: 0, provider: 'lrclib', id: '1' } });
      expect(session.unoffset()).to.equal(500);
      expect(session.current().result).to.deep.include({ offsetMs: 500, offsetScope: 'shared' });
      expect(session.unoffset('shared')).to.equal(0);
      expect(session.current().result!.offsetScope).to.equal(undefined);
      expect(prefs.get(query)).to.equal(null);
    });

    it('lists every offset stored, saying which are set against the lyrics shown', async () => {
      const session = await started();
      expect(session.offsets()).to.deep.equal({ offsetMs: 0, scope: null, player: 'spotify', track: { artist: 'A', title: 'T' }, shared: null, players: {} });
      session.setOffset(-250);
      prefs.setOffset(query, 1200, { ...best, provider: 'netease', id: '7' }, 'mpd');
      expect(session.offsets()).to.deep.equal({
        offsetMs: -250, scope: 'player', player: 'spotify', track: { artist: 'A', title: 'T' }, shared: null,
        players: { spotify: { ms: -250, ref: 'lrclib:1', applies: true }, mpd: { ms: 1200, ref: 'netease:7', applies: false } }
      });
    });
  });

  it('says nothing plays when there is no track', async () => {
    const session = new NowPlaying(new PlayerHub([fakePlayer('spotify')]), { lookup: lookup as never, prefs });
    session.start();
    for (const command of [() => session.refresh(), () => session.candidates(), () => session.pick({ provider: 'a', id: 'b' }), () => session.unpick()]) {
      await command().then(() => expect.fail('ran'), error => expect(error.message).to.equal('Nothing playing'));
    }
  });
});

// sleeved, the demo, the gallery and the commands each open sleeve.db for themselves
describe('NowPlaying on a database others write to', () => {
  const other: ScoredCandidate = { ...best, id: '2', score: 0.9, lyrics: { ...best.lyrics, lines: [{ time: 2000, text: 'two' }] } };
  const provider = { name: 'lrclib', local: false, search: async () => [best, other].map(({ provider: name, id, lyrics }) => ({ provider: name, id, lyrics, track: { artist: 'A', title: 'T', durationMs: 200_000 } })) };
  const query: TrackQuery = { artist: 'A', title: 'T', album: 'Al', durationMs: 200_000, spotifyId: 'sp1' };
  let dir: string, file: string, closing: Array<() => void>;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-shared-'));
    file = path.join(dir, 'sleeve.db');
    closing = [];
  });
  afterEach(async () => {
    for (const close of closing.reverse()) close();
    await rm(dir, { recursive: true, force: true });
  });
  const open = async (storedPollMs = 20) => {
    const hub = new PlayerHub([fakePlayer('spotify', { playback: { player: 'spotify', state: 'playing', track: spotifyTrack, positionMs: 0, at: 0, rate: 1, changedAt: 0 } })]);
    hub.start();
    const prefs = new TrackPrefs(file);
    const session = new NowPlaying(hub, { providers: [provider], lookup: fetchLyrics, prefs, storedPollMs });
    closing.push(() => prefs.close(), () => session.close());
    session.start();
    await session.settled();
    return { session, prefs };
  };
  const shows = (session: NowPlaying) => ({ id: session.current().result?.best?.id, offsetMs: session.current().result?.offsetMs });

  it('shows a pick and an offset made by another session', async () => {
    const [one, two] = [await open(), await open()];
    expect(shows(one.session)).to.deep.equal({ id: '1', offsetMs: 0 });
    await two.session.pick({ provider: 'lrclib', id: '2' });
    expect(two.session.setOffset(700)).to.equal(700);
    await until(() => shows(one.session).id === '2' && shows(one.session).offsetMs === 700);
    expect(one.session.nudge(50)).to.equal(750);
    await until(() => shows(two.session).offsetMs === 750);
    expect(two.session.current().result?.offsetScope).to.equal('player');
  });

  it('nudges from the offset stored meanwhile, not from the one shown', async () => {
    const [one, two] = [await open(60_000), await open(60_000)];
    two.session.setOffset(700);
    expect(one.session.nudge(50)).to.equal(750);
    expect(one.prefs.get(query)?.players?.spotify.ms).to.equal(750);
  });

  it('moves nothing while other lyrics picked elsewhere are on their way', async () => {
    const [one, two] = [await open(60_000), await open(60_000)];
    await two.session.pick({ provider: 'lrclib', id: '2' });
    two.session.setOffset(700);
    expect(one.session.nudge(50)).to.equal(null);
    await one.session.settled();
    expect(shows(one.session)).to.deep.equal({ id: '2', offsetMs: 700 });
  });

  it('takes up lyrics reported, and an offset removed, by another process', async () => {
    const { session } = await open();
    session.setOffset(300, 'shared');
    const run = (work: string) => promisify(execFile)(process.execPath, ['--input-type=module', '-e', `import { TrackPrefs } from ${JSON.stringify(new URL('../../src/core/prefs.ts', import.meta.url).href)}; const prefs = new TrackPrefs(${JSON.stringify(file)}); const query = ${JSON.stringify(query)}; ${work}; prefs.close();`]);
    await run('prefs.clearOffset(query)');
    await until(() => shows(session).offsetMs === 0);
    await run(`prefs.addReport(query, 'wrong', ${JSON.stringify(best)})`);
    await until(() => shows(session).id === '2');
  }).timeout(15_000);

  it('leaves the lyrics alone when another track was changed', async () => {
    const { session } = await open();
    const states: NowState[] = [];
    session.onChange(state => states.push(state));
    const prefs = new TrackPrefs(file);
    closing.push(() => prefs.close());
    prefs.setOffset({ artist: 'B', title: 'U' }, 500, best);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(states).to.deep.equal([]);
  });
});

describe('NowPlaying prefetch', () => {
  const trackA: PlayingTrack = { key: 'a', artist: 'A', title: 'First' };
  const trackB: PlayingTrack = { key: 'b', artist: 'B', title: 'Second' };
  const trackC: PlayingTrack = { key: 'c', artist: 'C', title: 'Third' };
  const started = (player: ReturnType<typeof fakePlayer>) => {
    const hub = new PlayerHub([player]);
    hub.start();
    return hub;
  };
  const at = (track: PlayingTrack, next: PlayingTrack | null): Playback => ({ player: 'mpd', state: 'playing', track, next, positionMs: 0, at: 0, rate: 1, changedAt: 0 });

  // Records each lookup by title; titles in `hold` wait until released, those in `fail` throw
  function lookups() {
    const asked: string[] = [];
    const aborted: string[] = [];
    const held = new Map<string, () => void>();
    const hold = new Set<string>();
    const fail = new Set<string>();
    const lookup = async (query: TrackQuery, options: { signal?: AbortSignal } = {}) => {
      asked.push(query.title);
      if (options.signal?.aborted) aborted.push(query.title);
      options.signal?.addEventListener('abort', () => aborted.push(query.title));
      if (hold.has(query.title)) await new Promise<void>(resolve => held.set(query.title, resolve));
      if (fail.has(query.title)) throw new Error(`${query.title} failed`);
      return result();
    };
    return { asked, aborted, held, hold, fail, lookup: lookup as never };
  }

  it('looks the next track up once the current one is settled, and uses it when that track starts', async () => {
    const calls = lookups();
    const player = fakePlayer('mpd', { playback: at(trackA, trackB) });
    const session = new NowPlaying(started(player), { lookup: calls.lookup });
    session.start();
    await session.settled();
    await until(() => calls.asked.length === 2);
    expect(calls.asked).to.deep.equal(['First', 'Second']);
    expect(session.prefetching()).to.equal('mpd:b');

    const states: NowState[] = [];
    session.onChange(state => states.push(state));
    player.set(at(trackB, trackC));
    await session.settled();
    // Second was not asked again; Third is now ahead
    await until(() => calls.asked.length === 3);
    expect(calls.asked).to.deep.equal(['First', 'Second', 'Third']);
    expect(session.current()).to.deep.include({ loading: false, result: result() });
    expect(session.current().query?.title).to.equal('Second');
    expect(states[0]).to.deep.include({ loading: true, result: null });
    session.close();
    expect(calls.aborted).to.include('Third');
  });

  it('adopts a prefetch still running when its track starts, rather than asking twice', async () => {
    const calls = lookups();
    calls.hold.add('Second');
    const player = fakePlayer('mpd', { playback: at(trackA, trackB) });
    const session = new NowPlaying(started(player), { lookup: calls.lookup });
    session.start();
    await until(() => calls.asked.includes('Second'));
    player.set(at(trackB, null));
    expect(session.current().loading).to.equal(true);
    calls.held.get('Second')!();
    await session.settled();
    expect(calls.asked).to.deep.equal(['First', 'Second']);
    expect(session.current()).to.deep.include({ loading: false, result: result() });
    expect(calls.aborted).to.not.include('Second');
    session.close();
  });

  it('drops a prefetch when the queue changes, and asks again when one failed', async () => {
    const calls = lookups();
    calls.hold.add('Second');
    const player = fakePlayer('mpd', { playback: at(trackA, trackB) });
    const session = new NowPlaying(started(player), { lookup: calls.lookup });
    session.start();
    await until(() => calls.asked.includes('Second'));
    player.set(at(trackA, trackC));
    expect(calls.aborted).to.deep.equal(['Second']);
    expect(session.prefetching()).to.equal('mpd:c');

    calls.fail.add('Third');
    await until(() => calls.asked.includes('Third'));
    await new Promise(resolve => setImmediate(resolve));
    calls.fail.delete('Third');
    player.set(at(trackC, null));
    await session.settled();
    expect(calls.asked.filter(title => title === 'Third')).to.have.length(2);
    expect(session.current()).to.deep.include({ error: null, result: result() });
    expect(session.prefetching()).to.equal(null);
    session.close();
  });

  it('prefetches nothing when turned off, when nothing is queued, or when the current track repeats', async () => {
    const off = lookups();
    const quiet = new NowPlaying(started(fakePlayer('mpd', { playback: at(trackA, trackB) })), { lookup: off.lookup, prefetch: false });
    quiet.start();
    await quiet.settled();
    expect(off.asked).to.deep.equal(['First']);
    quiet.close();

    const repeat = lookups();
    const looping = new NowPlaying(started(fakePlayer('mpd', { playback: at(trackA, trackA) })), { lookup: repeat.lookup });
    looping.start();
    await looping.settled();
    expect(repeat.asked).to.deep.equal(['First']);
    expect(looping.prefetching()).to.equal(null);
    looping.close();
  });
});

describe('takeLater', () => {
  const other: ScoredCandidate = { ...best, provider: 'netease', id: '9' };
  const plain: ScoredCandidate = { ...other, lyrics: { synced: false, instrumental: false, lines: [{ time: null, text: 'one' }] } };
  const shown = (candidate: ScoredCandidate, extra: Partial<LyricsResult> = {}): LyricsResult =>
    ({ best: candidate, candidates: [candidate], rejected: [], errors: [], pinned: false, offsetMs: 0, ...extra });
  const later = shown(best, { errors: [{ provider: 'x', message: 'down' }] });

  it('takes the later answer when nothing is shown, or only unsynced lyrics', () => {
    expect(takeLater(null, later, 0)).to.equal(later);
    expect(takeLater(shown(plain), later, 190_000, 200_000)).to.equal(later);
  });

  it('replaces synced lyrics only in the first fifth of the track, or its first 30 s without a length', () => {
    expect(takeLater(shown(other), later, 39_000, 200_000)).to.equal(later);
    expect(takeLater(shown(other), later, 29_000)).to.equal(later);
    const kept = takeLater(shown(other, { offsetMs: 300 }), later, 41_000, 200_000);
    expect(kept).to.deep.include({ best: other, offsetMs: 300, errors: later.errors, candidates: later.candidates });
    expect(takeLater(shown(other), later, 31_000).best).to.equal(other);
  });

  it('keeps the lyrics and offset shown when the later answer has the same or none, and always a pick', () => {
    expect(takeLater(shown(best, { offsetMs: -200 }), later, 0)).to.deep.include({ best, offsetMs: -200, errors: later.errors });
    expect(takeLater(shown(other), { ...later, best: null }, 0).best).to.equal(other);
    const picked = shown(other, { pinned: true });
    expect(takeLater(picked, later, 0)).to.equal(picked);
  });

  it('takes the newer copy of the lyrics shown, a pick\'s too, late in the track: words laid over them since', () => {
    const worded: ScoredCandidate = { ...other, wordsFrom: { provider: 'lrclib', id: '7' } };
    const late = takeLater(shown(other, { offsetMs: 250 }), shown(worded), 150_000, 200_000);
    expect(late).to.deep.include({ best: worded, offsetMs: 250 });
    expect(takeLater(shown(other, { pinned: true }), shown(worded, { pinned: true }), 150_000, 200_000).best).to.equal(worded);
  });
});

describe('NowPlaying retries', () => {
  const track: PlayingTrack = { key: 'r', artist: 'A', title: 'Retry', durationMs: 200_000 };
  const paused = (positionMs: number): Playback => ({ player: 'mpd', state: 'paused', track, positionMs, at: 0, rate: 1, changedAt: 0 });
  const other: ScoredCandidate = { ...best, provider: 'netease', id: '9' };
  const failing: LyricsResult = { best: other, candidates: [other], rejected: [], errors: [{ provider: 'lrclib', message: 'LRCLIB answered 503' }], pinned: false, offsetMs: 0 };
  const start = (player: ReturnType<typeof fakePlayer>, lookup: unknown, extra: object = {}) => {
    const hub = new PlayerHub([player]);
    hub.start();
    const session = new NowPlaying(hub, { lookup: lookup as never, retryDelaysMs: [5, 5, 5], prefetch: false, ...extra });
    session.start();
    return session;
  };

  it('asks again while an online provider fails, and switches early in the track', async () => {
    const answers = [failing, failing, result()];
    let asked = 0;
    const session = start(fakePlayer('mpd', { playback: paused(1000) }), async () => answers[Math.min(asked++, answers.length - 1)]);
    await session.settled();
    expect(session.current().result?.best?.provider).to.equal('netease');
    expect(session.retrying()).to.equal(true);
    await until(() => asked === 3);
    await until(() => !session.retrying());
    expect(session.current().result).to.deep.include({ best, errors: [] });
    // Past the 5 ms retry delay: timers run in order, so a retry wrongly scheduled would have run by now on any machine
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(asked).to.equal(3);
    session.close();
  });

  it('keeps the synced lyrics shown late in the track, gives up after the last pause, and stops on a new track', async () => {
    let asked = 0;
    const late = start(fakePlayer('mpd', { playback: paused(150_000) }), async () => {
      asked++;
      return asked === 1 ? failing : { ...result(), errors: failing.errors };
    });
    await late.settled();
    await until(() => asked === 4 && !late.retrying());
    expect(late.current().result?.best?.provider).to.equal('netease');
    late.close();

    let more = 0;
    const player = fakePlayer('mpd', { playback: paused(0) });
    const moving = start(player, async () => { more++; return failing; }, { retryDelaysMs: [30] });
    await moving.settled();
    player.set(null);
    expect(moving.retrying()).to.equal(false);
    // Past the 30 ms retry delay: a retry left scheduled would have run first, timers being run in order
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(more).to.equal(1);
    moving.close();
  });

  it('does not ask again for a pick, a local provider or the cache failing', async () => {
    for (const answer of [
      { ...failing, pinned: true },
      { ...failing, errors: [{ provider: 'sidecar', message: 'EACCES' }, { provider: 'cache', message: 'locked' }] }
    ]) {
      const session = start(fakePlayer('mpd', { playback: paused(0) }), async () => answer);
      await session.settled();
      expect(session.retrying()).to.equal(false);
      session.close();
    }
  });

  it('shows what the first providers found while the rest are still out', async () => {
    let release: () => void = () => {};
    const session = start(fakePlayer('mpd', { playback: paused(0) }), async (_query: TrackQuery, options: { onPartial?: (result: LyricsResult) => void }) => {
      options.onPartial?.({ ...failing, errors: [] });
      await new Promise<void>(resolve => { release = resolve; });
      return result();
    });
    await until(() => session.current().result?.best?.provider === 'netease');
    expect(session.current().loading).to.equal(true);
    release();
    await session.settled();
    expect(session.current()).to.deep.include({ loading: false });
    expect(session.current().result?.best).to.equal(best);
    session.close();
  });
});
