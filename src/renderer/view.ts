import type { LyricLine, Lyrics, LyricsResult, ScoredCandidate } from '../core/types.ts';
import type { DemoSong, WordEffect } from '../protocol/messages.ts';
import { lyricsTiming, wordSource, wordTimings } from '../now/lines.ts';
import type { NowState } from '../now/state.ts';
import type { PageBackground } from '../protocol/messages.ts';
import { isLyricsArea, LYRICS_ALIGNS, LYRICS_DIRECTIONS, parseWordEffects, WORD_EASES, WORD_STYLES, NO_LYRICS, NOW_POSITIONS, NOW_PRESETS, parseArea, parseBackground, parseLyricsBackground, parseStyle, parseStylePairs, type AreaLength, type StyleVariables, type DisplayChange, type LyricsAlign, type LyricsDirection, type WordEase, type WordStyle, type NowPosition, type NowPreset } from '../protocol/messages.ts';
import type { OverlayColors } from './contrast.ts';

// What the renderer shows, worked out without the DOM, so it is tested in Node.

// Moves value toward target as a critically damped follow with time constant tauMs, the same whatever the frame
// rate, and picking up from wherever it is when the target moves (no restart, no jump)
export function follow(value: number, target: number, dtMs: number, tauMs: number): number {
  if (tauMs <= 0 || dtMs <= 0) return dtMs <= 0 ? value : target;
  const next = target + (value - target) * Math.exp(-dtMs / tauMs);
  return Math.abs(next - target) < 0.05 ? target : next;
}

// follow for a target that moves on its own (the horizontal row, which runs with the song): a steady run is followed
// exactly, only what the value was already off carried on and eased out, while a jump (a seek, a new layout, the wheel),
// a move of more than JUMP_PX plus JUMP_PX_PER_MS of the frame's time, is eased from where the value was over tauMs
export const JUMP_PX = 40;
export const JUMP_PX_PER_MS = 3;
export function followMoving(value: number, lastTarget: number, target: number, dtMs: number, tauMs: number): number {
  const jumped = Math.abs(target - lastTarget) > JUMP_PX + JUMP_PX_PER_MS * Math.max(0, dtMs);
  return target + follow(jumped ? value - target : value - lastTarget, 0, dtMs, tauMs);
}

// "+250 ms", "-1.2 s"
export function formatOffset(ms: number): string {
  const sign = ms > 0 ? '+' : ms < 0 ? '-' : '';
  const size = Math.abs(ms);
  return size >= 1000 ? `${sign}${(size / 1000).toFixed(size % 1000 ? 1 : 0)} s` : `${sign}${size} ms`;
}

// The offset applied and whose: "Offset +2.5 s (mpd)", "(shared)" for the one every player without its own uses
export function offsetToast(state: NowState): string {
  const result = state.result;
  if (!result?.offsetScope) return 'Offset removed';
  const whose = result.offsetScope === 'shared' ? 'shared' : state.playback?.player ?? 'player';
  return `Offset ${formatOffset(result.offsetMs)} (${whose})`;
}

export interface Status {
  // Artist - title, or why there is none
  title: string;
  // Where the lyrics came from, and the user's choices for them
  source: string;
  // Shown in place of lyrics
  message: string | null;
}

// The source line's part about word times: 'words estimated', 'words: musixmatch', or nothing
const words = (source: string | null) => source === 'estimated' ? 'words estimated' : source ? `words: ${source}` : null;

// estimate: the page fills lines without word times by word length (?words=estimate)
export function status(state: NowState, connected: boolean, estimate = false): Status {
  if (!connected) return { title: '', source: '', message: 'Waiting for sleeved' };
  const track = state.playback?.track;
  if (!track) return { title: '', source: '', message: 'Nothing playing' };
  const title = `${track.artist ? `${track.artist} - ` : ''}${track.title}`;
  const result = state.result;
  const best = result?.best;
  const source = best
    ? [best.provider, best.lyrics.synced ? null : 'unsynced', words(wordSource(best, estimate)), result!.pinned ? 'pinned' : null, result!.offsetMs ? `${formatOffset(result!.offsetMs)}${result!.offsetScope === 'shared' ? ' shared' : ''}` : null]
      .filter(Boolean).join(' · ')
    : result?.marked ? 'marked' : '';
  let message: string | null = null;
  if (state.error) message = `Lookup failed: ${state.error}`;
  else if (result?.marked) message = result.marked === 'none' ? 'No correct lyrics' : 'Instrumental';
  else if (!best && state.loading) message = 'Looking up lyrics';
  else if (!state.query && !state.loading) message = 'No artist or title to look up';
  else if (!best) message = 'No lyrics found';
  else if (best.lyrics.instrumental) message = 'Instrumental';
  return { title, source, message };
}

// The panel's badge by the times: how the lyrics shown are timed. words (their own or borrowed), words est. (the page
// estimates them, ?words=estimate), lines, or unsynced; '' with no lyrics to show (nothing found, instrumental, marked)
// Whether two answers show the same lines: every lyrics message is parsed afresh, so the same lyrics sent again (a
// refresh, a lookup's partial then final answer) are another object. Compared in full, but only when the object changes.
export function sameLyrics(a: ScoredCandidate | null | undefined, b: ScoredCandidate | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.provider === b.provider && a.id === b.id && a.wordsFrom?.provider === b.wordsFrom?.provider
    && a.wordsFrom?.id === b.wordsFrom?.id && JSON.stringify(a.lyrics) === JSON.stringify(b.lyrics);
}

export function syncBadge(state: NowState, estimate = false): string {
  const timing = lyricsTiming(state.result?.best);
  return timing === 'lines' && estimate ? 'words est.' : timing ?? '';
}

// The scroll position for unsynced lyrics: how far through the track playback is, 0 to 1
export function progress(positionMs: number, durationMs: number | undefined): number {
  if (!durationMs) return 0;
  return Math.min(1, Math.max(0, positionMs / durationMs));
}

export interface CandidateEntry {
  ref: string;
  label: string;
  shown: boolean;
  rejected: boolean;
}

// Every candidate, numbered as `sleeve lyrics --all` numbers them, for the pick panel
export function candidateEntries(result: LyricsResult, shown: ScoredCandidate | null): CandidateEntry[] {
  const describe = (candidate: ScoredCandidate) => {
    const { track, lyrics } = candidate;
    const length = track.durationMs ? ` ${Math.floor(track.durationMs / 60_000)}:${String(Math.floor(track.durationMs / 1000) % 60).padStart(2, '0')}` : '';
    const timed = wordSource(candidate);
    const kind = lyrics.instrumental ? 'instrumental' : `${lyrics.synced ? 'synced' : 'unsynced'}, ${lyrics.lines.length} lines${timed ? `, word timing${timed === candidate.provider ? '' : ` from ${timed}`}` : ''}`;
    return `${candidate.provider}: ${track.artist} - ${track.title}${track.album ? ` (${track.album})` : ''}${length}, ${kind}, score ${candidate.score.toFixed(2)}${candidate.reported ? `, reported ${candidate.reported}` : ''}`;
  };
  const same = (a: ScoredCandidate, b: ScoredCandidate | null) => !!b && a.provider === b.provider && a.id === b.id;
  return [
    ...result.candidates.map(candidate => ({ candidate, rejected: false })),
    ...result.rejected.map(candidate => ({ candidate, rejected: true }))
  ].filter(({ candidate }) => candidate.id).map(({ candidate, rejected }) => ({
    ref: `${candidate.provider}:${candidate.id}`,
    label: describe(candidate),
    shown: same(candidate, shown),
    rejected
  }));
}

// What the page shows besides the lyrics, and where: from the URL (?now=, ?now-position=, ?lyrics-align=), else from CSS
// variables (--now-preset, --now-position, --lyrics-align). The overlay shows only lyrics unless told otherwise.
export interface DisplaySettings {
  preset: NowPreset;
  position: NowPosition;
  align: LyricsAlign;
  // Line under line, or the whole song in one row (LYRICS_DIRECTIONS), since 0.97.0
  direction: LyricsDirection;
  // How the current line shows its words being sung (WORD_STYLES)
  words: WordStyle;
  // How fill and underline move through a word (WORD_EASES)
  wordEase: WordEase;
  // Effects over the word style (WORD_EFFECTS), none by default
  wordEffects: WordEffect[];
  // As given, whole window when null; see resolveArea. none: no lyrics (lyricsShown)
  lyricsArea: string | null;
  nowArea: string | null;
  // As given; null: the default for the mode (nothing on the overlay, the cover in a window)
  background: string | null;
  // As given; null: nothing behind the lyrics area but the window's background (and the scrim)
  lyricsBackground: string | null;
  // Stylesheet variables over the page's stylesheet: the URL's ?style=, then a live change's, name by name
  style: StyleVariables;
  visible: boolean;
}

