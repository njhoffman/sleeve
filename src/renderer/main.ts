import type { LyricLine, LyricsResult, ReportKind, ScoredCandidate, TrackMark } from '../core/types.ts';
import { nextLineTime, wordFill, wordTexts, wordTimings } from '../now/lines.ts';
import type { NowState } from '../now/state.ts';
import { Connection } from './connection.ts';
import { pageTheme, parseHex, textTheme, themeVariables, validColors, type OverlayColors } from './contrast.ts';
import { CoverFlow, type FlowMode } from './flow.ts';
import { describeReport, parseBackground, type PageBackground, type ReportReply } from '../protocol/messages.ts';
import { candidateEntries, coverColors, darkVibrant, displaySettings, fullTint, tintPixels, flowSettings, flowStep, follow, formatOffset, formatTime, lineStart, lyricsInsets, NO_SCROLL_BACK, coverDetail, DETAIL_SAMPLE_SIZE, scrimAlpha, lyricsShown, nowShowsCover, nowShowsProgress, nowText, panelPosition, resolveArea, progress, scrollBackOffset, status, styleRule, timingFunction, wheel, wholeCoverPosition, wholeCoverRect, type CandidateEntry, type DisplaySettings, type FlowSettings, type FlowView, type ScrollBack } from './view.ts';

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
const nowArea = element<HTMLDivElement>('now-area');
const seekBar = element<HTMLDivElement>('seek');
const seekFill = element<HTMLDivElement>('seek-fill');
const elapsedTime = element<HTMLSpanElement>('elapsed');
const totalTime = element<HTMLSpanElement>('total');
const picker = element<HTMLElement>('picker');
const candidateList = element<HTMLOListElement>('candidates');
const help = element<HTMLElement>('help');
const toast = element<HTMLDivElement>('toast');
const art = element<HTMLDivElement>('art');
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

// The cover behind the lyrics

// --art-size: the side the cover is drawn at, for the still layer and the shader's texture; its colors are always
// read from a 64 px copy, so the text's colors stay as cheap as they were
const COLOR_SAMPLE_SIZE = 64;
const artSize = () => Math.round(Math.min(1024, Math.max(16, number('--art-size', 64))));
let artKey: string | null | undefined = undefined;

const setting = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const number = (name: string, fallback: number) => {
  const value = Number.parseFloat(setting(name));
  return Number.isFinite(value) ? value : fallback;
};
// What fills the window (?background=, sleeve ctl display --background, --background in the stylesheet); null: the mode's
// default, nothing on the overlay and the cover in a window
let background: PageBackground | null = null;
let coverColorsShown: OverlayColors | null = null;
// How busy the cover shown is (coverDetail), for the scrim behind the lyrics
let coverDetailShown = 0;
const artWanted = () => (background ? background.kind === 'cover' : !overlay && setting('--art-background') !== 'off');

// The text's colors for what it stands on, and the colors a page fixes for it (--lyrics-color, --lyrics-color-coming).
// A fixed color needs a theme even where nothing is known of what is behind (a window's plain --bg, the overlay
// before backdrop's colors): it is worked out against --bg then.
const fixedColor = (name: string) => {
  const value = setting(name);
  return /^#[0-9a-f]{6}$/i.test(value) ? value : null;
};
function applyTheme(): void {
  const fixed = { text: fixedColor('--lyrics-color'), coming: fixedColor('--lyrics-color-coming') };
  const anyFixed = !!(fixed.text || fixed.coming);
  const colors = pageTheme(background, coverColorsShown, colorsBehind) ?? (anyFixed ? { background: parseHex(setting('--bg')) ? setting('--bg') : '#0f1218', main: [] } : null);
  document.documentElement.classList.toggle('themed', anyFixed);
  setTheme(colors ? themeVariables(textTheme(colors, coverColorsShown ? coverDetailShown : 0, fixed)) : null);
  applyScrim();
}

