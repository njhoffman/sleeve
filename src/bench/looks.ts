import { existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import type { Browser, Page } from 'playwright-core';
import { CoverArt } from '../daemon/art.ts';
import { SleeveDaemon } from '../daemon/server.ts';
import { SOURCE_ROOT, StaticFiles } from '../daemon/static.ts';
import { DemoArtist } from '../demo/artist.ts';
import { demoCoverPng } from '../demo/cover.ts';
import { DemoPlayer } from '../demo/player.ts';
import { DEMO_LINES, DEMO_TRACK, demoResult } from '../demo/song.ts';
import { NowPlaying } from '../now/session.ts';
import { lookOf, PRESETS, type Preset } from '../presets/catalogue.ts';
import { STYLE_KINDS, type Look, type StyleKind } from '../presets/kinds.ts';
import { lookKey as keyOf } from '../presets/pictures.ts';
import { STYLES } from '../presets/styles.ts';

// Looks tried in headless Chrome over the demo's song: whether the page reports anything, the word sung is in sight and
// the panel leaves it free, and, when asked, how readable it is, with a picture. The suite does it for every preset and
// every style once (test/renderer/presets.browser.test.ts), `just test-presets` for any of their combinations.

export interface NamedLook {
  name: string;
  look: Look;
}

// What each kind's styles are shown on: a preset where they have something to show
const SHOWN_ON: Record<StyleKind, string> = { layout: 'sharp-turning', background: 'defaults', colors: 'strip', lettering: 'strip', words: 'strip' };

const named = (name: string) => PRESETS.find(preset => preset.name === name)!;

export const presetLooks = (presets: readonly Preset[] = PRESETS): NamedLook[] => presets.map(({ name, change }) => ({ name, look: change }));

export const styleLooks = (kinds: readonly StyleKind[] = STYLE_KINDS): NamedLook[] =>
  kinds.flatMap(kind => STYLES[kind].map(({ name }) => ({ name: `${kind}=${name}`, look: lookOf(named(SHOWN_ON[kind]), { [kind]: name }) })));

// Every preset with every style, one kind at a time; a look two of them share is tried once
export function everyCombination(kinds: readonly StyleKind[] = STYLE_KINDS): NamedLook[] {
  const looks = new Map<string, NamedLook>();
  for (const preset of PRESETS.filter(each => each.of === null)) {
    for (const kind of kinds) {
      for (const style of STYLES[kind]) {
        const look = lookOf(preset, { [kind]: style.name });
        const key = keyOf(look);
        if (!looks.has(key)) looks.set(key, { name: key === keyOf(preset.change) ? preset.name : `${preset.name} ${kind}=${style.name}`, look });
      }
    }
  }
  return [...looks.values()];
}

// Every color style that gives the lyrics colors, on every background, in the middle of the window with the rest as a window starts: what the table of
// pairs hard to read (src/presets/unreadable.ts) is made from
export const colorPairs = (): NamedLook[] => STYLES.background.flatMap(background => STYLES.colors.filter(({ look }) => textColors(look).length).map(colors => ({
  name: `background=${background.name} colors=${colors.name}`, look: lookOf({ styles: { layout: 'centered', background: background.name, colors: colors.name }, own: {} })
})));

const BROWSERS = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

const executablePath = BROWSERS.find(file => existsSync(file));

async function playwright(): Promise<typeof import('playwright-core') | null> {
  try {
    return await import('playwright-core');
  } catch {
    return null;
  }
}

// Whether looks can be tried here: a Chrome or Chromium, and playwright-core (a devDependency)
export const chromeHere = async () => !!executablePath && !!await playwright();

// On the GPU where there is one (many times faster, as the blurs and shaders keep every core busy without it), else, or with
// SLEEVE_TEST_SOFTWARE=1, in software
const software = process.env.SLEEVE_TEST_SOFTWARE === '1' || !existsSync('/dev/dri/renderD128');
const DRAWN_BY = software ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'];

export async function launchChrome(): Promise<Browser | null> {
  // Chrome waits on a slow session bus even headless; a missing socket is refused at once
  const noBus = 'unix:path=/nonexistent/sleeve-test-bus';
  return (await playwright())?.chromium.launch({
    executablePath, args: DRAWN_BY,
    env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: noBus, DBUS_SYSTEM_BUS_ADDRESS: noBus } as Record<string, string>
  }) ?? null;
}

