import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import type { Picture } from '../core/tags/reader.ts';
import { readMusicmanPaths, type MusicmanPaths } from '../players/musicman.ts';
import type { Playback, PlayingTrack } from '../players/types.ts';
import { rasterFormat } from './art.ts';
import { requestUrl } from './static.ts';

// Pictures of the playing track's artist, for the pages' looks (backdrop's docs/specs/sleeve.md, "The artist's
// pictures"): GET /art/artist?key=<the track's key>&kind=portrait|background. musicman keeps them (`musicman artists`,
// the artist_picture_files view of its docs/09-contract.md, read-only); an artist it never looked up is looked up once
// through `musicman artists pictures NAME --format=json` (7 s or so the first time), which a request waits for up to
// WAIT_MS: the lookup goes on past it, and a later request for the track gets its answer. One picture of the kind, picked
// at random, stays the track's for as long as it plays. 404 when there is none, so the page shows the cover instead.

export const ARTIST_PATH = '/art/artist';
export const ARTIST_KINDS = ['portrait', 'background'] as const;
export type ArtistKind = typeof ARTIST_KINDS[number];

export interface ArtistPicture {
  file: string;
  kind: ArtistKind;
}

const MAX_BYTES = 16 * 1024 * 1024;
const KEEP = 8;
// How long musicman may take to look an artist up (its sources, then the downloads), and how long a request waits
const LOOKUP_TIMEOUT_MS = 30_000;
export const WAIT_MS = 6000;
// An artist musicman could not look up (none found, or a source down) is not asked about again for this long
const LOOKUP_AGAIN_MS = 60 * 60_000;
const SERVED_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin' };

// "A feat. B": the rest is others, where a comma or "&" may be a band's own (Earth, Wind & Fire)
const FEATURING = /\s+(?:feat\.?|ft\.?|featuring)\s+/i;

// The names a track's artist is looked for by: as it is, less those featured, then the first of several (A, B / A & B /
// A with B / A; B)
export function artistNames(artist: string): string[] {
  const whole = artist.trim();
  const lead = whole.split(FEATURING)[0].trim();
  const first = lead.split(/\s*[,;]\s*|\s+&\s+|\s+(?:with|x)\s+/i)[0].trim();
  const names = new Map([whole, lead, first].filter(Boolean).reverse().map(name => [name.toLowerCase(), name]));
  return [...names.values()].reverse();
}

// What musicman has for an artist by name: its pictures, or null when it has no rows for the name (never looked up,
// or none found)
export type ReadPictures = (name: string) => ArtistPicture[] | null;
// musicman looking an artist up: its pictures (possibly none)
export type LookupPictures = (name: string) => Promise<ArtistPicture[]>;

const isKind = (kind: unknown): kind is ArtistKind => ARTIST_KINDS.includes(kind as ArtistKind);

// The view, opened read-only on first use; null without a musicman database or one that predates it, looked for again
// after VIEW_AGAIN_MS
const VIEW_AGAIN_MS = 60_000;
export function musicmanPictures({ now = Date.now, paths = readMusicmanPaths }: { now?: () => number; paths?: () => MusicmanPaths | null } = {}): ReadPictures {
  let db: DatabaseSync | null = null;
  let triedAt = -Infinity;
  const open = (): DatabaseSync | null => {
    if (db || now() - triedAt < VIEW_AGAIN_MS) return db;
    triedAt = now();
    try {
      const dbPath = paths()?.db.path;
      db = dbPath ? new DatabaseSync(dbPath, { readOnly: true }) : null;
      if (db && !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = 'artist_picture_files'").get()) {
        db.close();
        db = null;
      }
    } catch {
      db = null;
    }
    return db;
  };
  return name => {
    const rows = open()?.prepare('SELECT file, kind FROM artist_picture_files WHERE artist = ? COLLATE NOCASE ORDER BY kind, id')
      .all(name) as { file: string; kind: string }[] | undefined;
    if (!rows?.length) return null;
    return rows.filter(row => isKind(row.kind)).map(row => ({ file: row.file, kind: row.kind as ArtistKind }));
  };
}

export function musicmanLookup(timeoutMs = LOOKUP_TIMEOUT_MS): LookupPictures {
  return name => new Promise((resolve, reject) => {
    execFile('musicman', ['artists', 'pictures', '--format=json', '--', name], { timeout: timeoutMs, maxBuffer: 1 << 20 }, (error, stdout) => {
      if (error) return reject(error);
      try {
        const text = String(stdout);
        const answer = JSON.parse(text.slice(text.indexOf('{'))) as { pictures?: { file?: unknown; kind?: unknown }[] };
        resolve((answer.pictures ?? []).filter(picture => typeof picture.file === 'string' && isKind(picture.kind))
          .map(picture => ({ file: picture.file as string, kind: picture.kind as ArtistKind })));
      } catch (parseError) {
        reject(parseError);
      }
    });
  });
}

export interface ArtistArtOptions {
  pictures?: ReadPictures;
  lookup?: LookupPictures;
  random?: () => number;
  now?: () => number;
  waitMs?: number;
}

