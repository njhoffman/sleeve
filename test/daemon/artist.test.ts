import { expect } from 'chai';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ArtistArt, artistNames, type ArtistPicture, musicmanPictures } from '../../src/daemon/artist.ts';
import { SleeveDaemon } from '../../src/daemon/server.ts';
import { StaticFiles } from '../../src/daemon/static.ts';
import { NowPlaying } from '../../src/now/session.ts';
import { PlayerHub } from '../../src/players/hub.ts';
import type { Playback, PlayingTrack } from '../../src/players/types.ts';
import { until } from '../helpers/fakeMpd.ts';
import { fakePlayer } from '../helpers/players.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 1, 2]);

describe('artist pictures', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-artist-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  const track = (extra: Partial<PlayingTrack> = {}): PlayingTrack => ({ key: 'k', artist: 'Radiohead', title: 'T', ...extra });

  it('looks an artist up as named, then as the first of several', () => {
    expect(artistNames('Radiohead')).to.deep.equal(['Radiohead']);
    expect(artistNames('Daft Punk, Pharrell Williams')).to.deep.equal(['Daft Punk, Pharrell Williams', 'Daft Punk']);
    expect(artistNames('Simon & Garfunkel')).to.deep.equal(['Simon & Garfunkel', 'Simon']);
    expect(artistNames('Calvin Harris feat. Rihanna')).to.deep.equal(['Calvin Harris feat. Rihanna', 'Calvin Harris']);
    expect(artistNames('A ft B')).to.deep.equal(['A ft B', 'A']);
    expect(artistNames('Earth, Wind & Fire feat. B')).to.deep.equal(['Earth, Wind & Fire feat. B', 'Earth, Wind & Fire', 'Earth']);
    expect(artistNames('  ')).to.deep.equal([]);
  });

  it('picks one picture of the kind at random and keeps it for the track, skipping one that cannot be read', async () => {
    const files = ['p1.png', 'p2.jpg', 'wide.png'].map(name => path.join(dir, name));
    await writeFile(files[0], PNG);
    await writeFile(files[1], JPEG);
    await writeFile(files[2], PNG);
    const known: ArtistPicture[] = [
      { file: files[0], kind: 'portrait' }, { file: files[1], kind: 'portrait' }, { file: path.join(dir, 'gone.png'), kind: 'background' }, { file: files[2], kind: 'background' }
    ];
    let roll = 0.6;
    const art = new ArtistArt({ pictures: name => (name === 'Radiohead' ? known : null), lookup: async () => { throw new Error('not asked'); }, random: () => roll });
    expect(await art.picture(track(), 'portrait')).to.deep.equal({ format: 'image/jpeg', data: new Uint8Array(JPEG) });
    roll = 0;
    // The same for the whole track
    expect((await art.picture(track(), 'portrait'))?.format).to.equal('image/jpeg');
    expect((await art.picture(track({ key: 'k2' }), 'portrait'))?.format).to.equal('image/png');
    // The first background is gone: the next one serves
    expect((await art.picture(track(), 'background'))?.format).to.equal('image/png');
  });

  it('has musicman look up an artist it does not know, once an hour, and finds the first of several by its name', async () => {
    const file = path.join(dir, 'p.png');
    await writeFile(file, PNG);
    const looked: string[] = [];
    let clock = 0;
    let found: ArtistPicture[] = [];
    const art = new ArtistArt({
      pictures: name => (name === 'Daft Punk' ? [{ file, kind: 'portrait' }] : null),
      lookup: async name => { looked.push(name); return found; },
      random: () => 0, now: () => clock
    });
    // Another featured is nobody to look up; names with a comma may be one band's, so they are looked up whole first
    expect((await art.picture(track({ artist: 'Daft Punk feat. Pharrell Williams' }), 'portrait'))?.format).to.equal('image/png');
    expect(looked).to.deep.equal([]);
    expect((await art.picture(track({ artist: 'Daft Punk, Pharrell Williams' }), 'portrait'))?.format).to.equal('image/png');
    expect(looked.splice(0)).to.deep.equal(['Daft Punk, Pharrell Williams']);
    expect(await art.picture(track({ key: 'a', artist: 'Nobody' }), 'portrait')).to.equal(null);
    expect(await art.picture(track({ key: 'b', artist: 'Nobody' }), 'portrait')).to.equal(null);
    expect(looked).to.deep.equal(['Nobody']);
    clock = 61 * 60_000;
    found = [{ file, kind: 'background' }];
    expect((await art.picture(track({ key: 'c', artist: 'Nobody' }), 'background'))?.format).to.equal('image/png');
    expect(looked).to.deep.equal(['Nobody', 'Nobody']);
  });

  it('shares one lookup between the portrait and the background asked for together, and keeps no answer of none', async () => {
    const file = path.join(dir, 'p.png');
    await writeFile(file, PNG);
    const looked: string[] = [];
    let found: (pictures: ArtistPicture[]) => void = () => {};
    let known: ArtistPicture[] | null = null;
    const art = new ArtistArt({ pictures: () => known, lookup: name => { looked.push(name); return new Promise(resolve => { found = resolve; }); } });
    const both = Promise.all([art.picture(track(), 'background'), art.picture(track(), 'portrait')]);
    // Another track by the artist, while musicman looks
    const next = art.picture(track({ key: 'k2' }), 'portrait');
    await until(() => looked.length === 1);
    found([{ file, kind: 'portrait' }, { file, kind: 'background' }]);
    expect((await both).map(picture => picture?.format)).to.deep.equal(['image/png', 'image/png']);
    expect((await next)?.format).to.equal('image/png');
    expect(looked).to.deep.equal(['Radiohead']);
    // None found, then musicman has one: the same track gets it
    const late = art.picture(track({ key: 'x', artist: 'Late' }), 'portrait');
    await until(() => looked.length === 2);
    found([]);
    expect(await late).to.equal(null);
    known = [{ file, kind: 'portrait' }];
    expect((await art.picture(track({ key: 'x', artist: 'Late' }), 'portrait'))?.format).to.equal('image/png');
    expect(looked).to.deep.equal(['Radiohead', 'Late']);
  });

  it('has musicman look up one artist at a time, and none of those skipped past', async () => {
    const looked: string[] = [];
    const ends: Array<() => void> = [];
    const art = new ArtistArt({ pictures: () => null, lookup: name => { looked.push(name); return new Promise(resolve => ends.push(() => resolve([]))); } });
    const ask = (artist: string) => art.picture(track({ key: artist, artist }), 'portrait');
    const asked = [ask('One')];
    await until(() => looked.length === 1);
    asked.push(ask('Two'), ask('Three'));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(looked).to.deep.equal(['One']);
    ends[0]();
    await until(() => looked.length === 2);
    expect(looked).to.deep.equal(['One', 'Three']);
    ends[1]();
    expect(await Promise.all(asked)).to.deep.equal([null, null, null]);
    // Two was dropped, not looked up in vain: asked again at once when it plays
    const again = art.picture(track({ key: 'Two', artist: 'Two' }), 'portrait');
    await until(() => looked.length === 3);
    expect(looked[2]).to.equal('Two');
    ends[2]();
    await again;
  });

  it('looks for musicman\'s view again a minute after it was missing', async () => {
    const file = path.join(dir, 'musicman.db');
    let clock = 0;
    const pictures = musicmanPictures({ now: () => clock, paths: () => ({ mpd: { host: '', port: 0, baseDirectory: dir }, db: { path: file } }) });
    expect(pictures('Radiohead')).to.equal(null);
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE t (artist TEXT, file TEXT, kind TEXT, id INTEGER); INSERT INTO t VALUES ('Radiohead', '/p.png', 'portrait', 1); CREATE VIEW artist_picture_files AS SELECT * FROM t");
    db.close();
    clock = 59_000;
    expect(pictures('Radiohead')).to.equal(null);
    clock = 60_000;
    expect(pictures('Radiohead')).to.deep.equal([{ file: '/p.png', kind: 'portrait' }]);
  });

  it('answers 404 to a request the lookup outlasts, and the picture to the next once it is found', async () => {
    const file = path.join(dir, 'p.png');
    await writeFile(file, PNG);
    let found: (pictures: ArtistPicture[]) => void = () => {};
    const art = new ArtistArt({ pictures: () => null, lookup: () => new Promise(resolve => { found = resolve; }), waitMs: 20 });
    const playback: Playback = { player: 'mpd', state: 'playing', positionMs: 0, at: 0, rate: 1, changedAt: 0, track: track({ key: 'slow' }) };
    const session = new NowPlaying(new PlayerHub([fakePlayer('mpd', { playback })]), { lookup: async () => null as never });
    session.start();
    const daemon = new SleeveDaemon(session, { port: 0, socketPath: null, renderer: new StaticFiles(dir, path.join(dir, 'none.css')), artist: art });
    await daemon.listen();
    const status = (urlPath: string) => new Promise<number>((resolve, reject) => {
      request({ host: '127.0.0.1', port: daemon.port!, path: urlPath }, response => { response.resume(); response.on('end', () => resolve(response.statusCode!)); }).on('error', reject).end();
    });
    try {
      expect(await status('/art/artist?key=slow&kind=portrait')).to.equal(404);
      found([{ file, kind: 'portrait' }]);
      // A busy machine may take longer than waitMs to answer: then the one after that has it
      let second = 404;
      for (let tries = 0; second === 404 && tries < 20; tries++) second = await status('/art/artist?key=slow&kind=portrait');
      expect(second).to.equal(200);
    } finally {
      await daemon.close();
      session.close();
    }
  });

  it('serves the playing artist\'s picture at /art/artist with the token, 404 for none and another track', async () => {
    const file = path.join(dir, 'p.png');
    await writeFile(file, PNG);
    const playback: Playback = { player: 'mpd', state: 'playing', positionMs: 0, at: 0, rate: 1, changedAt: 0, track: track({ key: '/m/song.mp3' }) };
    const session = new NowPlaying(new PlayerHub([fakePlayer('mpd', { playback })]), { lookup: async () => null as never });
    session.start();
    const daemon = new SleeveDaemon(session, {
      port: 0, socketPath: null, token: 'secret', renderer: new StaticFiles(dir, path.join(dir, 'none.css')),
      artist: new ArtistArt({ pictures: () => [{ file, kind: 'portrait' }], lookup: async () => [] })
    });
    await daemon.listen();
    const get = (urlPath: string) => new Promise<{ status: number; type: unknown }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: daemon.port!, path: urlPath }, response => {
        response.resume();
        response.on('end', () => resolve({ status: response.statusCode!, type: response.headers['content-type'] }));
      });
      req.on('error', reject);
      req.end();
    });
    const key = encodeURIComponent('/m/song.mp3');
    try {
      expect(await get(`/art/artist?key=${key}&kind=portrait&token=secret`)).to.deep.equal({ status: 200, type: 'image/png' });
      expect((await get(`/art/artist?key=${key}&kind=portrait`)).status).to.equal(401);
      expect((await get(`/art/artist?key=${key}&kind=background&token=secret`)).status).to.equal(404);
      expect((await get(`/art/artist?key=other&kind=portrait&token=secret`)).status).to.equal(404);
      expect((await get(`/art/artist?key=${key}&kind=sideways&token=secret`)).status).to.equal(400);
    } finally {
      await daemon.close();
      session.close();
    }
  });
});
