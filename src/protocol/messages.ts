import type { LyricsResult, ReportKind, TrackMark, TrackQuery } from '../core/types.ts';
import type { PlaybackState, PlayingTrack, SyncReading } from '../players/types.ts';

// The messages between sleeved and its clients, the same over the WebSocket (one per text frame) and the Unix
// socket (one JSON object per line). docs/protocol.md describes them. Free of Node imports, so a browser
// client imports this file as it is.
//
// The daemon sends state as it changes and each client works out the current line itself from the lyrics and
// the playback clock; clients that cannot (shell scripts, status bars) subscribe to `line` messages instead.

export const PROTOCOL_VERSION = 1;

// What a page shows besides the lyrics, and where
export const NOW_PRESETS = ['lyrics', 'minimal', 'full', 'card', 'strip'] as const;
export const NOW_POSITIONS = ['top-left', 'top-center', 'top-right', 'center-left', 'center', 'center-right', 'bottom-left', 'bottom-center', 'bottom-right'] as const;
export const LYRICS_ALIGNS = ['left', 'center', 'right'] as const;
// How the lyrics run: vertical, line under line, the current one at the anchor; horizontal, the whole song in one row
// moving right to left, the word sung held where align says (a third in, the middle, two thirds in), since 0.97.0
export const LYRICS_DIRECTIONS = ['vertical', 'horizontal'] as const;
// How the current line shows its words being sung (lines with word times, or estimated ones): fill sweeps through each
// word, word lights each whole as it starts, pop lights each whole and lifts the one being sung, underline sweeps a bar
// under the line, none shows whole lines (since 0.67.0)
export const WORD_STYLES = ['fill', 'word', 'pop', 'underline', 'none'] as const;
export type WordStyle = typeof WORD_STYLES[number];
// How the sweeping styles (fill, underline) move through each word: linear at a steady rate, ease-out quick then
// slowing, ease-in-out slow at both ends, steps a jump per two letters (since 0.69.0)
export const WORD_EASES = ['linear', 'ease-out', 'ease-in-out', 'steps'] as const;
export type WordEase = typeof WORD_EASES[number];
// Effects over any word style, as many as wanted, each timed from the word's own start and length (since 0.77.0):
// pulse flashes the word being sung to the word color and lets it settle, ripple sends an echo of it outward, wave runs
// its letters up and down, swell grows a held word, spotlight dims all but it, bounce hops a ball from word to word,
// rise lifts each word into place as it starts, trail leaves a fading glow on the words just sung; since 0.101.0
// flicker catches like a neon tube, jitter shakes, type brings the words in only as they are sung, focus blurs the other
// lines by how far they are
export const WORD_EFFECTS = ['pulse', 'ripple', 'wave', 'swell', 'spotlight', 'bounce', 'rise', 'trail', 'flicker', 'jitter', 'type', 'focus'] as const;
export type WordEffect = typeof WORD_EFFECTS[number];

// A list of effects, spaces or commas between, each once, in WORD_EFFECTS's order; none or '' for none. null: a name
// it does not know
export function parseWordEffects(text: string): WordEffect[] | null {
  const names = text.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (names.length === 1 && names[0] === 'none') return [];
  if (!names.every(name => (WORD_EFFECTS as readonly string[]).includes(name))) return null;
  return WORD_EFFECTS.filter(effect => names.includes(effect));
}
export type NowPreset = typeof NOW_PRESETS[number];
export type NowPosition = typeof NOW_POSITIONS[number];
export type LyricsAlign = typeof LYRICS_ALIGNS[number];
export type LyricsDirection = typeof LYRICS_DIRECTIONS[number];

// A part of the window, relative to it: WxH+X+Y, each part pixels or a percentage of the window ("33%x100%+0+0")
export interface AreaLength {
  value: number;
  percent: boolean;
}
export interface Area {
  width: AreaLength;
  height: AreaLength;
  x: AreaLength;
  y: AreaLength;
}

const AREA_LENGTH = '\\d+(?:\\.\\d+)?%?';
const AREA = new RegExp(`^(${AREA_LENGTH})x(${AREA_LENGTH})([+-]${AREA_LENGTH})([+-]${AREA_LENGTH})$`);

