import type { LyricLine, Lyrics, LyricsResult, ReportKind, ScoredCandidate, TrackMark } from '../core/types.ts';
import { nextLineTime, wordFill, wordTexts, wordTimings, type WordTiming } from '../now/lines.ts';
import type { NowState } from '../now/state.ts';
import type { Playback } from '../players/types.ts';
import { Connection } from './connection.ts';
import { pageTheme, parseHex, parseLyricColor, textTheme, THEME_VARIABLES, themeVariables, validColors, type OverlayColors } from './contrast.ts';
import { CoverFlow, type FlowChoices, type FlowMode } from './flow.ts';
import { describeReport, describeSync, parseBackground, type DemoMessage, parseLyricsBackground, type PageBackground, type ReportReply, type SyncReply, type TapReply, type WordEffect } from '../protocol/messages.ts';
import { choiceIndex, focusUnder, softness, SOFT_SHAPES, SWIRL_BLENDS, flickerAnimation, pageToken, hashWithoutToken, socketAddress, jitterAnimation, linesAway, anchorShare, customMask, gradientWash, lyricsMasked, fadedBackground, nowBacking, partOpacity, backingParts, backingWords, candidateEntries, syncBadge, sameLyrics, ignoredRepeat, coverRetryDelay, artistUrl, coverId, coverTrackKey, coverUrl, countIn, COUNT_IN_DOTS, parseCountIn, coverColors, darkVibrant, displaySettings, lookShown, fullTint, tintPixels, flowSettings, flowStep, follow, formatOffset, formatTime, offsetToast, clickStart, lyricsInsets, NO_SCROLL_BACK, coverDetail, DETAIL_SAMPLE_SIZE, scrimAlpha, lyricsShown, nowShowsCover, nowShowsProgress, nowText, outlineParts, panelPosition, resolveArea, progress, scrollBackOffset, singingWord, status, styledFill, wordEasing, sweepAt, keepInStep, pulseAnimation, rippleAnimation, swellAnimation, trailAnimation, waveAnimation, hopAnimation, ballAt, demoCount, demoKey, followMoving, rowAnchor, rowPosition, type RowSegment, type EffectAnimation, styleRule, timingFunction, reducedMotion, wheel, wheelDelta, wholeCoverPosition, wholeCoverRect, type CandidateEntry, type DisplaySettings, type FlowSettings, type FlowView, type ScrollBack, shadeable } from './view.ts';

// The renderer: sleeved's session as scrolling lyrics. The current line is worked out every frame from the
// mirrored playback clock, so line changes land on the frame they are due whatever the socket does; the scroll
// follows its target with a time constant rather than a CSS transition, so a new target (next line, seek, nudge)
// carries on from where the scroll is instead of restarting. The wheel scrolls back through the lyrics for a few
// seconds, a click on a line plays from it, and a click picks a candidate in the pick panel; the overlay takes no mouse at all. Outside the overlay
// the track's cover lies behind the lyrics (see #art in style.css for what /user.css can set).

const NUDGE_MS = 100;
const SCROLL_TAU_MS = 110;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const linesBox = element<HTMLDivElement>('lines');
const viewport = element<HTMLElement>('viewport');
const message = element<HTMLDivElement>('message');
const title = element<HTMLDivElement>('title');
const source = element<HTMLDivElement>('source');
const artistLine = element<HTMLDivElement>('artist');
const albumLine = element<HTMLDivElement>('album');
const nowArt = element<HTMLImageElement>('now-art');
const statusPanel = element<HTMLElement>('status');
const lyricsArea = element<HTMLDivElement>('lyrics-area');
const lyricsBehind = element<HTMLDivElement>('lyrics-behind');
const nowArea = element<HTMLDivElement>('now-area');
const seekBar = element<HTMLDivElement>('seek');
const seekFill = element<HTMLDivElement>('seek-fill');
const elapsedTime = element<HTMLSpanElement>('elapsed');
const totalTime = element<HTMLSpanElement>('total');
const syncBadgeBox = element<HTMLSpanElement>('sync-badge');
const picker = element<HTMLElement>('picker');
const candidateList = element<HTMLOListElement>('candidates');
const help = element<HTMLElement>('help');
const toast = element<HTMLDivElement>('toast');
const demoCard = element<HTMLElement>('demo');
const demoTimer = element<HTMLDivElement>('demo-timer-fill');
const art = element<HTMLDivElement>('art');
const lyricsBackdrop = element<HTMLDivElement>('lyrics-backdrop');
const lyricsArtBox = element<HTMLDivElement>('lyrics-art');
const artWhole = element<HTMLDivElement>('art-whole');

// ?mode=overlay: drawn over the wallpaper by the Electron shell, with nothing but the lyrics
const overlay = new URLSearchParams(location.search).get('mode') === 'overlay';
// ?words=estimate: fill lines without word times word by word too, their timing estimated from the line's
const estimateWords = new URLSearchParams(location.search).get('words') === 'estimate';
document.documentElement.classList.toggle('overlay', overlay);

// The Electron shell's one-way channel (shell/preload.cjs): the wallpaper colors behind the overlay, from backdrop
declare global {
  interface Window {
    sleeveShell?: { onColors(listener: (colors: unknown) => void): void };
  }
}
let colorsBehind: OverlayColors | null = null;
window.sleeveShell?.onColors(value => {
  const colors = validColors(value);
  if (!colors) return;
  colorsBehind = colors;
  applyTheme();
});

// The cover behind the lyrics, in two places: the window's (#art, under everything) and, with --lyrics-background
// cover, the lyrics area's own (#lyrics-art, since 0.57.0). Each is a CoverLayer, and one only draws, and only makes its
// canvases and WebGL context, while its place shows a cover: a page with the cover in one place costs one layer.

// --art-size: the side the cover is drawn at, for the still layer and the shader's texture; its colors are always
// read from a 64 px copy, so the text's colors stay as cheap as they were
const COLOR_SAMPLE_SIZE = 64;

const setting = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const number = (name: string, fallback: number) => {
  const value = Number.parseFloat(setting(name));
  return Number.isFinite(value) ? value : fallback;
};
// What fills the window (?background=, sleeve ctl display --background, --background in the stylesheet); null: the mode's
// default, nothing on the overlay and the cover in a window
let background: PageBackground | null = null;
// What lies behind the lyrics area alone (?lyrics-background=, --lyrics-background); null or transparent: nothing
let lyricsBackground: PageBackground | null = null;
const lyricsBackdropOn = () => !!lyricsBackground && lyricsBackground.kind !== 'transparent';
const artWanted = () => (background ? background.kind === 'cover' : !overlay && setting('--art-background') !== 'off');

// --art-animation: sleeve-art-flow or sleeve-art-swirl (the shader), and their settings read about once a second, so
// an edit to the stylesheet shows without a reload. The WebGL context is only made once it is wanted.
// sleeve-art-swirl-css is the same swirl as Sunamu draws it, CSS filters and blend modes, kept to compare the two.
const SETTINGS_READ_MS = 1000;
let settingsReadAt = -Infinity;
const SHADER_LOOKS: Record<string, FlowMode> = { 'sleeve-art-flow': 'flow', 'sleeve-art-swirl': 'swirl' };

// A cover layer: the cover drawn small and blurred (or by the shader), the dim over it, and what the text needs from it
class CoverLayer {
  // The cover's colors as shown (coverColors), and how busy it is (coverDetail); null and 0 without a cover
  colors: OverlayColors | null = null;
  detail = 0;
  private flow: CoverFlow | null = null;
  private flowOn = false;
  private flowMode: FlowMode = 'flow';
  private swirlEase: (progress: number) => number = progress => progress;
  private latestCover: HTMLCanvasElement | null = null;
  private flowTarget: FlowSettings | null = null;
  private flowChoices: FlowChoices = { shape: 0, blend: 0, once: false };
  private flowView: FlowView | null = null;
  private swirlBox: HTMLDivElement | null = null;
  // The cover's dark vibrant color (darkVibrant), worked out when it is drawn
  private coverTint: string | null = null;
  // The cover's color sample, kept so the colors behind the text can follow those
  private coverSample: ArrayLike<number> | null = null;
  // The tint, opacity, dim and base color the colors were last worked out for (undefined: not yet), so they are worked out again only on a change
  private lookShown: string | null = null;
  // What the cover was drawn with (--art-size, --art-blur): an edit to either draws it again (lookChanged)
  private drawn = '';
  // Whether it shows the artist's picture
  private artist = false;
  // The track whose cover it shows (null: none), as updateArt last set it; undefined: to be drawn again
  key: string | null | undefined = undefined;
  // Since when the shader and the CSS swirl have gone unused (null: in use, or none made)
  private flowIdleSince: number | null = null;
  private swirlIdleSince: number | null = null;

  // The layer's element, whose own settings it reads; whether its place shows a cover; whether its classes (art, flow,
  // swirl-css) also go on the page's root, as the window's always have; what to do when its colors change
  readonly box: HTMLElement;
  readonly wanted: () => boolean;
  private readonly root: boolean;
  private readonly changed: () => void;

  constructor(box: HTMLElement, wanted: () => boolean, root: boolean, changed: () => void) {
    this.box = box;
    this.wanted = wanted;
    this.root = root;
    this.changed = changed;
  }

  setting(name: string): string {
    return getComputedStyle(this.box).getPropertyValue(name).trim();
  }

  number(name: string, fallback: number): number {
    const value = Number.parseFloat(this.setting(name));
    return Number.isFinite(value) ? value : fallback;
  }

  get shown(): boolean {
    return this.box.classList.contains('art');
  }

  fadeMs(): number {
    return this.number('--art-fade', 900) * (this.setting('--art-fade').endsWith('ms') ? 1 : 1000);
  }

  private size(): number {
    return Math.round(Math.min(1024, Math.max(16, this.number('--art-size', 64))));
  }

  // The artist's picture, which is wide, is kept so where it does not turn: the square every other is drawn as, large
  // enough to turn, would show its middle alone
  private wide(): boolean {
    return this.artist && /^(?:none|sleeve-art-breathe)$/.test(this.setting('--art-animation'));
  }

  private look(): string {
    return `${this.size()} ${this.number('--art-blur', 6)}${this.wide() ? ' wide' : ''}`;
  }

  private mark(name: string, on: boolean): void {
    this.box.classList.toggle(name, on);
    if (this.root) document.documentElement.classList.toggle(name, on);
  }

  // Fades the layers out and away; the newest stays when keep is given
  fade(keep: HTMLElement | null = null, layers: Iterable<HTMLElement> = this.box.querySelectorAll<HTMLCanvasElement>('canvas:not(.flow)')): void {
    const fadeMs = this.fadeMs();
    for (const layer of layers) {
      if (layer === keep) continue;
      layer.classList.remove('shown');
      window.setTimeout(() => layer.remove(), fadeMs + 100);
    }
  }

  clear(): void {
    const had = this.shown || this.colors !== null;
    this.fade();
    this.box.style.removeProperty('--cover-art-url');
    this.drawn = '';
    this.latestCover = null;
    this.flow?.forgetCover();
    this.mark('art', false);
    this.colors = null;
    this.detail = 0;
    this.coverTint = null;
    this.coverSample = null;
    this.lookShown = null;
    this.applyTint();
    if (had) this.changed();
  }

  // Whether an edit to --art-size or --art-blur asks for the cover to be drawn again, on this layer alone
  lookChanged(): boolean {
    if (!this.drawn || this.look() === this.drawn) return false;
    this.drawn = '';
    this.key = undefined;
    return true;
  }