// The rule a page adds after its stylesheets for the style given: :root twice, so it wins over /user.css's :root
// whatever their order, while the variables main.ts sets on the element itself still win over it
export function styleRule(style: StyleVariables): string {
  const entries = Object.entries(style).filter(([, value]) => value !== '').sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? `:root:root { ${entries.map(([name, value]) => `${name}: ${value};`).join(' ')} }` : '';
}

// ?style= (NAME:VALUE;NAME:VALUE) under a live change's style; a URL style with anything wrong in it is left out
// whole, and a live change was checked by sleeved
function pageStyle(text: string | null, given: StyleVariables | undefined): StyleVariables {
  const fromUrl = text ? parseStylePairs(text.split(';'), ':') : null;
  const fromChange = given ? parseStyle(given) : null;
  const merged = { ...(fromUrl && 'style' in fromUrl ? fromUrl.style : {}), ...(fromChange && 'style' in fromChange ? fromChange.style : {}) };
  for (const [name, value] of Object.entries(merged)) if (!value) delete merged[name];
  return merged;
}

// The look a page has, all told, as a display change that would give any page the same
export function lookShown(settings: DisplaySettings, overlay: boolean): DisplayChange {
  const { visible: _visible, wordEffects, lyricsArea, nowArea, background, lyricsBackground, style, ...named } = settings;
  return {
    ...named, background: background ?? (overlay ? 'transparent' : 'cover'), lyricsBackground: lyricsBackground ?? 'none', wordEffects: wordEffects.join(' ') || 'none',
    ...(lyricsArea ? { lyricsArea } : {}), ...(nowArea ? { nowArea } : {}), ...(Object.keys(style).length ? { style } : {})
  };
}

// The URL's parameters for how the page looks, which a replacing change leaves out
export const LOOK_PARAMS = ['now', 'now-position', 'lyrics-align', 'lyrics-direction', 'lyrics-words', 'lyrics-word-ease', 'lyrics-word-effects', 'lyrics-area', 'now-area', 'background', 'lyrics-background', 'style'];

// Each setting from the first place that names a known value: given (a live change), the URL, then the variable
export function displaySettings(read: (name: string) => string, outer: { get(name: string): string | null }, overlay: boolean, given: DisplayChange = {}): DisplaySettings {
  let params = outer;
  const choose = <T extends string>(known: readonly T[], fallback: T, ...values: Array<string | null | undefined>): T =>
    values.map(value => value?.trim()).find((value): value is T => (known as readonly string[]).includes(value ?? '')) ?? fallback;
  const area = (...values: Array<string | null | undefined>) => values.map(value => value?.trim()).find(value => !!value && parseArea(value)) ?? null;
  const lyricsArea = (...values: Array<string | null | undefined>) => values.map(value => value?.trim()).find(value => !!value && isLyricsArea(value)) ?? null;
  const fill = (...values: Array<string | null | undefined>) => values.map(value => value?.trim()).find(value => !!value && parseBackground(value)) ?? null;
  // A change that replaces the start options (since 0.94.0) leaves the URL's look out: the stylesheet and the defaults
  // stand under it instead
  if (given.replace) params = { get: name => LOOK_PARAMS.includes(name) ? null : outer.get(name) };
  // ?background=none predates the others, and meant no cover
  const urlBackground = params.get('background') === 'none' ? 'transparent' : params.get('background');
  return {
    background: fill(given.background, urlBackground, read('--background')),
    lyricsBackground: [given.lyricsBackground, params.get('lyrics-background'), read('--lyrics-background')].map(value => value?.trim()).find(value => !!value && parseLyricsBackground(value)) ?? null,
    lyricsArea: lyricsArea(given.lyricsArea, params.get('lyrics-area'), read('--lyrics-area')),
    nowArea: area(given.nowArea, params.get('now-area'), read('--now-area')),
    preset: choose(NOW_PRESETS, overlay ? 'lyrics' : 'minimal', given.preset, params.get('now'), read('--now-preset')),
    position: choose(NOW_POSITIONS, 'top-left', given.position, params.get('now-position'), read('--now-position')),
    align: choose(LYRICS_ALIGNS, 'left', given.align, params.get('lyrics-align'), read('--lyrics-align')),
    direction: choose(LYRICS_DIRECTIONS, 'vertical', given.direction, params.get('lyrics-direction'), read('--lyrics-direction')),
    words: choose(WORD_STYLES, 'fill', given.words, params.get('lyrics-words'), read('--lyrics-words')),
    wordEase: choose(WORD_EASES, 'linear', given.wordEase, params.get('lyrics-word-ease'), read('--lyrics-word-ease')),
    wordEffects: [given.wordEffects, params.get('lyrics-word-effects'), read('--lyrics-word-effects')]
      .map(value => value?.trim() ? parseWordEffects(value) : null).find((effects): effects is WordEffect[] => effects !== null) ?? [],
    style: pageStyle(params.get('style'), given.style),
    visible: given.visible ?? true
  };
}

// The panel's lines. full and card give title, artist and album lines of their own, strip title and artist (shown on
// one line); minimal shares one line.
export function nowText(state: NowState, preset: NowPreset, combined: string): { title: string; artist: string; album: string } {
  const track = state.playback?.track;
  if (!nowShowsProgress(preset) || !track) return { title: combined, artist: '', album: '' };
  return { title: track.title, artist: track.artist, album: preset === 'strip' ? '' : track.album ?? '' };
}

// The presets with the seek bar and times, and those with the cover's thumbnail
export function nowShowsProgress(preset: NowPreset): boolean {
  return preset === 'full' || preset === 'card' || preset === 'strip';
}
export function nowShowsCover(preset: NowPreset): boolean {
  return preset === 'full' || preset === 'card';
}

// Where the panel stands: a strip lies along an edge, the top one for a top position and the bottom one otherwise
export function panelPosition(preset: NowPreset, position: NowPosition): NowPosition {
  if (preset !== 'strip') return position;
  return position.startsWith('top') ? 'top-center' : 'bottom-center';
}