// The area an option names; null for a form it cannot read or one with no size
export function parseArea(text: string): Area | null {
  const match = AREA.exec(text.trim());
  if (!match) return null;
  const [width, height, x, y] = match.slice(1).map(part => ({ value: Number.parseFloat(part), percent: part.endsWith('%') }));
  return width.value > 0 && height.value > 0 ? { width, height, x, y } : null;
}

// A lyrics area may also be none (since 0.54.0): no lyrics at all, for a page that shows only the panel or the cover
export const NO_LYRICS = 'none';
export function isLyricsArea(text: string): boolean {
  return text.trim() === NO_LYRICS || !!parseArea(text);
}

// What fills the window behind the content. A color's alpha, or the cover's, is the background's alone: text stays solid.
// The lyrics area takes the same, behind the lyrics alone (parseLyricsBackground).
export type PageBackground =
  | { kind: 'transparent' }
  | { kind: 'color'; color: string; alpha: number }
  // alpha null: the cover over the page's own color, as a window draws it; a number: at that opacity, over what is behind the window.
  // artist (since 0.110.0): the artist's wide picture in the cover's place (/art/artist), the cover while there is none
  | { kind: 'cover'; alpha: number | null; artist?: boolean };

// transparent, #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6; null for anything else
export function parseBackground(text: string): PageBackground | null {
  const value = text.trim().toLowerCase();
  if (value === 'transparent') return { kind: 'transparent' };
  const picture = /^(cover|artist)(?:@(\d*\.?\d+))?$/.exec(value);
  if (picture) {
    const alpha = picture[2] === undefined ? null : Number(picture[2]);
    if (alpha !== null && alpha > 1) return null;
    return picture[1] === 'artist' ? { kind: 'cover', alpha, artist: true } : { kind: 'cover', alpha };
  }
  const color = /^(#[0-9a-f]{6})([0-9a-f]{2})?$/.exec(value);
  return color ? { kind: 'color', color: color[1], alpha: color[2] ? Number.parseInt(color[2], 16) / 255 : 1 } : null;
}

// What lies behind the lyrics area alone: none (or transparent), or a fill as parseBackground takes it, the cover's look
// from --lyrics-art-* over the window's --art-*; null for anything else
export function parseLyricsBackground(text: string): PageBackground | null {
  const value = text.trim().toLowerCase();
  return value === 'none' ? { kind: 'transparent' } : parseBackground(value);
}

// Stylesheet variables a page takes from its URL or a display change, over its stylesheet: the cover and its animation
// (--art-*, --flow-*, --swirl-*), the lyrics (--lyrics-*: their scrim, and since 0.56.0 their size, colors, weight, glow
// and edge fades), the now-playing panel's size and distance from the edge (--now-scale, --now-margin, since 0.49.0),
// since 0.78.0 the parts' opacities (--now-opacity, --now-cover-opacity, --now-text-opacity, --background-opacity), and
// since 0.80.0 the panel's look (NOW_LOOK), since 0.81.0 --song-fade, since 0.112.0 --motion,
// all but those the page works out itself. Values keep to a set of characters that cannot leave a declaration or load anything (no quotes, semicolons,
// braces, slashes or url()), so a page can write them into a stylesheet as they are. An empty value removes the name.
export type StyleVariables = Record<string, string>;
const NOW_BACKGROUND = ['opacity', 'mask', 'falloff', 'gradient', 'shadow', 'inner-shadow', 'border', 'blur', 'saturate', 'brightness'].map(name => `background-${name}`);
const NOW_PARTS = ['title', 'artist', 'album', 'source', 'seek', 'track', 'times', 'badge', 'shadow'].map(name => `${name}-opacity`);
const NOW_LOOK = [...NOW_BACKGROUND, ...NOW_PARTS, 'font', 'letter-spacing', 'art', 'cover-radius', 'cover-shadow', 'cover-spin', 'text-scale', 'cover-scale', 'color', 'color-dim', 'glow', 'weight', 'title-weight', 'background', 'background-padding', 'background-radius', 'background-edge', 'background-shape', 'halo', 'halo-size'];
const STYLE_NAME = new RegExp(`^--(?:art|flow|swirl|lyrics)-[a-z][a-z0-9-]*$|^--now-(?:scale|margin|opacity|cover-opacity|text-opacity|${NOW_LOOK.join('|')})$|^--background-opacity$|^--song-fade$|^--motion$`);
const STYLE_COMPUTED = ['--lyrics-mask-edge-used', '--art-layer-opacity', '--lyrics-scrim-alpha', '--lyrics-veil', '--swirl-tint-color'];
const STYLE_VALUE = /^[a-z0-9 .,%()#+-]{0,100}$/i;
export const STYLE_HELP = '--art-*, --flow-*, --swirl-*, --lyrics-*, --now-scale, --now-margin, --now-opacity, --now-cover-opacity, --now-text-opacity, --now-text-scale, --now-cover-scale, --now-color, --now-color-dim, --now-glow, --now-weight, --now-title-weight, --now-background(-padding, -radius, -edge, -shape, -opacity, -mask, -falloff, -gradient, -shadow, -inner-shadow, -border, -blur, -saturate, -brightness), --now-(title, artist, album, source, seek, track, times, badge, shadow)-opacity, --now-font, --now-letter-spacing, --now-art, --now-cover-radius, --now-cover-shadow, --now-cover-spin, --now-halo(-size), --background-opacity, --song-fade or --motion names, with values of letters, digits, spaces and . , % ( ) # + -';

// The page's own options, which it also reads from its stylesheet: set through their options (lyricsArea, align,
// lyricsBackground), which check them, never through style
const STYLE_OPTIONS = ['--lyrics-area', '--lyrics-align', '--lyrics-direction', '--lyrics-background', '--lyrics-words', '--lyrics-word-ease', '--lyrics-word-effects'];

export function styleNameError(name: string): string | null {
  if (STYLE_OPTIONS.includes(name)) return `${name} is the page's own option, not a stylesheet variable a page takes: give it as one (${name.slice(2)})`;
  if (!STYLE_NAME.test(name) || STYLE_COMPUTED.includes(name)) return `${name} is not a stylesheet variable a page takes (${STYLE_HELP})`;
  return null;
}

export function styleValueError(name: string, value: string): string | null {
  if (!STYLE_VALUE.test(value) || /url\s*\(/i.test(value)) return `${name}: ${value} has characters a page does not take (${STYLE_HELP})`;
  return null;
}

// A style map from untrusted JSON: the map, or the reason it is not one
export function parseStyle(value: unknown): { style: StyleVariables } | { error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'it needs to be an object of stylesheet variables' };
  const style: StyleVariables = {};
  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry !== 'string') return { error: `${name} needs to be a string` };
    const error = styleNameError(name) ?? styleValueError(name, entry.trim());
    if (error) return { error };
    style[name] = entry.trim();
  }
  return { style };
}

