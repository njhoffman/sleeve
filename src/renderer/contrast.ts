import type { PageBackground } from '../protocol/messages.ts';

// Text colors for the overlay from the wallpaper behind it. backdrop samples what its wallpaper shows under each
// overlay (after its dim) and gives the average and the main colors with their shares; the Electron shell passes
// them on. Light or dark text is chosen by WCAG contrast against every color that covers a real part of the area,
// so a bright patch counts even when the average is dark; the shadow, in the opposite color, grows as contrast
// falls, since it is what keeps the text readable over a busy picture. A sharp cover counts as weak contrast however its
// colors average out: detail (coverDetail in view.ts, 0 to 1) raises the shadow and the other lines' opacity as weakness does.

export interface OverlayColors {
  // #rrggbb
  background: string;
  main: Array<{ color: string; share: number }>;
}

export interface TextTheme {
  // "r, g, b", for rgba() in CSS: the current line and the words sung (past lines too, fainter), then the lines and words to come
  text: string;
  coming: string;
  // The part of the current line's words already sung (the fill, the word lit, the bar under it)
  sung: string;
  // The current line (since 0.77.0; text unless fixed), and the word being sung (sung unless fixed)
  current: string;
  word: string;
  shadow: string;
  shadowAlpha: number;
  // Opacity of lines still to come and of lines already sung
  upcomingAlpha: number;
  pastAlpha: number;
  // The worst contrast of the text against what is behind it (1 to 21)
  contrast: number;
  // When a fixed color is a gradient: every role as a CSS linear-gradient (a plain one as a gradient of one color), the
  // alphas above in its stops; text, coming and sung are then each one's mean color, for what takes one color (glow,
  // status). past: text's at pastAlpha.
  gradients?: { text: string; coming: string; sung: string; past: string; current: string; word: string };
}

type Rgb = [number, number, number];

// A lyric color a page fixes: one color, or a gradient across each line (stops left to right, or along angle)
export interface LyricColor {
  stops: Rgb[];
  // Degrees, CSS's: 90 runs left to right; null for one color
  angle: number | null;
}

export const MAX_STOPS = 4;

// '#rrggbb', or a gradient: an optional angle (135deg) and 2 to MAX_STOPS #rrggbb stops, spaces between; null for
// anything else ('auto' included)
export function parseLyricColor(text: string): LyricColor | null {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    const one = parts[0].startsWith('#') ? parseHex(parts[0]) : null;
    return one ? { stops: [one], angle: null } : null;
  }
  let angle = 90;
  const turn = /^(-?\d+(?:\.\d+)?)deg$/i.exec(parts[0] ?? '');
  if (turn) {
    angle = Number(turn[1]);
    parts.shift();
  }
  if (parts.length < 2 || parts.length > MAX_STOPS || !parts.every(part => part.startsWith('#'))) return null;
  const stops = parts.map(parseHex);
  return stops.every((stop): stop is Rgb => stop !== null) ? { stops, angle } : null;
}

const mean = (stops: Rgb[]): Rgb => [0, 1, 2].map(at => Math.round(stops.reduce((sum, stop) => sum + stop[at], 0) / stops.length)) as Rgb;

// A color as a CSS gradient, every stop at alpha
function cssGradient(color: LyricColor, alpha: number): string {
  const stops = color.stops.length === 1 ? [color.stops[0], color.stops[0]] : color.stops;
  return `linear-gradient(${color.angle ?? 90}deg, ${stops.map(stop => alpha >= 1 ? `rgb(${triplet(stop)})` : `rgba(${triplet(stop)}, ${alpha})`).join(', ')})`;
}

export const LIGHT = '#f4f6fb';
export const DARK = '#12151c';
// Colors under this share of the area are specks; they do not decide the text color
export const SIGNIFICANT_SHARE = 0.1;
// WCAG's minimum for body text
export const GOOD_CONTRAST = 4.5;