// m:ss, or h:mm:ss from an hour up; an empty string for a length not known
export function formatTime(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Whether the page shows lyrics at all: not with a lyrics area of none
export function lyricsShown(settings: Pick<DisplaySettings, 'lyricsArea'>): boolean {
  return settings.lyricsArea !== NO_LYRICS;
}

// An area in pixels within a window of this size, clipped to it; the whole window without one
export function resolveArea(text: string | null, window: { width: number; height: number }): Rect {
  const area = text ? parseArea(text) : null;
  if (!area) return { left: 0, top: 0, width: window.width, height: window.height };
  const pixels = ({ value, percent }: AreaLength, whole: number) => (percent ? value / 100 * whole : value);
  const left = pixels(area.x, window.width);
  const top = pixels(area.y, window.height);
  const right = Math.min(window.width, left + pixels(area.width, window.width));
  const bottom = Math.min(window.height, top + pixels(area.height, window.height));
  const clippedLeft = Math.max(0, left);
  const clippedTop = Math.max(0, top);
  return { left: clippedLeft, top: clippedTop, width: Math.max(0, right - clippedLeft), height: Math.max(0, bottom - clippedTop) };
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

// How far the lyrics keep off the window's edges so the panel never covers them: the strip it stands in at the top or
// bottom, the column at a side. The top of the lyrics is empty over clearTop of their height anyway (--lyrics-clear-top), so
// a panel that fits in there costs them nothing.
const PANEL_GAP = 16;

export function lyricsInsets(position: NowPosition, panel: { top: number; right: number; bottom: number; left: number } | null, area: { left?: number; top?: number; width: number; height: number }, clearTop = 0.08): Insets {
  const insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  if (!panel) return insets;
  const areaLeft = area.left ?? 0;
  const areaTop = area.top ?? 0;
  // A panel standing elsewhere leaves the lyrics alone
  if (panel.right <= areaLeft || panel.left >= areaLeft + area.width || panel.bottom <= areaTop || panel.top >= areaTop + area.height) return insets;
  if (position.startsWith('top')) insets.top = Math.max(0, panel.bottom - areaTop + PANEL_GAP - area.height * clearTop);
  else if (position.startsWith('bottom')) insets.bottom = Math.max(0, areaTop + area.height - panel.top + PANEL_GAP);
  else if (position === 'center-left') insets.left = Math.max(0, panel.right - areaLeft + PANEL_GAP);
  // A panel in the middle has no side to clear: --now-area and --lyrics-area keep the two apart
  else if (position === 'center-right') insets.right = Math.max(0, areaLeft + area.width - panel.left + PANEL_GAP);
  return insets;
}

// --art-animation: sleeve-art-flow and sleeve-art-swirl, set from CSS variables. Everything that shows as movement glides
// to a new value; resolution and fps apply at once, since they do not.
export interface FlowSettings {
  speed: number;
  amount: number;
  detail: number;
  zoom: number;
  saturation: number;
  resolution: number;
  fps: number;
  // sleeve-art-swirl: seconds a layer takes to turn once, how many seconds the second layer trails the first, a layer's side in
  // viewport lengths (vmax), and the brightness of each layer before they are blended
  period: number;
  delay: number;
  size: number;
  brightness: number;
  // The soft focus of either look (--art-soft-*), 0 as the cover is drawn to 1 its broad colors only: the first copy, the
  // second (-1: as the first) and what both move to and back (-1: nothing) over softPeriod seconds, the second softPhase
  // of a round behind; softEdge is what it is where softShape says out of focus
  soft: number;
  softSecond: number;
  softTo: number;
  softPeriod: number;
  softPhase: number;
  softEdge: number;
}

// What is drawn this frame: phase is how far the flow has moved, turn how many turns the swirl has made, so a new
// speed or period carries on from where the picture is
export interface FlowView extends FlowSettings {
  phase: number;
  turn: number;
  // How many rounds the soft focus has made
  softTurn: number;
}

const FLOW_VARIABLES: Record<keyof FlowSettings, { name: string; fallback: number; min: number; max: number }> = {
  speed: { name: '--flow-speed', fallback: 1, min: -20, max: 20 },
  amount: { name: '--flow-amount', fallback: 1, min: 0, max: 5 },
  detail: { name: '--flow-detail', fallback: 1, min: 0.1, max: 10 },
  zoom: { name: '--flow-zoom', fallback: 1.4, min: 1, max: 6 },
  saturation: { name: '--art-saturation', fallback: 1.3, min: 0, max: 4 },
  resolution: { name: '--flow-resolution', fallback: 0.25, min: 0.05, max: 1 },
  fps: { name: '--flow-fps', fallback: 30, min: 1, max: 60 },
  period: { name: '--swirl-period', fallback: 60, min: 1, max: 3600 },
  delay: { name: '--swirl-delay', fallback: 10, min: -3600, max: 3600 },
  size: { name: '--swirl-size', fallback: 2, min: 0.5, max: 6 },
  brightness: { name: '--swirl-brightness', fallback: 0.5, min: 0, max: 2 },
  soft: { name: '--art-soft', fallback: 0, min: 0, max: 1 },
  softSecond: { name: '--art-soft-second', fallback: -1, min: 0, max: 1 },
  softTo: { name: '--art-soft-to', fallback: -1, min: 0, max: 1 },
  softPeriod: { name: '--art-soft-period', fallback: 40, min: 2, max: 3600 },
  softPhase: { name: '--art-soft-phase', fallback: 0, min: 0, max: 1 },
  softEdge: { name: '--art-soft-edge', fallback: 0.8, min: 0, max: 1 }
};
const FLOW_GLIDE_MS = 800;

// The settings from CSS variables (read gives one's value); a missing or unreadable one takes its default, and each
// stays within its range
export function flowSettings(read: (name: string) => string): FlowSettings {
  const settings = {} as FlowSettings;
  for (const key of Object.keys(FLOW_VARIABLES) as Array<keyof FlowSettings>) {
    const { name, fallback, min, max } = FLOW_VARIABLES[key];
    const value = Number.parseFloat(read(name));
    settings[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  }
  return settings;
}

// The flow shader's phase repeats after this: each of its frequencies (flow.ts, 0.07 to 0.13) is a multiple of 0.01, so a
// phase wrapped by 2π / 0.01 draws the same. Unwrapped, it reaches the shader's float32 past 2^19 (about 6 days at speed
// 1), which steps by 1/16 and moves the flow in jumps.
export const FLOW_PHASE_PERIOD = 200 * Math.PI;

// The next frame's view: the phase moved on at the speed shown, the rest closer to its setting
export function flowStep(view: FlowView, target: FlowSettings, dtMs: number): FlowView {
  const share = 1 - Math.exp(-Math.max(0, dtMs) / FLOW_GLIDE_MS);
  const glide = (key: 'speed' | 'amount' | 'detail' | 'zoom' | 'saturation' | 'period' | 'delay' | 'size' | 'brightness' | 'soft' | 'softPeriod' | 'softPhase' | 'softEdge') => {
    const next = view[key] + (target[key] - view[key]) * share;
    return Math.abs(next - target[key]) < 0.001 ? target[key] : next;
  };
  const seconds = Math.max(0, dtMs) / 1000 * view.speed;
  return {
    phase: (view.phase + seconds) % FLOW_PHASE_PERIOD,
    turn: view.turn + seconds / view.period,
    speed: glide('speed'),
    amount: glide('amount'),
    detail: glide('detail'),
    zoom: glide('zoom'),
    saturation: glide('saturation'),
    resolution: target.resolution,
    fps: target.fps,
    period: glide('period'),
    delay: glide('delay'),
    size: glide('size'),
    brightness: glide('brightness'),
    softTurn: view.softTurn + seconds / view.softPeriod,
    soft: glide('soft'),
    // -1 is none: nothing to glide from or to
    softSecond: target.softSecond,
    softTo: target.softTo,
    softPeriod: glide('softPeriod'),
    softPhase: glide('softPhase'),
    softEdge: glide('softEdge')
  };
}

// Where the soft focus is sharp: even (all over), lens (the middle, softer outward), rim (the edges, the middle soft, as
// under centered lyrics) or sweep (a band crossing the picture once a round). --art-soft-shape
export const SOFT_SHAPES = ['even', 'lens', 'rim', 'sweep'] as const;
// How the swirl's two copies mix: exclusion (default, Sunamu's), screen, lighten, multiply, average, or overlay, the
// second over the first. --swirl-blend
export const SWIRL_BLENDS = ['exclusion', 'screen', 'lighten', 'multiply', 'average', 'overlay'] as const;

// A name's place in its list, the first for one not in it
export const choiceIndex = (names: readonly string[], value: string): number => Math.max(0, names.indexOf(value));

// The soft focus of the two copies now. once: it goes from --art-soft to --art-soft-to a single time, over half a round,
// and stays (--art-soft-repeat: once, started again by each new cover)
export function softness(view: Pick<FlowView, 'soft' | 'softSecond' | 'softTo' | 'softPhase' | 'softTurn'>, once = false): [number, number] {
  const at = (from: number, turn: number) => {
    if (view.softTo < 0) return from;
    // A cosine: it lingers at both ends
    const share = once ? Math.min(0.5, Math.max(0, turn)) : turn - Math.floor(turn);
    return from + (view.softTo - from) * (0.5 - 0.5 * Math.cos(2 * Math.PI * share));
  };
  const second = view.softSecond < 0 ? view.soft : view.softSecond;
  return [at(view.soft, view.softTurn), at(second, view.softTurn - view.softPhase)];
}

// A CSS timing function (--swirl-timing) as a function of progress 0..1: the keywords, cubic-bezier() and steps() aside
// (a turn in steps is not a swirl), linear for anything else, so the shader eases the way the CSS version does
const TIMING_KEYWORDS: Record<string, [number, number, number, number]> = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1]
};

export function timingFunction(text: string): (progress: number) => number {
  const value = text.trim().toLowerCase();
  const bezier = /^cubic-bezier\(\s*([^,]+),([^,]+),([^,]+),([^)]+)\)$/.exec(value);
  const points = bezier ? bezier.slice(1).map(Number) : TIMING_KEYWORDS[value];
  if (!points || points.some(point => !Number.isFinite(point)) || points[0] < 0 || points[0] > 1 || points[2] < 0 || points[2] > 1) return progress => progress;
  const [x1, y1, x2, y2] = points;
  if (x1 === y1 && x2 === y2) return progress => progress;
  const curve = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return progress => {
    const x = Math.min(1, Math.max(0, progress));
    if (x === 0 || x === 1) return x;
    // x is monotonic in t for x1, x2 within 0..1, so bisection always finds it
    let low = 0;
    let high = 1;
    for (let step = 0; step < 30; step++) {
      const middle = (low + high) / 2;
      if (curve(x1, x2, middle) < x) low = middle;
      else high = middle;
    }
    return curve(y1, y2, (low + high) / 2);
  };
}