// NAME=VALUE pairs (flags), or NAME:VALUE;NAME:VALUE (a URL's ?style=), as a style map; the reason when one is wrong
export function parseStylePairs(pairs: readonly string[], separator: '=' | ':'): { style: StyleVariables } | { error: string } {
  const entries: Record<string, string> = {};
  for (const pair of pairs) {
    if (!pair.trim()) continue;
    const at = pair.indexOf(separator);
    if (at < 1) return { error: `${pair} is not NAME${separator}VALUE` };
    entries[pair.slice(0, at).trim()] = pair.slice(at + 1);
  }
  return parseStyle(entries);
}

export const styleParam = (style: StyleVariables) => Object.entries(style).map(([name, value]) => `${name}:${value}`).join(';');

// Changes to how pages look, over what their URL and stylesheet say, until sleeved restarts
export interface DisplayChange {
  preset?: NowPreset;
  position?: NowPosition;
  align?: LyricsAlign;
  // Since 0.97.0
  direction?: LyricsDirection;
  words?: WordStyle;
  wordEase?: WordEase;
  // The effects over the word style, as parseWordEffects reads them ('none' for none), since 0.77.0
  wordEffects?: string;
  // Where the lyrics lay out, and where the now-playing panel stands, inside the window (see parseArea)
  lyricsArea?: string;
  nowArea?: string;
  // What fills the window behind the content (see parseBackground)
  background?: string;
  // What lies behind the lyrics area alone, over the window's background (see parseLyricsBackground), since 0.57.0
  lyricsBackground?: string;
  // Stylesheet variables over the page's stylesheet (see StyleVariables); a change merges with the last, name by name
  style?: StyleVariables;
  // false hides the lyrics and the panel without closing the page; the background stays
  visible?: boolean;
  // Since 0.94.0: this change stands instead of the page's start options (its URL's look), not over them: what it leaves
  // out falls back to the stylesheet and the defaults. It drops the instance's earlier change, later ones merge over it
  // and it stays so, until a reset brings the start options back.
  replace?: boolean;
}
// For every page, and by the instance a page names (?instance=); an instance's change wins for it
export const ALL_INSTANCES = '*';
export type Displays = Record<string, DisplayChange>;

