import { parseLrc } from '../lrc.ts';
import { likeliestTracks } from '../match.ts';
import type { Candidate, LyricLine, LyricWord, Lyrics, MatchedTrack, TrackQuery } from '../types.ts';
import { wordsFit } from '../words.ts';
import { ProviderHttpError, type Provider, type ProviderContext } from './provider.ts';
import { BREAK_MS } from './musixmatch.ts';

// NetEase Cloud Music (music.163.com): synced LRC with no account. Its search ranks loosely (live versions,
// covers and other songs of the artist come first), so the search results, which carry each song's length,
// are scored against the query before any lyrics are fetched, and lyrics are fetched only for the best few
// that could pass. Its lyrics often open with credit lines ("作词 : Thom Yorke", lyricist; "作曲", composer),
// which are dropped. For instrumentals it often has a single line saying so ("纯音乐，请欣赏", pure music, please
// enjoy) in place of lyrics, which makes the song instrumental. The Chinese translation (tlyric) is not used.
//
// Word times come in the same answer (yrc, asked with yv=-1) for about 40% of this library's songs (sampled
// 2026-12-08). They are NetEase's own and closer to the singing than its LRC: against LRCLIB's word times over 25
// songs, yrc's lines started a median 100 ms off (p90 520 ms), its LRC's 271 ms (p90 1200 ms), and its words a
// median 100 ms. So when yrc has words the lyrics are built from it, lines and all; otherwise from the LRC.

const BASE = 'https://music.163.com/api';
// Search results asked for, and how many of the best-scored get their lyrics fetched
const SEARCH_LIMIT = 20;
const LYRIC_FETCHES = 2;

export interface NeteaseSong {
  id: number;
  name: string;
  artists: Array<{ name: string }>;
  album?: { name?: string | null } | null;
  // Milliseconds
  duration?: number;
}

interface NeteaseLyricResponse {
  code: number;
  nolyric?: boolean;
  uncollected?: boolean;
  lrc?: { lyric?: string };
  yrc?: { lyric?: string };
}

// Credit lines: a role in Chinese or English, a colon (either width) and names
const CREDIT = /^(作词|作曲|编曲|制作人|制作|监制|混音|母带|录音|和声|吉他|贝斯|鼓|键盘|弦乐|出品|发行|词|曲|lyricist|lyrics by|composer|composed by|arranger|producer)\s*[:：]/i;

export function stripCredits(lyrics: Lyrics): Lyrics {
  return { ...lyrics, lines: lyrics.lines.filter(line => !CREDIT.test(line.text.trim())) };
}

// "纯音乐", "纯音乐，请欣赏", "此歌曲为没有填词的纯音乐，请您欣赏" and the like
const PURE_MUSIC = /^(此歌曲为没有填词的)?纯音乐(\s*[，,。.]?\s*请(您)?欣赏)?\s*[。.!！~～]*$/;

// Lyrics that only say the song is instrumental
export function isPureMusic(lyrics: Lyrics): boolean {
  const said = lyrics.lines.map(line => line.text.trim()).filter(Boolean);
  return said.length > 0 && said.every(text => PURE_MUSIC.test(text));
}

export function trackOf(song: NeteaseSong): MatchedTrack {
  return {
    artist: song.artists.map(artist => artist.name).join(', '),
    title: song.name,
    ...(song.album?.name ? { album: song.album.name } : {}),
    ...(song.duration ? { durationMs: song.duration } : {})
  };
}