// One swirl layer, in viewport lengths (vmax) from the window's top-left, y down: the center it turns around and its
// angle in radians, clockwise on screen as CSS rotate() is
export interface SwirlLayer {
  x: number;
  y: number;
  angle: number;
}

// sleeve-art-swirl, after Sunamu's background: two copies of the cover, each size vmax square, in a box 125% of the
// window centered on it, one at the box's top-left turning forward, the other at its bottom-right turning back and
// delay seconds behind, each turn eased by the timing function
export function swirlLayers(view: Pick<FlowView, 'turn' | 'period' | 'delay' | 'size'>, ease: (progress: number) => number, width: number, height: number): [SwirlLayer, SwirlLayer] {
  const vmax = Math.max(1, width, height);
  const [boxWidth, boxHeight] = [1.25 * width / vmax, 1.25 * height / vmax];
  const [left, top] = [-0.125 * width / vmax, -0.125 * height / vmax];
  const half = view.size / 2;
  const fraction = (value: number) => value - Math.floor(value);
  const forward = 2 * Math.PI * ease(fraction(view.turn));
  // CSS's animation-direction: reverse plays the turn from 360 degrees back to 0
  const back = 2 * Math.PI * (1 - ease(fraction(view.turn - view.delay / view.period)));
  return [
    { x: left + half, y: top + half, angle: forward },
    { x: left + boxWidth - half, y: top + boxHeight - half, angle: back }
  ];
}

// --art-fit: contain, the whole cover, sharp and uncropped, over whatever background is drawn. Where it stands
// (--art-fit-position): auto takes the larger free side beside the lyrics area, or the middle of the window when
// neither is at least WHOLE_COVER_MIN_SIDE of its width; left, right and center choose. It is the largest square the
// space takes, less --art-fit-margin (a share of the space's shorter side, 0 to 0.4) all round, centered in it.
export const WHOLE_COVER_MIN_SIDE = 0.2;
export type WholeCoverPosition = 'auto' | 'left' | 'center' | 'right';
const WHOLE_COVER_POSITIONS: readonly WholeCoverPosition[] = ['auto', 'left', 'center', 'right'];

export function wholeCoverPosition(text: string): WholeCoverPosition {
  const value = text.trim() as WholeCoverPosition;
  return WHOLE_COVER_POSITIONS.includes(value) ? value : 'auto';
}

export function wholeCoverRect(window: { width: number; height: number }, lyrics: Rect, position: WholeCoverPosition, margin: number): Rect {
  const whole = { left: 0, width: window.width };
  const left = { left: 0, width: Math.max(0, lyrics.left) };
  const right = { left: Math.min(window.width, lyrics.left + lyrics.width), width: Math.max(0, window.width - lyrics.left - lyrics.width) };
  const larger = right.width >= left.width ? right : left;
  const usable = (side: { width: number }) => side.width >= 1;
  const space = position === 'center' ? whole
    : position === 'left' ? (usable(left) ? left : whole)
    : position === 'right' ? (usable(right) ? right : whole)
    : larger.width >= WHOLE_COVER_MIN_SIDE * window.width ? larger : whole;
  const shorter = Math.min(space.width, window.height);
  const size = Math.max(0, shorter * (1 - 2 * Math.min(0.4, Math.max(0, margin))));
  return { left: space.left + (space.width - size) / 2, top: (window.height - size) / 2, width: size, height: size };
}

// Where a click on a line plays from (ms into the track, offset applied); null for a line without a time
export function lineStart(line: { time: number | null } | undefined, offsetMs: number): number | null {
  return typeof line?.time === 'number' ? Math.max(0, line.time + offsetMs) : null;
}

// The count-in: after singing stops for COUNT_IN_GAP_MS or more (from the end of the line before, or the start of the
// track), COUNT_IN_DOTS dots over the next line fill in turn over the last leadMs before it starts, as karaoke does.
// --lyrics-count-in sets leadMs: 3s by default, 2.5s, 800ms, or off.
export const COUNT_IN_GAP_MS = 5000;
export const COUNT_IN_DOTS = 3;
export const COUNT_IN_MS = 3000;

export function parseCountIn(value: string, fallback = COUNT_IN_MS): number {
  const text = value.trim().toLowerCase();
  if (text === 'off' || text === 'none' || text === '0') return 0;
  const match = /^(\d+(?:\.\d+)?)(s|ms)$/.exec(text);
  return match ? Math.round(Number(match[1]) * (match[2] === 's' ? 1000 : 1)) : fallback;
}

export interface CountIn {
  // The line counted in (an index into the lyrics' lines), and each dot's fill, 0 to 1
  line: number;
  dots: number[];
}

export function countIn(lyrics: Lyrics, offsetMs: number, positionMs: number, leadMs: number, gapMs = COUNT_IN_GAP_MS): CountIn | null {
  if (!lyrics.synced || leadMs <= 0) return null;
  const lines = lyrics.lines;
  const sung = (line: LyricLine) => line.time !== null && !!line.text.trim();
  const next = lines.findIndex(line => sung(line) && line.time! + offsetMs > positionMs);
  if (next < 0) return null;
  const start = lines[next].time! + offsetMs;
  if (positionMs < start - leadMs) return null;
  // When singing stopped: a blank line's time after the line before, else that line's end (its own, its last word's,
  // or estimated from its length); the start of the track before the first
  let previous = -1;
  for (let at = next - 1; at >= 0; at--) if (sung(lines[at])) { previous = at; break; }
  let ended = 0;
  if (previous >= 0) {
    const blank = lines.slice(previous + 1, next).find(line => line.time !== null && !line.text.trim());
    ended = blank ? blank.time! + offsetMs : Math.max(...wordTimings(lines[previous], offsetMs, start).map(word => word.end), lines[previous].time! + offsetMs);
  }
  if (start - ended < gapMs) return null;
  const lead = Math.min(leadMs, start - ended);
  const progress = (positionMs - (start - lead)) / lead;
  return { line: next, dots: Array.from({ length: COUNT_IN_DOTS }, (_, at) => Math.round(Math.min(1, Math.max(0, progress * COUNT_IN_DOTS - at)) * 1000) / 1000) };
}

// Where a click on a line plays from: the word clicked (its index in wordTexts(line), -1 for none) when the line has
// word times of its own, as the fill starts it; estimated words, and the rest of the line, play from the line
export function clickStart(line: LyricLine | undefined, word: number, offsetMs: number): number | null {
  const start = line && word >= 0 && line.words?.length ? wordTimings(line, offsetMs, null)[word]?.start : undefined;
  return start !== undefined ? Math.max(0, start) : lineStart(line, offsetMs);
}

// Scrolling back through the lyrics by wheel: the wheel moves the view by offset pixels from where playback
// would put it, until SCROLL_BACK_MS after the last turn, when it returns to the current line (the scroll follows its
// target, so it glides back). The offset is kept between first and last line: some line always sits at the anchor.
export const SCROLL_BACK_MS = 4000;
// A wheel step given in lines rather than pixels (Firefox), in pixels
const WHEEL_LINE_PX = 40;

export interface ScrollBack {
  offset: number;
  until: number;
}

export const NO_SCROLL_BACK: ScrollBack = { offset: 0, until: 0 };

// A key held past the repeat delay: only the nudges go on (held to move the lyrics further); a tap, a report or a refresh
// is done once per press, however long the press
export function ignoredRepeat(key: string, repeat: boolean): boolean {
  return repeat && !['+', '=', '-', '_'].includes(key);
}

// How long the page waits before asking for a cover again after a failed load (sleeved keeps no failure that may pass:
// the network, a timeout, the CDN's 5xx), by the tries so far; null once it has tried enough. A track with no cover at all
// fails each time, which sleeved answers from memory.
const COVER_RETRY_MS = [2_000, 10_000, 30_000];
// A track's cover as the page tells covers apart: its key, with the cover the player names (artUrl), so a cover the
// player names after the title, or names anew, is loaded anew rather than kept as the track's none or old one
const COVER_ART_MARK = '\u0000';