// Where playback is: positionMs at `at`, a wall-clock time (epoch milliseconds, Date.now()), running on at
// `rate` while playing. A client on the daemon's machine shares its wall clock, which makes the position exact
// whatever the message's delay; one elsewhere sets its own clock against hello's `now` first. Below 0 at a song's start
// while the player's latency runs out: run on from it, and show 0 until it is past.
export interface WirePlayback {
  player: string;
  state: PlaybackState;
  track: PlayingTrack | null;
  positionMs: number;
  at: number;
  rate: number;
}

export interface PlayerProblem {
  player: string;
  problem: string;
}

export interface WireLine {
  // -1 before the first line, or without synced lyrics
  index: number;
  text: string | null;
  // When the line starts, the offset applied (ms into the track)
  timeMs: number | null;
}

// Daemon to client

export interface HelloMessage {
  type: 'hello';
  protocol: number;
  version: string;
  // The daemon's wall clock as it sends hello (epoch ms; since 0.64.0): a client on another machine measures its own
  // clock against it, so playback times stamped by the daemon mean the same there
  now?: number;
  // Over the Unix socket only, while the WebSocket wants a token (since 0.105.0): the token a WebSocket client gives
  // as ?token=, and the page's address with it (#token=)
  token?: string;
  page?: string;
}

export interface PlaybackMessage {
  type: 'playback';
  playback: WirePlayback | null;
}

// The lookup for the track playing: sent when the track changes, when its lookup starts and ends, and after a
// pick or refresh. `key` names the track ("player:track key"), null when nothing plays.
export interface LyricsMessage {
  type: 'lyrics';
  // player:track key, the track this is for; null when nothing plays
  key: string | null;
  // The track's own key, playback.track.key (since 0.59.1): key without the player, which a player name may hold colons in
  trackKey: string | null;
  query: TrackQuery | null;
  loading: boolean;
  error: string | null;
  result: LyricsResult | null;
}

// The offset of the lyrics shown changed (a nudge); everything else in the last lyrics message stands
export interface OffsetMessage {
  type: 'offset';
  offsetMs: number;
  // Whose offset it is: the playing player's own or the shared one (LyricsResult's offsetScope); absent with none stored
  offsetScope?: OffsetScope;
}

export interface PlayersMessage {
  type: 'players';
  problems: PlayerProblem[];
}

// To clients that subscribed to lines: the line now playing, whenever it changes
export interface LineMessage {
  type: 'line';
  key: string | null;
  // As on lyrics (since 0.59.1)
  trackKey: string | null;
  line: WireLine;
}

// Every change in force, sent when one is made, and on connecting when there are any
export interface DisplayMessage {
  type: 'display';
  displays: Displays;
  // Since 0.125.0: the look applied to every page before sleeved restarted (a display command's keep), under the changes here.
  // A page a program places (?managed) leaves it out: that program sends its own
  kept?: DisplayChange;
}

// The cover's colors (since 0.58.0): what a page sampled from the cover of the track playing, before any tint, dim
// or opacity of its own. background is the average; main the commonest coarse colors (4 bits a channel, at most six)
// with their shares of the cover; darkVibrant the cover's dark vibrant color, as node-vibrant finds it (null for none).
export interface CoverColors {
  background: string;
  main: Array<{ color: string; share: number }>;
  darkVibrant: string | null;
}

// The colors of the track playing's cover, once a page has sampled them; key is playback.track.key. Sent when they are
// first known for the track, and on connecting while they are
export interface CoverMessage {
  type: 'cover';
  key: string;
  colors: CoverColors;
}

const HEX = /^#[0-9a-f]{6}$/;

// Cover colors from untrusted JSON, or null when they are not that shape
export function parseCoverColors(value: unknown): CoverColors | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { background, main, darkVibrant } = value as Record<string, unknown>;
  if (typeof background !== 'string' || !HEX.test(background) || !Array.isArray(main) || main.length > 6) return null;
  if (darkVibrant !== null && (typeof darkVibrant !== 'string' || !HEX.test(darkVibrant))) return null;
  const entries = main.map(entry => {
    const { color, share } = (entry ?? {}) as Record<string, unknown>;
    return typeof color === 'string' && HEX.test(color) && typeof share === 'number' && share >= 0 && share <= 1 ? { color, share } : null;
  });
  if (entries.includes(null)) return null;
  return { background, main: entries as CoverColors['main'], darkVibrant };
}

