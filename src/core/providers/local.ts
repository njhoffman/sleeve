import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { looksLikeLrc, parseLrc } from '../lrc.ts';
import type { Candidate, Lyrics, TrackQuery } from '../types.ts';
import type { Provider, ProviderContext } from './provider.ts';

// Lyrics that come with a local file: an .lrc next to it (same name), and lyrics in its own tags. Both are
// exact: they belong to this file, so they need no matching.

function trackOf(query: TrackQuery) {
  return {
    artist: query.artist, title: query.title,
    ...(query.album ? { album: query.album } : {}),
    ...(query.durationMs ? { durationMs: query.durationMs } : {})
  };
}

// "song.mp3" -> "song.lrc"
export function sidecarPath(file: string): string {
  return path.join(path.dirname(file), `${path.basename(file, path.extname(file))}.lrc`);
}

// Lyrics files come in whatever encoding their maker used: by the byte order mark when there is one, else UTF-8 when it
// is valid, else Windows-1252 (Latin-1 with the curly quotes)
export function decodeText(bytes: Uint8Array): string {
  const marked = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
  if (marked) return new TextDecoder(marked).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export const sidecar: Provider = {
  name: 'sidecar',
  local: true,

  async search(query: TrackQuery): Promise<Candidate[]> {
    if (!query.path) return [];
    let text: string;
    try {
      text = decodeText(await readFile(sidecarPath(query.path)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const lyrics = parseLrc(text);
    if (!lyrics.lines.length) return [];
    return [{ provider: 'sidecar', id: sidecarPath(query.path), track: trackOf(query), lyrics, exact: true }];
  }
};

export const embedded: Provider = {
  name: 'embedded',
  local: true,

  async search(query: TrackQuery, context: ProviderContext): Promise<Candidate[]> {
    if (!query.path) return [];
    const tags = await context.tags.read(query.path);
    return tags.lyrics.flatMap(stored => {
      let lyrics: Lyrics;
      if (stored.synced) lyrics = { synced: true, instrumental: false, lines: stored.lines };
      // LRC text in an unsynced frame (USLT) is common, since few players read SYLT
      else if (looksLikeLrc(stored.text)) lyrics = parseLrc(stored.text);
      else lyrics = { synced: false, instrumental: false, lines: stored.text.split(/\r?\n/).filter(text => text.trim()).map(text => ({ time: null, text: text.trim() })) };
      if (!lyrics.lines.length) return [];
      return [{ provider: 'embedded', id: `${query.path}#${stored.frame}`, track: trackOf(query), lyrics, exact: true }];
    });
  }
};
