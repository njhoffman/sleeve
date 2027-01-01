import { parseFile, type IAudioMetadata, type ILyricsTag } from 'music-metadata';
import type { LyricLine } from '../types.ts';
import type { FileTags, Picture, StoredLyrics, TagReader } from './reader.ts';

// The TagReader on music-metadata (read-only). ID3 custom frames such as musicman's TXXX:sp_track_id come
// from the native tags; the rest from music-metadata's common tags.

// SYLT timestamp formats (ID3v2.4 4.9): 1 is MPEG frames, which need the frame rate to convert; 2 is milliseconds
const SYLT_MILLISECONDS = 2;

type NativeTag = { id: string; value: unknown };

function nativeValue(metadata: IAudioMetadata, id: string): string | undefined {
  for (const tags of Object.values(metadata.native) as NativeTag[][]) {
    const found = tags.find(tag => tag.id === id);
    if (found && typeof found.value === 'string' && found.value.trim()) return found.value.trim();
  }
  return undefined;
}

export function storedLyrics(tag: ILyricsTag): StoredLyrics | null {
  if (tag.syncText?.length) {
    if (tag.timeStampFormat !== SYLT_MILLISECONDS) return null;
    const lines: LyricLine[] = tag.syncText
      .filter(item => typeof item.timestamp === 'number' && item.text.trim())
      .map(item => ({ time: item.timestamp as number, text: item.text.trim() }));
    return lines.length ? { frame: 'SYLT', synced: true, text: '', lines } : null;
  }
  if (tag.text?.trim()) return { frame: 'USLT', synced: false, text: tag.text, lines: [] };
  return null;
}

// One ISRC from a tag that may hold several: taggers join a remaster's and the original's in one TSRC
// ("GBBKS0700111;GBBKS9200024"), which no service takes as an ISRC. The first well-formed one (hyphens and case aside),
// or undefined when none is ("N/A", "0"), so the next place an ISRC is kept is read instead.
export function firstIsrc(value: string | undefined): string | undefined {
  if (!value) return undefined;
  for (const part of value.split(/[;,/\s]+/)) {
    const isrc = part.replace(/-/g, '').toUpperCase();
    if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) return isrc;
  }
  return undefined;
}

// A MusicBrainz recording id is a UUID: some files hold a Spotify track id in the UFID for musicbrainz.org instead
const MUSICBRAINZ_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function musicbrainzRecording(value: string | undefined): value is string {
  return typeof value === 'string' && MUSICBRAINZ_ID.test(value);
}

export function fromMetadata(metadata: IAudioMetadata): FileTags {
  // TSRC first, then musicman's TXXX:sp_isrc when TSRC has none worth sending
  const isrc = firstIsrc(metadata.common.isrcs?.[0]) ?? firstIsrc(nativeValue(metadata, 'TXXX:sp_isrc'));
  const { common, format } = metadata;
  const spotifyDuration = Number(nativeValue(metadata, 'TXXX:sp_duration_ms'));
  return {
    ...(common.artist ? { artist: common.artist } : {}),
    ...(common.title ? { title: common.title } : {}),
    ...(common.album ? { album: common.album } : {}),
    ...(format.duration ? { durationMs: Math.round(format.duration * 1000) } : {}),
    ...(isrc ? { isrc } : {}),
    ...(musicbrainzRecording(common.mbRecordingId) ? { musicbrainzId: common.mbRecordingId } : {}),
    ...(nativeValue(metadata, 'TXXX:sp_track_id') ? { spotifyId: nativeValue(metadata, 'TXXX:sp_track_id') } : {}),
    ...(Number.isFinite(spotifyDuration) && spotifyDuration > 0 ? { spotifyDurationMs: spotifyDuration } : {}),
    lyrics: lyricsOf(metadata)
  };
}

// The lyrics frames as the file holds them. For ID3 the native USLT and SYLT frames: since 13.2, music-metadata's common
// lyrics parse LRC in a USLT into timed lines and drop the timestamps from its text, so a USLT holding LRC would read
// as a SYLT, and its word tags as text. Other formats' comments (Vorbis and APE LYRICS, MP4's ©lyr) as they are too, and
// anything else through the common lyrics.
const LYRICS_COMMENT = /^(?:unsynced|synced)?lyrics$|^\u00a9lyr$/i;
function lyricsOf(metadata: IAudioMetadata): StoredLyrics[] {
  const frames = Object.entries(metadata.native).filter(([format]) => format.startsWith('ID3v2')).flatMap(([, tags]) => tags)
    .filter(tag => tag.id === 'USLT' || tag.id === 'SYLT');
  const comments = Object.values(metadata.native).flat().filter(tag => LYRICS_COMMENT.test(tag.id) && typeof tag.value === 'string');
  const stored = frames.length
    ? frames.map(tag => tag.id === 'USLT' ? storedLyrics({ text: String((tag.value as { text?: unknown }).text ?? '') } as ILyricsTag) : storedLyrics(tag.value as ILyricsTag))
    : comments.length ? comments.map(tag => storedLyrics({ text: tag.value } as ILyricsTag))
      : (metadata.common.lyrics ?? []).map(storedLyrics);
  return stored.filter((item): item is StoredLyrics => item !== null);
}

export const musicMetadataReader: TagReader = {
  async read(file: string): Promise<FileTags> {
    // duration: true measures the audio when the header does not state it (common for VBR mp3s)
    return fromMetadata(await parseFile(file, { duration: true, skipCovers: true }));
  },

  async picture(file: string): Promise<Picture | null> {
    const { common } = await parseFile(file, { skipCovers: false, skipPostHeaders: true });
    const pictures = common.picture ?? [];
    const front = pictures.find(picture => /front/i.test(picture.type ?? '')) ?? pictures[0];
    return front ? { format: front.format, data: front.data } : null;
  }
};