export function coverId(track: { key: string; artUrl?: string } | null | undefined): string | null {
  if (!track) return null;
  return track.artUrl ? `${track.key}${COVER_ART_MARK}${track.artUrl}` : track.key;
}

// The track key in a coverId
export function coverTrackKey(id: string): string {
  const at = id.lastIndexOf(COVER_ART_MARK);
  return at < 0 ? id : id.slice(0, at);
}

// FNV-1a, for a short token of the artUrl in the cover's address (a cover the browser kept for one is not the other's)
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  return hash.toString(36);
}

// Where the page asks sleeved for the cover: the track's key, a token of its artUrl, the try when asked again, and the
// token sleeved wants (since 0.108.0 on /art/* too, as on the WebSocket)
export function coverUrl(id: string, tries = 0, token: string | null = null): string {
  const key = coverTrackKey(id);
  const art = id.length > key.length ? `&art=${shortHash(id.slice(key.length + 1))}` : '';
  return `/art/current?key=${encodeURIComponent(key)}${art}${tries ? `&try=${tries}` : ''}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
}

// Where the page asks sleeved for the artist's picture of a kind (since 0.110.0): the track's key and the token; 404
// when there is none, and the page shows the cover instead
export function artistUrl(id: string, kind: 'portrait' | 'background', token: string | null = null): string {
  return `/art/artist?key=${encodeURIComponent(coverTrackKey(id))}&kind=${kind}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
}

export function coverRetryDelay(tries: number): number | null {
  return COVER_RETRY_MS[tries] ?? null;
}

// How far a wheel event turns the lyrics: a sideways swipe moves the row (horizontal) as an up or down one does
export function wheelDelta(event: { deltaX: number; deltaY: number }, horizontal: boolean): number {
  return horizontal && Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
}

// Whether the page keeps still: --motion reduced or full, else (auto) as the system asks (prefers-reduced-motion)
export function reducedMotion(setting: string, system: boolean): boolean {
  const value = setting.trim();
  return value === 'reduced' || (value !== 'full' && system);
}

// After a wheel turn of deltaY (positive: down, toward later lines; deltaMode 1: in lines), with the offset kept
// within [min, max]
export function wheel(back: ScrollBack, deltaY: number, deltaMode: number, now: number, min: number, max: number): ScrollBack {
  const px = deltaMode === 1 ? deltaY * WHEEL_LINE_PX : deltaY;
  const start = now < back.until ? back.offset : 0;
  return { offset: Math.min(max, Math.max(min, start - px)), until: now + SCROLL_BACK_MS };
}

// The offset to add to the scroll target at now: none once the pause after the last turn has run out
export function scrollBackOffset(back: ScrollBack, now: number): number {
  return now < back.until ? back.offset : 0;
}

// How busy the cover is behind the lyrics, 0 (flat, or blurred as the 64 px default is) to 1 (sharp detail): the mean
// difference in brightness between neighboring pixels of a side x side RGBA copy (128 px, so any --art-size reads
// alike), from DETAIL_FLAT up over DETAIL_RANGE. Measured on a busy cover: 1 at 64 px blurred 6, 3.6 at 128 px blurred 3,
// 6.4 at 256 px blurred 2, 12 at 512 px sharp.
export const DETAIL_SAMPLE_SIZE = 128;
const DETAIL_FLAT = 1.5;
const DETAIL_RANGE = 10;

export function coverDetail(pixels: ArrayLike<number>, side: number): number {
  if (side < 2 || pixels.length < side * side * 4) return 0;
  const brightness = (at: number) => 0.2126 * pixels[at] + 0.7152 * pixels[at + 1] + 0.0722 * pixels[at + 2];
  let sum = 0;
  let count = 0;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const at = (y * side + x) * 4;
      if (x + 1 < side) { sum += Math.abs(brightness(at) - brightness(at + 4)); count++; }
      if (y + 1 < side) { sum += Math.abs(brightness(at) - brightness(at + side * 4)); count++; }
    }
  }
  return Math.min(1, Math.max(0, (sum / count - DETAIL_FLAT) / DETAIL_RANGE));
}

// The now panel's backing (--now-background): #rrggbb or #rrggbbaa; none, or anything else, for none
export function nowBacking(setting: string): { kind: 'color'; color: string; alpha: number } | null {
  const background = parseBackground(setting);
  return background?.kind === 'color' && background.alpha > 0 ? background : null;
}

// A part's opacity setting (--lyrics-opacity, --background-opacity, ...): 0 to 1, or a percentage; 1 when unset or
// not a number
export function partOpacity(setting: string): number {
  const value = setting.trim();
  const percent = value.endsWith('%');
  const number = Number(percent ? value.slice(0, -1) : value);
  if (value === '' || !Number.isFinite(number)) return 1;
  return Math.min(1, Math.max(0, percent ? number / 100 : number));
}

// A background (--background, --lyrics-background) at an opacity (--background-opacity, --lyrics-background-opacity):
// a color's alpha and a cover's are multiplied by it, and a cover over the page's own color becomes the cover alone at
// that opacity, over what is behind the window; nothing stays nothing. The colors behind the text are worked out from
// what this gives, as for the background as written.
export function fadedBackground(background: PageBackground | null, opacity: number): PageBackground | null {
  if (opacity >= 1 || !background || background.kind === 'transparent') return background;
  const alpha = (value: number) => Math.round(value * opacity * 1000) / 1000;
  if (background.kind === 'color') return { ...background, alpha: alpha(background.alpha) };
  return { ...background, alpha: alpha(background.alpha ?? 1) };
}