  // The cover drawn at --art-size and blurred (cropped to a square, but see wide), faded in over the last, and its colors
  // for the text
  show(image: HTMLImageElement, artist = false): void {
    this.artist = artist;
    const size = this.size();
    const canvas = document.createElement('canvas');
    const wide = this.wide();
    canvas.classList.toggle('wide', wide);
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const [fromWidth, fromHeight] = wide ? [image.naturalWidth, image.naturalHeight] : [side, side];
    const longer = Math.max(fromWidth, fromHeight);
    canvas.width = Math.max(1, Math.round(size * fromWidth / longer));
    canvas.height = Math.max(1, Math.round(size * fromHeight / longer));
    const context = canvas.getContext('2d');
    if (!context) return;
    const blur = this.number('--art-blur', 6);
    this.drawn = this.look();
    // Drawn a little past the edges, so the blur does not fade them to transparent
    const margin = blur * 2;
    context.filter = blur > 0 ? `blur(${blur}px)` : 'none';
    context.drawImage(image, (image.naturalWidth - fromWidth) / 2, (image.naturalHeight - fromHeight) / 2, fromWidth, fromHeight, -margin, -margin, canvas.width + 2 * margin, canvas.height + 2 * margin);
    // sleeve-art-swirl-css draws the whole image itself, as Sunamu does
    this.box.style.setProperty('--cover-art-url', `url("${image.src.replaceAll('"', '%22')}")`);
    this.box.append(canvas);
    requestAnimationFrame(() => canvas.classList.add('shown'));
    this.fade(canvas);
    this.mark('art', true);
    this.latestCover = canvas;
    if (this.flowOn) this.flow?.setCover(canvas, performance.now(), this.fadeMs());
    // A focus that moves once a song starts over with its cover
    if (this.flowView && this.flowChoices.once) this.flowView = { ...this.flowView, softTurn: 0 };
    const sample = document.createElement('canvas');
    sample.width = sample.height = COLOR_SAMPLE_SIZE;
    const sampleContext = sample.getContext('2d', { willReadFrequently: true });
    sampleContext?.drawImage(canvas, 0, 0, COLOR_SAMPLE_SIZE, COLOR_SAMPLE_SIZE);
    const detail = document.createElement('canvas');
    detail.width = detail.height = DETAIL_SAMPLE_SIZE;
    const detailContext = detail.getContext('2d', { willReadFrequently: true });
    detailContext?.drawImage(canvas, 0, 0, DETAIL_SAMPLE_SIZE, DETAIL_SAMPLE_SIZE);
    this.detail = coverDetail(detailContext?.getImageData(0, 0, DETAIL_SAMPLE_SIZE, DETAIL_SAMPLE_SIZE).data ?? [], DETAIL_SAMPLE_SIZE);
    const samplePixels = sampleContext?.getImageData(0, 0, COLOR_SAMPLE_SIZE, COLOR_SAMPLE_SIZE).data ?? [];
    this.coverSample = samplePixels;
    this.coverTint = darkVibrant(samplePixels);
    this.lookShown = null;
    this.applyTint();
  }

  // --swirl-tint as the color both swirls multiply their copies with: cover for the hue of the cover's dark vibrant at full
  // strength (fullTint, since 0.52.0), a #rrggbb color as given; none (or anything else) for no tint. The CSS swirl reads
  // it from --swirl-tint-color, the shader's from the flow (since 0.51.0)
  applyTint(): void {
    const value = this.setting('--swirl-tint');
    const color = value === 'cover' ? (this.coverTint ? fullTint(this.coverTint) : null) : /^#[0-9a-f]{6}$/i.test(value) ? value : null;
    if (color) this.box.style.setProperty('--swirl-tint-color', color);
    else this.box.style.removeProperty('--swirl-tint-color');
    this.flow?.setTint(color ? parseHex(color) : null);
    // The text's colors from the cover as it shows, tinted: a strong tint can turn a light cover dark or a dark one bright
    const tinting = color && /^sleeve-art-swirl/.test(this.setting('--art-animation').split(',')[0].trim()) ? color : null;
    if (!this.coverSample) return;
    const showing = { opacity: this.number('--art-opacity', 0.6), dim: this.number('--art-dim', 0.45), base: parseHex(this.setting('--bg')) ?? [15, 18, 24] as [number, number, number] };
    const look = JSON.stringify([tinting, showing]);
    if (look === this.lookShown) return;
    this.lookShown = look;
    this.colors = coverColors(tinting ? tintPixels(this.coverSample, tinting) : this.coverSample, showing);
    this.changed();
  }

  readFlow(now: number): void {
    const look = still ? 'none' : this.setting('--art-animation').split(',')[0].trim();
    const wanted = this.wanted();
    const mode = wanted ? SHADER_LOOKS[look] : undefined;
    if (mode) this.flow ??= new CoverFlow(this.box);
    const on = !!mode && !!this.flow?.available;
    if (on && !this.flowOn && this.latestCover) this.flow!.setCover(this.latestCover, now, 0);
    this.flowOn = on;
    this.flowMode = mode ?? 'flow';
    this.swirlEase = timingFunction(this.setting('--swirl-timing') || 'ease-in-out');
    this.mark('flow', on);
    this.flowTarget = on ? flowSettings(name => this.setting(name)) : null;
    if (this.flowTarget) this.flowView ??= { ...this.flowTarget, phase: 0, turn: 0, softTurn: 0 };
    this.flowChoices = {
      shape: choiceIndex(SOFT_SHAPES, this.setting('--art-soft-shape')), blend: choiceIndex(SWIRL_BLENDS, this.setting('--swirl-blend')),
      once: this.setting('--art-soft-repeat') === 'once'
    };
    const swirlCss = wanted && look === 'sleeve-art-swirl-css';
    if (swirlCss && !this.swirlBox) {
      this.swirlBox = document.createElement('div');
      this.swirlBox.className = 'swirl';
      this.swirlBox.append(document.createElement('div'), document.createElement('div'));
      this.box.prepend(this.swirlBox);
    }
    this.mark('swirl-css', swirlCss);
    this.applyTint();
    this.release(now, !!mode, swirlCss);
  }

  // A shader or CSS swirl left unused for --art-release (30s) is let go: its WebGL context, textures and canvas, or the
  // swirl's two full-size layers. Long enough that switching a look off and on again does not make them anew.
  private release(now: number, flowUsed: boolean, swirlUsed: boolean): void {
    const text = this.setting('--art-release');
    const after = Number.parseFloat(text) * (text.endsWith('ms') ? 1 : 1000);
    const releaseMs = Number.isFinite(after) ? Math.max(0, after) : 30000;
    this.flowIdleSince = flowUsed || !this.flow ? null : this.flowIdleSince ?? now;
    this.swirlIdleSince = swirlUsed || !this.swirlBox ? null : this.swirlIdleSince ?? now;
    if (this.flowIdleSince !== null && now - this.flowIdleSince >= releaseMs) {
      this.flow!.dispose();
      this.flow = null;
      this.flowView = null;
      this.flowIdleSince = null;
    }
    if (this.swirlIdleSince !== null && now - this.swirlIdleSince >= releaseMs) {
      this.swirlBox!.remove();
      this.swirlBox = null;
      this.swirlIdleSince = null;
    }
  }

  // How much of the cover's detail shows under a box of the window: all of it unless a soft focus takes some away
  focusUnder(box: DOMRect): number {
    if (!this.flowOn || !this.flowView) return 1;
    const soft = softness(this.flowView, this.flowChoices.once);
    return focusUnder(this.flowMode === 'swirl' ? soft : [soft[0]], SOFT_SHAPES[this.flowChoices.shape], this.flowView.softEdge, this.flowView.softTurn,
      { left: box.left / innerWidth, top: box.top / innerHeight, right: box.right / innerWidth, bottom: box.bottom / innerHeight });
  }

  updateFlow(now: number, dt: number): void {
    if (!this.flowOn || !this.flowTarget || !this.flowView || !this.shown) return;
    this.flowView = flowStep(this.flowView, this.flowTarget, dt);
    this.flow!.draw(now, this.flowView, this.flowMode, this.swirlEase, this.flowChoices);
  }
}

const windowArt = new CoverLayer(art, artWanted, true, () => applyTheme());
// Behind the lyrics alone, while they show (not with --lyrics-area none)
const lyricsArt = new CoverLayer(lyricsArtBox, () => lyricsBackground?.kind === 'cover' && !!display && lyricsShown(display), false, () => applyTheme());

// The lyrics layer's look: each --lyrics-art-*, --lyrics-flow-* or --lyrics-swirl-* set stands for the window's name on
// it, the rest it takes from the window's (so --lyrics-art-blur: 0 with --lyrics-art-size: 512 is a sharp cover there,
// over a blurred one in the window)
const LAYER_SETTINGS = [
  '--art-animation', '--art-duration', '--art-timing', '--art-delay', '--art-iteration', '--art-direction', '--art-scale', '--art-opacity',
  '--art-dim', '--art-vignette', '--art-saturation', '--art-size', '--art-blur', '--art-fade',
  '--flow-speed', '--flow-amount', '--flow-detail', '--flow-zoom', '--flow-resolution', '--flow-fps',
  '--swirl-period', '--swirl-delay', '--swirl-size', '--swirl-brightness', '--swirl-timing', '--swirl-blur', '--swirl-tint',
  '--swirl-blend', '--art-soft', '--art-soft-second', '--art-soft-to', '--art-soft-period', '--art-soft-phase', '--art-soft-repeat', '--art-soft-shape', '--art-soft-edge'
];
let lyricsLookShown = '';
function applyLyricsLook(): void {
  const look: Record<string, string> = {};
  for (const name of LAYER_SETTINGS) {
    const value = setting(`--lyrics-${name.slice(2)}`);
    if (value) look[name] = value;
  }
  // cover@0.6: the layer fades whole, cover and dim together, as the window's does
  const alpha = lyricsBackground?.kind === 'cover' ? lyricsBackground.alpha : null;
  if (alpha !== null) {
    look['--art-layer-opacity'] = String(alpha);
    look['--art-opacity'] = '1';
  }
  const shown = JSON.stringify(look);
  if (shown === lyricsLookShown) return;
  const before: Record<string, string> = lyricsLookShown ? JSON.parse(lyricsLookShown) : {};
  lyricsLookShown = shown;
  for (const name of Object.keys(before)) if (!(name in look)) lyricsArtBox.style.removeProperty(name);
  for (const [name, value] of Object.entries(look)) lyricsArtBox.style.setProperty(name, value);
}