export function parseHex(text: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(text.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

// WCAG 2 relative luminance, 0 (black) to 1 (white)
export function luminance([r, g, b]: [number, number, number]): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// Colors from untrusted JSON, or null when they are not backdrop's shape
export function validColors(value: unknown): OverlayColors | null {
  if (!value || typeof value !== 'object') return null;
  const { background, main } = value as Record<string, unknown>;
  if (typeof background !== 'string' || !parseHex(background) || !Array.isArray(main)) return null;
  const entries = main.filter((entry): entry is { color: string; share: number } =>
    !!entry && typeof entry.color === 'string' && !!parseHex(entry.color) && typeof entry.share === 'number' && entry.share >= 0);
  return { background, main: entries };
}

// top at this alpha over under, as #rrggbb
function over(top: string, alpha: number, under: string): string {
  const a = parseHex(top), b = parseHex(under);
  if (!a || !b) return top;
  return `#${a.map((value, at) => Math.round(value * alpha + b[at] * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
}

// What the text stands on, given the page's background, the cover's colors as shown (when there is a cover), and the
// colors behind the window (when told, on stdin or from backdrop); null when nothing is known. Opaque: its own. See-through:
// blended over those behind, or itself when they are not known. An opaque cover not drawn yet (loading, failed, none for
// the track) is the page's own color it lies on (base, #rrggbb), not what is behind.
export function pageTheme(background: PageBackground | null, cover: OverlayColors | null, behind: OverlayColors | null, base: string | null = null): OverlayColors | null {
  if (background?.kind === 'color') {
    if (background.alpha >= 1 || !behind) return { background: background.color, main: [] };
    return { background: over(background.color, background.alpha, behind.background), main: behind.main.map(entry => ({ ...entry, color: over(background.color, background.alpha, entry.color) })) };
  }
  if (background?.kind === 'transparent') return behind;
  if (!cover) return background?.kind === 'cover' && background.alpha === null && base ? { background: base, main: [] } : behind;
  const alpha = background?.kind === 'cover' ? background.alpha : null;
  if (alpha === null || alpha >= 1 || !behind) return cover;
  return { background: over(cover.background, alpha, behind.background), main: cover.main.map(entry => ({ ...entry, color: over(entry.color, alpha, behind.background) })) };
}

function triplet(rgb: [number, number, number]): string {
  return rgb.join(', ');
}
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// Colors a page fixes for the text (--lyrics-color, --lyrics-color-coming, --lyrics-sung-color), as parseLyricColor
// reads them (#rrggbb or a gradient); null or absent: worked out here (the sung part: the text's color)
export interface FixedText {
  text?: string | null;
  coming?: string | null;
  sung?: string | null;
  // --lyrics-current-color and --lyrics-word-color, since 0.77.0
  current?: string | null;
  word?: string | null;
}

export function textTheme(colors: OverlayColors, detail = 0, fixed: FixedText = {}): TextTheme {
  const behind = [colors.background, ...colors.main.filter(entry => entry.share >= SIGNIFICANT_SHARE).map(entry => entry.color)]
    .map(parseHex).filter((rgb): rgb is [number, number, number] => rgb !== null);
  const light = parseHex(LIGHT)!, dark = parseHex(DARK)!;
  const worst = (text: [number, number, number]) => Math.min(...behind.map(color => contrastRatio(text, color)));
  const lightContrast = worst(light), darkContrast = worst(dark);
  // Ties go to light text, the renderer's own look
  const useLight = lightContrast >= darkContrast;
  // A fixed color is kept whatever its contrast; the shadow, the one of light and dark further from it, makes up for it.
  // A gradient counts as its stops.
  const fixedTextColor = fixed.text ? parseLyricColor(fixed.text) : null;
  const fixedComingColor = fixed.coming ? parseLyricColor(fixed.coming) : null;
  const fixedSungColor = fixed.sung ? parseLyricColor(fixed.sung) : null;
  const fixedCurrentColor = fixed.current ? parseLyricColor(fixed.current) : null;
  const fixedWordColor = fixed.word ? parseLyricColor(fixed.word) : null;
  const fixedText = fixedTextColor ? mean(fixedTextColor.stops) : null;
  const fixedComing = fixedComingColor ? mean(fixedComingColor.stops) : null;
  const fixedSung = fixedSungColor ? mean(fixedSungColor.stops) : null;
  const text = fixedText ?? (useLight ? light : dark);
  const coming = fixedComing ?? text;
  const current = fixedCurrentColor ? mean(fixedCurrentColor.stops) : text;
  // The words sung take the current line's color unless fixed, and the word being sung theirs
  const sung = fixedSung ?? current;
  const word = fixedWordColor ? mean(fixedWordColor.stops) : sung;
  // The weakest of the colors shown decides, every stop of a gradient among them: its contrast, and the shadow furthest
  // from it
  const worked = useLight ? lightContrast : darkContrast;
  const stopsOf = (color: LyricColor | null) => (color?.stops ?? []).map(stop => ({ color: stop, contrast: worst(stop) }));
  const shown = [
    ...(fixedTextColor ? stopsOf(fixedTextColor) : [{ color: text, contrast: worked }]),
    ...(fixedComingColor ? stopsOf(fixedComingColor) : fixedTextColor ? [] : [{ color: coming, contrast: worked }]),
    ...(fixedSungColor ? stopsOf(fixedSungColor) : []),
    ...(fixedCurrentColor ? stopsOf(fixedCurrentColor) : []),
    ...(fixedWordColor ? stopsOf(fixedWordColor) : [])
  ];
  const weakest = shown.reduce((weak, each) => each.contrast < weak.contrast ? each : weak);
  const shadow = fixedText || fixedComing || fixedSung || fixedCurrentColor || fixedWordColor
    ? (contrastRatio(weakest.color, dark) >= contrastRatio(weakest.color, light) ? dark : light)
    : useLight ? dark : light;
  const contrast = weakest.contrast;
  // 0 when contrast is good and the picture calm, 1 when either is as bad as it gets
  const weakness = Math.max(clamp((GOOD_CONTRAST - contrast) / (GOOD_CONTRAST - 1), 0, 1), clamp(detail, 0, 1));
  const upcomingAlpha = fixedComing ? 1 : Math.round((0.5 + 0.2 * weakness) * 100) / 100;
  const pastAlpha = Math.round((0.32 + 0.18 * weakness) * 100) / 100;
  const gradient = [fixedTextColor, fixedComingColor, fixedSungColor, fixedCurrentColor, fixedWordColor].some(color => color && color.angle !== null);
  const textColor: LyricColor = fixedTextColor ?? { stops: [text], angle: null };
  const comingColor = fixedComingColor ?? textColor;
  const currentColor = fixedCurrentColor ?? textColor;
  const sungColor = fixedSungColor ?? currentColor;
  return {
    text: triplet(text),
    // A fixed color for what is to come is shown as given, not faded as the worked-out one is
    coming: triplet(coming),
    sung: triplet(sung),
    current: triplet(current),
    word: triplet(word),
    shadow: triplet(shadow),
    shadowAlpha: Math.round((0.45 + 0.4 * weakness) * 100) / 100,
    upcomingAlpha,
    pastAlpha,
    contrast: Math.round(contrast * 100) / 100,
    ...(gradient ? { gradients: {
      text: cssGradient(textColor, 1),
      coming: cssGradient(comingColor, upcomingAlpha),
      sung: cssGradient(sungColor, 1),
      past: cssGradient(textColor, pastAlpha),
      current: cssGradient(currentColor, 1),
      word: cssGradient(fixedWordColor ?? sungColor, 1)
    } } : {})
  };
}

// The names themeVariables gives, every one of them: what a page sets, and removes when there is no theme
export const THEME_VARIABLES = ['--overlay-text', '--overlay-coming', '--overlay-sung', '--overlay-shadow', '--overlay-shadow-alpha', '--overlay-upcoming-alpha', '--overlay-past-alpha',
  '--overlay-current', '--overlay-word',
  '--overlay-text-gradient', '--overlay-coming-gradient', '--overlay-sung-gradient', '--overlay-past-gradient', '--overlay-current-gradient', '--overlay-word-gradient'] as const;

// The CSS variables the overlay's style reads
export function themeVariables(theme: TextTheme): Record<string, string> {
  return {
    '--overlay-text': theme.text,
    '--overlay-coming': theme.coming,
    '--overlay-sung': theme.sung,
    '--overlay-shadow': theme.shadow,
    '--overlay-shadow-alpha': String(theme.shadowAlpha),
    '--overlay-upcoming-alpha': String(theme.upcomingAlpha),
    '--overlay-past-alpha': String(theme.pastAlpha),
    '--overlay-current': theme.current,
    '--overlay-word': theme.word,
    ...(theme.gradients ? {
      '--overlay-text-gradient': theme.gradients.text,
      '--overlay-coming-gradient': theme.gradients.coming,
      '--overlay-sung-gradient': theme.gradients.sung,
      '--overlay-past-gradient': theme.gradients.past,
      '--overlay-current-gradient': theme.gradients.current,
      '--overlay-word-gradient': theme.gradients.word
    } : {})
  };
}