// The scrim behind the lyrics: only over a cover, as strong as --lyrics-scrim says (auto: as the cover is busy)
// --lyrics-scrim-blur is put on only when set, since even blur(0) costs a layer of its own
let scrimShown = '';
function applyScrim(): void {
  const alpha = coverColorsShown ? scrimAlpha(setting('--lyrics-scrim'), coverDetailShown) : 0;
  const blurred = !!coverColorsShown && number('--lyrics-scrim-blur', 0) > 0;
  const shown = `${alpha} ${blurred}`;
  if (shown === scrimShown) return;
  scrimShown = shown;
  const root = document.documentElement;
  root.style.setProperty('--lyrics-scrim-alpha', String(alpha));
  root.classList.toggle('scrim', alpha > 0 || blurred);
  root.classList.toggle('scrim-blur', blurred);
}

function applyBackground(text: string | null): void {
  background = text ? parseBackground(text) : null;
  const root = document.documentElement;
  const kind = background?.kind;
  root.classList.toggle('solid', kind === 'color');
  // On the overlay the page is see-through unless the background says otherwise
  root.classList.toggle('cover-page', background?.kind === 'cover' && background.alpha === null);
  root.classList.toggle('see-through', background?.kind === 'cover' && background.alpha !== null);
  if (background?.kind === 'color') root.style.setProperty('--page-background', pageColor(background.color, background.alpha));
  if (background?.kind === 'cover' && background.alpha !== null) {
    // The layer fades whole, cover and dim together, so the colors under the text can be worked out from the cover as shown
    root.style.setProperty('--art-layer-opacity', String(background.alpha));
    root.style.setProperty('--art-opacity', '1');
  } else {
    root.style.removeProperty('--art-layer-opacity');
    root.style.removeProperty('--art-opacity');
  }
  artKey = undefined;
  applyTheme();
}

const pageColor = (color: string, alpha: number) => {
  const [red, green, blue] = parseHex(color)!;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
};

// Written only on a change, since the theme is worked out again with the other settings about once a second
let themeShown = '';
function setTheme(variables: Record<string, string> | null): void {
  const shown = JSON.stringify(variables);
  if (shown === themeShown) return;
  themeShown = shown;
  const names = ['--overlay-text', '--overlay-coming', '--overlay-shadow', '--overlay-shadow-alpha', '--overlay-upcoming-alpha', '--overlay-past-alpha'];
  for (const name of names) {
    if (variables?.[name]) document.documentElement.style.setProperty(name, variables[name]);
    else document.documentElement.style.removeProperty(name);
  }
}

const artFadeMs = () => number('--art-fade', 900) * (setting('--art-fade').endsWith('ms') ? 1 : 1000);

// Fades the layers out and away; the newest stays when keep is given
function fadeArt(keep: HTMLElement | null = null, layers: Iterable<HTMLElement> = art.querySelectorAll<HTMLCanvasElement>('canvas:not(.flow)')): void {
  const fadeMs = artFadeMs();
  for (const layer of layers) {
    if (layer === keep) continue;
    layer.classList.remove('shown');
    window.setTimeout(() => layer.remove(), fadeMs + 100);
  }
}

function clearArt(): void {
  fadeArt();
  fadeArt(null, artWhole.querySelectorAll('img'));
  art.style.removeProperty('--cover-art-url');
  artDrawn = '';
  latestCover = null;
  flow?.forgetCover();
  document.documentElement.classList.remove('art');
  coverColorsShown = null;
  coverDetailShown = 0;
  coverTint = null;
  coverSample = null;
  tintShown = undefined;
  applyTint();
  applyTheme();
}

// What the cover was drawn with (--art-size, --art-blur), read with the other settings: an edit to either, in the
// stylesheet or by a display's style, draws it again rather than waiting for the next track
let artDrawn = '';
const artLook = () => `${artSize()} ${number('--art-blur', 6)}`;

function redrawArtOnChange(): void {
  if (artDrawn && artLook() !== artDrawn) {
    artDrawn = '';
    artKey = undefined;
  }
}