// The text's colors for what it stands on, and the colors a page fixes for it (--lyrics-color, --lyrics-color-coming,
// --lyrics-sung-color, --lyrics-current-color, --lyrics-word-color).
// A fixed color needs a theme even where nothing is known of what is behind (a window's plain --bg, the overlay
// before backdrop's colors): it is worked out against --bg then. With a lyrics background the lyrics get colors of their
// own, for it over the window's (on #lyrics-area, over the root's), and the panel keeps the window's.
const fixedColor = (name: string) => {
  const value = setting(name);
  return parseLyricColor(value) ? value : null;
};
// How far down the area the line sung stands (--lyrics-anchor)
let lyricsAnchor = anchorShare('', overlay);
// Whether a fixed color is a gradient: the lines are then painted with gradients (style.css, html.gradients)
let gradients = false;
let effectsLookShown = '';
// Bumped by what the word effects are built from besides the times: the theme (gradients, --lyrics-swell-size) and the
// layout (measure)
let effectsVersion = 0;
function applyTheme(): void {
  const fixed = {
    text: fixedColor('--lyrics-color'), coming: fixedColor('--lyrics-color-coming'), sung: fixedColor('--lyrics-sung-color'),
    current: fixedColor('--lyrics-current-color'), word: fixedColor('--lyrics-word-color')
  };
  const anyFixed = Object.values(fixed).some(Boolean);
  // A glow on the word being sung only when it has a width (style.css: none tints its letters still to come)
  const wordGlow = parseFloat(setting('--lyrics-word-glow')) > 0;
  document.documentElement.style.setProperty('--word-glow-on', wordGlow ? '1' : '0');
  document.documentElement.classList.toggle('word-glow', wordGlow);
  document.documentElement.classList.toggle('sung-glow', parseFloat(setting('--lyrics-sung-glow')) > 0);
  document.documentElement.classList.toggle('word-color', !!fixed.word);
  const wanted = Object.values(fixed).some(value => value && parseLyricColor(value)!.angle !== null);
  if (wanted !== gradients) {
    gradients = wanted;
    document.documentElement.classList.toggle('gradients', gradients);
    alignGradients();
  }
  const outline = gradients ? outlineParts(setting('--lyrics-outline')) : null;
  document.documentElement.classList.toggle('outlined', !!outline);
  if (outline) {
    document.documentElement.style.setProperty('--outline-reach', `calc(${outline.width} / 2)`);
    document.documentElement.style.setProperty('--outline-color', outline.color);
  }
  shadeLines();
  // The effects are built from these: made again when they change
  const effectsLook = `${gradients} ${number('--lyrics-swell-size', 0.2)}`;
  if (effectsLook !== effectsLookShown) {
    effectsLookShown = effectsLook;
    effectsVersion++;
  }
  const backdrop = lyricsBackdropOn();
  const plain: OverlayColors = { background: parseHex(setting('--bg')) ? setting('--bg') : '#0f1218', main: [] };
  const windowColors = pageTheme(background, windowArt.colors, colorsBehind, plain.background);
  const colors = windowColors ?? (anyFixed ? plain : null);
  document.documentElement.classList.toggle('themed', anyFixed || backdrop);
  setTheme(document.documentElement, colors ? themeVariables(textTheme(colors, windowArt.colors ? windowArt.detail : 0, fixed)) : null);
  let lyricsVariables: Record<string, string> | null = null;
  if (backdrop) {
    const under = windowColors ?? plain;
    const behindLyrics = lyricsBackground!;
    // A veil lets through as much of the window's detail as it is see-through
    const detail = behindLyrics.kind === 'cover' ? lyricsArt.detail : (windowArt.colors ? windowArt.detail : 0) * (behindLyrics.kind === 'color' ? 1 - behindLyrics.alpha : 1);
    const filled = pageTheme(behindLyrics, behindLyrics.kind === 'cover' ? lyricsArt.colors : null, under, plain.background) ?? under;
    const wash = gradientWash(setting('--lyrics-background-gradient'), partOpacity(setting('--lyrics-background-opacity')));
    const lyricsColors = wash ? pageTheme(wash, null, filled, plain.background) ?? filled : filled;
    lyricsVariables = themeVariables(textTheme(lyricsColors, detail, fixed));
  }
  setTheme(lyricsArea, lyricsVariables);
  // The now panel: its own backing, the text's colors worked out for it as for the lyrics', and its fixed colors
  const root = document.documentElement;
  const nowOpacity = partOpacity(setting('--now-background-opacity'));
  const nowWash = gradientWash(setting('--now-background-gradient'), nowOpacity);
  // A gradient shows without a color under it
  const backing = fadedBackground(nowBacking(setting('--now-background')) ?? (nowWash ? { kind: 'color', color: '#000000', alpha: 0 } : null), nowOpacity);
  root.classList.toggle('now-backed', !!backing);
  if (backing?.kind === 'color') nowArea.style.setProperty('--now-veil', pageColor(backing.color, backing.alpha));
  else nowArea.style.removeProperty('--now-veil');
  const under = windowColors ?? plain;
  let nowTheme: Record<string, string> | null = null;
  if (backing?.kind === 'color') {
    const filled = pageTheme(backing, null, under, plain.background) ?? under;
    const seen = (1 - backing.alpha) * (1 - (nowWash?.alpha ?? 0));
    nowTheme = themeVariables(textTheme(nowWash ? pageTheme(nowWash, null, filled, plain.background) ?? filled : filled, (windowArt.colors ? windowArt.detail : 0) * seen));
  }
  setTheme(nowArea, nowTheme);
  root.classList.toggle('now-custom-mask', customMask(setting('--now-background-mask')));
  root.classList.toggle('now-smooth', setting('--now-background-falloff') === 'smooth');
  root.classList.toggle('now-backdrop-blur', parseFloat(setting('--now-background-blur')) > 0);
  // The lyrics background's, and the lyrics that fade out with it
  const ellipse = setting('--lyrics-background-shape') === 'ellipse';
  const byHand = customMask(setting('--lyrics-background-mask'));
  root.classList.toggle('lyrics-custom-mask', byHand);
  root.classList.toggle('lyrics-smooth', setting('--lyrics-background-falloff') === 'smooth');
  root.classList.toggle('lyrics-masked', lyricsMasked(setting('--lyrics-mask'), backdrop, ellipse, byHand));
  // Only when set, since a blur of nothing and a turn of nothing still cost a layer
  root.classList.toggle('rest-blur', parseFloat(setting('--lyrics-rest-blur')) > 0);
  root.classList.toggle('lyrics-tilted', !!parseFloat(setting('--lyrics-tilt')));
  // --lyrics-mask-edge: auto, the background's edge or 25%, whichever is more
  if (setting('--lyrics-mask-edge') === 'auto') root.style.setProperty('--lyrics-mask-edge-used', 'max(var(--lyrics-background-edge), 25%)');
  else root.style.removeProperty('--lyrics-mask-edge-used');
  lyricsAnchor = anchorShare(setting('--lyrics-anchor'), overlay);
  root.style.setProperty('--anchor', String(lyricsAnchor));
  root.classList.toggle('now-color', !!parseHex(setting('--now-color')));
  root.classList.toggle('now-color-dim', !!parseHex(setting('--now-color-dim')));
  root.classList.toggle('now-glow', parseFloat(setting('--now-glow')) > 0);
  root.classList.toggle('now-ellipse', setting('--now-background-shape').trim() === 'ellipse');
  root.classList.toggle('now-halo', number('--now-halo', 0) > 0);
  applyScrim();
}

// The scrim behind the lyrics: only over the window's cover, as strong as --lyrics-scrim says (auto: as the cover is
// busy), and never under a lyrics background, which stands in for it. --lyrics-scrim-blur is put on only when set, since
// even blur(0) costs a layer of its own
let scrimShown = '';
// A moving focus changes what is under the lyrics: the scrim looks again this often
const SCRIM_CHECK_MS = 250;
let scrimChecked = 0;
function applyScrim(): void {
  const over = !!windowArt.colors && !lyricsBackdropOn();
  const alpha = over ? scrimAlpha(setting('--lyrics-scrim'), windowArt.detail * windowArt.focusUnder(lyricsArea.getBoundingClientRect())) : 0;
  const blurred = over && number('--lyrics-scrim-blur', 0) > 0;
  const shown = `${alpha} ${blurred}`;
  if (shown === scrimShown) return;
  scrimShown = shown;
  const root = document.documentElement;
  root.style.setProperty('--lyrics-scrim-alpha', String(alpha));
  root.classList.toggle('scrim', alpha > 0 || blurred);
  root.classList.toggle('scrim-blur', blurred);
}

function applyBackground(text: string | null): void {
  background = fadedBackground(text ? parseBackground(text) : null, partOpacity(setting('--background-opacity')));
  const root = document.documentElement;
  const kind = background?.kind;
  root.classList.toggle('solid', kind === 'color');
  // On the overlay the page is see-through unless the background says otherwise
  root.classList.toggle('cover-page', background?.kind === 'cover' && background.alpha === null);
  root.classList.toggle('see-through', background?.kind === 'cover' && background.alpha !== null);
  if (background?.kind === 'color') root.style.setProperty('--page-background', pageColor(background.color, background.alpha));
  if (background?.kind === 'cover' && background.alpha !== null) {
    // The layer fades whole, cover and dim together, so the colors under the text can be worked out from the cover as shown
    art.style.setProperty('--art-layer-opacity', String(background.alpha));
    art.style.setProperty('--art-opacity', '1');
  } else {
    art.style.removeProperty('--art-layer-opacity');
    art.style.removeProperty('--art-opacity');
  }
  coverCheck = true;
  applyTheme();
}

// The lyrics background: a veil in the backdrop's own color, or the lyrics layer's cover (opaque over --bg, or at an alpha
// over the window), edged by --lyrics-background-edge and rounded by --lyrics-background-radius in the stylesheet
function applyLyricsBackground(text: string | null): void {
  const parsed = text ? parseLyricsBackground(text) : null;
  // A gradient shows without a fill under it, as the panel's does
  const bare = (!parsed || parsed.kind === 'transparent') && gradientWash(setting('--lyrics-background-gradient')) ? { kind: 'color' as const, color: '#000000', alpha: 0 } : parsed;
  lyricsBackground = fadedBackground(bare, partOpacity(setting('--lyrics-background-opacity')));
  const shown = lyricsBackdropOn() ? lyricsBackground : null;
  document.documentElement.classList.toggle('lyrics-backdrop', !!shown);
  if (shown?.kind === 'color') lyricsBackdrop.style.setProperty('--lyrics-veil', pageColor(shown.color, shown.alpha));
  else lyricsBackdrop.style.removeProperty('--lyrics-veil');
  lyricsArtBox.classList.toggle('opaque', shown?.kind === 'cover' && shown.alpha === null);
  applyLyricsLook();
  coverCheck = true;
  applyTheme();
}

const pageColor = (color: string, alpha: number) => {
  const [red, green, blue] = parseHex(color)!;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
};

// Written only on a change, since the theme is worked out again with the other settings about once a second
const themesShown = new Map<HTMLElement, string>();
function setTheme(element: HTMLElement, variables: Record<string, string> | null): void {
  const shown = JSON.stringify(variables);
  if (themesShown.get(element) === shown) return;
  themesShown.set(element, shown);
  for (const name of THEME_VARIABLES) {
    if (variables?.[name]) element.style.setProperty(name, variables[name]);
    else element.style.removeProperty(name);
  }
}

// --art-fit: contain shows the image itself, whole and sharp, faded in over the last; only with the window's cover
function showWhole(image: HTMLImageElement): void {
  const whole = new Image();
  whole.alt = '';
  whole.src = image.src;
  artWhole.append(whole);
  requestAnimationFrame(() => whole.classList.add('shown'));
  windowArt.fade(whole, artWhole.querySelectorAll('img'));
}

const clearWhole = () => windowArt.fade(null, artWhole.querySelectorAll('img'));

// The track's cover, loaded once and kept while it plays (image null: it failed, or there is none), and the load under way
let cover: { key: string; image: HTMLImageElement | null } | null = null;
let coverLoad: { key: string; image: HTMLImageElement } | null = null;
// Whether a layer may need another cover: set on a track change, a change to what a place shows, a stylesheet edit or a
// load ending, so the layers' settings are not read every frame
let coverCheck = true;
let coverTrack: string | null | undefined = undefined;
// The artist's wide picture for a layer whose background says artist (since 0.110.0), loaded once per track as the
// cover is; image null: sleeved has none (or is older), and the layer shows the cover
let artistPicture: { key: string; image: HTMLImageElement | null } | null = null;
let artistLoad: { key: string } | null = null;
// The track whose artist has not answered within ARTIST_PATIENCE_MS: its cover shows until the answer
let artistLate: string | null = null;
const ARTIST_PATIENCE_MS = 1000;
const layerArtist = (layer: CoverLayer) => {
  const shown = layer === windowArt ? background : lyricsBackground;
  return shown?.kind === 'cover' && !!shown.artist;
};