export interface ReplyMessage {
  type: 'reply';
  // The command's id, when it gave one
  id?: string | number;
  ok: boolean;
  error?: string;
  data?: unknown;
}

// sleeve demo's tour of looks (since 0.94.0), sent only by the server sleeve demo runs: on connecting, and at each step.
// options are the look's settings that differ from a window's defaults, as sleeve shell's options; intervalMs is how
// long each look shows before the next, paused true while the tour waits; song (since 0.96.0) what the looks are shown
// over: the demo's own song, or what the system's players play
export type DemoSong = 'demo' | 'playing';
export const DEMO_SONGS: readonly DemoSong[] = ['demo', 'playing'];
export interface DemoMessage {
  type: 'demo';
  index: number;
  count: number;
  name: string;
  description: string;
  options: string[];
  intervalMs: number;
  paused: boolean;
  song: DemoSong;
  // Whether the page shows the card naming the look, until its i key is pressed; shown when absent
  card?: boolean;
}

export type ServerMessage = HelloMessage | PlaybackMessage | LyricsMessage | OffsetMessage | PlayersMessage | LineMessage | DisplayMessage | CoverMessage | DemoMessage | ReplyMessage;

// Client to daemon. Every command is answered with a reply carrying its id.

interface Command {
  id?: string | number;
}

// Offsets are kept for the playing player (scope 'player', the default) or shared by every player without its own
// ('shared'). Both reply with OffsetReply.
export type OffsetScope = 'player' | 'shared';
export const OFFSET_SCOPES: readonly OffsetScope[] = ['player', 'shared'];
export interface NudgeCommand extends Command { type: 'nudge'; ms: number; scope?: OffsetScope }
export interface OffsetCommand extends Command { type: 'offset'; ms: number; scope?: OffsetScope }
// Forgets the playing player's own offset (it falls back to the shared one), or the shared one
export interface UnoffsetCommand extends Command { type: 'unoffset'; scope?: OffsetScope }
// The offset applied now, whose it is and the player playing
export interface OffsetReply { offsetMs: number; scope: OffsetScope | null; player: string | null }
// Every offset stored for the track playing, for a menu: OffsetsReply
export interface OffsetsCommand extends Command { type: 'offsets' }
// applies: set against the lyrics shown, so in effect for its player(s); others are kept for when those lyrics come back
export interface StoredOffset { ms: number; ref: string; applies: boolean }
export interface OffsetsReply extends OffsetReply { track: { artist: string; title: string }; shared: StoredOffset | null; players: Record<string, StoredOffset> }
export interface PickCommand extends Command { type: 'pick'; ref: string }
export interface MarkCommand extends Command { type: 'mark'; mark: TrackMark }
export interface UnpickCommand extends Command { type: 'unpick' }
// The lyrics shown are wrong or mistimed: remembered for the track, and the next best shown; words: their word times
// are wrong, and they show without them
export interface ReportCommand extends Command { type: 'report'; kind: ReportKind }
// Forgets what was reported about the track playing
export interface UnreportCommand extends Command { type: 'unreport' }
// Plays from ms into the track playing, in the player playing it
export interface SeekCommand extends Command { type: 'seek'; ms: number }
// Changes how one instance's page looks, or every page's without one; reset forgets the changes made for it
export interface DisplayCommand extends Command, DisplayChange { type: 'display'; instance?: string; reset?: boolean; keep?: boolean }
// How a page looks now (since 0.125.0), which it says when it connects and at each change: its start options, its stylesheet
// and the changes in force, all told. mode and managed as the shell opened it
export interface PageLook { instance?: string; mode: 'window' | 'overlay'; managed?: boolean; look: DisplayChange }
export interface LookCommand extends Command, PageLook { type: 'look' }
// The looks of the pages open now, as PageLook[]
export interface LooksCommand extends Command { type: 'looks' }
export interface RefreshCommand extends Command { type: 'refresh' }
export interface CandidatesCommand extends Command { type: 'candidates' }
// Sends the playback, lyrics and players messages again (and the line, to a subscriber)
export interface StateCommand extends Command { type: 'state' }
// Answered at once with nothing: a client that hears nothing back knows the connection is gone (since 0.85.0)
export interface PingCommand extends Command { type: 'ping' }
// lines: line messages on or off. lyrics (since 0.91.0): 'best' sends this client lyrics messages without the other
// candidates and the rejected ones (result.candidates and result.rejected empty), for a client that needs only to know
// what shows, as backdrop's followers; 'all' (the default) sends them whole. Each is left as it was when not given.
export const LYRICS_SUBSCRIPTIONS = ['all', 'best'] as const;
export type LyricsSubscription = typeof LYRICS_SUBSCRIPTIONS[number];
export interface SubscribeCommand extends Command { type: 'subscribe'; lines?: boolean; lyrics?: LyricsSubscription }
// A page's sample of the playing track's cover (key: playback.track.key); the first for the track is kept and sent on
export interface CoverColorsCommand extends Command { type: 'coverColors'; key: string; colors: CoverColors }
// A player's output latency (the active player's without one): given with neither, set to ms, or moved by nudge; saved in
// config.json. Replies with LatencyReply.
export interface LatencyCommand extends Command { type: 'latency'; player?: string; ms?: number; nudge?: number }
export interface LatencyReply { player: string; latencyMs: number }
// Tap to sync: pressed as a line or word starts in the song, at `at` (the daemon's wall clock, ms; when it arrives
// without). The start shown nearest that moment is taken as the one meant, and the offset set to put it there. Replies
// with TapReply.
export interface TapCommand extends Command { type: 'tap'; at?: number }
export interface TapReply { offsetMs: number; line: string; word?: string }
// How far back a tap's `at` may be; older ones are refused
export const TAP_MAX_AGE_MS = 10_000;
// The active player's position read now against where sleeved runs it on, to diagnose late lyrics. Replies with SyncReply:
// errorMs positive when the player is ahead (lyrics shown late), the reading's round trip, and the latency set for it.
export interface SyncCommand extends Command { type: 'sync' }
export type SyncReply = SyncReading;