// The cover drawn at --art-size and blurred (cropped to a square), faded in over the last, and the text colored for it
function showArt(image: HTMLImageElement): void {
  const size = artSize();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return;
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  const blur = number('--art-blur', 6);
  artDrawn = artLook();
  // Drawn a little past the edges, so the blur does not fade them to transparent
  const margin = blur * 2;
  context.filter = blur > 0 ? `blur(${blur}px)` : 'none';
  context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, -margin, -margin, size + 2 * margin, size + 2 * margin);
  // sleeve-art-swirl-css draws the whole image itself, as Sunamu does
  art.style.setProperty('--cover-art-url', `url("${image.src.replaceAll('"', '%22')}")`);
  // --art-fit: contain shows the image itself, whole and sharp, faded in over the last
  const whole = new Image();
  whole.alt = '';
  whole.src = image.src;
  artWhole.append(whole);
  requestAnimationFrame(() => whole.classList.add('shown'));
  fadeArt(whole, artWhole.querySelectorAll('img'));
  art.append(canvas);
  requestAnimationFrame(() => canvas.classList.add('shown'));
  fadeArt(canvas);
  document.documentElement.classList.add('art');
  latestCover = canvas;
  if (flowOn) flow?.setCover(canvas, performance.now(), artFadeMs());
  const base = parseHex(setting('--bg')) ?? [15, 18, 24];
  const sample = document.createElement('canvas');
  sample.width = sample.height = COLOR_SAMPLE_SIZE;
  const sampleContext = sample.getContext('2d', { willReadFrequently: true });
  sampleContext?.drawImage(canvas, 0, 0, COLOR_SAMPLE_SIZE, COLOR_SAMPLE_SIZE);
  const detail = document.createElement('canvas');
  detail.width = detail.height = DETAIL_SAMPLE_SIZE;
  const detailContext = detail.getContext('2d', { willReadFrequently: true });
  detailContext?.drawImage(canvas, 0, 0, DETAIL_SAMPLE_SIZE, DETAIL_SAMPLE_SIZE);
  coverDetailShown = coverDetail(detailContext?.getImageData(0, 0, DETAIL_SAMPLE_SIZE, DETAIL_SAMPLE_SIZE).data ?? [], DETAIL_SAMPLE_SIZE);
  const samplePixels = sampleContext?.getImageData(0, 0, COLOR_SAMPLE_SIZE, COLOR_SAMPLE_SIZE).data ?? [];
  coverSample = { pixels: samplePixels, base };
  coverTint = darkVibrant(samplePixels);
  tintShown = undefined;
  applyTint();
  applyTheme();
}

function updateArt(state: NowState): void {
  const key = state.playback?.track?.key ?? null;
  if (key === artKey) return;
  artKey = key;
  if (!key || !artWanted()) return clearArt();
  const image = new Image();
  image.onload = () => { if (artKey === key) showArt(image); };
  image.onerror = () => { if (artKey === key) clearArt(); };
  image.src = `/art/current?key=${encodeURIComponent(key)}`;
}

// --art-animation: sleeve-art-flow or sleeve-art-swirl (the shader), and their settings read about once a second, so
// an edit to the stylesheet shows without a reload. The WebGL context is only made once it is wanted.
// sleeve-art-swirl-css is the same swirl as Sunamu draws it, CSS filters and blend modes, kept to compare the two.

const SETTINGS_READ_MS = 1000;
let flow: CoverFlow | null = null;
let flowOn = false;
let flowMode: FlowMode = 'flow';
let swirlEase: (progress: number) => number = progress => progress;
let latestCover: HTMLCanvasElement | null = null;
let flowTarget: FlowSettings | null = null;
let flowView: FlowView | null = null;
let settingsReadAt = -Infinity;

