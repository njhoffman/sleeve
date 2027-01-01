import { expect } from 'chai';
import { MpdPlayer, quoteArgument, trackOf } from '../../src/players/mpd.ts';
import type { Playback } from '../../src/players/types.ts';
import { fakeMpd, until, type FakeMpd } from '../helpers/fakeMpd.ts';

describe('MpdPlayer', () => {
  let server: FakeMpd, player: MpdPlayer, time: number;
  const playing = {
    status: { state: 'play', elapsed: '12.345', duration: '201.500' },
    song: { file: 'Rock/A - T.mp3', Artist: 'A', Title: 'T', Album: 'Al', duration: '201.493', Id: '7' }
  };
  beforeEach(async () => {
    time = 1000;
    server = await fakeMpd(structuredClone(playing));
  });
  afterEach(async () => {
    await player?.close();
    await server.close();
  });

  const open = (options = {}) => {
    player = new MpdPlayer({ host: '127.0.0.1', port: server.port, musicDirectory: '/music', now: () => time, retryMs: [20], ...options });
    player.start();
    return player.ready().then(() => server.idling());
  };

  it('reads the song and the exact elapsed time once connected', async () => {
    await open();
    expect(player.current()).to.deep.equal({
      player: 'mpd', state: 'playing', positionMs: 12_345, at: 1000, rate: 1, changedAt: 1000, next: null,
      track: { key: 'Rock/A - T.mp3', artist: 'A', title: 'T', album: 'Al', durationMs: 201_500, file: '/music/Rock/A - T.mp3' }
    });
    expect(server.commands).to.deep.equal(['status', 'currentsong', 'idle player playlist options']);
  });

  it('stamps the elapsed time as of status, not after the requests that follow it', async () => {
    await server.close();
    // Each later request takes a second to answer, as on a slow link
    server = await fakeMpd(structuredClone(playing), { onCommand: command => { if (command !== 'status') time += 1000; } });
    await open();
    expect(player.current()).to.include({ positionMs: 12_345, at: 1000 });
  });

  it('stamps the middle of status\'s round trip, and asks again when that took long, taking the quickest answer', async () => {
    await server.close();
    // sleeve too busy to read the first answer for 1.7 s, then 20 ms
    const took = [1700, 20];
    server = await fakeMpd(structuredClone(playing), { onCommand: command => { if (command === 'status') time += took.shift() ?? 0; } });
    await open();
    expect(server.commands.slice(0, 3)).to.deep.equal(['status', 'status', 'currentsong']);
    expect(player.current()).to.include({ positionMs: 12_345, at: 1000 + 1700 + 10 });
    await player.close();
    await server.close();
    // Slow every time: three tries, no more
    time = 1000;
    const slow = [400, 200, 300];
    server = await fakeMpd(structuredClone(playing), { onCommand: command => { if (command === 'status') time += slow.shift() ?? 0; } });
    await open();
    expect(server.commands.filter(command => command === 'status')).to.have.length(3);
    expect(player.current()).to.include({ positionMs: 12_345, at: 1000 + 400 + 100 });
  });

  it('tells a stream\'s songs apart by their title, each timed from where it started', async () => {
    await server.close();
    server = await fakeMpd({ status: { state: 'play', elapsed: '300' }, song: { file: 'https://radio/stream', Title: 'A - One', Id: '1' } });
    await open();
    // The first song started before sleeve saw it: from the stream's start
    expect(player.current()).to.deep.include({ positionMs: 300_000, track: { key: 'https://radio/stream A - One', artist: 'A', title: 'One' } });
    server.state.status.elapsed = '420.5';
    server.state.song = { file: 'https://radio/stream', Title: 'B - Two', Id: '1' };
    server.change();
    await until(() => player.current()?.track?.title === 'Two');
    expect(player.current()).to.deep.include({ positionMs: 0 });
    // A change told before the player listens again is lost
    await server.idling();
    server.state.status.elapsed = '430.5';
    server.change();
    await until(() => player.current()?.positionMs === 10_000);
  });

  it('reads the song queued next, and goes on when it is gone', async () => {
    server.state.status.nextsongid = '8';
    server.state.queue = { 8: { file: 'Rock/B - U.mp3', Artist: 'B', Title: 'U', duration: '180.2', Id: '8' } };
    await open();
    expect(player.current()!.next).to.deep.equal({ key: 'Rock/B - U.mp3', artist: 'B', title: 'U', durationMs: 180_200, file: '/music/Rock/B - U.mp3' });
    expect(server.commands).to.deep.equal(['status', 'currentsong', 'playlistid 8', 'idle player playlist options']);

    // Removed from the queue between status and playlistid: unknown, and the connection carries on
    const seen: Array<Playback | null> = [];
    player.onChange(playback => seen.push(playback));
    server.state.status.nextsongid = '9';
    server.change();
    await until(() => seen.length === 1);
    expect(seen[0]).to.deep.include({ state: 'playing', next: null });
    await server.idling();
    expect(server.commands.filter(command => command === 'status')).to.have.length(2);
  });

  it('reads again on every player change, keeping changedAt across seeks', async () => {
    await open();
    const seen: Array<Playback | null> = [];
    player.onChange(playback => seen.push(playback));
    time = 5000;
    server.state.status.elapsed = '60';
    server.change();
    await until(() => seen.length === 1);
    expect(seen[0]).to.deep.include({ positionMs: 60_000, at: 5000, changedAt: 1000 });
    await server.idling();
    time = 6000;
    server.state.status.state = 'pause';
    server.change();
    await until(() => seen.length === 2);
    expect(seen[1]).to.deep.include({ state: 'paused', changedAt: 6000 });
    await server.idling();
    server.state.status = { state: 'stop' };
    server.change();
    await until(() => seen.length === 3);
    expect(seen[2]).to.deep.include({ state: 'stopped', track: null });
  });

  it('seeks on a connection of its own, leaving idle alone, and the new position comes as a change', async () => {
    await open();
    await player.seek(61_500);
    expect(server.commands).to.include('seekcur 61.500');
    await until(() => player.current()!.positionMs === 61_500);
    await server.idling();
  });

  it('reads the position again on a connection of its own, against the running clock, only for the song playing', async () => {
    await server.close();
    // status takes 4 ms to answer while probing
    let probing = false;
    server = await fakeMpd(structuredClone(playing), { password: 'pw', onCommand: command => { if (probing && command === 'status') time += 4; } });
    await open({ password: 'pw' });
    // 2 s on, MPD 53 ms ahead of the clock as of the middle of the round trip (12.345 s at 1000, so 14.347 at 3002)
    time = 3000;
    server.state.status.elapsed = '14.400';
    server.commands.length = 0;
    probing = true;
    expect(await player.probe()).to.deep.equal({ errorMs: 53, roundTripMs: 4 });
    expect(server.commands).to.deep.equal(['password "pw"', 'status', 'currentsong']);
    // The clock is left as it was
    expect(player.current()).to.include({ positionMs: 12_345, at: 1000 });
    // Another song under the clock's: nothing to compare
    server.state.song = { ...server.state.song, file: 'Rock/B - U.mp3' };
    expect(await player.probe()).to.equal(null);
  });

  it('reads nothing when MPD is not playing', async () => {
    server.state.status.state = 'pause';
    await open();
    server.commands.length = 0;
    expect(await player.probe()).to.equal(null);
    expect(server.commands).to.not.include('status');
  });

  it('sends the password before seeking, and rejects when MPD refuses', async () => {
    await server.close();
    server = await fakeMpd(structuredClone(playing), { password: 'pw' });
    await open({ password: 'pw' });
    server.commands.length = 0;
    await player.seek(1000);
    expect(server.commands.slice(0, 2)).to.deep.equal(['password "pw"', 'seekcur 1.000']);
    server.state.status.state = 'stop';
    let failure: unknown;
    await player.seek(1000).catch(error => { failure = error; });
    expect(String(failure)).to.include('Not playing');
  });

  it('reports a lost connection as no playback and reconnects', async () => {
    await open();
    const seen: Array<Playback | null> = [];
    player.onChange(playback => seen.push(playback));
    server.drop();
    await until(() => seen.length >= 2);
    expect(seen[0]).to.equal(null);
    expect(seen.at(-1)?.track?.title).to.equal('T');
    expect(player.problem()).to.equal(null);
  });

  it('checks a link left idle, and goes on without reading again when nothing changed', async () => {
    await open({ idleCheckMs: 40 });
    await until(() => server.commands.filter(command => command === 'noidle').length >= 2);
    await server.idling();
    // Idle again after each check, the status read once
    expect(server.commands.filter(command => command === 'status')).to.have.length(1);
    expect(server.commands.filter(command => command.startsWith('idle'))).to.have.length.at.least(3);
    expect(player.problem()).to.equal(null);
    expect(player.current()?.state).to.equal('playing');
  });

  it('notices a link that stops answering without closing, and says so', async () => {
    await open({ idleCheckMs: 40, answerMs: 80 });
    const seen: Array<Playback | null> = [];
    player.onChange(playback => seen.push(playback));
    server.silence();
    await until(() => seen.includes(null), 1000);
    expect(player.problem()).to.match(/MPD stopped answering|MPD did not answer/);
    // Tries again, and is told no more: still silent
    await until(() => /MPD did not answer within 0\.08 s/.test(player.problem() ?? ''), 1000);
  });

  it('gives up on an MPD that does not greet, and stops without waiting for it', async () => {
    await server.close();
    server = await fakeMpd(structuredClone(playing), { greet: false });
    player = new MpdPlayer({ host: '127.0.0.1', port: server.port, retryMs: [1000], answerMs: 80 });
    player.start();
    await player.ready();
    expect(player.problem()).to.equal('MPD did not answer within 0.08 s');
    await player.close();

    // Stopped while still waiting for the greeting: at once, not when the wait would end
    player = new MpdPlayer({ host: '127.0.0.1', port: server.port, retryMs: [1000] });
    player.start();
    await new Promise(resolve => setTimeout(resolve, 30));
    const asked = Date.now();
    await player.close();
    expect(Date.now() - asked).to.be.below(500);
  });

  it('says why it cannot connect, and sends the password first', async () => {
    const closed = await fakeMpd(structuredClone(playing));
    const port = closed.port;
    await closed.close();
    player = new MpdPlayer({ host: '127.0.0.1', port, retryMs: [1000] });
    player.start();
    await player.ready();
    expect(player.current()).to.equal(null);
    expect(player.problem()).to.match(/ECONNREFUSED/);
    await player.close();

    await server.close();
    server = await fakeMpd(structuredClone(playing), { password: 'se"cret' });
    await open({ password: 'se"cret' });
    expect(server.commands[0]).to.equal('password "se\\"cret"');
    expect(player.current()?.state).to.equal('playing');
  });

  it('turns songs into tracks: relative and absolute files, streams, missing tags', () => {
    const song = (fields: Record<string, string>) => new Map(Object.entries(fields));
    expect(trackOf(song({ file: '/abs/x.flac', Time: '61' }), undefined)).to.deep.equal({ key: '/abs/x.flac', artist: '', title: 'x', durationMs: 61_000, file: '/abs/x.flac' });
    expect(trackOf(song({ file: 'rel/x.mp3' }), undefined)).to.deep.equal({ key: 'rel/x.mp3', artist: '', title: 'x' });
    expect(trackOf(song({ file: 'https://radio/stream', Title: 'Live' }), '/music')).to.deep.equal({ key: 'https://radio/stream Live', artist: '', title: 'Live' });
    // A station's title, artist and song in one
    expect(trackOf(song({ file: 'https://radio/stream', Title: 'Radiohead - Airbag', Name: 'Station' }), '/music')).to.deep.equal({ key: 'https://radio/stream Radiohead - Airbag', artist: 'Radiohead', title: 'Airbag' });
    expect(trackOf(song({ file: 'https://radio/stream' }), '/music')).to.deep.equal({ key: 'https://radio/stream', artist: '', title: 'https://radio/stream' });
    // A file's own title is not split
    expect(trackOf(song({ file: 'x.mp3', Title: 'A - B' }), undefined)).to.include({ artist: '', title: 'A - B' });
    expect(trackOf(song({}), '/music')).to.equal(null);
    expect(quoteArgument('a\\b"c')).to.equal('"a\\\\b\\"c"');
  });
});
