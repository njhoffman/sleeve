import { expect } from 'chai';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { firstIsrc, musicbrainzRecording, musicMetadataReader, storedLyrics } from '../../src/core/tags/musicMetadata.ts';
import { SILENCE, writeTaggedMp3 } from '../helpers/id3.ts';

describe('music-metadata tag reader', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-tags-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('reads artist, title, album, the measured duration, ISRC, the MusicBrainz id and musicman\'s Spotify fields', async () => {
    const file = await writeTaggedMp3(path.join(dir, 'song.mp3'), {
      artist: 'Attune', title: 'Reminder', album: 'Love', isrc: 'QZDA81821251', musicbrainzId: 'b4f0e8bf-3b1c-4c5d-9a5c-2f2d8a3c1e77',
      custom: { sp_track_id: '0CBShUBd6XzTAH9JMXcJx7', sp_duration_ms: '307000' }
    });
    const tags = await musicMetadataReader.read(file);
    expect(tags).to.deep.include({
      artist: 'Attune', title: 'Reminder', album: 'Love', isrc: 'QZDA81821251',
      spotifyId: '0CBShUBd6XzTAH9JMXcJx7', spotifyDurationMs: 307000, musicbrainzId: 'b4f0e8bf-3b1c-4c5d-9a5c-2f2d8a3c1e77', lyrics: []
    });
    expect(tags.durationMs).to.be.within(2900, 3200);
  });

  it('leaves out a MusicBrainz id that is not a UUID, as a Spotify id some files hold in its UFID', async () => {
    const file = await writeTaggedMp3(path.join(dir, 'song.mp3'), {
      artist: 'Michael Hedges', title: 'Layover', musicbrainzId: '7J8ZDAO1aEDxuWSYVWDi4n', custom: { sp_track_id: '7J8ZDAO1aEDxuWSYVWDi4n' }
    });
    const tags = await musicMetadataReader.read(file);
    expect(tags).not.to.have.property('musicbrainzId');
    expect(tags.spotifyId).to.equal('7J8ZDAO1aEDxuWSYVWDi4n');
    expect(musicbrainzRecording('B4F0E8BF-3B1C-4C5D-9A5C-2F2D8A3C1E77')).to.equal(true);
    expect(musicbrainzRecording('b4f0e8bf3b1c4c5d9a5c2f2d8a3c1e77')).to.equal(false);
    expect(musicbrainzRecording(undefined)).to.equal(false);
  });

  it('reads the first well-formed ISRC of a tag holding several, as a remaster\'s and the original\'s', async () => {
    const file = await writeTaggedMp3(path.join(dir, 'song.mp3'), { artist: 'A', title: 'T', isrc: 'GBBKS0700111;GBBKS9200024' });
    expect((await musicMetadataReader.read(file)).isrc).to.equal('GBBKS0700111');
    expect(firstIsrc('not-one; gb-bks-92-00024')).to.equal('GBBKS9200024');
    expect(firstIsrc('GBBKS0700111 / GBBKS9200024')).to.equal('GBBKS0700111');
    expect(firstIsrc('nonsense')).to.equal(undefined);
    expect(firstIsrc(undefined)).to.equal(undefined);
  });

  it('reads musicman\'s sp_isrc when TSRC holds no well-formed ISRC', async () => {
    const file = await writeTaggedMp3(path.join(dir, 'song.mp3'), { artist: 'A', title: 'T', isrc: 'N/A', custom: { sp_isrc: 'GBBKS9200024' } });
    expect((await musicMetadataReader.read(file)).isrc).to.equal('GBBKS9200024');
    const neither = await writeTaggedMp3(path.join(dir, 'none.mp3'), { artist: 'A', title: 'T', isrc: '0' });
    expect((await musicMetadataReader.read(neither)).isrc).to.equal(undefined);
  });

  it('reads USLT and SYLT lyrics', async () => {
    const file = await writeTaggedMp3(path.join(dir, 'song.mp3'), {
      artist: 'A', title: 'T', unsynced: '[00:01.00]One\n[00:02.00]Two',
      synced: [{ time: 1000, text: 'One' }, { time: 2500, text: 'Two' }]
    });
    const { lyrics } = await musicMetadataReader.read(file);
    expect(lyrics).to.deep.include({ frame: 'USLT', synced: false, text: '[00:01.00]One\n[00:02.00]Two', lines: [] });
    expect(lyrics).to.deep.include({ frame: 'SYLT', synced: true, text: '', lines: [{ time: 1000, text: 'One' }, { time: 2500, text: 'Two' }] });
  });

  it('reads the cover embedded in the file, or none', async () => {
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const file = await writeTaggedMp3(path.join(dir, 'art.mp3'), { title: 'T', picture: { format: 'image/png', data } });
    const picture = await musicMetadataReader.picture!(file);
    expect(picture!.format).to.equal('image/png');
    expect(Buffer.from(picture!.data).equals(data)).to.equal(true);
    expect(await musicMetadataReader.picture!(SILENCE)).to.equal(null);
  });

  it('reads a file without tags', async () => {
    const tags = await musicMetadataReader.read(SILENCE);
    expect(tags.artist).to.equal(undefined);
    expect(tags.lyrics).to.deep.equal([]);
  });

  it('skips SYLT timed in MPEG frames, which need the frame rate', () => {
    expect(storedLyrics({ contentType: 1, timeStampFormat: 1, syncText: [{ text: 'x', timestamp: 10 }] } as never)).to.equal(null);
  });

  it('reads the lyrics comment of a FLAC file as it is, its times and word tags included', async () => {
    const text = '[00:01.00]<00:01.00>one <00:01.50>two';
    const block = (type: number, last: boolean, data: Buffer) => {
      const head = Buffer.alloc(4);
      head.writeUInt32BE(data.length);
      head[0] = type | (last ? 0x80 : 0);
      return Buffer.concat([head, data]);
    };
    // 44.1 kHz, stereo, 16 bits, no samples
    const info = Buffer.alloc(34);
    info.writeUInt16BE(4096, 0);
    info.writeUInt16BE(4096, 2);
    info.writeUInt32BE(0x0ac442f0, 10);
    const sized = (value: string) => { const size = Buffer.alloc(4); size.writeUInt32LE(Buffer.byteLength(value)); return Buffer.concat([size, Buffer.from(value)]); };
    const count = Buffer.alloc(4);
    count.writeUInt32LE(2);
    const file = path.join(dir, 'song.flac');
    await writeFile(file, Buffer.concat([Buffer.from('fLaC'), block(0, false, info), block(4, true, Buffer.concat([sized('test'), count, sized('TITLE=T'), sized(`LYRICS=${text}`)]))]));
    expect((await musicMetadataReader.read(file)).lyrics).to.deep.equal([{ frame: 'USLT', synced: false, text, lines: [] }]);
  });
});