// What a gradient over a background (--lyrics-background-gradient, --now-background-gradient) does to the colors under
// the text, as one color over them: its #rrggbb and #rrggbbaa stops averaged, each by its alpha, at the background's own
// opacity; null without one, or with no such stop
export function gradientWash(setting: string, opacity = 1): { kind: 'color'; color: string; alpha: number } | null {
  const stops = [...setting.matchAll(/#([0-9a-f]{6})([0-9a-f]{2})?(?![0-9a-f])/gi)]
    .map(([, color, alpha]) => ({ rgb: [0, 2, 4].map(at => Number.parseInt(color.slice(at, at + 2), 16)), alpha: alpha === undefined ? 1 : Number.parseInt(alpha, 16) / 255 }));
  const total = stops.reduce((sum, stop) => sum + stop.alpha, 0);
  if (!/gradient\(/i.test(setting) || !total) return null;
  const color = `#${[0, 1, 2].map(at => Math.round(stops.reduce((sum, stop) => sum + stop.rgb[at] * stop.alpha, 0) / total).toString(16).padStart(2, '0')).join('')}`;
  return { kind: 'color', color, alpha: Math.round(total / stops.length * opacity * 1000) / 1000 };
}

// Whether the lines' shadow can be a still copy's of their text: not where words are outlined (the outline moves with
// them), come in or dim as they are sung
export function shadeable({ outlined, effects, aheadOpacity, wordOpacity }: { outlined: boolean; effects: readonly string[]; aheadOpacity: number; wordOpacity: number }): boolean {
  return !outlined && aheadOpacity >= 1 && wordOpacity >= 1 && !['type', 'rise', 'spotlight'].some(effect => effects.includes(effect));
}

// Whether a background's mask is drawn by hand (--lyrics-background-mask, --now-background-mask): a gradient, rather
// than its shape and edge
export const customMask = (setting: string) => /gradient\(/i.test(setting);

// Whether the lyrics fade out with their background's shape (--lyrics-mask): with auto, behind an ellipse or a mask by
// hand, whose edges are not the area's; never without a background
export function lyricsMasked(setting: string, backdrop: boolean, ellipse: boolean, custom: boolean): boolean {
  const value = setting.trim();
  return backdrop && value !== 'off' && (value === 'on' || ellipse || custom);
}

// How far down the lyrics area the line sung stands, as a share of its height: --lyrics-anchor as a percentage (0 to
// 100%), else the mode's own
export function anchorShare(setting: string, overlay: boolean): number {
  const match = /^(\d+(?:\.\d+)?)%$/.exec(setting.trim());
  return match ? Math.min(1, Number(match[1]) / 100) : overlay ? 0.5 : 0.42;
}

// The scrim's opacity behind the lyrics (--lyrics-scrim): auto follows the cover's detail, up to SCRIM_MAX; a number
// from 0 to 1 is taken as it is; anything else is auto
export const SCRIM_MAX = 0.6;

export function scrimAlpha(setting: string, detail: number): number {
  const value = setting.trim();
  const fixed = value === '' || value === 'auto' ? Number.NaN : Number(value);
  const alpha = Number.isFinite(fixed) ? fixed : SCRIM_MAX * detail;
  return Math.round(Math.min(1, Math.max(0, alpha)) * 100) / 100;
}

const smoothstep = (from: number, to: number, value: number) => {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

// How far out of focus a point of the window is for --art-soft-shape, 0 to 1: outOfFocus in flow.ts, x and y from 0 to 1
// with y from the bottom up as there
function outOfFocus(shape: typeof SOFT_SHAPES[number], x: number, y: number, turn: number): number {
  if (shape === 'even') return 0;
  if (shape === 'sweep') return smoothstep(0.08, 0.42, Math.abs(x * 0.8 + y * 0.2 - ((turn - Math.floor(turn)) * 1.9 - 0.45)));
  const away = smoothstep(0.25, 1.05, Math.hypot((x - 0.5) * 2, (y - 0.5) * 2));
  return shape === 'lens' ? away : 1 - away;
}

// How much of the cover's detail a soft focus leaves under an area of the window (shares of it, top down), 1 all of it to
// 0 none, in steps of 0.05: the average over the area of the sharper copy. What is left at a softness of 0.4 is too
// coarse to disturb text. The scrim follows it.
export function focusUnder(soft: readonly number[], shape: typeof SOFT_SHAPES[number], edge: number, turn: number, area: { left: number; top: number; right: number; bottom: number }): number {
  const steps = [0.1, 0.3, 0.5, 0.7, 0.9];
  let sum = 0;
  for (const across of steps) {
    for (const down of steps) {
      const out = outOfFocus(shape, area.left + (area.right - area.left) * across, 1 - (area.top + (area.bottom - area.top) * down), turn);
      sum += 1 - smoothstep(0, 0.4, Math.min(...soft.map(own => own + (edge - own) * out)));
    }
  }
  return Math.round(sum / steps.length ** 2 * 20) / 20;
}

// The colors behind the lyrics when the cover is the background, for textTheme (contrast.ts): each pixel of the
// drawn cover as it shows on screen, laid at opacity over the page's base color and darkened by dim (the share of
// black over it), then grouped into coarse colors (4 bits a channel). background is their average; main the
// commonest, with their shares.
export function coverColors(pixels: ArrayLike<number>, { opacity, dim, base }: { opacity: number; dim: number; base: [number, number, number] }): OverlayColors {
  const groups = new Map<number, { count: number; sum: [number, number, number] }>();
  const total: [number, number, number] = [0, 0, 0];
  let count = 0;
  for (let at = 0; at + 3 < pixels.length; at += 4) {
    const alpha = (pixels[at + 3] / 255) * opacity;
    const shown = [0, 1, 2].map(channel => (base[channel] * (1 - alpha) + pixels[at + channel] * alpha) * (1 - dim)) as [number, number, number];
    const group = ((shown[0] >> 4) << 8) | ((shown[1] >> 4) << 4) | (shown[2] >> 4);
    const entry = groups.get(group) ?? { count: 0, sum: [0, 0, 0] };
    entry.count++;
    shown.forEach((value, channel) => { entry.sum[channel] += value; total[channel] += value; });
    groups.set(group, entry);
    count++;
  }
  const hex = (rgb: number[]) => `#${rgb.map(value => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
  if (!count) return { background: hex(base.map(value => value * (1 - dim))), main: [] };
  const main = [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 6)
    .map(entry => ({ color: hex(entry.sum.map(value => value / entry.count)), share: Math.round(entry.count / count * 1000) / 1000 }));
  return { background: hex(total.map(value => value / count)), main };
}

// The cover's dark vibrant color, as Sunamu's --color-bg is (node-vibrant's DarkVibrant swatch): pixels grouped into
// coarse colors (5 bits a channel, nearly transparent ones left out), each group scored as node-vibrant scores a swatch
// against its target (lightness 0.26 within 0 to 0.45, saturation 1 from 0.35, weights 6.5, 3 and 0.5 for lightness,
// saturation and how common it is), the best taken. With none in range, the commonest color at that lightness, as
// node-vibrant makes a missing swatch from another. null for no pixels. sleeve-art-swirl-css multiplies its copies with
// it when --swirl-tint is cover.
export function darkVibrant(pixels: ArrayLike<number>): string | null {
  const groups = new Map<number, { count: number; sum: [number, number, number] }>();
  for (let at = 0; at + 3 < pixels.length; at += 4) {
    if (pixels[at + 3] < 125) continue;
    const key = ((pixels[at] >> 3) << 10) | ((pixels[at + 1] >> 3) << 5) | (pixels[at + 2] >> 3);
    const entry = groups.get(key) ?? { count: 0, sum: [0, 0, 0] };
    entry.count++;
    for (let channel = 0; channel < 3; channel++) entry.sum[channel] += pixels[at + channel];
    groups.set(key, entry);
  }
  if (!groups.size) return null;
  const swatches = [...groups.values()].map(({ count, sum }) => {
    const rgb = sum.map(value => value / count) as [number, number, number];
    return { count, rgb, ...hsl(rgb) };
  });
  const most = Math.max(...swatches.map(swatch => swatch.count));
  let best: (typeof swatches)[number] | null = null;
  let bestScore = -Infinity;
  for (const swatch of swatches) {
    if (swatch.lightness > 0.45 || swatch.saturation < 0.35) continue;
    const score = ((1 - Math.abs(swatch.saturation - 1)) * 3 + (1 - Math.abs(swatch.lightness - 0.26)) * 6.5 + (swatch.count / most) * 0.5) / 10;
    if (score > bestScore) [best, bestScore] = [swatch, score];
  }
  const chosen = best ?? swatches.reduce((a, b) => (b.count > a.count ? b : a));
  const rgb = best ? chosen.rgb : fromHsl(chosen.hue, chosen.saturation, 0.26);
  return `#${rgb.map(value => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
}

function hsl([red, green, blue]: [number, number, number]): { hue: number; saturation: number; lightness: number } {
  const [r, g, b] = [red / 255, green / 255, blue / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return { hue: 0, saturation: 0, lightness };
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  const hue = max === r ? ((g - b) / delta + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / delta + 2) / 6 : ((r - g) / delta + 4) / 6;
  return { hue, saturation, lightness };
}

function fromHsl(hue: number, saturation: number, lightness: number): [number, number, number] {
  if (saturation === 0) return [lightness * 255, lightness * 255, lightness * 255];
  const q = lightness < 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  const channel = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)].map(value => value * 255) as [number, number, number];
}

// The cover's tint at full strength: its color scaled so the brightest channel is full, keeping its hue. A dark cover's
// dark vibrant can be near black (#110e07 on one), and multiplying the swirl's copies by it left nothing on screen; at
// full strength the copies take its hue and keep their light (2026-11-28). A colorless one becomes white: no tint.
export function fullTint(hex: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return hex;
  const rgb = [0, 2, 4].map(at => Number.parseInt(match[1].slice(at, at + 2), 16));
  const top = Math.max(...rgb);
  if (top === 0) return '#ffffff';
  return `#${rgb.map(value => Math.round(value * 255 / top).toString(16).padStart(2, '0')).join('')}`;
}

// Pixels (RGBA) multiplied by a tint (#rrggbb), as the swirl's copies are, so the colors the text is set against are the
// ones on screen; alpha kept. Not a #rrggbb tint: the pixels as they are.
export function tintPixels(pixels: ArrayLike<number>, tint: string): number[] {
  const match = /^#([0-9a-f]{6})$/i.exec(tint);
  const out = Array.from(pixels);
  if (!match) return out;
  const rgb = [0, 2, 4].map(at => Number.parseInt(match[1].slice(at, at + 2), 16) / 255);
  for (let at = 0; at + 3 < out.length; at += 4) for (let channel = 0; channel < 3; channel++) out[at + channel] = Math.round(out[at + channel] * rgb[channel]);
  return out;
}

// The token sleeved wants on the WebSocket: the one in the page's address (#token=, as sleeve shell and sleeve ctl page give
// it), else the one the page kept from an earlier visit; null for a sleeved that wants none
export function pageToken(hash: string, kept: string | null): string | null {
  const given = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return given || kept || null;
}

// The address hash takes, without the token: the rest of it stays
export function hashWithoutToken(hash: string): string {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  params.delete('token');
  const rest = params.toString();
  return rest ? `#${rest}` : '';
}

// The WebSocket's address for a page at location, with the token
export function socketAddress(location: { protocol: string; host: string }, token: string | null): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}

// How long to wait before reconnecting, after `attempt` failures in a row
export function reconnectDelay(attempt: number): number {
  return Math.min(5000, 250 * 2 ** Math.max(0, attempt));
}

// A word's fill as the style draws it: fill and underline sweep (as sung, eased), word and pop light it whole once it
// starts. letters: the word's, for steps (a jump per LETTERS_PER_STEP).
export const LETTERS_PER_STEP = 2;

export function easedFill(ease: WordEase, fill: number, letters: number): number {
  const t = Math.min(1, Math.max(0, fill));
  if (t === 0 || t === 1) return t;
  switch (ease) {
    case 'ease-out': return 1 - (1 - t) ** 3;
    case 'ease-in-out': return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    case 'steps': {
      const steps = Math.max(1, Math.ceil(letters / LETTERS_PER_STEP));
      return Math.ceil(t * steps) / steps;
    }
    default: return t;
  }
}

// The sweep's easing as CSS gives it, for the animation that runs fill and underline through a word (main.ts): the
// curves of easedFill (ease-out and ease-in-out as their cubic Bezier fits), steps a jump per LETTERS_PER_STEP letters
// as each step starts
// How far a sweep's animation may stray from the playback before it is moved back (a frame or two)
export const SWEEP_DRIFT_MS = 40;
export function wordEasing(ease: WordEase, letters: number): string {
  switch (ease) {
    case 'ease-out': return 'cubic-bezier(0.33, 1, 0.68, 1)';
    case 'ease-in-out': return 'cubic-bezier(0.65, 0, 0.35, 1)';
    case 'steps': return `steps(${Math.max(1, Math.ceil(letters / LETTERS_PER_STEP))}, jump-start)`;
    default: return 'linear';
  }
}

// Where a word's sweep should be at positionMs, in milliseconds into it (0 to its length), and whether it should run:
// only while the word is being sung and the player plays
export function sweepAt(timing: { start: number; end: number }, positionMs: number, playing: boolean): { length: number; at: number; running: boolean } {
  const length = Math.max(1, timing.end - timing.start);
  const at = Math.min(length, Math.max(0, positionMs - timing.start));
  return { length, at, running: playing && at > 0 && at < length };
}

// What of an Animation keepInStep works with
export interface Steppable {
  readonly playState: string;
  playbackRate: number;
  currentTime: unknown;
  play(): void;
  pause(): void;
}

// An animation moved to `at` (ms into it) where it has drifted, running or paused as asked, at the player's speed
export function keepInStep(animation: Steppable, at: number, running: boolean, rate: number): void {
  if (animation.playbackRate !== rate) animation.playbackRate = rate;
  if (Math.abs(Number(animation.currentTime ?? 0) - at) > SWEEP_DRIFT_MS) animation.currentTime = at;
  if (running && animation.playState !== 'running') {
    // play() takes a finished animation back to its start, where a frame would show it empty
    const finished = animation.playState === 'finished';
    animation.play();
    if (finished) animation.currentTime = at;
  }
  if (!running && animation.playState === 'running') {
    animation.pause();
    animation.currentTime = at;
  }
}

export function styledFill(style: WordStyle, fill: number, ease: WordEase = 'linear', letters = 1): number {
  return style === 'word' || style === 'pop' ? (fill > 0 ? 1 : 0) : easedFill(ease, fill, letters);
}

// The word being sung, for pop: the last one started that is not yet over (-1 for none)
export function singingWord(fills: number[]): number {
  for (let at = fills.length - 1; at >= 0; at--) {
    if (fills[at] > 0) return fills[at] < 1 ? at : -1;
  }
  return -1;
}

// Backing vocals: neither LRCLIB's lyricsfile nor Musixmatch's richsync marks them, so a line's parenthesized parts
// ("(Come up to meet you)", a whole line in parentheses, an echo "(mine)") are taken as backing, parentheses included.
// Only balanced pairs count; an unclosed "(" is left as it is. Outermost parts only, nested ones inside them.
// By UTF-16 index, as the text's own indexes are (an emoji is two)
function backingMask(text: string): boolean[] {
  const mask = new Array<boolean>(text.length).fill(false);
  const open: number[] = [];
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '(') open.push(at);
    else if (text[at] === ')' && open.length) {
      const start = open.pop()!;
      if (!open.length) mask.fill(true, start, at + 1);
    }
  }
  return mask;
}

// A line's text in runs, each backing or not; [{ text, backing: false }] for a line without any
export function backingParts(text: string): Array<{ text: string; backing: boolean }> {
  const mask = backingMask(text);
  const parts: Array<{ text: string; backing: boolean }> = [];
  let at = 0;
  for (const char of text) {
    const last = parts.at(-1);
    if (last && last.backing === mask[at]) last.text += char;
    else parts.push({ text: char, backing: mask[at] });
    at += char.length;
  }
  return parts;
}

// For each of a line's word pieces (lines.ts wordTexts), whether it is backing: its first letter inside a backing part
export function backingWords(texts: string[]): boolean[] {
  const mask = backingMask(texts.join(''));
  let at = 0;
  return texts.map(text => {
    const lead = text.length - text.trimStart().length;
    const backing = text.trim() !== '' && mask[at + lead] === true;
    at += text.length;
    return backing;
  });
}

// Word effects (WORD_EFFECTS) as Web Animations, which the compositor runs on opacity and transforms without the page's
// script each frame (main.ts keeps them in step with the playback, as the sweeps). Each is timed from the word's own
// start and length: a slow held word animates slowly, a quick run snaps. These give each animation's keyframes and
// timing, anchored at the word's start (delay: how long after it the animation begins).
// A keyframe as Element.animate takes it, without the DOM's types (the Node tests have none)
export type EffectFrame = { offset: number } & Record<string, string | number>;
export interface EffectAnimation {
  keyframes: EffectFrame[];
  duration: number;
  delay: number;
}

// Pulse: up in PULSE_ATTACK_MS (or a quarter of a short word), down with a time constant of half the word, kept within
// these
export const PULSE_ATTACK_MS = 80;
export const PULSE_DECAY_MS: readonly [number, number] = [90, 700];
// Ripple: spreads over the word's length, kept within these
export const RIPPLE_MS: readonly [number, number] = [280, 900];
// Swell: a word held SWELL_FROM_MS or less does not grow; one held SWELL_FROM_MS + SWELL_OVER_MS or more grows fully;
// it goes back over SWELL_BACK_MS after the word
export const SWELL_FROM_MS = 250;
export const SWELL_OVER_MS = 1500;
export const SWELL_BACK_MS = 160;
// Trail: the afterglow's time constant
export const TRAIL_MS = 1200;
// Wave: how far a letter rises, and over how many letters' share of the word each rise and fall lasts
export const WAVE_LIFT_EM = 0.16;
export const WAVE_SPAN = 3;
// Bounce: a hop as long as this or longer is a full one
export const BOUNCE_FULL_MS = 600;
// Exponential fades are drawn through these many time constants, then end at nothing
const FADE_STEPS = [0.5, 1, 1.5, 2, 3];
const FADE_END = 4.6;

const clampTo = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const third = (value: number) => Math.round(value * 1000) / 1000;
const lengthOf = (word: { start: number; end: number }) => Math.max(1, word.end - word.start);

// pulse: the word-color copy (style.css .flash) up as the word starts, then settling as fast as the word goes
export function pulseAnimation(word: { start: number; end: number }): EffectAnimation {
  const length = lengthOf(word);
  const attack = Math.min(PULSE_ATTACK_MS, length / 4);
  const decay = clampTo(length / 2, PULSE_DECAY_MS[0], PULSE_DECAY_MS[1]);
  const duration = Math.round(attack + FADE_END * decay);
  return {
    duration, delay: 0,
    keyframes: [
      { offset: 0, opacity: 0 }, { offset: third(attack / duration), opacity: 1 },
      ...FADE_STEPS.map(step => ({ offset: third((attack + step * decay) / duration), opacity: third(Math.exp(-step)) })),
      { offset: 1, opacity: 0 }
    ]
  };
}

// ripple: the echo (style.css .word::before) spreading out and fading over the word's length, kept within RIPPLE_MS
export function rippleAnimation(word: { start: number; end: number }): EffectAnimation {
  const duration = clampTo(lengthOf(word), RIPPLE_MS[0], RIPPLE_MS[1]);
  return {
    duration, delay: 0,
    keyframes: [0, 1 / 12, 0.25, 0.5, 0.75, 1].map(spread => ({
      offset: third(spread), opacity: third((1 - spread) * Math.min(1, spread * 12) * 0.75), transform: `scale(${third(1 + 0.7 * spread)})`
    }))
  };
}

// swell: the word growing by up to size over its length (more for a longer one), back after it; null for a quick word
export function swellAnimation(word: { start: number; end: number }, size: number): EffectAnimation | null {
  const length = lengthOf(word);
  const grown = clampTo((length - SWELL_FROM_MS) / SWELL_OVER_MS, 0, 1) * size;
  if (grown <= 0) return null;
  const duration = length + SWELL_BACK_MS;
  return { duration, delay: 0, keyframes: [{ offset: 0, scale: '1' }, { offset: third(length / duration), scale: String(third(1 + grown)) }, { offset: 1, scale: '1' }] };
}

// trail: the afterglow (style.css .afterglow) full while the word is sung, fading after it
export function trailAnimation(word: { start: number; end: number }): EffectAnimation {
  const length = lengthOf(word);
  const duration = Math.round(length + FADE_END * TRAIL_MS);
  return {
    duration, delay: 0,
    keyframes: [
      { offset: 0, opacity: 1 }, { offset: third(length / duration), opacity: 1 },
      ...FADE_STEPS.map(step => ({ offset: third((length + step * TRAIL_MS) / duration), opacity: third(Math.exp(-step)) })),
      { offset: 1, opacity: 0 }
    ]
  };
}

// flicker: the word catching like a neon tube as it starts, over FLICKER_MS (or a shorter word's length), ending as the
// stylesheet has it (no last keyframe)
export const FLICKER_MS = 460;
export function flickerAnimation(word: { start: number; end: number }): EffectAnimation {
  const steps: Array<[number, number]> = [[0, 0.15], [0.12, 0.9], [0.2, 0.25], [0.34, 1], [0.46, 0.4], [0.6, 1], [0.7, 0.65]];
  return { duration: Math.min(FLICKER_MS, lengthOf(word)), delay: 0, keyframes: steps.map(([offset, opacity]) => ({ offset, opacity })) };
}

// jitter: the word shaking as it starts, less and less over JITTER_MS (or a shorter word's length), by the translate
// property, so over a transform of the word's own; the same shake every time
export const JITTER_MS = 520;
const JITTER_EM = 0.07;
export function jitterAnimation(word: { start: number; end: number }): EffectAnimation {
  const duration = Math.min(JITTER_MS, lengthOf(word));
  const steps = Math.max(2, Math.round(duration / 35));
  const at = (step: number) => {
    const size = JITTER_EM * (1 - step / steps);
    return `${third(Math.sin(step * 12.9) * size)}em ${third(Math.sin(step * 7.3) * size)}em`;
  };
  return { duration, delay: 0, keyframes: Array.from({ length: steps + 1 }, (_, step) => ({ offset: third(step / steps), translate: step && step < steps ? at(step) : '0em 0em' })) };
}

// focus: how many steps of blur a line gets for how far it is from the one sung (before the first: from the first)
export const FOCUS_STEPS = 5;
export const linesAway = (line: number, current: number) => Math.min(FOCUS_STEPS, Math.abs(line - Math.max(0, current)));

// wave: letter `place` of `letters` rising and falling in its turn, the rise at its share of the word; by top with
// gradients (a transform takes a letter out of its word's clipped gradient)
export function waveAnimation(word: { start: number; end: number }, place: number, letters: number, byTop = false): EffectAnimation {
  const length = lengthOf(word);
  const share = length / (letters + 1);
  const duration = WAVE_SPAN * share;
  const at = (lift: number): Record<string, string> => ({ [byTop ? 'top' : 'transform']: byTop ? `${third(-lift)}em` : `translateY(${third(-lift)}em)` });
  return { duration, delay: (place + 1) * share - duration / 2, keyframes: [{ offset: 0, ...at(0) }, { offset: 0.5, ...at(WAVE_LIFT_EM) }, { offset: 1, ...at(0) }] };
}

// bounce: the ball's hop from one word to the next, starting as the first starts and landing as the next does, in the
// line's own pixels (each place the middle and top of a word), as high as the hop is long; the place it rests on, a
// transform, for before the first hop and after the last
export function ballAt(place: { x: number; y: number }, lift = 0): string {
  return `translate(calc(${third(place.x)}px - 50%), calc(${third(place.y)}px - 100% - 0.08em - ${third(lift * 0.55)}em))`;
}
export function hopAnimation(from: { x: number; y: number }, to: { x: number; y: number }, gap: number): EffectAnimation {
  const duration = Math.max(1, gap);
  const height = clampTo(duration / BOUNCE_FULL_MS, 0.3, 1);
  return {
    duration, delay: 0,
    keyframes: Array.from({ length: 9 }, (_, step) => {
      const f = step / 8;
      return { offset: f, transform: ballAt({ x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }, 4 * f * (1 - f) * height) };
    })
  };
}

// What a key does while sleeve demo's tour runs: the arrows step through its presets, Space pauses or goes on, s switches
// between the demo's song and what the system plays, i hides or shows its card, q ends the demo; null for a key it leaves
// to the page
export type DemoKey = { step: number } | { paused: boolean } | { song: DemoSong } | { quit: true } | { card: true };
export function demoKey(key: string, demo: { paused: boolean; song: DemoSong }): DemoKey | null {
  if (key === 'ArrowRight') return { step: 1 };
  if (key === 'ArrowLeft') return { step: -1 };
  if (key === ' ') return { paused: !demo.paused };
  if (key === 's') return { song: demo.song === 'demo' ? 'playing' : 'demo' };
  if (key === 'q') return { quit: true };
  if (key === 'i') return { card: true };
  return null;
}

// The card's count line: which preset of how many, over what the system plays when it is, and paused while the tour waits
export function demoCount(index: number, count: number, paused: boolean, song: DemoSong = 'demo'): string {
  return `sleeve demo · ${index + 1} of ${count}${song === 'playing' ? ' · playing now' : ''}${paused ? ' · paused' : ''}`;
}

// The horizontal row (since 0.97.0): the whole song in one row, moving right to left, the word sung held at a fixed point
// across the lyrics' width, a third in for left, the middle for center, two thirds in for right
export function rowAnchor(align: LyricsAlign): number {
  return align === 'center' ? 0.5 : align === 'right' ? 2 / 3 : 1 / 3;
}

// A stretch of the row passed through at an even rate from start to end (ms into the track, the offset applied): a word
// with its time, or a whole line without word times, its left and right edges in the row's pixels
export interface RowSegment {
  start: number;
  end: number;
  left: number;
  right: number;
}

// Where the fixed point stands in the row at positionMs: through each segment at its own pace, then across the gap to the
// next one (a line's last word to the next line's first) over the time between them; at the first one's left before it
// and the last one's right after it. Segments in time order; one starting before the last ended counts from its end.
export function rowPosition(segments: readonly RowSegment[], positionMs: number): number {
  if (!segments.length) return 0;
  if (positionMs <= segments[0].start) return segments[0].left;
  let at = 0;
  for (let index = 1; index < segments.length && segments[index].start <= positionMs; index++) at = index;
  const segment = segments[at];
  const end = Math.max(segment.start, segment.end);
  if (positionMs < end) return segment.left + (segment.right - segment.left) * (positionMs - segment.start) / (end - segment.start);
  const next = segments[at + 1];
  if (!next) return segment.right;
  const gap = next.start - end;
  if (gap <= 0) return next.left;
  return segment.right + (next.left - segment.right) * Math.min(1, (positionMs - end) / gap);
}

// --lyrics-outline's width and color, in either order as -webkit-text-stroke takes them; null for none. For letters painted
// with a gradient, whose outline is made of shadows (style.css)
export function outlineParts(value: string): { width: string; color: string } | null {
  const parts = value.trim().match(/[a-z-]+\([^()]*(?:\([^()]*\)[^()]*)*\)|[^\s]+/gi) ?? [];
  const width = parts.find(part => /^(?:\d*\.?\d+[a-z]*$|calc\()/i.test(part));
  if (!width || parseFloat(width) === 0) return null;
  return { width, color: parts.find(part => part !== width) ?? 'currentColor' };
}