// Each layer gets the cover its place wants, or none, on its own: a change to one never draws the other again, and the
// cover is fetched once per track whichever layers show it
function updateArt(state: NowState): void {
  const key = coverId(state.playback?.track);
  if (key !== coverTrack) {
    coverTrack = key;
    coverCheck = true;
    // Loaded whether a layer shows it or not, for its colors (reportColors)
    if (key) loadCover(key);
  }
  if (!coverCheck) return;
  coverCheck = false;
  for (const layer of [windowArt, lyricsArt]) {
    const wanted = key && layer.wanted() ? key : null;
    const artistWanted = !!wanted && layerArtist(layer);
    if (artistWanted && artistPicture?.key !== wanted) {
      // The artist's picture is asked for first; what the layer shows stays until it answers, or is late
      loadArtist(wanted!);
      if (artistLate !== wanted) continue;
    }
    const fromArtist = artistWanted && artistPicture?.key === wanted && !!artistPicture.image;
    // What the layer shows: the artist's picture or the cover, of the track
    const shown = wanted ? `${fromArtist ? 'artist' : 'cover'}:${wanted}` : null;
    if (layer.key === shown) continue;
    if (wanted && !fromArtist && cover?.key !== wanted) {
      // Shown once it loads (coverCheck again), the last cover staying until then
      loadCover(wanted);
      continue;
    }
    layer.key = shown;
    const image = !wanted ? null : fromArtist ? artistPicture!.image : cover!.image;
    if (image) layer.show(image, fromArtist);
    else layer.clear();
    if (layer === windowArt) {
      if (image) showWhole(image);
      else clearWhole();
    }
  }
}

// The cover's own colors, whole and as it is (no tint, dim or opacity of this page's), told to sleeved, which keeps the
// first page's for the track and hands them on (backdrop's cover palette reads them, since 0.58.0). An older sleeved
// refuses the command, which changes nothing here.
function reportColors(key: string, image: HTMLImageElement): void {
  const sample = document.createElement('canvas');
  sample.width = sample.height = COLOR_SAMPLE_SIZE;
  const context = sample.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  context.drawImage(image, 0, 0, COLOR_SAMPLE_SIZE, COLOR_SAMPLE_SIZE);
  const pixels = context.getImageData(0, 0, COLOR_SAMPLE_SIZE, COLOR_SAMPLE_SIZE).data;
  const { background, main } = coverColors(pixels, { opacity: 1, dim: 0, base: [0, 0, 0] });
  void connection.send({ type: 'coverColors', key, colors: { background, main, darkVibrant: darkVibrant(pixels) } });
}

// Only the newest load counts: one asked for before it (an earlier track) ends unseen. A failed one is asked for again
// a few times while the track plays (coverRetryDelay), and shown on the layers that wanted it once it loads.
function loadCover(key: string, tries = 0): void {
  if (coverLoad?.key === key) return;
  const image = new Image();
  const load = { key, image };
  coverLoad = load;
  const done = (loaded: HTMLImageElement | null) => {
    if (coverLoad !== load) return;
    coverLoad = null;
    cover = { key, image: loaded };
    coverCheck = true;
    if (loaded) {
      // Layers that settled on this track without a cover take it now
      for (const layer of [windowArt, lyricsArt]) if (layer.key === `cover:${key}`) layer.key = null;
      reportColors(coverTrackKey(key), loaded);
      return;
    }
    const delay = coverRetryDelay(tries);
    if (delay !== null) setTimeout(() => { if (coverTrack === key && cover?.key === key && !cover.image) loadCover(key, tries + 1); }, delay);
  };
  image.onload = () => done(image);
  image.onerror = () => done(null);
  image.src = coverUrl(key, tries, token);
}

// Only the newest load counts, as for the cover. A failed one is asked for once more after ARTIST_RETRY_MS while the
// track plays: sleeved answers 404 while musicman still looks a new artist up
const ARTIST_RETRY_MS = 10_000;
function loadArtist(key: string, tries = 0): void {
  if (artistLoad?.key === key) return;
  const image = new Image();
  const load = { key };
  artistLoad = load;
  setTimeout(() => {
    if (artistLoad !== load) return;
    artistLate = key;
    coverCheck = true;
  }, ARTIST_PATIENCE_MS);
  const done = (loaded: HTMLImageElement | null) => {
    if (artistLoad !== load) return;
    artistLoad = null;
    artistPicture = { key, image: loaded };
    coverCheck = true;
    if (!loaded && !tries) setTimeout(() => { if (coverTrack === key && artistPicture?.key === key && !artistPicture.image) loadArtist(key, 1); }, ARTIST_RETRY_MS);
  };
  image.onload = () => done(image);
  image.onerror = () => done(null);
  image.src = `${artistUrl(key, 'background', token)}${tries ? `&try=${tries}` : ''}`;
}

// The now-playing panel and the lyrics' alignment, read as often as the flow's settings

const pageParams = new URLSearchParams(location.search);
const instance = pageParams.get('instance');
const managed = pageParams.has('managed');
let display: DisplaySettings | null = null;
let backgroundShown: string | null | undefined = undefined;
let lyricsBackgroundShown: string | null | undefined = undefined;
let displaysSeen = 0;
let thumbnailKey: string | null | undefined = undefined;
// --now-art: artist puts the artist's portrait in the panel's cover place (since 0.110.0), the cover when there is none
let nowArtArtist = false;
let thumbnailArtist = false;
let thumbnailOnArtist = false;
// --song-fade: on a change of song the panel dips out and back over it, its text and cover swapped at the bottom of
// the dip (held until then), and the new song's lyrics fade in over half of it
const SONG_FADE_MS = 800;
let songKey: string | null | undefined = undefined;
let songFadeMs = SONG_FADE_MS;
let panelHeldUntil = 0;
let panelDip: Animation | null = null;
// Whether the page's root says it plays (html.playing, for --now-cover-spin)
let playingShown = false;
let shownTimes = '';

// The page keeps still (view.ts reducedMotion, html.still): no cover animations nor moving word effects, and the lyrics
// cut from line to line. Read with the settings.
const systemStill = matchMedia('(prefers-reduced-motion: reduce)');
let still = false;
function readMotion(): void {
  still = reducedMotion(setting('--motion'), systemStill.matches);
  document.documentElement.classList.toggle('still', still);
}

// The display's stylesheet variables, in a rule of their own after the stylesheets
const styleElement = document.createElement('style');
document.head.append(styleElement);
// Read when the cover is drawn, so a change to them draws it again
function applyStyle(rule: string): void {
  if (styleElement.textContent !== rule) styleElement.textContent = rule;
}

// Tells sleeved how the page looks, for sleeve presets save-shown: at each change, and to each sleeved it connects to
let lookTold = '';
function tellLook(settings: DisplaySettings): void {
  if (!connection.connected) return;
  const look = lookShown(settings, overlay), text = JSON.stringify(look);
  if (text === lookTold) return;
  lookTold = text;
  void connection.send({ type: 'look', ...(instance ? { instance } : {}), mode: overlay ? 'overlay' : 'window', ...(managed ? { managed } : {}), look });
}

// Set by an edit to the user's style.css, which can change any of what readDisplay reads, not only the display's settings
let displayStale = false;
function readDisplay(): void {
  const next = displaySettings(setting, pageParams, overlay, connection.mirror.displayFor(instance, managed));
  tellLook(next);
  const rule = styleRule(next.style);
  if (!displayStale && display && next.preset === display.preset && next.position === display.position && next.align === display.align && next.direction === display.direction && next.words === display.words && next.wordEase === display.wordEase && next.wordEffects.join() === display.wordEffects.join() && next.lyricsArea === display.lyricsArea && next.nowArea === display.nowArea && next.background === display.background && next.lyricsBackground === display.lyricsBackground && next.visible === display.visible && rule === styleElement.textContent) return;
  displayStale = false;
  applyStyle(rule);
  if (display && !display.visible && next.visible) snap = true;
  // From line under line to the row or back: the lyrics are placed at once, not slid over from the other way
  if (display && display.direction !== next.direction) {
    snap = true;
    back = NO_SCROLL_BACK;
  }
  // The lyrics' own cover goes with them (--lyrics-area none)
  if (display && lyricsShown(display) !== lyricsShown(next)) coverCheck = true;
  // Word spans come and go with none: the lines are built again
  const rewords = display !== null && ((display.words === 'none') !== (next.words === 'none')
    || ['wave', 'bounce', 'pulse', 'trail'].some(effect => display!.wordEffects.includes(effect as WordEffect) !== next.wordEffects.includes(effect as WordEffect)));
  // The panel's cover is asked for again only when it comes back into the panel (it is not kept up while hidden); a
  // change of style or of anything else leaves the one shown, its retries included
  const recover = display === null || nowShowsCover(display.preset) !== nowShowsCover(next.preset);
  display = next;
  if (rewords) rebuild(shownLyrics ?? null, shownMessage);
  document.documentElement.classList.toggle('page-hidden', !next.visible);
  // Each with its opacity, a style setting
  const backgroundLook = `${next.background} ${partOpacity(setting('--background-opacity'))}`;
  if (backgroundLook !== backgroundShown) {
    backgroundShown = backgroundLook;
    applyBackground(next.background);
  }
  const lyricsBackgroundLook = `${next.lyricsBackground} ${partOpacity(setting('--lyrics-background-opacity'))} ${!!gradientWash(setting('--lyrics-background-gradient'))}`;
  if (lyricsBackgroundLook !== lyricsBackgroundShown) {
    lyricsBackgroundShown = lyricsBackgroundLook;
    applyLyricsBackground(next.lyricsBackground);
  }
  const { dataset } = document.documentElement;
  // The soft backings (style.css): the lyrics background's shape, the halo and the blur behind the background
  dataset.lyricsBackgroundShape = setting('--lyrics-background-shape').trim() === 'ellipse' ? 'ellipse' : 'rect';
  document.documentElement.classList.toggle('halo', number('--lyrics-halo', 0) > 0);
  document.documentElement.classList.toggle('lyrics-backdrop-blur', parseFloat(setting('--lyrics-background-blur')) > 0);
  dataset.now = next.preset;
  dataset.nowPosition = panelPosition(next.preset, next.position);
  dataset.lyricsAlign = next.align;
  dataset.lyricsDirection = next.direction;
  dataset.lyricsWords = next.words;
  dataset.wordEffects = next.wordEffects.join(' ');
  wordFills = [];
  statusText = '';
  nowArtArtist = setting('--now-art') === 'artist';
  if (recover) thumbnailKey = undefined;
  placeAreas();
  // The words' places as the new alignment and style lay them out: the ball's hops and the gradients' rows go by them,
  // and a change of alignment or style moves the words without resizing anything the ResizeObserver watches
  measure();
}

function placeAreas(): void {
  if (!display) return;
  const size = { width: innerWidth, height: innerHeight };
  document.documentElement.classList.toggle('no-lyrics', !lyricsShown(display));
  for (const [box, area] of [[lyricsArea, display.lyricsArea], [lyricsBehind, display.lyricsArea], [nowArea, display.nowArea]] as const) {
    const rect = resolveArea(area, size);
    box.style.left = `${rect.left}px`;
    box.style.top = `${rect.top}px`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;
  }
  reservePanel();
  placeWholeCover();
}
addEventListener('resize', () => placeAreas());