// The reply in a sentence, for a key's toast and for sleeve ctl
export function describeSync({ player, errorMs, roundTripMs, latencyMs }: SyncReply): string {
  const latency = latencyMs ? `, latency ${latencyMs} ms` : '';
  return `${player}: off by ${errorMs > 0 ? '+' : ''}${errorMs} ms, round trip ${roundTripMs} ms${latency}`;
}

// Moves sleeve demo's tour (since 0.94.0): step looks on (negative: back), and paused stops or restarts the timer; song
// (since 0.96.0) shows the looks over the demo's song or what the system plays, and quit ends the demo. Replies with the
// DemoMessage now in force; sleeved itself, which runs no tour, refuses it.
export interface DemoCommand extends Command { type: 'demo'; step?: number; paused?: boolean; song?: DemoSong; quit?: boolean }
export const DEMO_MAX_STEP = 1000;

export type ClientCommand = NudgeCommand | OffsetCommand | UnoffsetCommand | OffsetsCommand | PickCommand | MarkCommand | UnpickCommand | ReportCommand | UnreportCommand | SeekCommand | DisplayCommand | RefreshCommand | CandidatesCommand
  | StateCommand | LookCommand | LooksCommand | SubscribeCommand | CoverColorsCommand | LatencyCommand | TapCommand | SyncCommand | PingCommand | DemoCommand;

export const COMMANDS: ReadonlyArray<ClientCommand['type']> = ['nudge', 'offset', 'unoffset', 'offsets', 'pick', 'mark', 'unpick', 'report', 'unreport', 'seek', 'display', 'refresh', 'candidates', 'state', 'subscribe', 'coverColors', 'latency', 'tap', 'sync', 'ping', 'demo', 'look', 'looks'];

// What a report command replies: the lyrics reported, what shows now (null for nothing), and whether that is their words
// alone, nothing else having been found
export interface ReportReply {
  kind: ReportKind;
  ref: string;
  next: string | null;
  untimed: boolean;
}