const SHADER_LOOKS: Record<string, FlowMode> = { 'sleeve-art-flow': 'flow', 'sleeve-art-swirl': 'swirl' };
let swirlBox: HTMLDivElement | null = null;
// The cover's dark vibrant color (darkVibrant), worked out when it is drawn
let coverTint: string | null = null;
// The cover's color sample and the page's base color, kept so the colors behind the text can follow the tint
let coverSample: { pixels: ArrayLike<number>; base: [number, number, number] } | null = null;
// The tint the text colors were last worked out for (undefined: not yet), so they are worked out again only on a change
let tintShown: string | null | undefined = undefined;

// --swirl-tint as the color both swirls multiply their copies with: cover for the hue of the cover's dark vibrant at full
// strength (fullTint, since 0.52.0), a #rrggbb color as given; none (or anything else) for no tint. The CSS swirl reads
// it from --swirl-tint-color, the shader's from the flow (since 0.51.0)
function applyTint(): void {
  const value = setting('--swirl-tint');
  const color = value === 'cover' ? (coverTint ? fullTint(coverTint) : null) : /^#[0-9a-f]{6}$/i.test(value) ? value : null;
  if (color) art.style.setProperty('--swirl-tint-color', color);
  else art.style.removeProperty('--swirl-tint-color');
  flow?.setTint(color ? parseHex(color) : null);
  // The text's colors from the cover as it shows, tinted: a strong tint can turn a light cover dark or a dark one bright
  const tinting = color && /^sleeve-art-swirl/.test(setting('--art-animation').split(',')[0].trim()) ? color : null;
  if (!coverSample || tinting === tintShown) return;
  tintShown = tinting;
  const pixels = tinting ? tintPixels(coverSample.pixels, tinting) : coverSample.pixels;
  coverColorsShown = coverColors(pixels, { opacity: number('--art-opacity', 0.6), dim: number('--art-dim', 0.45), base: coverSample.base });
  applyTheme();
}

function readFlow(now: number): void {
  const look = setting('--art-animation').split(',')[0].trim();
  const mode = artWanted() ? SHADER_LOOKS[look] : undefined;
  if (mode) flow ??= new CoverFlow(art);
  const on = !!mode && !!flow?.available;
  if (on && !flowOn && latestCover) flow!.setCover(latestCover, now, 0);
  flowOn = on;
  flowMode = mode ?? 'flow';
  swirlEase = timingFunction(setting('--swirl-timing') || 'ease-in-out');
  document.documentElement.classList.toggle('flow', on);
  flowTarget = on ? flowSettings(setting) : null;
  if (flowTarget) flowView ??= { ...flowTarget, phase: 0, turn: 0 };
  const swirlCss = artWanted() && look === 'sleeve-art-swirl-css';
  if (swirlCss && !swirlBox) {
    swirlBox = document.createElement('div');
    swirlBox.className = 'swirl';
    swirlBox.append(document.createElement('div'), document.createElement('div'));
    art.prepend(swirlBox);
  }
  document.documentElement.classList.toggle('swirl-css', swirlCss);
  applyTint();
}

function updateFlow(now: number, dt: number): void {
  if (!flowOn || !flowTarget || !flowView || !document.documentElement.classList.contains('art')) return;
  flowView = flowStep(flowView, flowTarget, dt);
  flow!.draw(now, flowView, flowMode, swirlEase);
}

// The now-playing panel and the lyrics' alignment, read as often as the flow's settings

const pageParams = new URLSearchParams(location.search);
const instance = pageParams.get('instance');
let display: DisplaySettings | null = null;
let backgroundShown: string | null | undefined = undefined;
let displaysSeen = 0;
let thumbnailKey: string | null | undefined = undefined;
let shownTimes = '';

// The display's stylesheet variables, in a rule of their own after the stylesheets
const styleElement = document.createElement('style');
document.head.append(styleElement);
// Read when the cover is drawn, so a change to them draws it again
function applyStyle(rule: string): void {
  if (styleElement.textContent !== rule) styleElement.textContent = rule;
}