// Less contrast than this is hard to read even large (WCAG asks as much of large text). A preset and a style shipped each
// have it; put together by hand, they may come down to MIXED_READABLE
export const READABLE = 3;
export const MIXED_READABLE = 2;

interface Box { x: number; y: number; width: number; height: number }

// What a page shows of a look: boxes in the window's pixels
export interface Seen {
  window: { width: number; height: number };
  // Where the lyrics may stand
  area: Box;
  // The word being sung, or the line in a look that follows no words; null when none is current
  sung: Box | null;
  // Every word of that line, which the panel must leave free; the line alone in a look that follows no words
  line: Box[];
  // A word sung already, or the line: what readability is measured on
  read: Box | null;
  // The song's panel; null when none shows
  panel: Box | null;
  // The look shows the song alone (a lyrics area of 0x0)
  noLyrics: boolean;
}

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

// What is wrong with where things stand
export function placementProblems({ window, area, sung, line, panel, noLyrics }: Seen): string[] {
  if (noLyrics) return panel && panel.width * panel.height > 0 ? [] : ['neither lyrics nor the song shows'];
  if (!sung) return ['no line is current'];
  const problems: string[] = [];
  const size = sung.width * sung.height;
  if (!(size > 0)) return ['the word sung has no size'];
  // A whole line can be wider than the window where the song runs in one row
  const enough = Math.min(1, window.width / sung.width / 2) * 0.9;
  if (overlap(sung, { x: 0, y: 0, ...window }) < size * enough) problems.push('the word sung is outside the window');
  else if (overlap(sung, area) < size * enough) problems.push('the word sung is outside the lyrics\' area');
  const covered = panel ? line.filter(word => overlap(word, panel) > word.width * word.height * 0.1).length : 0;
  if (covered) problems.push(`the panel covers ${covered} of the ${line.length} words of the line sung`);
  return problems;
}

// Typed by hand: the Node sources have no DOM
interface PageElement { getBoundingClientRect(): Box; querySelector(selector: string): PageElement | null; querySelectorAll(selector: string): ArrayLike<PageElement>; classList: { contains(name: string): boolean }; style: { visibility: string } }
type PageWorld = { innerWidth: number; innerHeight: number; document: PageElement; getComputedStyle(element: PageElement): { display: string; opacity: string; visibility: string } };

const see = (page: Page): Promise<Seen> => page.evaluate(() => {
  const world = globalThis as unknown as PageWorld;
  const box = (element: PageElement | null) => {
    if (!element) return null;
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  };
  const line = world.document.querySelector('#lines .line.current');
  const words = line ? Array.from(line.querySelectorAll('.word')) : [];
  const singing = words.findIndex(word => word.classList.contains('singing'));
  const whole = line?.querySelector('.text') ?? line;
  // spotlight dims every word but the one being sung
  const spotlit = world.document.querySelector('html[data-word-effects~="spotlight"]') !== null;
  const panel = world.document.querySelector('#status')!;
  const style = world.getComputedStyle(panel);
  const shown = style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0;
  return {
    window: { width: world.innerWidth, height: world.innerHeight }, area: box(world.document.querySelector('#lyrics-area'))!,
    sung: box(words[singing] ?? whole), line: (words.length ? words : whole ? [whole] : []).map(each => box(each)!), read: box((spotlit ? words[singing] : words[singing - 1]) ?? whole), panel: shown ? box(panel) : null,
    noLyrics: world.document.querySelector('html')!.classList.contains('no-lyrics')
  };
});