// The reply in a sentence, for a key's toast and for sleeve ctl
export function describeReport({ kind, ref, next, untimed }: ReportReply): string {
  if (kind === 'words') return `Wrong word times: ${ref}; showing ${next && next !== ref ? next : 'its lines'} without them`;
  const shows = untimed ? 'showing the words without times' : next ? `showing ${next}` : 'no lyrics left';
  return `${kind === 'wrong' ? 'Wrong lyrics' : 'Wrong times'}: ${ref}; ${shows}`;
}

// A command from untrusted JSON text, or why it is not one
export function parseCommand(text: string): { command: ClientCommand } | { error: string; id?: string | number } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: 'Not JSON' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'Not a JSON object' };
  const record = value as Record<string, unknown>;
  const id = typeof record.id === 'string' || typeof record.id === 'number' ? record.id : undefined;
  const failed = (error: string) => ({ error, ...(id !== undefined ? { id } : {}) });
  if (record.id !== undefined && id === undefined) return failed('id must be a string or a number');
  const type = record.type;
  if (typeof type !== 'string' || !(COMMANDS as string[]).includes(type)) return failed(`Unknown command: ${String(type)}`);
  if ((type === 'nudge' || type === 'offset') && !Number.isInteger(record.ms)) return failed(`${type} needs ms, whole milliseconds`);
  if ((type === 'nudge' || type === 'offset' || type === 'unoffset') && record.scope !== undefined && !(OFFSET_SCOPES as readonly unknown[]).includes(record.scope)) {
    return failed(`${type}'s scope must be ${OFFSET_SCOPES.join(' or ')}`);
  }
  if (type === 'pick' && (typeof record.ref !== 'string' || !record.ref)) return failed('pick needs ref, as provider:id');
  if (type === 'mark' && record.mark !== 'none' && record.mark !== 'instrumental') return failed('mark needs mark, none or instrumental');
  if (type === 'report' && record.kind !== 'wrong' && record.kind !== 'mistimed' && record.kind !== 'words') return failed('report needs kind, wrong, mistimed or words');
  if (type === 'seek' && (!Number.isInteger(record.ms) || (record.ms as number) < 0)) return failed('seek needs ms, whole milliseconds, not negative');
  if (type === 'tap' && record.at !== undefined && (!Number.isInteger(record.at) || (record.at as number) < 0)) return failed('tap\'s at must be whole milliseconds of the wall clock');
  if (type === 'latency') {
    if (record.player !== undefined && (typeof record.player !== 'string' || !record.player)) return failed('latency\'s player must be a name');
    if (record.ms !== undefined && (!Number.isInteger(record.ms) || (record.ms as number) < 0)) return failed('latency\'s ms must be whole milliseconds, not negative');
    if (record.nudge !== undefined && !Number.isInteger(record.nudge)) return failed('latency\'s nudge must be whole milliseconds');
    if (record.ms !== undefined && record.nudge !== undefined) return failed('latency takes ms or nudge, not both');
  }
  if (type === 'display') {
    if (record.instance !== undefined && (typeof record.instance !== 'string' || !record.instance || record.instance === '__proto__')) return failed('display needs instance to be a name');
    if (record.preset !== undefined && !(NOW_PRESETS as readonly unknown[]).includes(record.preset)) return failed(`display needs preset to be ${NOW_PRESETS.join(', ')}`);
    if (record.position !== undefined && !(NOW_POSITIONS as readonly unknown[]).includes(record.position)) return failed(`display needs position to be ${NOW_POSITIONS.join(', ')}`);
    if (record.align !== undefined && !(LYRICS_ALIGNS as readonly unknown[]).includes(record.align)) return failed(`display needs align to be ${LYRICS_ALIGNS.join(', ')}`);
    if (record.direction !== undefined && !(LYRICS_DIRECTIONS as readonly unknown[]).includes(record.direction)) return failed(`display needs direction to be ${LYRICS_DIRECTIONS.join(', ')}`);
    if (record.words !== undefined && !(WORD_STYLES as readonly unknown[]).includes(record.words)) return failed(`display needs words to be ${WORD_STYLES.join(', ')}`);
    if (record.wordEase !== undefined && !(WORD_EASES as readonly unknown[]).includes(record.wordEase)) return failed(`display needs wordEase to be ${WORD_EASES.join(', ')}`);
    if (record.wordEffects !== undefined && (typeof record.wordEffects !== 'string' || !parseWordEffects(record.wordEffects))) return failed(`display needs wordEffects to be none or some of ${WORD_EFFECTS.join(', ')}`);
    if (record.lyricsArea !== undefined && (typeof record.lyricsArea !== 'string' || !isLyricsArea(record.lyricsArea))) return failed(`display needs lyricsArea to be WxH+X+Y, in pixels or percent, or none, not ${String(record.lyricsArea)}`);
    if (record.nowArea !== undefined && (typeof record.nowArea !== 'string' || !parseArea(record.nowArea))) return failed(`display needs nowArea to be WxH+X+Y, in pixels or percent, not ${String(record.nowArea)}`);
    if (record.background !== undefined && (typeof record.background !== 'string' || !parseBackground(record.background))) return failed(`display needs background to be transparent, #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6, not ${String(record.background)}`);
    if (record.lyricsBackground !== undefined && (typeof record.lyricsBackground !== 'string' || !parseLyricsBackground(record.lyricsBackground))) return failed(`display needs lyricsBackground to be none, #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6, not ${String(record.lyricsBackground)}`);
    if (record.style !== undefined) {
      const style = parseStyle(record.style);
      if ('error' in style) return failed(`display has a style it cannot take: ${style.error}`);
      // The values as checked (trimmed): a blank one drops its name, and none is longer than the check allows
      record.style = style.style;
    }
    if (record.visible !== undefined && typeof record.visible !== 'boolean') return failed('display needs visible to be true or false');
    if (record.reset !== undefined && typeof record.reset !== 'boolean') return failed('display needs reset to be true or false');
    if (record.replace !== undefined && typeof record.replace !== 'boolean') return failed('display needs replace to be true or false');
    if (record.keep !== undefined && typeof record.keep !== 'boolean') return failed('display needs keep to be true or false');
    if (record.keep && (!record.replace || (record.instance ?? ALL_INSTANCES) !== ALL_INSTANCES)) return failed('display keeps only a look for every page, with replace');
    if (['preset', 'position', 'align', 'direction', 'words', 'wordEase', 'wordEffects', 'lyricsArea', 'nowArea', 'background', 'lyricsBackground', 'style', 'visible', 'reset', 'replace'].every(key => record[key] === undefined)) return failed('display needs something to change');
  }
  if (type === 'look') {
    if (record.instance !== undefined && (typeof record.instance !== 'string' || !record.instance)) return failed('look needs instance to be a name');
    if (record.mode !== 'window' && record.mode !== 'overlay') return failed('look needs mode, window or overlay');
    if (record.managed !== undefined && typeof record.managed !== 'boolean') return failed('look needs managed to be true or false');
    if (!record.look || typeof record.look !== 'object' || Array.isArray(record.look)) return failed('look needs look, as display takes it');
    const look = parseCommand(JSON.stringify({ ...record.look, type: 'display', replace: true }));
    if ('error' in look) return failed(look.error);
  }
  if (type === 'subscribe') {
    if (record.lines !== undefined && typeof record.lines !== 'boolean') return failed('subscribe needs lines, true or false');
    if (record.lyrics !== undefined && !(LYRICS_SUBSCRIPTIONS as readonly unknown[]).includes(record.lyrics)) return failed(`subscribe needs lyrics to be ${LYRICS_SUBSCRIPTIONS.join(' or ')}`);
    if (record.lines === undefined && record.lyrics === undefined) return failed('subscribe needs lines, true or false, or lyrics, all or best');
  }
  if (type === 'coverColors') {
    if (typeof record.key !== 'string' || !record.key) return failed('coverColors needs key, the track playing\'s');
    if (!parseCoverColors(record.colors)) return failed('coverColors needs colors: background, main (at most six of color and share) and darkVibrant, as #rrggbb');
  }
  if (type === 'demo') {
    if (record.step !== undefined && (!Number.isInteger(record.step) || Math.abs(record.step as number) > DEMO_MAX_STEP)) return failed(`demo's step must be a whole number of looks, at most ${DEMO_MAX_STEP} either way`);
    if (record.paused !== undefined && typeof record.paused !== 'boolean') return failed('demo\'s paused must be true or false');
    if (record.song !== undefined && !DEMO_SONGS.includes(record.song as DemoSong)) return failed(`demo's song must be one of ${DEMO_SONGS.join(', ')}`);
    if (record.quit !== undefined && typeof record.quit !== 'boolean') return failed('demo\'s quit must be true or false');
  }
  return { command: record as unknown as ClientCommand };
}