// --art-fit: contain: the whole cover beside the lyrics (wholeCoverRect), read with the other settings
let wholeShown = '';
function placeWholeCover(): void {
  const on = setting('--art-fit') === 'contain';
  document.documentElement.classList.toggle('whole-cover', on);
  if (!on || !display) return;
  const size = { width: innerWidth, height: innerHeight };
  const marginText = setting('--art-fit-margin');
  const margin = Number.parseFloat(marginText) / (marginText.endsWith('%') ? 100 : 1);
  const rect = wholeCoverRect(size, resolveArea(display.lyricsArea, size), wholeCoverPosition(setting('--art-fit-position')), Number.isFinite(margin) ? margin : 0.08);
  const shown = `${rect.left} ${rect.top} ${rect.width}`;
  if (shown === wholeShown) return;
  wholeShown = shown;
  Object.assign(artWhole.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
}

// Keeps the lyrics clear of the panel
function reservePanel(): void {
  if (!display) return;
  const rect = display.preset === 'lyrics' ? null : statusPanel.getBoundingClientRect();
  const insets = lyricsInsets(panelPosition(display.preset, display.position), rect, resolveArea(display.lyricsArea, { width: innerWidth, height: innerHeight }), number('--lyrics-clear-top', 8) / 100);
  const { style } = document.documentElement;
  style.setProperty('--reserve-top', `${insets.top}px`);
  style.setProperty('--reserve-right', `${insets.right}px`);
  style.setProperty('--reserve-bottom', `${insets.bottom}px`);
  style.setProperty('--reserve-left', `${insets.left}px`);
}

// A line of the panel's text, in a span of its own that --now-halo backs (style.css); empty when there is none, so
// :empty hides the line
function panelLine(line: HTMLElement, text: string): void {
  if (!text) {
    line.replaceChildren();
    return;
  }
  const span = document.createElement('span');
  span.className = 'halo';
  span.textContent = text;
  line.replaceChildren(span);
}

let thumbnailTries = 0;
let portraitRetried = false;
// The portrait again, loaded aside so the cover stays until it is in
function retryPortrait(key: string): void {
  const wanted = () => thumbnailKey === key && thumbnailArtist && !thumbnailOnArtist;
  if (!wanted()) return;
  const portrait = new Image();
  portrait.onload = () => {
    if (!wanted()) return;
    thumbnailOnArtist = true;
    nowArt.src = portrait.src;
  };
  portrait.src = `${artistUrl(key, 'portrait', token)}&try=1`;
}
function updateThumbnail(key: string | null): void {
  if (key === thumbnailKey && nowArtArtist === thumbnailArtist) return;
  thumbnailKey = key;
  thumbnailArtist = thumbnailOnArtist = nowArtArtist;
  thumbnailTries = 0;
  portraitRetried = false;
  nowArt.hidden = true;
  nowArt.removeAttribute('src');
  if (key) nowArt.src = nowArtArtist ? artistUrl(key, 'portrait', token) : coverUrl(key, 0, token);
}
nowArt.addEventListener('load', () => { nowArt.hidden = false; });
// Asked for again as the cover behind is (loadCover), while the same track plays
nowArt.addEventListener('error', () => {
  nowArt.hidden = true;
  const key = thumbnailKey;
  if (thumbnailOnArtist && key) {
    // No portrait: the cover, and the portrait asked for once more, as the background is (loadArtist)
    thumbnailOnArtist = false;
    nowArt.src = coverUrl(key, 0, token);
    if (!portraitRetried) {
      portraitRetried = true;
      setTimeout(() => retryPortrait(key), ARTIST_RETRY_MS);
    }
    return;
  }
  const delay = key ? coverRetryDelay(thumbnailTries) : null;
  if (delay === null) return;
  setTimeout(() => {
    if (thumbnailKey !== key || !key || thumbnailOnArtist) return;
    thumbnailTries++;
    nowArt.src = coverUrl(key, thumbnailTries, token);
  }, delay);
});

function updateProgress(state: NowState, now: number): void {
  const position = connection.mirror.position(now);
  const duration = state.playback?.track?.durationMs;
  seekFill.style.transform = `scaleX(${progress(position, duration).toFixed(4)})`;
  const elapsed = state.playback?.track ? formatTime(position) : '';
  const total = formatTime(duration);
  const times = `${elapsed}/${total}`;
  if (times === shownTimes) return;
  shownTimes = times;
  elapsedTime.textContent = elapsed;
  totalTime.textContent = total;
}

// ~/.config/sleeve/style.css applied when it changes, asked for every few seconds. Its text replaces the link in place,
// so nothing flashes, and the cover is drawn again, for its blur and for the text's colors over it.

const USER_CSS_POLL_MS = 2000;
let userCssText: string | null = null;
let userStyle: HTMLStyleElement | null = null;

async function checkUserCss(): Promise<void> {
  try {
    const response = await fetch('/user.css', { cache: 'no-store' });
    if (!response.ok) return;
    const text = await response.text();
    if (userCssText !== null && text !== userCssText) {
      if (!userStyle) {
        userStyle = document.createElement('style');
        const link = document.querySelector('link[href="/user.css"]');
        link?.after(userStyle);
        link?.remove();
      }
      userStyle.textContent = text;
      settingsReadAt = -Infinity;
      displayStale = true;
      coverCheck = true;
      reservePanel();
    }
    userCssText = text;
  } catch {
    // sleeved is away: the next try will do
  }
}

// The token sleeved wants, from the address or kept from before: kept for this origin (sleeved's port) and taken out of
// the address, so it stays out of the history and off a screenshot of the bar
const TOKEN_KEY = 'sleeve.token';
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const token = pageToken(location.hash, storage()?.getItem(TOKEN_KEY) ?? null);
if (token) {
  try {
    storage()?.setItem(TOKEN_KEY, token);
  } catch {
    // A page without storage keeps the token in its address instead
  }
  if (storage()?.getItem(TOKEN_KEY) === token && hashWithoutToken(location.hash) !== location.hash) {
    history.replaceState(history.state, '', `${location.pathname}${location.search}${hashWithoutToken(location.hash)}`);
  }
}
const connection = new Connection(socketAddress(location, token));
// A new sleeved serves new renderer code: load it rather than run the old against it
connection.onUpgrade(() => location.reload());
connection.onConnected(() => { lookTold = ''; });

let lineElements: HTMLDivElement[] = [];
// Per line, its word elements when it is filled word by word (empty otherwise), and the fill last set on each
let wordElements: HTMLSpanElement[][] = [];
let wordFills: number[] = [];
let centers: number[] = [];
// Whether the line sung has another font weight than the rest (--lyrics-current-weight)
let reweighted = false;
let shownLyrics: ScoredCandidate | null | undefined = undefined;
let shownMessage: string | null = null;
let currentIndex = -2;
let scroll = 0;
let snap = true;
let lastFrame = 0;
let back: ScrollBack = NO_SCROLL_BACK;
// Where playback puts the lyrics, and the anchor line's place, last frame: what the wheel scrolls from
let playbackTarget = 0;
let anchorY = 0;
// The horizontal row (display.direction): per line its text's left and right in the row's pixels, and its words' (measure),
// the segments the row runs through made from them and the lyrics' times, the row's height, the fixed point and the
// last frame's target (followMoving)
let rowLines: Array<{ left: number; right: number }> = [];
let rowWords: Array<Array<{ left: number; right: number }>> = [];
let rowSegments: { key: string; segments: RowSegment[] } | null = null;
let rowHeight = 0;
let anchorX = 0;
let rowLastTarget = 0;
// A line with no time after it and none of its own end runs through for this long
const ROW_LAST_LINE_MS = 4000;
let statusText = '';
let entries: CandidateEntry[] = [];
// The offset last seen for the lyrics shown, to say when it changes (from any client: this page, sleeve ctl)
let seenOffset: { best: ScoredCandidate | null; offsetMs: number; offsetScope: string | null } = { best: null, offsetMs: 0, offsetScope: null };

function showToast(text: string): void {
  toast.textContent = text;
  toast.classList.add('visible');
  clearTimeout((showToast as unknown as { timer?: number }).timer);
  (showToast as unknown as { timer?: number }).timer = window.setTimeout(() => toast.classList.remove('visible'), 1600);
}

function measure(): void {
  reweighted = setting('--lyrics-current-weight') !== setting('--lyrics-weight');
  centers = lineElements.map(line => line.offsetTop + line.offsetHeight / 2);
  effectsVersion++;
  wordPlaces = display?.wordEffects.includes('bounce')
    ? wordElements.map(words => words.map(word => ({ x: word.offsetLeft + word.offsetWidth / 2, y: word.offsetTop })))
    : [];
  const horizontal = display?.direction === 'horizontal';
  rowLines = horizontal ? lineElements.map(line => {
    const text = line.querySelector<HTMLElement>(':scope > .halo > .text');
    const left = line.offsetLeft + (text ? offsetWithin(text, line) : 0);
    return { left, right: left + (text?.offsetWidth ?? line.offsetWidth) };
  }) : [];
  rowWords = horizontal ? wordElements.map((words, at) => words.map(word => {
    const left = lineElements[at].offsetLeft + offsetWithin(word, lineElements[at]);
    return { left, right: left + word.offsetWidth };
  })) : [];
  rowHeight = linesBox.offsetHeight;
  rowSegments = null;
  alignGradients();
}

// An element's left in an ancestor's own pixels, through the positioned boxes between (the layout's, transforms aside)
function offsetWithin(element: HTMLElement, ancestor: HTMLElement): number {
  let left = 0;
  for (let at: HTMLElement | null = element; at && at !== ancestor; at = at.offsetParent as HTMLElement | null) left += at.offsetLeft;
  return left;
}

// The row's segments for the lyrics shown (rowPosition): each word with its time, as fillWords times it, or a whole line
// without word times from its start to the next line's (or its own end); blank lines left out, crossed as a gap. Made
// again with each measure and each change of offset.
function rowSegmentsFor(result: LyricsResult): RowSegment[] {
  const offsetMs = result.offsetMs;
  const key = `${effectsVersion}|${offsetMs}`;
  if (rowSegments?.key === key) return rowSegments.segments;
  const lines = result.best?.lyrics.lines ?? [];
  const segments: RowSegment[] = [];
  lines.forEach((line, at) => {
    const place = rowLines[at];
    if (line.time === null || !line.text.trim() || !place) return;
    const next = lines.slice(at + 1).find(other => other.time !== null);
    const nextTime = next ? next.time! + offsetMs : null;
    const words = rowWords[at];
    if (words?.length) {
      const timings = wordTimings(line, offsetMs, nextTime);
      if (timings.length === words.length) {
        timings.forEach((timing, index) => segments.push({ start: timing.start, end: timing.end, left: words[index].left, right: words[index].right }));
        return;
      }
    }
    const start = line.time + offsetMs;
    const end = line.end !== undefined ? Math.min(nextTime ?? Infinity, line.end + offsetMs) : nextTime ?? start + ROW_LAST_LINE_MS;
    segments.push({ start, end, left: place.left, right: place.right });
  });
  segments.sort((a, b) => a.start - b.start);
  rowSegments = { key, segments };
  return segments;
}

// With gradients, each word's sung copy gets its row's gradient, sized to the row and moved by where the word sits in
// it, so the sweep shows the colors of the text under it (each row of a line has the whole gradient: style.css)
function alignGradients(): void {
  if (!gradients) return;
  lineElements.forEach((line, at) => {
    const words = wordElements[at];
    const text = line.querySelector<HTMLElement>(':scope > .halo > .text');
    if (!words?.length || !text) return;
    // Rows are measured on screen, transformed, and taken into the line's own pixels; the words by their place in the
    // layout, so one moved or grown by its look (style.css) is placed as it sits in the line
    const lineBox = line.getBoundingClientRect();
    const scale = line.offsetWidth ? lineBox.width / line.offsetWidth : 1;
    if (!scale) return;
    const rows = Array.from(text.getClientRects()).map(row => ({
      left: (row.left - lineBox.left) / scale, top: (row.top - lineBox.top) / scale, width: row.width / scale, height: row.height / scale
    }));
    for (const word of words) {
      const middle = word.offsetTop + word.offsetHeight / 2;
      const row = rows.find(each => middle >= each.top && middle <= each.top + each.height) ?? rows[0];
      if (!row) continue;
      word.style.setProperty('--gx', `${(word.offsetLeft - row.left).toFixed(1)}px`);
      word.style.setProperty('--gy', `${(word.offsetTop - row.top).toFixed(1)}px`);
      word.style.setProperty('--gw', `${row.width.toFixed(1)}px`);
      word.style.setProperty('--gh', `${row.height.toFixed(1)}px`);
    }
  });
}

// With gradients, the copy of each line's text that casts its shadow from behind it (style.css, html.shaded), laid out
// as the text is; none for a look whose words hide, or are outlined, whose shadow is a filter of what shows (shadeable)
// (each word's copy in it, by line)
let ghosts: HTMLElement[][] = [];
function shadeLines(): void {
  const wanted = gradients && shadeable({
    outlined: document.documentElement.classList.contains('outlined'), effects: display?.wordEffects ?? [],
    aheadOpacity: number('--lyrics-ahead-opacity', 1), wordOpacity: number('--lyrics-word-opacity', 1)
  });
  document.documentElement.classList.toggle('shaded', wanted);
  if (!wanted) ghosts = [];
  lineElements.forEach((line, at) => {
    const shade = line.querySelector(':scope > .shade');
    if (!wanted) shade?.remove();
    const text = line.querySelector(':scope > .halo > .text');
    if (!wanted || shade || !text) return;
    const copy = document.createElement('span');
    copy.className = 'shade';
    copy.setAttribute('aria-hidden', 'true');
    copy.append(...Array.from(text.childNodes, node => {
      if (!(node instanceof HTMLElement)) return node.cloneNode();
      const ghost = document.createElement('span');
      ghost.className = `${node.dataset.word === undefined ? '' : 'ghost'}${node.classList.contains('backing') ? ' backing' : ''}`.trim();
      ghost.textContent = node.dataset.word ?? node.textContent;
      return ghost;
    }));
    line.append(copy);
    ghosts[at] = Array.from(copy.querySelectorAll<HTMLElement>('.ghost'));
  });
}

// The lines for what is shown now; nothing when a message stands in for them
function rebuild(best: ScoredCandidate | null, text: string | null): void {
  // Other lyrics than those shown (a new song's, or another pick) fade in over half of --song-fade
  const fresh = !text && !!best && shownLyrics !== undefined && !sameLyrics(best, shownLyrics);
  shownLyrics = best;
  shownMessage = text;
  currentIndex = -2;
  snap = true;
  back = NO_SCROLL_BACK;
  const lyrics = text ? null : best?.lyrics;
  viewport.classList.toggle('unsynced', !!lyrics && !lyrics.synced);
  const lines = lyrics?.lines ?? [];
  const byWord = display?.words !== 'none';
  wordElements = lines.map(line => byWord && lyrics?.synced && (line.words?.length || estimateWords) ? wordTexts(line).map(() => document.createElement('span')) : []);
  wordFills = [];
  lineElements = lines.map((line, at) => {
    const div = document.createElement('div');
    div.className = line.text.trim() ? 'line' : 'line blank';
    // The words in a box of their own, which a gradient paints (style.css), in another that --lyrics-halo backs row by
    // row, the translation outside them
    const halo = document.createElement('span');
    halo.className = 'halo';
    const text = document.createElement('span');
    text.className = 'text';
    if (wordElements[at].length) {
      div.classList.add('worded');
      text.append(...wordNodes(line, wordElements[at]));
    } else {
      text.append(...backingParts(line.text).map(part => part.backing ? Object.assign(document.createElement('span'), { className: 'backing', textContent: part.text }) : document.createTextNode(part.text)));
    }
    halo.append(text);
    div.append(halo);
    if (line.translation) {
      const translation = document.createElement('span');
      translation.className = 'translation';
      translation.textContent = line.translation;
      div.append(translation);
    }
    return div;
  });
  linesBox.replaceChildren(...lineElements);
  shadeLines();
  message.textContent = text ?? '';
  measure();
  if (fresh && songFadeMs > 0) linesBox.animate([{ opacity: 0 }, { opacity: 1 }], { duration: songFadeMs / 2, easing: 'ease-out' });
}

// A word drawn twice: the line's color underneath, and a full-color copy over it clipped to how much is sung
// (--fill), so the fill sweeps through the word while its shadow stays whole underneath
function wordNodes(line: LyricLine, elements: HTMLSpanElement[]): Node[] {
  const texts = wordTexts(line);
  const backing = backingWords(texts);
  return texts.flatMap((text, at) => {
    const word = text.trimEnd();
    const element = elements[at];
    element.className = backing[at] ? 'word backing' : 'word';
    // ripple's echo shows the word (style.css, attr(data-word))
    element.dataset.word = word;
    const fill = document.createElement('span');
    fill.className = 'fill';
    fill.setAttribute('aria-hidden', 'true');
    // The copy's text in a box of its own, which slides back as the copy slides in (sweep)
    const sweepText = document.createElement('span');
    sweepText.className = 'sweep';
    fill.append(sweepText);
    const effects = display?.wordEffects ?? [];
    // pulse's word-color copy and trail's glow (style.css .flash, .afterglow), over the word as its sung copy is
    const extras = (['pulse', 'trail'] as const).filter(effect => effects.includes(effect)).map(effect => {
      const extra = document.createElement('span');
      extra.className = effect === 'pulse' ? 'flash' : 'afterglow';
      extra.setAttribute('aria-hidden', 'true');
      return extra;
    });
    // wave's letters: --n the word's, split on the current line only (letterLine)
    if (effects.includes('wave')) element.style.setProperty('--n', String(Array.from(word).length));
    sweepText.textContent = word;
    for (const extra of extras) extra.textContent = word;
    element.append(word, fill, ...extras);
    return text.length > word.length ? [element, document.createTextNode(' ')] : [element];
  });
}

// Each word of the current line filled as far as it is sung at positionMs: its fill, whether it is the one being sung
// (.singing: the --lyrics-word-* look, and pop's lift) or still to come (.ahead), its sweep and the line's effects
function fillWords(state: NowState, index: number, positionMs: number): void {
  const line = state.result?.best?.lyrics.lines[index];
  const elements = wordElements[index];
  if (!line || !elements?.length) {
    stopEffects();
    return;
  }
  const timings = wordTimings(line, state.result!.offsetMs, nextLineTime(state.result, positionMs));
  const sung = timings.map(timing => Math.round(wordFill(timing, positionMs) * 1000) / 1000);
  const style = display?.words ?? 'fill';
  const singing = singingWord(sung);
  lineElements[index]?.classList.toggle('has-singing', singing >= 0);
  sung.forEach((raw, at) => {
    const element = elements[at];
    if (!element) return;
    element.classList.toggle('singing', at === singing);
    element.classList.toggle('ahead', raw === 0 && positionMs < timings[at].start);
    // Its copy, which glows for it once it is sung
    ghosts[index]?.[at]?.classList.toggle('sung', raw >= 1 && at !== singing);
    const swept = style === 'fill' || style === 'underline';
    sweep(element, swept ? style : null, timings[at], positionMs, state.playback);
    // A sweep is drawn by its animation: --fill only opens the word as it starts
    const fill = swept ? (raw > 0 ? 1 : 0) : Math.round(styledFill(style, raw, display?.wordEase ?? 'linear', timings[at].text.trim().length) * 1000) / 1000;
    if (wordFills[at] === fill) return;
    wordFills[at] = fill;
    element.style.setProperty('--fill', String(fill));
  });
  runEffects(index, timings, positionMs, state.playback);
}

// fill and underline sweep through each word as Web Animations on transforms, which the compositor runs without this
// script each frame (a word's fill set every frame cost the overlay about twice the CPU). fill slides the sung copy in from
// the left over the word, its text sliding back the other way inside it so it stays put (style.css .fill, .sweep);
// underline grows its bar. Each frame checks the animations against the playback and moves them where they drift
// (SWEEP_DRIFT_MS), pause, seek or change speed.
const sweeps = new WeakMap<HTMLElement, { style: string; start: number; end: number; ease: string; animations: Animation[] }>();
function sweep(element: HTMLElement, style: 'fill' | 'underline' | null, timing: { text: string; start: number; end: number }, positionMs: number, playback: Playback | null | undefined): void {
  let entry = sweeps.get(element);
  // A gradient bar is uncovered rather than grown, which would squeeze its colors
  const ease = wordEasing(display?.wordEase ?? 'linear', timing.text.trim().length) + (gradients ? ' gradients' : '');
  if (entry && (!style || entry.style !== style || entry.start !== timing.start || entry.end !== timing.end || entry.ease !== ease)) {
    for (const animation of entry.animations) animation.cancel();
    sweeps.delete(element);
    entry = undefined;
  }
  if (!style) return;
  const { length, at, running } = sweepAt(timing, positionMs, playback?.state === 'playing');
  if (!entry) {
    const options = { duration: length, easing: ease.replace(/ gradients$/, ''), fill: 'both' as const };
    const copy = element.querySelector<HTMLElement>(':scope > .fill');
    const text = copy?.querySelector<HTMLElement>(':scope > .sweep');
    const animations = style === 'underline'
      ? [element.animate(gradients ? [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }] : [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { ...options, pseudoElement: '::after' })]
      : copy && text ? [copy.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }], options), text.animate([{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], options)] : [];
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = at;
    }
    entry = { style, start: timing.start, end: timing.end, ease, animations };
    sweeps.set(element, entry);
  }
  for (const animation of entry.animations) keepInStep(animation, at, running, playback?.rate || 1);
}