export class ArtistArt {
  private pictures: ReadPictures;
  private lookup: LookupPictures;
  private random: () => number;
  private now: () => number;
  private waitMs: number;
  // The picture picked for a track's key, artist and kind, the most recent last; none found is not kept, as the artist's
  // pictures may come yet (looked limits how often musicman is asked)
  private picked = new Map<string, Promise<Picture | null>>();
  // Names musicman was asked to look up: when, so one with nothing is not asked again soon
  private looked = new Map<string, number>();
  // The names of the artist last asked about, and the end of the lookups waiting: musicman runs one at a time, and a
  // name no longer wanted when its turn comes (tracks skipped past) is not looked up
  private wanted = new Set<string>();
  private turn: Promise<unknown> = Promise.resolve();
  // The lookups under way or waiting, by name: the portrait and the background, asked for together, share one
  private looking = new Map<string, Promise<ArtistPicture[]>>();

  constructor({ pictures = musicmanPictures(), lookup = musicmanLookup(), random = Math.random, now = Date.now, waitMs = WAIT_MS }: ArtistArtOptions = {}) {
    this.waitMs = waitMs;
    this.pictures = pictures;
    this.lookup = lookup;
    this.random = random;
    this.now = now;
  }

  // Answers GET /art/artist for playback; false for any other request
  async serve(request: IncomingMessage, response: ServerResponse, playback: Playback | null): Promise<boolean> {
    const url = requestUrl(request);
    if (!url || url.pathname !== ARTIST_PATH || (request.method !== 'GET' && request.method !== 'HEAD')) return false;
    const track = playback?.track;
    const kind = url.searchParams.get('kind') ?? 'portrait';
    if (!isKind(kind)) {
      response.writeHead(400, { 'Content-Type': 'text/plain' }).end('kind is portrait or background\n');
      return true;
    }
    if (!track || url.searchParams.get('key') !== track.key) {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('not the track playing\n');
      return true;
    }
    // Not found in time: 404 for now, the lookup going on for the next request
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), this.waitMs); });
    const picture = await Promise.race([this.picture(track, kind), late]).finally(() => clearTimeout(timer));
    if (!picture) {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end(`no ${kind} of the artist\n`);
      return true;
    }
    response.writeHead(200, { 'Content-Type': picture.format, 'Content-Length': picture.data.length, 'Cache-Control': 'private, max-age=3600', ...SERVED_HEADERS });
    response.end(request.method === 'HEAD' ? undefined : picture.data);
    return true;
  }

  // The track's picture of the kind, picked once while the track is among the last few; null for none yet
  picture(track: PlayingTrack, kind: ArtistKind): Promise<Picture | null> {
    this.wanted = new Set(artistNames(track.artist).map(name => name.toLowerCase()));
    const id = JSON.stringify([track.key, track.artist, kind]);
    const known = this.picked.get(id);
    if (known) return known;
    const found = this.pick(track.artist, kind).catch(() => null);
    this.picked.set(id, found);
    void found.then(picture => { if (!picture && this.picked.get(id) === found) this.picked.delete(id); });
    while (this.picked.size > KEEP) this.picked.delete(this.picked.keys().next().value!);
    return found;
  }

  private async pick(artist: string, kind: ArtistKind): Promise<Picture | null> {
    const choices = (await this.find(artist)).filter(picture => picture.kind === kind);
    // At random, then the next ones when a file cannot be read
    const start = Math.floor(this.random() * choices.length);
    for (let index = 0; index < choices.length; index++) {
      const data = await imageFile(choices[(start + index) % choices.length].file);
      if (data) return data;
    }
    return null;
  }

  // The artist's pictures under the whole name, known to musicman or looked up, then under the first of several: a band
  // with a comma would get its first word's otherwise. "A feat. B" is no artist to look up, so there A comes at once.
  private async find(artist: string): Promise<ArtistPicture[]> {
    for (const name of artistNames(artist)) {
      const found = this.pictures(name) ?? (FEATURING.test(name) ? [] : await this.lookUp(name));
      if (found.length) return found;
    }
    return [];
  }

  // musicman's answer for the name, the lookup under way shared; none when it was asked lately
  private lookUp(name: string): Promise<ArtistPicture[]> {
    const key = name.toLowerCase();
    const running = this.looking.get(key);
    if (running) return running;
    const asked = this.looked.get(key);
    if (asked !== undefined && this.now() - asked < LOOKUP_AGAIN_MS) return Promise.resolve([]);
    const ask = async (): Promise<ArtistPicture[]> => {
      if (!this.wanted.has(key)) return [];
      this.looked.set(key, this.now());
      return this.lookup(name);
    };
    const lookup = this.turn.then(ask).catch(() => []).finally(() => this.looking.delete(key));
    this.turn = lookup;
    this.looking.set(key, lookup);
    return lookup;
  }
}

// A picture file as what its bytes are, when it is a raster image and not too big
async function imageFile(file: string): Promise<Picture | null> {
  try {
    if ((await stat(file)).size > MAX_BYTES) return null;
    const data = new Uint8Array(await readFile(file));
    const format = rasterFormat(data);
    return format ? { format, data } : null;
  } catch {
    return null;
  }
}