// The contrast of a word with what is right around its letters (its shadow included), from the picture with the lyrics and
// the one without: 1 to 21
type Pixels = { width: number; height: number; data: ArrayLike<number> };
const linear = (value: number) => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const lightOf = (r: number, g: number, b: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrastOf = (one: number, other: number) => (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);

// The colors a look gives the lyrics, every stop of a gradient; what it leaves to the page is not among them
const TEXT_COLORS = ['--lyrics-color', '--lyrics-color-coming', '--lyrics-current-color', '--lyrics-sung-color', '--lyrics-word-color'];
export const textColors = (look: Look): string[] => [...new Set(TEXT_COLORS.flatMap(name => look.style?.[name]?.match(/#[0-9a-f]{6}/gi) ?? []))];

// The least contrast of any of these colors against the middle brightness of what is behind the words: unlike
// pictureContrast, whatever glow, outline or font they have, and for the words still to come too
export function colorContrast(colors: readonly string[], behind: Pixels): number {
  const lights = Array.from({ length: behind.width * behind.height }, (_, at) => lightOf(behind.data[at * 4], behind.data[at * 4 + 1], behind.data[at * 4 + 2])).sort((a, b) => a - b);
  return Math.min(...colors.map(color => contrastOf(lightOf(...[1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16)) as [number, number, number]), lights[lights.length >> 1])));
}

export function pictureContrast(withText: Pixels, without: Pixels): number {
  const pixels = Array.from({ length: withText.width * withText.height }, (_, at) => {
    const [r, g, b] = [0, 1, 2].map(channel => withText.data[at * 4 + channel]);
    const change = [0, 1, 2].reduce((sum, channel) => sum + Math.abs(withText.data[at * 4 + channel] - without.data[at * 4 + channel]), 0);
    return { light: lightOf(r, g, b), change };
  }).sort((a, b) => b.change - a.change);
  const middle = (part: typeof pixels) => part.map(pixel => pixel.light).sort((a, b) => a - b)[part.length >> 1];
  // The letters' insides changed the most, and what lies between letters the least
  const text = middle(pixels.slice(0, Math.max(1, Math.floor(pixels.length * 0.1)))), behind = middle(pixels.slice(Math.floor(pixels.length * 0.5)));
  return contrastOf(text, behind);
}

export interface Tried {
  name: string;
  problems: string[];
  contrast: number | null;
  picture: Buffer | null;
  // The same as a small JPEG, with `small`
  small?: Buffer;
}

export interface TryOptions {
  pages?: number;
  // Takes a picture of each, and measures the contrast
  pictures?: boolean;
  // Takes a small JPEG of each
  small?: boolean;
  // Measures the look's own text colors (colorContrast), not how the words came out
  byColor?: boolean;
  // How long a look has to settle: a line's move and a word's effect take about 0.3 s
  settleMs?: number;
  size?: { width: number; height: number };
  // The least contrast that is no problem
  readable?: number;
  onTried?: (tried: Tried) => void;
}

class DemoCover extends CoverArt {
  override cover() {
    return Promise.resolve({ format: 'image/png', data: demoCoverPng() });
  }
}

// The part of a box inside the window, in whole pixels; null for none
function within(box: Box, size: { width: number; height: number }): Box | null {
  const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
  const width = Math.min(size.width, Math.ceil(box.x + box.width)) - x, height = Math.min(size.height, Math.ceil(box.y + box.height)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

const around = (boxes: readonly Box[]): Box => {
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
  return { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x, height: Math.max(...boxes.map(box => box.y + box.height)) - y };
};

// How long a held song is given to reach the page, and how often the close-ups are taken again for a word that moved
const HOLD_MS = 60;
const TAKES = 4;
const drawn = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  const { requestAnimationFrame: next } = globalThis as unknown as { requestAnimationFrame(run: () => void): void };
  next(() => next(() => resolve()));
}));

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Tries every look, several at once, each worker with a sleeved and a Chrome of its own: a display change reaches every page
// of a sleeved, and the pages of one Chrome wait for each other to draw. null without Chrome.
export async function tryLooks(looks: readonly NamedLook[], { pages = 3, pictures = false, small = false, byColor = false, settleMs = 450, size = { width: 1280, height: 720 }, readable = READABLE, onTried }: TryOptions = {}): Promise<Tried[] | null> {
  if (!await chromeHere()) return null;
  const results: Tried[] = [];
  let next = 0;
  const words = DEMO_LINES[2].words!;
  const sungAt = words[words.length >> 1].time;
  const work = async () => {
    const player = new DemoPlayer(DEMO_TRACK);
    const session = new NowPlaying(player, { lookup: async () => demoResult(), prefetch: false, retryDelaysMs: [] });
    const daemon = new SleeveDaemon(session, { host: '127.0.0.1', port: 0, socketPath: null, renderer: new StaticFiles(SOURCE_ROOT, null), art: new DemoCover(), artist: new DemoArtist() });
    session.start();
    player.start();
    await daemon.listen();
    const browser = (await launchChrome())!;
    const page = await browser.newPage({ viewport: size });
    let reported: string[] = [];
    page.on('pageerror', error => reported.push(`page error: ${error.message}`));
    page.on('console', message => {
      if (message.type() === 'error' || (message.type() === 'warning' && message.text().startsWith('sleeve:'))) reported.push(`${message.type()}: ${message.text()}`);
    });
    try {
      await page.goto(`http://127.0.0.1:${daemon.port}/`);
      await page.waitForSelector('#lines .line');
      const look = async (look: Look): Promise<Omit<Tried, 'name'>> => {
        // No fade between covers, or the last look's would still show in this one's picture
        daemon.display({ reset: true, ...look, style: { '--art-fade': '0ms', ...look.style } });
        await player.seek(sungAt - settleMs + 150);
        await sleep(settleMs);
        // A busy machine takes its pictures late: the song waits for them, or the lines would have moved on
        player.hold(sungAt + 150);
        await sleep(HOLD_MS);
        await drawn(page);
        const seen = await see(page);
        const wrong = placementProblems(seen);
        const taken = small ? { small: await page.screenshot({ type: 'jpeg', quality: 75 }) } : {};
        if (!pictures) return { problems: wrong, contrast: null, picture: null, ...taken };
        const hide = (hidden: boolean) => page.evaluate(hidden => { (globalThis as unknown as PageWorld).document.querySelector('#lines')!.style.visibility = hidden ? 'hidden' : ''; }, hidden);
        const picture = await page.screenshot();
        let read = seen.read, contrast: number | null = null;
        for (let take = 0; take < TAKES; take++) {
          // A color is measured behind the whole line: one word can lie on a spot of the cover
          const clip = read && within(byColor && seen.line.length ? around(seen.line) : read, size);
          if (!clip) return { problems: wrong, contrast: null, picture, ...taken };
          const withText = await page.screenshot({ clip });
          await hide(true);
          const without = await page.screenshot({ clip });
          await hide(false);
          contrast = byColor ? colorContrast(textColors(look), readPng(without)) : pictureContrast(readPng(withText), readPng(without));
          // A word still gliding into place was not where both were taken
          const now = (await see(page)).read;
          if (now && read && Math.abs(now.x - read.x) + Math.abs(now.y - read.y) < 2) break;
          read = now;
        }
        if (contrast === null) return { problems: wrong, contrast, picture, ...taken };
        if (contrast < readable) wrong.push(`hard to read: contrast ${contrast.toFixed(1)}`);
        return { problems: wrong, contrast, picture, ...taken };
      };
      // The first look waits for the cover, the fonts and the shaders; it is not one of those tried
      await look({});
      while (next < looks.length) {
        const { name, look: wanted } = looks[next++];
        reported = [];
        let tried = await look(wanted);
        // A busy machine can show a frame late: what is wrong each time is wrong. What the page reports counts always
        for (let again = 0; again < (byColor ? 0 : 2) && tried.problems.length; again++) tried = await look(wanted);
        const result = { name, ...tried, problems: [...new Set([...reported, ...tried.problems])] };
        results.push(result);
        onTried?.(result);
      }
    } finally {
      await browser.close();
      player.close();
      session.close();
      await daemon.close();
    }
  };
  await Promise.all(Array.from({ length: Math.min(pages, looks.length) }, work));
  const order = new Map(looks.map(({ name }, at) => [name, at]));
  return results.sort((a, b) => order.get(a.name)! - order.get(b.name)!);
}

// A PNG's pixels, as Chrome writes its screenshots: 8 bits a channel, RGB or RGBA, not interlaced
export function readPng(png: Buffer): Pixels {
  const data: Buffer[] = [];
  let width = 0, height = 0, channels = 0;
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    const type = png.toString('latin1', at + 4, at + 8), body = png.subarray(at + 8, at + 8 + png.readUInt32BE(at));
    if (type === 'IDAT') data.push(body);
    if (type !== 'IHDR') continue;
    [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)];
    channels = body[9] === 6 ? 4 : body[9] === 2 ? 3 : 0;
    if (body[8] !== 8 || !channels || body[12]) throw new Error('A kind of PNG not read here');
  }
  const raw = inflateSync(Buffer.concat(data)), stride = width * channels;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? rows[y * stride + x - channels] : 0, up = y ? rows[(y - 1) * stride + x] : 0;
      const corner = y && x >= channels ? rows[(y - 1) * stride + x - channels] : 0;
      const guess = left + up - corner;
      const [toLeft, toUp, toCorner] = [left, up, corner].map(value => Math.abs(guess - value));
      const paeth = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      rows[y * stride + x] = raw[y * (stride + 1) + 1 + x] + [0, left, up, (left + up) >> 1, paeth][filter];
    }
  }
  const pixels = new Uint8Array(width * height * 4).fill(255);
  for (let at = 0; at < width * height; at++) for (let channel = 0; channel < channels; channel++) pixels[at * 4 + channel] = rows[at * channels + channel];
  return { width, height, data: pixels };
}