// The word effects that move (view.ts: pulse, ripple, swell, trail, wave, bounce, flicker and jitter; the others are classes) as
// Web Animations over the current line, made when the line, its word times, the effects or the page's look or layout
// change (effectsVersion), and kept in step with the playback each frame as the sweeps are. All of a line's are anchored
// at one moment well before it (EFFECTS_LEAD_MS), each word's start a delay from there: before it an animation waits,
// after it it is done. (An animation can not wait at a time before its start: play() takes it back to its start.)
const EFFECTS_LEAD_MS = 60_000;
const MOVING_EFFECTS = ['flicker', 'jitter', 'pulse', 'ripple', 'swell', 'trail', 'wave', 'bounce'];
// Those left while the page keeps still: they only fade
const STILL_EFFECTS = ['pulse', 'trail'];
// A word's animations are made this long before it starts, and dropped once its last is over (trail's afterglow the
// longest), so only the few words about the one being sung have any: a line's worth waiting cost more than they ran
const EFFECTS_AHEAD_MS = 1000;
const EFFECTS_AFTER_MS = 6000;
type MadeAnimation = { animation: Animation; end: number };
let effectsShown: { key: string; anchor: number; words: Map<number, MadeAnimation[]> } | null = null;
// The bounce ball: one element, on the current line, hopping from word to word
const ball = document.createElement('div');
ball.className = 'bounce-ball';
ball.setAttribute('aria-hidden', 'true');
// Per line, its words' middles and tops in its own pixels (measure, with bounce on)
let wordPlaces: Array<Array<{ x: number; y: number }>> = [];