function readDisplay(): void {
  const next = displaySettings(setting, pageParams, overlay, connection.mirror.displayFor(instance));
  const rule = styleRule(next.style);
  if (display && next.preset === display.preset && next.position === display.position && next.align === display.align && next.lyricsArea === display.lyricsArea && next.nowArea === display.nowArea && next.background === display.background && next.visible === display.visible && rule === styleElement.textContent) return;
  applyStyle(rule);
  if (display && !display.visible && next.visible) snap = true;
  display = next;
  document.documentElement.classList.toggle('page-hidden', !next.visible);
  if (next.background !== backgroundShown) {
    backgroundShown = next.background;
    applyBackground(next.background);
  }
  const { dataset } = document.documentElement;
  dataset.now = next.preset;
  dataset.nowPosition = panelPosition(next.preset, next.position);
  dataset.lyricsAlign = next.align;
  statusText = '';
  thumbnailKey = undefined;
  placeAreas();
}

function placeAreas(): void {
  if (!display) return;
  const size = { width: innerWidth, height: innerHeight };
  document.documentElement.classList.toggle('no-lyrics', !lyricsShown(display));
  for (const [box, area] of [[lyricsArea, display.lyricsArea], [nowArea, display.nowArea]] as const) {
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

function updateThumbnail(key: string | null): void {
  if (key === thumbnailKey) return;
  thumbnailKey = key;
  nowArt.hidden = true;
  nowArt.removeAttribute('src');
  if (key) nowArt.src = `/art/current?key=${encodeURIComponent(key)}`;
}
nowArt.addEventListener('load', () => { nowArt.hidden = false; });
nowArt.addEventListener('error', () => { nowArt.hidden = true; });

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
      artKey = undefined;
      reservePanel();
    }
    userCssText = text;
  } catch {
    // sleeved is away: the next try will do
  }
}

const connection = new Connection(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);

let lineElements: HTMLDivElement[] = [];
// Per line, its word elements when it is filled word by word (empty otherwise), and the fill last set on each
let wordElements: HTMLSpanElement[][] = [];
let wordFills: number[] = [];
let centers: number[] = [];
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
let statusText = '';
let entries: CandidateEntry[] = [];
// The offset last seen for the lyrics shown, to say when it changes (from any client: this page, sleeve ctl)
let seenOffset: { best: ScoredCandidate | null; offsetMs: number } = { best: null, offsetMs: 0 };

function showToast(text: string): void {
  toast.textContent = text;
  toast.classList.add('visible');
  clearTimeout((showToast as unknown as { timer?: number }).timer);
  (showToast as unknown as { timer?: number }).timer = window.setTimeout(() => toast.classList.remove('visible'), 1600);
}

function measure(): void {
  centers = lineElements.map(line => line.offsetTop + line.offsetHeight / 2);
}

// The lines for what is shown now; nothing when a message stands in for them
function rebuild(best: ScoredCandidate | null, text: string | null): void {
  shownLyrics = best;
  shownMessage = text;
  currentIndex = -2;
  snap = true;
  back = NO_SCROLL_BACK;
  const lyrics = text ? null : best?.lyrics;
  viewport.classList.toggle('unsynced', !!lyrics && !lyrics.synced);
  const lines = lyrics?.lines ?? [];
  wordElements = lines.map(line => lyrics?.synced && (line.words?.length || estimateWords) ? wordTexts(line).map(() => document.createElement('span')) : []);
  wordFills = [];
  lineElements = lines.map((line, at) => {
    const div = document.createElement('div');
    div.className = line.text.trim() ? 'line' : 'line blank';
    if (wordElements[at].length) {
      div.classList.add('worded');
      div.append(...wordNodes(line, wordElements[at]));
    } else {
      div.textContent = line.text;
    }
    if (line.translation) {
      const translation = document.createElement('span');
      translation.className = 'translation';
      translation.textContent = line.translation;
      div.append(translation);
    }
    return div;
  });
  linesBox.replaceChildren(...lineElements);
  message.textContent = text ?? '';
  measure();
}