async function request(path: string, params: Record<string, string>, context: ProviderContext): Promise<{ code?: number; message?: string; msg?: string }> {
  const response = await context.fetch(`${BASE}${path}?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': context.userAgent, Accept: 'application/json' }, signal: context.signal
  });
  if (!response.ok) throw new ProviderHttpError('NetEase', response.status, (await response.text().catch(() => '')).slice(0, 200));
  const body = await response.json() as { code?: number; message?: string; msg?: string };
  // Errors also come as HTTP 200 with their own code (e.g. -460 when it refuses a client)
  if (body.code !== undefined && body.code !== 200) throw new ProviderHttpError('NetEase', body.code, body.message ?? body.msg ?? '');
  return body;
}

// The search results most likely to be the track, best first, without the ones that cannot pass
export function bestSongs(query: TrackQuery, songs: NeteaseSong[], count = LYRIC_FETCHES): NeteaseSong[] {
  return likeliestTracks(query, songs, trackOf, count);
}

// NetEase's yrc, one sung line per text line: `[start,duration]`, then each word as `(start,duration,0)text`, in ms from
// the start of the song, a word's text keeping the space after it. Lines in other forms (credits as JSON, on some of
// its endpoints) are skipped. A line whose words do not make it up (wordsFit), or that has none, keeps its time and
// text without words. The line ends at start + duration, and a blank line marks each gap of BREAK_MS or more after
// one, as with Musixmatch's richsync: yrc has no blank lines of its own. Null when no line has words.
const YRC_LINE = /^\[(\d+),(\d+)\](.*)$/;
const YRC_WORD = /\((\d+),\d+,-?\d+\)/;

export function yrcLyrics(text: string): Lyrics | null {
  const sung: Array<{ line: LyricLine; end: number }> = [];
  for (const row of text.split(/\r?\n/)) {
    const match = YRC_LINE.exec(row.trim());
    if (!match) continue;
    const time = Number(match[1]);
    const end = time + Number(match[2]);
    // ['', start, text, start, text, ...]: a word's text runs to the next word's tag, so "(ooh)" stays in it
    const parts = match[3].split(YRC_WORD);
    const words: LyricWord[] = [];
    for (let at = 1; at < parts.length; at += 2) words.push({ time: Number(parts[at]), text: parts[at + 1] ?? '' });
    // Text before the first tag ("Oh (1200,300,0)yeah"): sung from the line's start, a word of its own
    if (words.length && parts[0].trim()) words.unshift({ time: Math.min(time, words[0].time), text: parts[0] });
    const own = (words.length ? words.map(word => word.text).join('') : parts[0]).replace(/\s+/g, ' ').trim();
    if (!own) continue;
    sung.push({
      end,
      line: words.length && wordsFit({ time, text: own }, words)
        ? { time, text: own, words, ...(end >= words[words.length - 1].time ? { end } : {}) }
        : { time, text: own }
    });
  }
  if (!sung.some(({ line }) => line.words)) return null;
  sung.sort((a, b) => a.line.time! - b.line.time!);
  const lines: LyricLine[] = [];
  sung.forEach(({ line, end }, at) => {
    lines.push(line);
    const next = sung[at + 1];
    if (!next || next.line.time! - end >= BREAK_MS) lines.push({ time: end, text: '' });
  });
  return { synced: true, instrumental: false, lines };
}

async function lyricsFor(song: NeteaseSong, context: ProviderContext): Promise<Candidate | null> {
  const body = await request('/song/lyric', { id: String(song.id), lv: '-1', kv: '-1', tv: '-1', yv: '-1' }, context) as NeteaseLyricResponse;
  if (body.nolyric) return { provider: 'netease', id: String(song.id), track: trackOf(song), lyrics: { synced: false, instrumental: true, lines: [] } };
  const worded = body.yrc?.lyric ? yrcLyrics(body.yrc.lyric) : null;
  const text = body.lrc?.lyric?.trim();
  if (!worded && !text) return null;
  const stripped = stripCredits(worded ?? parseLrc(text!));
  // A break left behind by credit lines taken out: none at the start, none twice in a row
  const lyrics = { ...stripped, lines: stripped.lines.filter((line, at, all) => line.text || (at > 0 && all[at - 1].text)) };
  if (!lyrics.lines.some(line => line.text)) return null;
  if (isPureMusic(lyrics)) return { provider: 'netease', id: String(song.id), track: trackOf(song), lyrics: { synced: false, instrumental: true, lines: [] } };
  return { provider: 'netease', id: String(song.id), track: trackOf(song), lyrics };
}

export const netease: Provider = {
  name: 'netease',
  local: false,
  words: true,

  async search(query: TrackQuery, context: ProviderContext): Promise<Candidate[]> {
    const body = await request('/search/get', { s: `${query.title} ${query.artist}`, type: '1', limit: String(SEARCH_LIMIT), offset: '0' }, context) as {
      result?: { songs?: NeteaseSong[] };
    };
    const songs = bestSongs(query, body.result?.songs ?? []);
    const settled = await Promise.allSettled(songs.map(song => lyricsFor(song, context)));
    const found = settled.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
    const failed = settled.find(result => result.status === 'rejected');
    if (failed) {
      // One song's request failing leaves the other's lyrics as they are, not stored as all NetEase has
      if (!found.length || context.signal.aborted) throw failed.reason;
      context.partial?.(failed.reason);
    }
    return found;
  }
};