function stopEffects(): void {
  if (!effectsShown) return;
  for (const made of effectsShown.words.values()) for (const { animation } of made) animation.cancel();
  effectsShown = null;
  ball.remove();
}

function runEffects(index: number, timings: WordTiming[], positionMs: number, playback: Playback | null | undefined): void {
  const effects = (display?.wordEffects ?? []).filter(effect => (still ? STILL_EFFECTS : MOVING_EFFECTS).includes(effect));
  const key = effects.length && timings.length
    ? [index, effects.join(), timings[0].start, timings[timings.length - 1].end, timings.length, effectsVersion].join('|')
    : '';
  if (effectsShown?.key !== key) {
    stopEffects();
    if (!key) return;
    effectsShown = { key, anchor: timings[0].start - EFFECTS_LEAD_MS, words: new Map() };
    if (effects.includes('bounce') && wordPlaces[index]?.length === timings.length) lineElements[index].append(ball);
  }
  const shown = effectsShown!;
  // Made as each word nears, dropped once over; the ball rests on the last word started (its hops cover it while they last)
  let changed = false;
  timings.forEach((timing, at) => {
    const near = positionMs > timing.start - EFFECTS_AHEAD_MS && positionMs < timing.end + EFFECTS_AFTER_MS;
    const made = shown.words.get(at);
    if (near && !made) {
      shown.words.set(at, wordEffects(index, at, effects, timings, shown.anchor));
      changed = true;
    } else if (!near && made) {
      for (const { animation } of made) animation.cancel();
      shown.words.delete(at);
      changed = true;
    }
  });
  const places = wordPlaces[index];
  if (changed && ball.parentElement && places) {
    const landed = timings.reduce((last, timing, at) => (timing.start <= positionMs ? at : last), 0);
    ball.style.transform = ballAt(places[landed]);
  }
  const playing = playback?.state === 'playing';
  const rate = playback?.rate || 1;
  const at = positionMs - shown.anchor;
  for (const made of shown.words.values()) {
    for (const { animation, end } of made) {
      // Done with: left where it ended (play would start it again)
      if (at >= end && animation.playState !== 'running') continue;
      keepInStep(animation, at, playing && at < end, rate);
    }
  }
}

// One word's animations, each delayed from the line's anchor to its word's start
function wordEffects(index: number, at: number, effects: string[], timings: WordTiming[], anchor: number): MadeAnimation[] {
  const made: MadeAnimation[] = [];
  const add = (target: Element | null, effect: EffectAnimation | null, start: number, pseudoElement?: string, fill: FillMode = 'none') => {
    if (!target || !effect) return;
    const delay = start - anchor + effect.delay;
    const animation = target.animate(effect.keyframes as Keyframe[], { duration: effect.duration, delay, fill, easing: 'linear', ...(pseudoElement ? { pseudoElement } : {}) });
    animation.pause();
    made.push({ animation, end: delay + effect.duration });
  };
  const timing = timings[at];
  const word = wordElements[index]?.[at];
  if (!word) return made;
  if (effects.includes('pulse')) add(word.querySelector(':scope > .flash'), pulseAnimation(timing), timing.start);
  if (effects.includes('ripple')) add(word, rippleAnimation(timing), timing.start, '::before');
  if (effects.includes('flicker')) add(word, flickerAnimation(timing), timing.start);
  if (effects.includes('jitter')) add(word, jitterAnimation(timing), timing.start);
  if (effects.includes('swell')) add(word, swellAnimation(timing, number('--lyrics-swell-size', 0.2)), timing.start);
  if (effects.includes('trail')) add(word.querySelector(':scope > .afterglow'), trailAnimation(timing), timing.start);
  if (effects.includes('wave')) {
    const letters = Number(word.style.getPropertyValue('--n')) || 1;
    for (const letter of word.querySelectorAll<HTMLElement>('.letter')) add(letter, waveAnimation(timing, Number(letter.dataset.i), letters, gradients), timing.start);
  }
  // The hop from this word to the next, staying where it lands (a later hop, made later, goes over it); once it is
  // dropped the ball rests there by its own transform (runEffects)
  const places = wordPlaces[index];
  if (effects.includes('bounce') && ball.parentElement && places && at + 1 < timings.length) {
    add(ball, hopAnimation(places[at], places[at + 1], timings[at + 1].start - timing.start), timing.start, undefined, 'forwards');
  }
  return made;
}

// The count-in's dots (view.ts countIn): one element, moved onto the line counted in, hidden otherwise
const countInBox = document.createElement('div');
countInBox.className = 'count-in';
countInBox.setAttribute('aria-hidden', 'true');
const countInDots = Array.from({ length: COUNT_IN_DOTS }, () => {
  const dot = document.createElement('span');
  dot.className = 'dot';
  return dot;
});
countInBox.append(...countInDots);
let countInMs = parseCountIn('');

function showCountIn(lyrics: Lyrics, offsetMs: number, positionMs: number): void {
  const shown = countIn(lyrics, offsetMs, positionMs, countInMs);
  const line = shown ? lineElements[shown.line] : undefined;
  if (!shown || !line) {
    countInBox.remove();
    return;
  }
  if (countInBox.parentElement !== line) line.append(countInBox);
  shown.dots.forEach((fill, at) => countInDots[at].style.setProperty('--dot', String(fill)));
}

// wave moves each letter, the word and its copies alike (data-i its place), on the current line only: its words are
// split into letters as it becomes current and joined again as it stops being, as a song's worth of split letters
// cost about 8% CPU on the overlay to draw. style.css keeps wave's words unkerned either way, so nothing moves.
function letterLine(index: number, split: boolean): void {
  for (const word of wordElements[index] ?? []) {
    const text = word.dataset.word ?? '';
    const letters = (): Node[] => split
      ? Array.from(text).map((letter, place) => {
        const span = document.createElement('span');
        span.className = 'letter';
        span.dataset.i = String(place);
        span.textContent = letter;
        return span;
      })
      : [document.createTextNode(text)];
    // The word's own text: everything before its sung copy
    const fill = word.querySelector(':scope > .fill');
    while (word.firstChild && word.firstChild !== fill) word.firstChild.remove();
    word.prepend(...letters());
    for (const copy of word.querySelectorAll(':scope > .fill > .sweep, :scope > .flash, :scope > .afterglow')) copy.replaceChildren(...letters());
  }
}

// Makes this the line sung; whether it was not already
function mark(index: number): boolean {
  if (index === currentIndex) return false;
  if (display?.wordEffects.includes('wave')) {
    letterLine(currentIndex, false);
    letterLine(index, true);
  }
  lineElements.forEach((line, at) => {
    line.classList.toggle('current', at === index);
    line.classList.toggle('past', at < index);
    // How far from the line sung, for the focus effect
    line.style.setProperty('--away', String(linesAway(at, index)));
  });
  wordFills = [];
  currentIndex = index;
  return true;
}

// Each frame asks for the next whatever happens in it: one that throws is logged (the first time only, not every frame)
// and the page goes on, where it would otherwise stand still with nothing to say so, not even to the shell's watchdog
let frameFailed = false;
function render(now: number): void {
  try {
    frame(now);
  } catch (error) {
    if (!frameFailed) console.warn('sleeve: a frame failed, and the page goes on:', error);
    frameFailed = true;
  } finally {
    requestAnimationFrame(render);
  }
}

// sleeve demo's card, drawn again when its server sends the next step; the timer bar runs over the interval, empty while paused
let shownDemo: DemoMessage | null = null;
// As its i key left it; null until then, when the server says
let demoCardHidden: boolean | null = null;
function updateDemo(): void {
  const demo = connection.mirror.demo;
  if (demo === shownDemo) return;
  shownDemo = demo;
  demoCard.hidden = !demo || (demoCardHidden ?? demo.card === false);
  if (!demo) return;
  element<HTMLElement>('demo-count').textContent = demoCount(demo.index, demo.count, demo.paused, demo.song);
  element<HTMLElement>('demo-name').textContent = demo.name;
  element<HTMLElement>('demo-description').textContent = demo.description;
  const list = element<HTMLUListElement>('demo-options');
  list.replaceChildren(...(demo.options.length ? demo.options : ['the defaults: nothing set']).map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    if (!demo.options.length) item.className = 'none';
    return item;
  }));
  demoTimer.style.animation = 'none';
  void demoTimer.offsetWidth;
  demoTimer.style.animation = demo.paused ? 'none' : `sleeve-demo-timer ${demo.intervalMs}ms linear forwards`;
  demoTimer.style.width = demo.paused ? '0' : '';
}

function frame(now: number): void {
  updateDemo();
  const dt = lastFrame ? Math.min(now - lastFrame, 250) : 0;
  lastFrame = now;
  const state: NowState = connection.mirror.current();
  if (now - settingsReadAt >= SETTINGS_READ_MS || connection.mirror.displaysSeen !== displaysSeen) {
    settingsReadAt = now;
    displaysSeen = connection.mirror.displaysSeen;
    readDisplay();
    readMotion();
    countInMs = parseCountIn(setting('--lyrics-count-in'));
    applyLyricsLook();
    windowArt.readFlow(now);
    lyricsArt.readFlow(now);
    // Both asked, so each forgets the look it was drawn with
    if ([windowArt.lookChanged(), lyricsArt.lookChanged()].includes(true)) coverCheck = true;
    placeWholeCover();
    // Also the fixed colors (applyTheme) and --lyrics-word-glow, which a display's style can change
    applyTheme();
  }
  updateArt(state);
  windowArt.updateFlow(now, dt);
  if (now - scrimChecked >= SCRIM_CHECK_MS) {
    scrimChecked = now;
    applyScrim();
  }
  // Told to hide by whatever places this page: the background goes on, and no text to work out until it shows again
  // (nor the lyrics' own cover, hidden with them)
  if (display!.visible) lyricsArt.updateFlow(now, dt);
  if (!display!.visible) return;
  const view = status(state, connection.connected, estimateWords);
  const key = state.playback?.track?.key ?? null;
  if (key !== songKey) {
    songFadeMs = parseCountIn(setting('--song-fade'), SONG_FADE_MS);
    // From one song to another, not the first one shown, nor from or to nothing
    if (songKey && key && songFadeMs > 0 && display!.preset !== 'lyrics') {
      panelDip?.cancel();
      panelDip = statusPanel.animate([{ filter: 'opacity(1)' }, { filter: 'opacity(0)', offset: 0.5 }, { filter: 'opacity(1)' }], { duration: songFadeMs, easing: 'ease-in-out' });
      panelHeldUntil = now + songFadeMs / 2;
    }
    songKey = key;
  }
  const playing = state.playback?.state === 'playing';
  if (playing !== playingShown) {
    playingShown = playing;
    document.documentElement.classList.toggle('playing', playing);
  }
  const held = now < panelHeldUntil;
  const shown = nowText(state, display!.preset, view.title);
  const text = `${shown.title}\n${shown.artist}\n${shown.album}\n${view.source}`;
  if (text !== statusText && !held) {
    statusText = text;
    panelLine(title, shown.title);
    panelLine(artistLine, shown.artist);
    panelLine(albumLine, shown.album);
    panelLine(source, view.source);
  }
  if (nowShowsCover(display!.preset) && !held) updateThumbnail(coverId(state.playback?.track));
  if (nowShowsProgress(display!.preset)) {
    updateProgress(state, now);
    const badge = syncBadge(state, estimateWords);
    if (syncBadgeBox.textContent !== badge) syncBadgeBox.textContent = badge;
  }
  const best = state.result?.best ?? null;
  // The same lyrics again keep the lines built for them, their scroll and their word effects
  if (best !== shownLyrics && view.message === shownMessage && sameLyrics(best, shownLyrics)) {
    if (seenOffset.best === shownLyrics) seenOffset = { ...seenOffset, best };
    shownLyrics = best;
  }
  if (best !== shownLyrics || view.message !== shownMessage) rebuild(best, view.message);
  const offsetMs = state.result?.offsetMs ?? 0;
  const offsetScope = state.result?.offsetScope ?? null;
  if (best && best === seenOffset.best && (offsetMs !== seenOffset.offsetMs || offsetScope !== seenOffset.offsetScope)) showToast(offsetToast(state));
  seenOffset = { best, offsetMs, offsetScope };

  const anchor = viewport.clientHeight * lyricsAnchor;
  // The row: the word sung held at the fixed point across the lyrics' width (rowAnchor), the row's middle at the anchor
  const horizontal = display!.direction === 'horizontal';
  anchorX = viewport.clientWidth * rowAnchor(display!.align);
  let target = 0;
  const lyrics = shownMessage ? null : shownLyrics?.lyrics;
  if (lyrics?.synced && centers.length) {
    const position = connection.mirror.position(now);
    const index = connection.mirror.line(now).index;
    // A line sung in another weight can wrap anew as the one before it gives a row back: the lines move, their box stays as
    // high, and the ResizeObserver says nothing
    if (mark(index) && reweighted) measure();
    if (index >= 0) fillWords(state, index, position);
    else stopEffects();
    showCountIn(lyrics, offsetMs, position);
    target = horizontal ? anchorX - rowPosition(rowSegmentsFor(state.result!), position) : anchor - centers[Math.max(0, index)];
  } else if (lyrics && centers.length) {
    // Unsynced: drift through the text as the track plays
    const share = progress(connection.mirror.position(now), state.playback?.track?.durationMs);
    if (horizontal) target = anchorX - share * (rowLines.at(-1)?.right ?? 0);
    else {
      const height = linesBox.offsetHeight;
      target = viewport.clientHeight * 0.2 - share * Math.max(0, height - viewport.clientHeight * 0.6);
    }
  }
  playbackTarget = target;
  anchorY = anchor;
  target += scrollBackOffset(back, now);
  if (horizontal) {
    // The row runs on with the song: followed exactly, only a jump eased (followMoving)
    scroll = snap || still ? target : followMoving(scroll, rowLastTarget, target, dt, SCROLL_TAU_MS);
    rowLastTarget = target;
    linesBox.style.transform = `translate3d(${scroll.toFixed(2)}px, ${(anchor - rowHeight / 2).toFixed(2)}px, 0)`;
  } else {
    scroll = snap || still ? target : follow(scroll, target, dt, SCROLL_TAU_MS);
    linesBox.style.transform = `translate3d(0, ${scroll.toFixed(2)}px, 0)`;
  }
  snap = false;
}