// A word drawn twice: the line's color underneath, and a full-color copy over it clipped to how much is sung
// (--fill), so the fill sweeps through the word while its shadow stays whole underneath
function wordNodes(line: LyricLine, elements: HTMLSpanElement[]): Node[] {
  return wordTexts(line).flatMap((text, at) => {
    const word = text.trimEnd();
    const element = elements[at];
    element.className = 'word';
    const fill = document.createElement('span');
    fill.className = 'fill';
    fill.setAttribute('aria-hidden', 'true');
    fill.textContent = word;
    element.append(word, fill);
    return text.length > word.length ? [element, document.createTextNode(' ')] : [element];
  });
}

// Each word of the current line filled as far as it is sung at positionMs
function fillWords(state: NowState, index: number, positionMs: number): void {
  const line = state.result?.best?.lyrics.lines[index];
  const elements = wordElements[index];
  if (!line || !elements?.length) return;
  const timings = wordTimings(line, state.result!.offsetMs, nextLineTime(state.result, positionMs));
  timings.forEach((timing, at) => {
    const fill = Math.round(wordFill(timing, positionMs) * 1000) / 1000;
    if (wordFills[at] === fill || !elements[at]) return;
    wordFills[at] = fill;
    elements[at].style.setProperty('--fill', String(fill));
  });
}

function mark(index: number): void {
  if (index === currentIndex) return;
  lineElements.forEach((line, at) => {
    line.classList.toggle('current', at === index);
    line.classList.toggle('past', at < index);
  });
  wordFills = [];
  currentIndex = index;
}

function render(now: number): void {
  const dt = lastFrame ? Math.min(now - lastFrame, 250) : 0;
  lastFrame = now;
  const state: NowState = connection.mirror.current();
  if (now - settingsReadAt >= SETTINGS_READ_MS || connection.mirror.displaysSeen !== displaysSeen) {
    settingsReadAt = now;
    displaysSeen = connection.mirror.displaysSeen;
    readDisplay();
    readFlow(now);
    redrawArtOnChange();
    placeWholeCover();
    // Also --lyrics-color and --lyrics-color-coming, which a display's style can change
    applyTheme();
  }
  updateArt(state);
  updateFlow(now, dt);
  // Told to hide by whatever places this page: the background goes on, and no text to work out until it shows again
  if (!display!.visible) {
    requestAnimationFrame(render);
    return;
  }
  const view = status(state, connection.connected);
  const shown = nowText(state, display!.preset, view.title);
  const text = `${shown.title}\n${shown.artist}\n${shown.album}\n${view.source}`;
  if (text !== statusText) {
    statusText = text;
    title.textContent = shown.title;
    artistLine.textContent = shown.artist;
    albumLine.textContent = shown.album;
    source.textContent = view.source;
  }
  if (nowShowsCover(display!.preset)) updateThumbnail(state.playback?.track?.key ?? null);
  if (nowShowsProgress(display!.preset)) updateProgress(state, now);
  const best = state.result?.best ?? null;
  if (best !== shownLyrics || view.message !== shownMessage) rebuild(best, view.message);
  const offsetMs = state.result?.offsetMs ?? 0;
  if (best && best === seenOffset.best && offsetMs !== seenOffset.offsetMs) showToast(offsetMs ? `Offset ${formatOffset(offsetMs)}` : 'Offset removed');
  seenOffset = { best, offsetMs };

  const anchor = viewport.clientHeight * (overlay ? 0.5 : 0.42);
  let target = 0;
  const lyrics = shownMessage ? null : shownLyrics?.lyrics;
  if (lyrics?.synced && centers.length) {
    const position = connection.mirror.position(now);
    const index = connection.mirror.line(now).index;
    mark(index);
    if (index >= 0) fillWords(state, index, position);
    target = anchor - centers[Math.max(0, index)];
  } else if (lyrics && centers.length) {
    // Unsynced: drift through the text as the track plays
    const height = linesBox.offsetHeight;
    const share = progress(connection.mirror.position(now), state.playback?.track?.durationMs);
    target = viewport.clientHeight * 0.2 - share * Math.max(0, height - viewport.clientHeight * 0.6);
  }
  playbackTarget = target;
  anchorY = anchor;
  target += scrollBackOffset(back, now);
  scroll = snap ? target : follow(scroll, target, dt, SCROLL_TAU_MS);
  snap = false;
  linesBox.style.transform = `translate3d(0, ${scroll.toFixed(2)}px, 0)`;
  requestAnimationFrame(render);
}

// Commands

async function nudge(command: { type: 'nudge'; ms: number } | { type: 'offset'; ms: number }): Promise<void> {
  // Success shows as the offset changing (render), as it does for a nudge from anywhere else
  const reply = await connection.send(command);
  if (!reply.ok) showToast(reply.error ?? 'Failed');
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

async function simple(type: 'refresh' | 'unpick', done: (data: unknown) => string): Promise<void> {
  if (type === 'refresh') showToast('Looking it up again');
  const reply = await connection.send({ type });
  showToast(reply.ok ? done(reply.data) : reply.error ?? 'Failed');
}

element<HTMLElement>('mark-none').addEventListener('click', () => void markTrack('none'));
element<HTMLElement>('mark-instrumental').addEventListener('click', () => void markTrack('instrumental'));
element<HTMLElement>('report-wrong').addEventListener('click', () => void reportShown('wrong'));
element<HTMLElement>('report-mistimed').addEventListener('click', () => void reportShown('mistimed'));

document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key;
  if (!picker.hidden) {
    if (key === 'Escape' || key === 'p') picker.hidden = true;
    else if (/^[1-9]$/.test(key) && entries[Number(key) - 1]) void pick(entries[Number(key) - 1]);
    else if (key === 'n') void markTrack('none');
    else if (key === 'i') void markTrack('instrumental');
    else if (key === 'x') void reportShown('wrong');
    else if (key === 't') void reportShown('mistimed');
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
  else if (key === 'p') void openPicker();
  else if (key === 'x') void reportShown('wrong');
  else if (key === 't') void reportShown('mistimed');
  else if (key === 'r') void simple('refresh', () => 'Looked up again');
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

// A click on a line plays from it, and the view returns to playback. Dragging over text to select it does not count.
linesBox.addEventListener('click', event => {
  if (overlay || !picker.hidden || !getSelection()?.isCollapsed) return;
  const line = (event.target as Element).closest('.line');
  const ms = lineStart(shownMessage ? undefined : shownLyrics?.lyrics.lines[lineElements.indexOf(line as HTMLDivElement)], connection.mirror.current().result?.offsetMs ?? 0);
  if (ms === null) return;
  back = NO_SCROLL_BACK;
  void connection.send({ type: 'seek', ms }).then(reply => {
    if (!reply.ok) showToast(reply.error ?? 'Failed');
  });
});

// The wheel scrolls back (or on) through the lyrics, as far as the first and last line
viewport.addEventListener('wheel', event => {
  if (overlay || !centers.length || !picker.hidden) return;
  event.preventDefault();
  const synced = !shownMessage && shownLyrics?.lyrics.synced;
  // Synced: a line at the anchor at either end; unsynced: the text's top and bottom within the view
  const min = synced ? anchorY - centers.at(-1)! - playbackTarget : -linesBox.offsetHeight - playbackTarget + viewport.clientHeight * 0.6;
  const max = synced ? anchorY - centers[0] - playbackTarget : viewport.clientHeight * 0.2 - playbackTarget;
  back = wheel(back, event.deltaY, event.deltaMode, performance.now(), Math.min(min, 0), Math.max(max, 0));
}, { passive: false });

const resized = new ResizeObserver(() => {
  reservePanel();
  measure();
});
for (const box of [linesBox, viewport, statusPanel]) resized.observe(box);
connection.onConnected(connected => {
  if (!connected) picker.hidden = true;
});
connection.start();
void checkUserCss();
window.setInterval(() => void checkUserCss(), USER_CSS_POLL_MS);
requestAnimationFrame(render);