// Commands

async function nudge(command: { type: 'nudge'; ms: number } | { type: 'offset'; ms: number }): Promise<void> {
  // Success shows as the offset changing (render), as it does for a nudge from anywhere else
  const reply = await connection.send(command);
  if (!reply.ok) showToast(reply.error ?? 'Failed');
}

// Tap to sync: pressed now, on sleeved's clock, so the time to get there does not count
async function tap(): Promise<void> {
  const reply = await connection.send({ type: 'tap', at: Math.round(Date.now() + connection.mirror.skew) });
  if (!reply.ok) {
    showToast(reply.error ?? 'Failed');
    return;
  }
  const { offsetMs, line, word } = reply.data as TapReply;
  showToast(`${offsetMs ? `Offset ${formatOffset(offsetMs)}` : 'Offset removed'}: ${word ? `"${word}"` : `"${line}"`} starts here`);
}

function showEntries(list: CandidateEntry[]): void {
  entries = list.slice(0, 9);
  candidateList.replaceChildren(...entries.map(entry => {
    const item = document.createElement('li');
    item.textContent = entry.label;
    item.classList.toggle('shown', entry.shown);
    item.classList.toggle('rejected', entry.rejected);
    item.addEventListener('click', () => void pick(entry));
    return item;
  }));
  if (!entries.length) {
    const item = document.createElement('li');
    item.className = 'loading';
    item.textContent = 'No candidates';
    candidateList.replaceChildren(item);
  }
}

async function openPicker(): Promise<void> {
  help.hidden = true;
  picker.hidden = false;
  entries = [];
  const waiting = document.createElement('li');
  waiting.className = 'loading';
  waiting.textContent = 'Asking every provider';
  candidateList.replaceChildren(waiting);
  const reply = await connection.send({ type: 'candidates' });
  if (picker.hidden) return;
  if (!reply.ok) {
    waiting.textContent = reply.error ?? 'Failed';
    return;
  }
  showEntries(candidateEntries(reply.data as LyricsResult, connection.mirror.current().result?.best ?? null));
}

async function pick(entry: CandidateEntry): Promise<void> {
  picker.hidden = true;
  showToast(`Picking ${entry.ref}`);
  const reply = await connection.send({ type: 'pick', ref: entry.ref });
  showToast(reply.ok ? `Picked ${entry.ref}` : reply.error ?? 'Failed');
}

async function markTrack(which: TrackMark): Promise<void> {
  picker.hidden = true;
  const reply = await connection.send({ type: 'mark', mark: which });
  showToast(reply.ok ? (which === 'none' ? 'Marked: no correct lyrics' : 'Marked: instrumental') : reply.error ?? 'Failed');
}

async function reportShown(kind: ReportKind): Promise<void> {
  picker.hidden = true;
  const reply = await connection.send({ type: 'report', kind });
  showToast(reply.ok ? describeReport(reply.data as ReportReply) : reply.error ?? 'Failed');
}

// How far the player is from the lyrics' clock, read now
async function readSync(): Promise<void> {
  const reply = await connection.send({ type: 'sync' });
  showToast(reply.ok ? describeSync(reply.data as SyncReply) : reply.error ?? 'Failed');
}

async function simple(type: 'refresh' | 'unpick', done: (data: unknown) => string): Promise<void> {
  if (type === 'refresh') showToast('Looking it up again');
  const reply = await connection.send({ type });
  showToast(reply.ok ? done(reply.data) : reply.error ?? 'Failed');
}

element<HTMLElement>('mark-none').addEventListener('click', () => void markTrack('none'));
element<HTMLElement>('mark-instrumental').addEventListener('click', () => void markTrack('instrumental'));
element<HTMLElement>('report-wrong').addEventListener('click', () => void reportShown('wrong'));
element<HTMLElement>('report-mistimed').addEventListener('click', () => void reportShown('mistimed'));
element<HTMLElement>('report-words').addEventListener('click', () => void reportShown('words'));

document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key;
  if (ignoredRepeat(key, event.repeat)) return;
  const demo = connection.mirror.demo;
  const demoAction = demo && picker.hidden ? demoKey(key, demo) : null;
  if (demoAction) {
    event.preventDefault();
    if ('card' in demoAction) {
      demoCardHidden = !demoCard.hidden;
      demoCard.hidden = demoCardHidden;
    } else {
      void connection.send({ type: 'demo', ...demoAction }).then(reply => {
        if (!reply.ok) showToast(reply.error ?? 'Failed');
      });
    }
    return;
  }
  if (!picker.hidden) {
    if (key === 'Escape' || key === 'p') picker.hidden = true;
    else if (/^[1-9]$/.test(key) && entries[Number(key) - 1]) void pick(entries[Number(key) - 1]);
    else if (key === 'n') void markTrack('none');
    else if (key === 'i') void markTrack('instrumental');
    else if (key === 'x') void reportShown('wrong');
    else if (key === 't') void reportShown('mistimed');
    else if (key === 'w') void reportShown('words');
    else if (key === 'u') {
      picker.hidden = true;
      void simple('unpick', data => (data as { removed: boolean }).removed ? 'Back to the ranking' : 'No pick for this track');
    } else return;
    event.preventDefault();
    return;
  }
  if (key === '+' || key === '=') void nudge({ type: 'nudge', ms: NUDGE_MS });
  else if (key === '-' || key === '_') void nudge({ type: 'nudge', ms: -NUDGE_MS });
  else if (key === '0') void nudge({ type: 'offset', ms: 0 });
  else if (key === ' ') void tap();
  else if (key === 'p') void openPicker();
  else if (key === 'x') void reportShown('wrong');
  else if (key === 't') void reportShown('mistimed');
  else if (key === 'w') void reportShown('words');
  else if (key === 'r') void simple('refresh', () => 'Looked up again');
  else if (key === 's') void readSync();
  else if (key === '?') help.hidden = !help.hidden;
  else if (key === 'Escape') help.hidden = true;
  else return;
  event.preventDefault();
});

// A click on the seek bar plays from there
seekBar.addEventListener('click', event => {
  const duration = connection.mirror.current().playback?.track?.durationMs;
  if (overlay || !duration) return;
  const bar = seekBar.getBoundingClientRect();
  const ms = Math.round(Math.min(1, Math.max(0, (event.clientX - bar.left) / bar.width)) * duration);
  void connection.send({ type: 'seek', ms }).then(reply => {
    if (!reply.ok) showToast(reply.error ?? 'Failed');
  });
});

// A click on a line plays from it (from the word clicked, with word times), and the view returns to playback.
// Dragging over text to select it does not count.
linesBox.addEventListener('click', event => {
  if (overlay || !picker.hidden || !getSelection()?.isCollapsed) return;
  const line = (event.target as Element).closest('.line');
  const index = lineElements.indexOf(line as HTMLDivElement);
  const word = (wordElements[index] ?? []).indexOf((event.target as Element).closest('.word') as HTMLSpanElement);
  const ms = clickStart(shownMessage ? undefined : shownLyrics?.lyrics.lines[index], word, connection.mirror.current().result?.offsetMs ?? 0);
  if (ms === null) return;
  back = NO_SCROLL_BACK;
  void connection.send({ type: 'seek', ms }).then(reply => {
    if (!reply.ok) showToast(reply.error ?? 'Failed');
  });
});

// The wheel scrolls back (or on) through the lyrics, as far as the first and last line
viewport.addEventListener('wheel', event => {
  // Ctrl+wheel and a pinch zoom the page
  if (overlay || event.ctrlKey || !centers.length || !picker.hidden) return;
  event.preventDefault();
  const synced = !shownMessage && shownLyrics?.lyrics.synced;
  // Synced: a line at the anchor at either end; unsynced: the text's top and bottom within the view. The row: its start
  // or its end at the fixed point
  const horizontal = display?.direction === 'horizontal';
  const min = horizontal ? anchorX - (rowLines.at(-1)?.right ?? 0) - playbackTarget
    : synced ? anchorY - centers.at(-1)! - playbackTarget : -linesBox.offsetHeight - playbackTarget + viewport.clientHeight * 0.6;
  const max = horizontal ? anchorX - (rowLines[0]?.left ?? 0) - playbackTarget
    : synced ? anchorY - centers[0] - playbackTarget : viewport.clientHeight * 0.2 - playbackTarget;
  back = wheel(back, wheelDelta(event, horizontal), event.deltaMode, performance.now(), Math.min(min, 0), Math.max(max, 0));
}, { passive: false });

const resized = new ResizeObserver(() => {
  reservePanel();
  measure();
});
for (const box of [linesBox, viewport, statusPanel]) resized.observe(box);
// A font that loads late (the user's stylesheet's) widens or narrows the words without resizing their boxes
document.fonts.addEventListener('loadingdone', () => measure());
connection.onConnected(connected => {
  if (!connected) picker.hidden = true;
});
connection.start();
void checkUserCss();
window.setInterval(() => void checkUserCss(), USER_CSS_POLL_MS);
requestAnimationFrame(render);
