import { chromeHere, launchChrome } from '../../src/bench/looks.ts';
import { expect } from 'chai';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import type { Browser, Page } from 'playwright-core';
import type { LyricsResult, ScoredCandidate } from '../../src/core/types.ts';
import { CoverArt } from '../../src/daemon/art.ts';
import { SleeveDaemon, type DemoControl } from '../../src/daemon/server.ts';
import { DemoStage } from '../../src/demo/stage.ts';
import { SOURCE_ROOT, StaticFiles } from '../../src/daemon/static.ts';
import { NowPlaying } from '../../src/now/session.ts';
import { demoCommand } from '../../src/cli/demo.ts';
import { applyLook, presetsSaveShownCommand } from '../../src/cli/presets.ts';
import { DaemonClient } from '../../src/daemon/client.ts';
import { allPresets, deletePreset } from '../../src/presets/own.ts';
import type { PageLook } from '../../src/protocol/messages.ts';
import { lookOf, PRESETS } from '../../src/presets/catalogue.ts';
import { until } from '../helpers/fakeMpd.ts';
import { monotonic } from '../../src/players/clock.ts';
import { PlayerHub } from '../../src/players/hub.ts';
import type { Playback } from '../../src/players/types.ts';
import { fakePlayer, type FakePlayer } from '../helpers/players.ts';
import { noPlayers } from '../helpers/systemPlayers.ts';

// The real page and its scripts in headless Chrome, served by a real sleeved over a fake player with synced lyrics and a
// cover, so a script error, a request the content security policy blocks, a failed request, or a shader that does not
// compile fails here (main.ts and flow.ts are DOM and WebGL code, which the Node tests cannot load). Skipped when no
// Chrome or Chromium is installed or playwright-core is missing (a devDependency that downloads no browser).
const here = await chromeHere();
const STEP_MS = 15000;

// The page's root, for a function run in it: typed by hand, since the Node tests' TypeScript has no DOM (and a string
// to evaluate would break on the page's content security policy, which allows no eval)
type PageRoot = { document: { documentElement: { classList: { contains(name: string): boolean } } } };

// Waits until the page's root has every one of these classes; when it never does, the error says what the page
// reported meanwhile (a shader that did not compile leaves the flow class off, and says why only in the console)
async function classes(page: Page, names: string[], problems: string[]): Promise<void> {
  try {
    await page.waitForFunction(wanted => wanted.every(name => (globalThis as unknown as PageRoot).document.documentElement.classList.contains(name)), names);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nThe page reported: ${problems.join('\n') || 'nothing'}`);
  }
}

// A real PNG of one color, so the page can decode and draw it (a cover that fails to load only clears the art)
const png = (width: number, height: number, color: [number, number, number]): Buffer => pngOf(width, height, () => color);

function pngOf(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = (y: number) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, (_, x) => pixel(x, y)).flat())]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, (_, y) => row(y))));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

(here ? describe : describe.skip)('the page in a browser', function () {
  this.timeout(60000);
  let browser: Browser;
  let dir: string;
  let session: NowPlaying;
  // The player, which a test may pause or move
  let player: FakePlayer;
  // What the lookup answers; a test may change it and refresh the session
  let answer: LyricsResult;
  let daemon: SleeveDaemon;
  // How sleeved fetches a cover by its URL (a track with artUrl); not found unless a test says otherwise
  let coverFetch: typeof fetch;
  let base: string;
  // The file's own cover; a test may set another before it opens the page
  let picture: Buffer;
  // Every page a test opened, closed before sleeved is, so none is left reconnecting into the next test
  let pages: Page[];

  before(async () => {
    // On the GPU where there is one, else SwiftShader stands in, so the cover's shaders compile and run as on a desktop
    browser = (await launchChrome())!;
  });

  after(async () => {
    await browser?.close();
  });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-browser-'));
    const lines = Array.from({ length: 12 }, (_, at) => ({ time: at * 2000, text: `line ${at + 1} of the song` }));
    const best: ScoredCandidate = {
      provider: 'lrclib', id: '1', track: { artist: 'Artist', title: 'Title' }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null },
      lyrics: { synced: true, instrumental: false, lines }
    };
    answer = { best, candidates: [best], rejected: [], errors: [], pinned: false, offsetMs: 0 };
    const playback: Playback = {
      player: 'mpd', state: 'playing', positionMs: 5000, at: monotonic(), rate: 1, changedAt: monotonic(),
      track: { key: '/m/song.mp3', artist: 'Artist', title: 'Title', file: '/m/song.mp3', durationMs: 60_000 }
    };
    player = fakePlayer('mpd', { playback });
    // Started, so a change to the player reaches the session
    const hub = new PlayerHub([player]);
    hub.start();
    session = new NowPlaying(hub, { lookup: async () => answer });
    session.start();
    picture = png(64, 64, [40, 120, 200]);
    coverFetch = async () => new Response(null, { status: 404 });
    daemon = new SleeveDaemon(session, {
      port: 0, socketPath: null,
      renderer: new StaticFiles(SOURCE_ROOT, path.join(dir, 'none.css')),
      art: new CoverArt({ fetch: (...args) => coverFetch(...args), tags: { read: async () => ({ lyrics: [] }), picture: async () => ({ format: 'image/png', data: picture }) } })
    });
    await daemon.listen();
    base = `http://127.0.0.1:${daemon.port}`;
    pages = [];
  });

  afterEach(async () => {
    await Promise.all(pages.map(page => page.close()));
    await daemon.close();
    session.close();
    await rm(dir, { recursive: true, force: true });
  });

  // A page recording what went wrong: script errors, console errors (a CSP violation is one), sleeve's own warnings
  // (a shader that did not compile) and failed requests (/user.css is empty, never missing)
  async function open(query = ''): Promise<{ page: Page; problems: string[] }> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    pages.push(page);
    page.setDefaultTimeout(STEP_MS);
    const problems: string[] = [];
    page.on('pageerror', error => problems.push(`page error: ${error.message}`));
    page.on('console', message => {
      if (message.type() === 'error' || (message.type() === 'warning' && message.text().startsWith('sleeve:'))) problems.push(`${message.type()}: ${message.text()}`);
    });
    page.on('response', response => {
      if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
    });
    // A request the next page load cut off is aborted by the browser itself, and no failure of the page's
    page.on('requestfailed', request => { if (request.failure()?.errorText !== 'net::ERR_ABORTED') problems.push(`failed: ${request.url()}`); });
    await page.goto(`${base}/${query}`);
    return { page, problems };
  }

  it('shows the lyrics with the current line, and the cover behind them', async () => {
    const { page, problems } = await open();
    await page.waitForSelector('#lines .line.current');
    expect(await page.locator('#lines .line').count()).to.equal(12);
    await classes(page, ['art'], problems);
    expect(problems).to.deep.equal([]);
  });

  it('places the whole cover beside the lyrics with ?style=', async () => {
    const { page, problems } = await open(`?lyrics-area=${encodeURIComponent('40%x100%+0+0')}&style=${encodeURIComponent('--art-fit:contain')}`);
    await page.waitForSelector('#art-whole img.shown');
    const box = await page.locator('#art-whole').boundingBox();
    // The right 60% (768 px) of a 1280 x 720 window, a 720 square less 8% all round, centered in it
    expect(box!.x).to.be.closeTo(512 + (768 - 604.8) / 2, 1);
    expect(box!.width).to.be.closeTo(604.8, 1);
    expect(problems).to.deep.equal([]);
  });

  it('shows the card: a large cover in the middle of its area, the text and the seek bar beneath it', async () => {
    const { page, problems } = await open('?now=card&now-position=center');
    await page.waitForSelector('#now-art:not([hidden])');
    await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('total').textContent === '1:00');
    const [status, art, title, seek] = await Promise.all(['#status', '#now-art', '#title', '#seek'].map(selector => page.locator(selector).boundingBox()));
    // 220 px wide at --now-scale 1, square, centered in a 1280 x 720 window
    expect(art!.width).to.be.closeTo(220, 1);
    expect(art!.height).to.be.closeTo(220, 1);
    expect(status!.x + status!.width / 2).to.be.closeTo(640, 1);
    expect(status!.y + status!.height / 2).to.be.closeTo(360, 1);
    expect(title!.y).to.be.greaterThan(art!.y + art!.height);
    expect(seek!.y).to.be.greaterThan(title!.y);
    expect(await page.locator('#title').textContent()).to.equal('Title');
    expect(problems).to.deep.equal([]);
  });

  it('grows the seek bar with --now-scale, as the rest of the panel', async () => {
    const { page, problems } = await open(`?now=card&now-position=center&style=${encodeURIComponent('--now-scale:2')}`);
    await page.waitForSelector('#now-art:not([hidden])');
    const [art, seek, fill] = await Promise.all(['#now-art', '#seek', '#seek-fill'].map(selector => page.locator(selector).boundingBox()));
    expect(art!.width).to.be.closeTo(440, 1);
    // 3 px of track between 5 px above and below, each doubled
    expect(seek!.height).to.be.closeTo(26, 1);
    expect(fill!.height).to.be.closeTo(6, 1);
    expect(problems).to.deep.equal([]);
  });

  it('takes the lyric text\'s size, colors, weight and glow from ?style=', async () => {
    const style = '--lyrics-scale:2;--lyrics-color:#ffd000;--lyrics-color-coming:#4080c0;--lyrics-weight:400;--lyrics-current-weight:800;--lyrics-current-glow:10px';
    const { page, problems } = await open(`?style=${encodeURIComponent(style)}`);
    await page.waitForSelector('#lines .line.current');
    type Styled = { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown): { color: string; fontWeight: string; fontSize: string; textShadow: string } };
    const look = (selector: string) => page.evaluate(wanted => {
      const root = globalThis as unknown as Styled;
      const { color, fontWeight, fontSize, textShadow } = root.getComputedStyle(root.document.querySelector(wanted));
      return { color, fontWeight, fontSize, textShadow };
    }, selector);
    // The colors are applied with the other settings, within about a second
    await page.waitForFunction(() => {
      const root = globalThis as unknown as Styled;
      return root.getComputedStyle(root.document.querySelector('#lines .line.current')).color === 'rgb(255, 208, 0)';
    });
    const current = await look('#lines .line.current');
    const coming = await look('#lines .line.current ~ .line:not(.blank)');
    expect(current.fontWeight).to.equal('800');
    // The glow in the line's own color, over the shadow (its width eases in with the shadow's transition)
    expect(current.textShadow).to.include('rgba(255, 208, 0');
    expect(coming).to.deep.include({ color: 'rgb(64, 128, 192)', fontWeight: '400' });
    // Twice the size the 1280 px window gives a line (3.4cqw, at most 44 px)
    expect(Number.parseFloat(coming.fontSize)).to.be.closeTo(88, 1);
    expect(problems).to.deep.equal([]);
  });

  it('shows the strip along the bottom edge on one line, the lyrics kept above it', async () => {
    const { page, problems } = await open('?now=strip&now-position=center-left');
    await page.waitForSelector('#lines .line.current');
    await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('total').textContent === '1:00');
    const [status, title, seek, total, viewport] = await Promise.all(['#status', '#title', '#seek', '#total', '#viewport'].map(selector => page.locator(selector).boundingBox()));
    // The window's width less 24 px each side, at its bottom
    expect(status!.x).to.be.closeTo(24, 1);
    expect(status!.width).to.be.closeTo(1280 - 48, 1);
    expect(status!.y + status!.height).to.be.closeTo(720 - 18, 1);
    // One line: the title, then the bar, then the length, all on the same row
    expect(seek!.x).to.be.greaterThan(title!.x + title!.width);
    expect(total!.x).to.be.greaterThan(seek!.x + seek!.width - 1);
    expect(Math.abs((seek!.y + seek!.height / 2) - (title!.y + title!.height / 2))).to.be.lessThan(6);
    expect(seek!.width).to.be.greaterThan(400);
    expect(viewport!.y + viewport!.height).to.be.at.most(status!.y);
    expect(await page.locator('#now-art').isVisible()).to.equal(false);
    expect(problems).to.deep.equal([]);
  });

  it('leaves the lyrics out for a lyrics area of none, the card and the whole cover in the middle', async () => {
    const { page, problems } = await open(`?now=card&now-position=center&lyrics-area=none&style=${encodeURIComponent('--art-fit:contain')}`);
    await page.waitForSelector('#art-whole img.shown');
    await page.waitForSelector('#now-art:not([hidden])');
    expect(await page.locator('#lyrics-area').isVisible()).to.equal(false);
    expect(await page.locator('#lines .line').first().isVisible()).to.equal(false);
    expect(await page.locator('#status').isVisible()).to.equal(true);
    // Nothing to stand beside: the whole cover, 720 less 8% all round, in the middle of the 1280 x 720 window
    const box = await page.locator('#art-whole').boundingBox();
    expect(box!.x + box!.width / 2).to.be.closeTo(640, 1);
    expect(box!.width).to.be.closeTo(604.8, 1);
    expect(problems).to.deep.equal([]);
  });

  it('runs the flow and the swirl shaders without a warning', async () => {
    for (const look of ['sleeve-art-flow', 'sleeve-art-swirl', 'sleeve-art-swirl;--art-soft:0.8;--art-soft-second:0;--art-soft-to:0.2;--swirl-blend:overlay;--art-soft-shape:sweep']) {
      const { page, problems } = await open(`?style=${encodeURIComponent(`--art-animation:${look}`)}`);
      await classes(page, ['flow', 'art'], problems);
      // A few frames drawn
      await page.waitForTimeout(500);
        expect(problems, look).to.deep.equal([]);
    }
  });

  it('softens the cover by --art-soft, and only where its shape says', async function () {
    // A checkerboard, whose squares a soft focus evens out
    const side = 64;
    const squares = pngOf(side, side, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255] : [0, 0, 0]);
    picture = squares;
    // How far apart the lightest and darkest are along a row near the middle and one at the top of what the shader drew
    const busy = async (style: string) => {
      const { page, problems } = await open(`?now=lyrics&lyrics-area=none&style=${encodeURIComponent(`--art-animation:sleeve-art-flow;--flow-amount:0;--flow-zoom:1;--art-size:64;--art-blur:0;--art-dim:0;--art-opacity:1;--flow-resolution:0.25;${style}`)}`);
      await classes(page, ['flow', 'art'], problems);
      await page.waitForTimeout(1500);
      expect(problems).to.deep.equal([]);
      const shot = `data:image/png;base64,${(await page.screenshot()).toString('base64')}`;
      const rows = await page.evaluate(async url => {
        const scope = globalThis as unknown as { Image: new () => { src: string; decode(): Promise<void> }; OffscreenCanvas: new (width: number, height: number) => { getContext(kind: '2d'): { drawImage(image: unknown, x: number, y: number): void; getImageData(x: number, y: number, width: number, height: number): { data: Uint8ClampedArray } } } };
        const image = new scope.Image();
        image.src = url;
        await image.decode();
        const context = new scope.OffscreenCanvas(1280, 720).getContext('2d');
        context.drawImage(image, 0, 0);
        return [280, 4].map(y => {
          const { data } = context.getImageData(0, y, 1280, 1);
          const greys = Array.from({ length: 1280 }, (_, x) => data[x * 4]);
          return Math.max(...greys.slice(320, 960)) - Math.min(...greys.slice(320, 960));
        });
      }, shot);
      return { middle: rows[0], top: rows[1] };
    };
    const [sharp, soft, rim] = [await busy(''), await busy('--art-soft:0.9'), await busy('--art-soft-shape:rim;--art-soft-edge:0.9')];
    expect(sharp.middle).to.be.greaterThan(200);
    expect(soft.middle).to.be.lessThan(40);
    expect(soft.top).to.be.lessThan(40);
    expect(rim.middle).to.be.lessThan(rim.top);
  });

  // The lyrics background (0.57.0): over the left half, where the lyrics are
  const HALF = encodeURIComponent('50%x100%+0+0');
  type Styled = { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown, pseudo?: string): Record<string, string> };
  const computed = (page: Page, selector: string, names: string[]) => page.evaluate(([wanted, keys]) => {
    const root = globalThis as unknown as Styled;
    const style = root.getComputedStyle(root.document.querySelector(wanted));
    return Object.fromEntries(keys.map(key => [key, key.startsWith('--') ? (style as unknown as { getPropertyValue(name: string): string }).getPropertyValue(key).trim() : style[key]]));
  }, [selector, names] as const);

  it('styles the now panel: sizes, colors, glow, weights and a backing its text is colored for', async () => {
    const style = '--now-text-scale:1.5;--now-cover-scale:0.5;--now-color:#ffd000;--now-color-dim:#80c0ff;--now-glow:6px;--now-weight:500;--now-title-weight:800;'
      + '--now-background:#f0f0f0e6;--now-background-radius:12px;--now-background-edge:10px;--now-halo:0.5;--now-halo-size:0.3em';
    const { page, problems } = await open(`?now=card&now-position=center&style=${encodeURIComponent(style)}`);
    await page.waitForSelector('#now-art:not([hidden])');
    await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('title').textContent === 'Title');
    const art = await page.locator('#now-art').boundingBox();
    expect(art!.width).to.be.closeTo(110, 1);
    expect(await computed(page, '#title', ['fontSize', 'fontWeight', 'color'])).to.deep.equal({ fontSize: '27px', fontWeight: '800', color: 'rgb(255, 208, 0)' });
    expect(await computed(page, '#source', ['color', 'fontWeight'])).to.deep.equal({ color: 'rgb(128, 192, 255)', fontWeight: '500' });
    expect((await computed(page, '#now-text', ['textShadow'])).textShadow).to.match(/0px 0px 6px$/);
    const backing = await computed(page, '#status', ['--now-veil']);
    expect(backing['--now-veil']).to.match(/^rgba\(240, 240, 240, 0\.90\d*\)$/);
    expect(await computed(page, '#now-backdrop', ['display', 'filter'])).to.deep.equal({ display: 'block', filter: 'none' });
    expect(await computed(page, '#now-fill', ['borderTopLeftRadius', 'backgroundColor'])).to.deep.equal({ borderTopLeftRadius: '12px', backgroundColor: 'rgba(240, 240, 240, 0.9)' });
    // A halo on each line of text and the times, the line's text in a span of its own
    for (const selector of ['#title > .halo', '#source > .halo', '#elapsed']) {
      const halo = await computed(page, selector, ['backgroundColor', 'boxDecorationBreak']);
      expect(halo.backgroundColor, selector).to.match(/^rgba\(\d+, \d+, \d+, 0\.5\)$/);
      expect(halo.boxDecorationBreak, selector).to.equal('clone');
    }
    expect(await page.locator('#title > .halo').textContent()).to.equal('Title');
    // No line for an empty album, as before
    expect(await page.locator('#album').evaluate(album => album.childNodes.length)).to.equal(0);
    // A light backing: dark text worked out for the panel (its album, with no color given, shows it)
    for (let tries = 0; (await computed(page, '#now-area', ['--overlay-text']))['--overlay-text'] !== '18, 21, 28'; tries++) {
      if (tries > 50) throw new Error(`the panel kept ${JSON.stringify(await computed(page, '#now-area', ['--overlay-text']))}`);
      await page.waitForTimeout(100);
    }
    expect(problems).to.deep.equal([]);
  });

  it('dips the panel on a change of song, swapping it at the bottom, and fades the new lyrics in', async () => {
    type Faded = { document: { getElementById(id: string): { textContent: string; getAnimations(): Array<{ playState: string }> } } };
    type Dipped = {
      document: { getElementById(id: string): { textContent: string; animate(...args: unknown[]): unknown } };
      performance: { now(): number }; requestAnimationFrame(callback: () => void): number;
      dip?: { swappedAfter: number | null; lateFrames: number };
    };
    const { page, problems } = await open(`?now=full&style=${encodeURIComponent('--song-fade:1200ms')}`);
    const titled = (text: string) => page.waitForFunction(text => (globalThis as unknown as Faded).document.getElementById('title').textContent === text, text);
    await titled('Title');
    await page.waitForSelector('#lines .line.current');
    // The first song's cover in, so the change does not cut its request short (sleeved serves only the current one's)
    await page.waitForSelector('#now-art:not([hidden])');
    const lines = Array.from({ length: 12 }, (_, at) => ({ time: at * 2000, text: `another song, line ${at + 1}` }));
    answer = { ...answer, best: { ...answer.best!, id: '2', lyrics: { synced: true, instrumental: false, lines } } };
    // Timed in the page, by its own clock: how late this process hears of it depends on what else the machine runs
    await page.evaluate(() => {
      const root = globalThis as unknown as Dipped;
      const status = root.document.getElementById('status');
      const animate = status.animate.bind(status);
      status.animate = (...args) => {
        const began = root.performance.now();
        root.dip = { swappedAfter: null, lateFrames: 0 };
        const watch = () => {
          const after = root.performance.now() - began;
          if (root.document.getElementById('title').textContent === 'Other') root.dip!.swappedAfter = after;
          else {
            if (after > 600) root.dip!.lateFrames++;
            root.requestAnimationFrame(watch);
          }
        };
        root.requestAnimationFrame(watch);
        return animate(...args);
      };
    });
    player.set({ ...player.current()!, positionMs: 0, at: monotonic(), changedAt: monotonic(), track: { key: '/m/other.mp3', artist: 'Other Artist', title: 'Other', file: '/m/other.mp3', durationMs: 60_000 } });
    // The panel dips, still showing the old song
    await page.waitForFunction(() => (globalThis as unknown as Faded).document.getElementById('status').getAnimations().some(animation => animation.playState === 'running'), undefined, { polling: 16 });
    expect(await page.locator('#title').textContent()).to.equal('Title');
    // The new lyrics fade in
    await page.waitForFunction(() => (globalThis as unknown as Faded).document.getElementById('lines').getAnimations().some(animation => animation.playState === 'running'), undefined, { polling: 16 });
    // Swapped at the bottom of the dip, half way: not before, and within a few frames after
    await titled('Other');
    await page.waitForFunction(() => (globalThis as unknown as Dipped).dip?.swappedAfter);
    const dip = await page.evaluate(() => (globalThis as unknown as Dipped).dip!);
    expect(dip.swappedAfter).to.be.at.least(550);
    expect(dip.lateFrames).to.be.at.most(3);
    expect(problems).to.deep.equal([]);
  });

  it('keeps the lines built when the same lyrics come again, and rebuilds them for others', async () => {
    type Marked = { document: { querySelector(selector: string): { dataset: Record<string, string> } | null } };
    const { page, problems } = await open();
    await page.waitForSelector('#lines .line.current');
    const mark = () => page.evaluate(() => { (globalThis as unknown as Marked).document.querySelector('#lines .line')!.dataset.kept = 'yes'; });
    const kept = () => page.evaluate(() => (globalThis as unknown as Marked).document.querySelector('#lines .line')?.dataset.kept ?? null);
    await mark();
    // Looked up again: the same answer, sent as a new message
    await session.refresh();
    await page.waitForTimeout(500);
    expect(await kept()).to.equal('yes');
    // Other lines rebuild
    answer = { ...answer, best: { ...answer.best!, lyrics: { ...answer.best!.lyrics, lines: answer.best!.lyrics.lines.map(line => ({ ...line, text: `${line.text}!` })) } } };
    await session.refresh();
    await page.waitForFunction(() => (globalThis as unknown as Marked).document.querySelector('#lines .line')?.dataset.kept === undefined);
    expect(problems).to.deep.equal([]);
  });

  it('does a held key once, but for the nudges, which go on while held', async () => {
    const { page, problems } = await open();
    await page.waitForSelector('#lines .line.current');
    let refreshes = 0;
    const refresh = session.refresh.bind(session);
    session.refresh = async (...args: Parameters<NowPlaying['refresh']>) => { refreshes++; return refresh(...args); };
    // A press, then two repeats as the key is held
    for (let at = 0; at < 3; at++) await page.keyboard.down('r');
    await page.keyboard.up('r');
    for (let at = 0; at < 3; at++) await page.keyboard.down('+');
    await page.keyboard.up('+');
    await until(() => session.current().result?.offsetMs === 300);
    await page.waitForTimeout(300);
    expect(refreshes).to.equal(1);
    expect(session.current().result?.offsetMs).to.equal(300);
    expect(problems).to.deep.equal([]);
  });

  it('asks again for a cover that failed to load, and shows it in the panel and behind the lyrics', async () => {
    // Spotify's CDN failing once (sleeved keeps no such failure), then answering
    let asked = 0;
    const cover = png(64, 64, [200, 60, 40]);
    coverFetch = async () => ++asked <= 1 ? new Response('busy', { status: 503 }) : new Response(cover, { headers: { 'Content-Type': 'image/png' } });
    player.set({ ...player.current()!, at: monotonic(), changedAt: monotonic(), track: { key: 'spotify:track:1', artist: 'Artist', title: 'Title', artUrl: 'https://i.scdn.co/image/1', durationMs: 60_000 } });
    const { page, problems } = await open('?now=full');
    await page.waitForSelector('#lines .line.current');
    // Both the background's load and the thumbnail's fail at first, and both come back on their own
    await page.waitForSelector('#now-art:not([hidden])', { timeout: 8000 });
    await classes(page, ['art'], problems);
    // Asked again (the background's and the thumbnail's tries may share sleeved's one download)
    expect(asked).to.be.within(2, 3);
    expect(problems.filter(problem => !/404|Failed to load resource/.test(problem))).to.deep.equal([]);
  });

  it('asks once more for an artist\'s portrait not found at first, the cover in its place until then', async () => {
    const { page } = await open();
    let asked = 0;
    await page.route('**/art/artist?*', route => ++asked <= 1 ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: 'image/png', body: png(64, 64, [200, 60, 40]) }));
    await page.goto(`${base}/?now=full&style=${encodeURIComponent('--now-art:artist')}`);
    type Shown = { document: { getElementById(id: string): { src: string; hidden: boolean } } };
    const shows = (part: string) => page.waitForFunction(part => {
      const art = (globalThis as unknown as Shown).document.getElementById('now-art');
      return !art.hidden && art.src.includes(part);
    }, part);
    await shows('/art/current');
    await shows('/art/artist');
    expect(asked).to.equal(2);
  });

  it('shows the cover while the artist\'s background is late, and the artist once it comes', async () => {
    const { page } = await open();
    let answerArtist = () => {};
    await page.route('**/art/artist?*', async route => {
      await new Promise<void>(resolve => { answerArtist = resolve; });
      await route.fulfill({ contentType: 'image/png', body: png(64, 64, [200, 60, 40]) });
    });
    await page.goto(`${base}/?style=${encodeURIComponent('--art-fade:0ms')}&background=artist`);
    type Drawn = { document: { querySelector(selector: string): { width: number; height: number; getContext(kind: string): { getImageData(x: number, y: number, w: number, h: number): { data: ArrayLike<number> } } } | null } };
    const redder = (red: boolean) => page.waitForFunction(red => {
      const canvas = (globalThis as unknown as Drawn).document.querySelector('#art canvas.shown:last-of-type');
      if (!canvas?.width) return false;
      const { data } = canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1);
      return (data[0] > data[2]) === red;
    }, red);
    await redder(false);
    answerArtist();
    await redder(true);
  });

  it('keeps still when the system asks for less motion, and moves all the same with --motion full', async () => {
    type Still = { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown): { animationName: string; transitionProperty: string } };
    const looks = (page: Page) => page.evaluate(() => {
      const root = globalThis as unknown as Still;
      return { art: root.getComputedStyle(root.document.querySelector('#art canvas')).animationName, line: root.getComputedStyle(root.document.querySelector('#lines .line')).transitionProperty };
    });
    const openWith = async (motion: string) => {
      const { page, problems } = await open();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(`${base}/?style=${encodeURIComponent(`--art-animation:sleeve-art-drift;--motion:${motion}`)}`);
      await page.waitForSelector('#art canvas.shown');
      await page.waitForSelector('#lines .line.current');
      expect(problems).to.deep.equal([]);
      return looks(page);
    };
    const still = await openWith('auto');
    expect(still.art).to.equal('none');
    expect(still.line).to.not.include('transform');
    const moving = await openWith('full');
    expect(moving.art).to.equal('sleeve-art-drift');
    expect(moving.line).to.include('transform');
  });

  it('keeps the artist\'s wide picture wide, and square where it turns', async () => {
    const { page } = await open();
    await page.route('**/art/artist?*', route => route.fulfill({ contentType: 'image/png', body: png(160, 90, [200, 60, 40]) }));
    type Drawn = { document: { querySelector(selector: string): { width: number; height: number; clientWidth: number; clientHeight: number } } };
    const drawn = async (animation: string) => {
      await page.goto(`${base}/?background=artist&style=${encodeURIComponent(`--art-fade:0ms;--art-scale:1;--art-size:320;--art-animation:${animation}`)}`);
      await page.waitForSelector('#art canvas.shown');
      return page.evaluate(() => {
        const { width, height, clientWidth, clientHeight } = (globalThis as unknown as Drawn).document.querySelector('#art canvas.shown');
        return [width, height, clientWidth, clientHeight];
      });
    };
    expect(await drawn('none')).to.deep.equal([320, 180, 1280, 720]);
    expect(await drawn('sleeve-art-drift')).to.deep.equal([320, 320, 1280, 1280]);
  });

  it('keeps the gallery\'s card away until its tour, or i, asks for it', async () => {
    let card = false, tell: (state: ReturnType<DemoControl['current']>) => void = () => {};
    const current = () => ({ index: 0, count: 2, name: 'pop', description: '', options: [], intervalMs: 1000, paused: !card, song: 'demo' as const, card });
    const demo: DemoControl = { current, onChange: listener => { tell = listener; return () => {}; }, step: () => {}, pause: () => {}, song: async () => {}, quit: () => {} };
    const stage = new DemoStage({ demo });
    await stage.open();
    const mine = base;
    base = new URL(stage.address).origin;
    try {
      const { page } = await open(new URL(stage.address).hash);
      await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('demo-name').textContent === 'pop');
      expect(await page.locator('#demo').isHidden()).to.equal(true);
      card = true;
      tell(current());
      await page.waitForSelector('#demo:not([hidden])');
      card = false;
      tell(current());
      await page.waitForSelector('#demo', { state: 'hidden' });
      await page.keyboard.press('i');
      await page.waitForSelector('#demo:not([hidden])');
      await page.close();
      pages = pages.filter(each => each !== page);
    } finally {
      base = mine;
      await stage.close();
    }
  });

  it('casts a gradient line\'s shadow from a copy right behind its words, with no filter but on the word sung', async () => {
    const { page, problems } = await open();
    const gradient = '#ff8040 #40a0ff';
    const style = (extra = '') => encodeURIComponent(`--lyrics-sung-color:${gradient};--lyrics-sung-glow:6px${extra}`);
    type Box = { left: number; top: number; width: number };
    type Node = { offsetParent: unknown; className: string; textContent: string; getBoundingClientRect(): Box };
    type Root = { document: { querySelectorAll(selector: string): Iterable<Node> }; getComputedStyle(node: Node): { filter: string } };
    const read = () => page.evaluate(() => {
      const root = globalThis as unknown as Root;
      const all = (selector: string) => Array.from(root.document.querySelectorAll(selector));
      const boxes = (selector: string) => all(selector).map(node => { const { left, top, width } = node.getBoundingClientRect(); return [left, top, width].map(Math.round); });
      return {
        words: boxes('.line:not(.current) .word'), ghosts: boxes('.line:not(.current) .shade .ghost'),
        filters: all('.line, .line.current .word:not(.singing) .fill').map(node => root.getComputedStyle(node).filter).filter(filter => filter !== 'none').length
      };
    });
    await page.goto(`${base}/?words=estimate&style=${style()}`);
    await page.waitForSelector('html.gradients.shaded .line.current .ghost');
    const shaded = await read();
    expect(shaded.words.length).to.be.greaterThan(0);
    expect(shaded.ghosts).to.deep.equal(shaded.words);
    expect(shaded.filters).to.equal(0);
    // Words that come in as they are sung have no shadow before they do: the filter's, of what shows
    await page.goto(`${base}/?words=estimate&style=${style(';--lyrics-ahead-opacity:0.2')}`);
    await page.waitForSelector('html.gradients:not(.shaded) .line.current .word');
    const plain = await read();
    expect(plain.ghosts).to.have.length(0);
    expect(plain.filters).to.be.greaterThan(0);
    expect(problems).to.deep.equal([]);
  });

  it('lets the glow of a word sung past the word\'s own box, in one color or a gradient', async () => {
    type Node = object;
    type Root = { document: { querySelectorAll(selector: string): Iterable<Node> }; getComputedStyle(node: Node): { filter: string; clipPath: string; overflow: string; textShadow: string } };
    const { page, problems } = await open();
    for (const [color, more] of [['#ff8040', ''], ['#ff8040 #40a0ff', '&lyrics-word-effects=spotlight']]) {
      await page.goto(`${base}/?words=estimate${more}&style=${encodeURIComponent(`--lyrics-sung-color:${color};--lyrics-sung-glow:6px`)}`);
      // Both read at once: the song goes on
      const styles = await (await page.waitForFunction(() => {
        const root = globalThis as unknown as Root;
        const [sung, singing] = ['.line.current .word:not(.singing, .ahead) .fill', '.line.current .word.singing .fill'].map(selector => {
          const [node] = Array.from(root.document.querySelectorAll(selector));
          if (!node) return null;
          const { filter, clipPath, overflow, textShadow } = root.getComputedStyle(node);
          return { filter, clipPath, overflow, textShadow };
        });
        return sung && singing ? { sung, singing } : null;
      })).jsonValue() as Record<'sung' | 'singing', { filter: string; clipPath: string; overflow: string; textShadow: string }>;
      // Three times the glow's width around the word
      expect(styles.sung.clipPath, color).to.match(/^inset\(-18px( |\))/);
      expect(styles.sung.overflow).to.equal('visible');
      // Its copy still slides in, so its edge hides what is not sung yet: the glow is a filter's
      expect(styles.singing).to.include({ overflow: 'hidden', textShadow: 'none' });
      expect(styles.singing.filter).to.contain('drop-shadow');
    }
    expect(problems).to.deep.equal([]);
  });

  it('casts no glow from a halo\'s box behind letters in a gradient', async () => {
    // By the still copy's text-shadow, and by the line's filter where words dim
    const shadows = async (style: string, copy: boolean) => {
      const { page } = await open(`?style=${encodeURIComponent(style)}`);
      await page.waitForSelector(`html${copy ? '.shaded' : ':not(.shaded)'}.gradients #lines .line.current`);
      return page.evaluate(() => {
        const root = globalThis as unknown as { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown): { filter: string; textShadow: string } };
        const shade = root.document.querySelector('#lines .line.current .shade');
        return (shade ? root.getComputedStyle(shade).textShadow : root.getComputedStyle(root.document.querySelector('#lines .line.current')).filter).split('rgb').length - 1;
      });
    };
    // The shadow's two and the glow; with a halo, only the shadow's
    for (const [more, copy] of [['', true], [';--lyrics-ahead-opacity:0.5', false]] as const) {
      expect(await shadows(`--lyrics-color:#89f7fe #66a6ff${more}`, copy)).to.equal(3);
      expect(await shadows(`--lyrics-color:#89f7fe #66a6ff;--lyrics-halo:0.6${more}`, copy)).to.equal(2);
    }
  });

  it('draws unsynced lyrics whole over a cover, not half faded', async () => {
    answer = { ...answer, best: { ...answer.best!, id: '2', lyrics: { synced: false, instrumental: false, lines: [{ time: null, text: 'one' }, { time: null, text: 'two' }] } } };
    await session.refresh();
    const { page, problems } = await open(`?style=${encodeURIComponent('--song-fade:0')}`);
    await classes(page, ['art'], problems);
    type Colored = { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown): { color: string } };
    await page.waitForSelector('#viewport.unsynced .line');
    await page.waitForFunction(() => {
      const root = globalThis as unknown as Colored;
      return root.getComputedStyle(root.document.querySelector('#lines .line')).color.startsWith('rgb(');
    });
    expect(problems).to.deep.equal([]);
  });

  it('leaves Ctrl+wheel to the browser, for its zoom', async () => {
    const { page } = await open();
    await page.waitForSelector('#lines .line.current');
    type Wheeled = { document: { getElementById(id: string): { dispatchEvent(event: unknown): boolean } }; WheelEvent: new (type: string, options: object) => { defaultPrevented: boolean } };
    const prevented = await page.evaluate(() => [true, false].map(ctrlKey => {
      const root = globalThis as unknown as Wheeled;
      const event = new root.WheelEvent('wheel', { deltaY: -50, ctrlKey, cancelable: true, bubbles: true });
      root.document.getElementById('viewport').dispatchEvent(event);
      return event.defaultPrevented;
    }));
    expect(prevented).to.deep.equal([false, true]);
  });

  it('changes how far a line is from the one sung without restyling its words', async () => {
    const { page } = await open('?words=estimate');
    await page.waitForSelector('#lines .line.current .word');
    type Away = { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown): { getPropertyValue(name: string): string } };
    const away = await page.evaluate(() => ['#lines .line:last-child', '#lines .line:last-child .word'].map(selector => {
      const root = globalThis as unknown as Away;
      return Number(root.getComputedStyle(root.document.querySelector(selector)).getPropertyValue('--away'));
    }));
    expect(away[0]).to.be.greaterThan(0);
    expect(away[1]).to.equal(0);
  });

  it('applies every setting an edit to style.css makes to an open page', async () => {
    const { page, problems } = await open('?now=full');
    await page.waitForSelector('#lines .line.current');
    await writeFile(path.join(dir, 'none.css'), ':root { --lyrics-halo: 0.5; --lyrics-background-blur: 6px; --lyrics-background-shape: ellipse; }');
    await classes(page, ['halo', 'lyrics-backdrop-blur'], problems);
    expect(await page.evaluate(() => (globalThis as unknown as { document: { documentElement: { dataset: Record<string, string> } } }).document.documentElement.dataset.lyricsBackgroundShape)).to.equal('ellipse');
    expect(problems).to.deep.equal([]);
  });

  it('keeps a bolder line on the anchor when it wraps to a row more as the line before gives one back', async () => {
    type Placed = { document: { querySelector(selector: string): { getBoundingClientRect(): { top: number; height: number; width: number } }; querySelectorAll(selector: string): ArrayLike<{ classList: { contains(name: string): boolean }; textContent: string }> } };
    // The same words on every line, in an area as wide as they need at the normal weight and not at the bold one
    const text = 'many words that only just fit in one row of this';
    const best = answer.best!;
    answer = { ...answer, best: { ...best, lyrics: { ...best.lyrics, lines: Array.from({ length: 12 }, (_, at) => ({ time: at * 2000, text })) } } };
    await session.refresh();
    const style = `&style=${encodeURIComponent('--lyrics-weight:300;--lyrics-current-weight:900;--lyrics-margin:0px')}`;
    const rows = (page: Page) => page.evaluate(() => {
      const { document } = globalThis as unknown as Placed;
      return [document.querySelector('#lines .line.current').getBoundingClientRect().height, document.querySelector('#lines .line:not(.current)').getBoundingClientRect().height];
    });
    player.set({ ...player.current()!, state: 'paused', positionMs: 5000, at: monotonic(), changedAt: monotonic() });
    const { page } = await open(`?instance=bold&lyrics-area=1200x720%2B0%2B0${style}`);
    await page.waitForSelector('#lines .line.current');
    let found = false;
    for (let width = 1200; width > 300 && !found; width -= 60) {
      await display({ instance: 'bold', lyricsArea: `${width}x720+0+0` });
      await page.waitForTimeout(250);
      const [current, other] = await rows(page);
      found = current > other * 1.5;
    }
    expect(found, 'no width wraps the bold line alone').to.equal(true);
    // On to the next line: the one before gives its row back
    player.set({ ...player.current()!, state: 'paused', positionMs: 7000, at: monotonic(), changedAt: monotonic() });
    await page.waitForTimeout(2000);
    const off = await page.evaluate(() => {
      const { document } = globalThis as unknown as Placed;
      const box = document.querySelector('#viewport').getBoundingClientRect();
      const line = document.querySelector('#lines .line.current').getBoundingClientRect();
      return line.top + line.height / 2 - (box.top + box.height * 0.42);
    });
    expect(Math.abs(off)).to.be.below(3);
  });

  it('colors its messages for a light background', async () => {
    answer = { ...answer, best: null, candidates: [] };
    await session.refresh();
    const { page } = await open(`?background=${encodeURIComponent('#f5f5f5')}`);
    await page.waitForSelector('#message:not(:empty)');
    await classes(page, ['solid'], []);
    await page.waitForFunction(() => {
      const root = globalThis as unknown as { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown): { color: string } };
      const channels = root.getComputedStyle(root.document.querySelector('#message')).color.match(/[\d.]+/g)!.map(Number);
      return channels.slice(0, 3).every(channel => channel < 80) && channels[3] >= 0.6;
    });
  });

  it('works the text\'s colors out again when the cover\'s dim or opacity changes live', async () => {
    const white = png(64, 64, [255, 255, 255]);
    coverFetch = async () => new Response(white, { headers: { 'Content-Type': 'image/png' } });
    player.set({ ...player.current()!, at: monotonic(), changedAt: monotonic(), track: { key: 'spotify:track:1', artist: 'Artist', title: 'Title', artUrl: 'https://i.scdn.co/image/1', durationMs: 60_000 } });
    const { page, problems } = await open('?instance=dimmed');
    await classes(page, ['art'], problems);
    const text = (wanted: 'light' | 'dark') => page.waitForFunction(wanted => {
      const root = globalThis as unknown as { document: { documentElement: unknown }; getComputedStyle(element: unknown): { getPropertyValue(name: string): string } };
      const red = Number.parseInt(root.getComputedStyle(root.document.documentElement).getPropertyValue('--overlay-text'), 10);
      return wanted === 'dark' ? red < 80 : red > 180;
    }, wanted);
    await text('light');
    await display({ instance: 'dimmed', style: { '--art-dim': '0', '--art-opacity': '1' } });
    await text('dark');
    await display({ instance: 'dimmed', style: { '--art-dim': '0.8' } });
    await text('light');
  });

  it('says how it looks, which is saved as a preset and gives the same look', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-shown-')), socket = path.join(dir, 's.sock');
    const unix = new SleeveDaemon(session, { port: 0, socketPath: socket });
    await unix.listen();
    const page = await browser!.newPage();
    const lines: string[] = [];
    const io = { out: (text: string) => void lines.push(text), err: (text: string) => void lines.push(text) };
    const looks = async () => {
      const client = await DaemonClient.connect(socket);
      const reply = await client!.send({ type: 'looks' });
      client!.close();
      return reply.data as PageLook[];
    };
    try {
      await page.goto(`http://127.0.0.1:${unix.port}/?instance=mine&mode=overlay&lyrics-align=right&style=--lyrics-scale:1.5`);
      for (const end = Date.now() + STEP_MS; !(await looks()).length && Date.now() < end;) await page.waitForTimeout(100);
      unix.display({ instance: 'mine', words: 'pop', style: { '--lyrics-weight': '600' } });
      for (const end = Date.now() + STEP_MS; (await looks())[0].look.words !== 'pop' && Date.now() < end;) await page.waitForTimeout(100);
      const [shown] = await looks();
      expect(shown).to.deep.include({ instance: 'mine', mode: 'overlay' });
      expect(shown.look).to.deep.include({ align: 'right', words: 'pop', background: 'transparent', preset: 'lyrics', style: { '--lyrics-scale': '1.5', '--lyrics-weight': '600' } });
      expect(await presetsSaveShownCommand('as-shown', { socket }, io)).to.equal(0);
      const saved = allPresets().find(({ name }) => name === 'as-shown')!;
      await applyLook(lookOf(saved), { socket, instance: 'mine' });
      await page.waitForTimeout(1500);
      expect((await looks())[0].look).to.deep.equal(shown.look);
      expect(await presetsSaveShownCommand('as-shown', { socket }, io).catch(error => error.message)).to.include('--force');
      expect(await presetsSaveShownCommand('other', { socket, page: 'nope' }, io).catch(error => error.message)).to.include('mine');
    } finally {
      deletePreset('as-shown');
      await page.close();
      await unix.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('goes on after a frame that throws, saying so once', async () => {
    type Broken = { getComputedStyle: (...args: unknown[]) => unknown; document: { querySelector(selector: string): { textContent: string } | null } };
    const { page, problems } = await open();
    await page.waitForSelector('#lines .line.current');
    // Every frame for a while (the settings are read once a second) throws, then not
    await page.evaluate(() => {
      const root = globalThis as unknown as Broken;
      const real = root.getComputedStyle;
      root.getComputedStyle = () => { throw new Error('broken for the test'); };
      setTimeout(() => { root.getComputedStyle = real; }, 1500);
    });
    const current = () => page.evaluate(() => (globalThis as unknown as Broken).document.querySelector('#lines .line.current')?.textContent ?? '');
    // A frame has thrown (the settings are read once a second)
    await until(() => problems.length > 0, 3000);
    const before = await current();
    // and the lines still go on to the next (one every 2 s)
    await page.waitForFunction(before => (globalThis as unknown as Broken).document.querySelector('#lines .line.current')?.textContent !== before, before, { timeout: 5000 });
    expect(problems).to.have.length(1);
    expect(problems[0]).to.match(/^warning: sleeve: a frame failed/);
  });

  it('opens the picker with p, lists the candidates, and picks the one clicked', async () => {
    const other: ScoredCandidate = { ...answer.best!, id: '2', score: 0.8 };
    answer = { ...answer, candidates: [answer.best!, other] };
    const picked: string[] = [];
    session.pick = async ref => { picked.push(`${ref.provider}:${ref.id}`); return other; };
    const { page, problems } = await open();
    await page.waitForSelector('#lines .line.current');
    await page.keyboard.press('p');
    await page.waitForSelector('#picker:not([hidden]) #candidates li:not(.loading)');
    expect(await page.locator('#candidates li').count()).to.equal(2);
    expect(await page.locator('#candidates li.shown').count()).to.equal(1);
    await page.locator('#candidates li').nth(1).click();
    await page.waitForSelector('#picker[hidden]', { state: 'attached' });
    await until(() => picked.length === 1);
    expect(picked).to.deep.equal(['lrclib:2']);
    await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('toast').textContent === 'Picked lrclib:2');
    // Escape closes it without picking
    await page.keyboard.press('p');
    await page.waitForSelector('#picker:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#picker[hidden]', { state: 'attached' });
    expect(picked).to.have.length(1);
    expect(problems).to.deep.equal([]);
  });

  it('seeks to the start of a line clicked', async () => {
    const { page, problems } = await open();
    await page.waitForSelector('#lines .line.current');
    // Line 8 starts at 14 s
    await page.locator('#lines .line').nth(7).click();
    await until(() => player.seeks.length === 1);
    expect(player.seeks).to.deep.equal([14_000]);
    await page.waitForFunction(() => (globalThis as unknown as { document: { querySelector(selector: string): { textContent: string } | null } }).document.querySelector('#lines .line.current')?.textContent?.includes('line 8') ?? false);
    expect(problems).to.deep.equal([]);
  });

  it('scrolls back through the lyrics with the wheel, and returns to the line playing', async () => {
    // Well into the song, with lines enough above the current one to scroll back through (at on the players' clock)
    player.set({ ...player.current()!, positionMs: 14_000, at: monotonic(), changedAt: monotonic() });
    const { page, problems } = await open();
    await page.waitForSelector('#lines .line.current');
    const shift = () => page.evaluate(() => {
      const box = (globalThis as unknown as { document: { getElementById(id: string): { style: { transform: string } } } }).document.getElementById('lines');
      return Number(/translate3d\(0(?:px)?, (-?[\d.]+)px/.exec(box.style.transform)?.[1] ?? NaN);
    });
    await page.waitForTimeout(300);
    const playing = await shift();
    await page.locator('#lines .line.current').hover();
    await page.mouse.wheel(0, -400);
    // Earlier lines come into view: the lines move down
    await page.waitForFunction(playing => {
      const box = (globalThis as unknown as { document: { getElementById(id: string): { style: { transform: string } } } }).document.getElementById('lines');
      return Number(/translate3d\(0(?:px)?, (-?[\d.]+)px/.exec(box.style.transform)?.[1] ?? NaN) > playing + 100;
    }, playing);
    // Back after a while on its own (the line playing has moved on meanwhile, so only near where it was)
    await page.waitForFunction(playing => {
      const box = (globalThis as unknown as { document: { getElementById(id: string): { style: { transform: string } } } }).document.getElementById('lines');
      return Number(/translate3d\(0(?:px)?, (-?[\d.]+)px/.exec(box.style.transform)?.[1] ?? NaN) < playing + 100;
    }, playing, { timeout: 15_000 });
    expect(Number.isFinite(await shift())).to.equal(true);
    expect(problems).to.deep.equal([]);
  });

  it('says it is waiting for sleeved while it is gone, and follows it back', async () => {
    const { page, problems } = await open();
    await page.waitForSelector('#lines .line.current');
    const port = daemon.port!;
    await daemon.close();
    await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('message').textContent.includes('Waiting for sleeved'));
    daemon = new SleeveDaemon(session, { port, socketPath: null, renderer: new StaticFiles(SOURCE_ROOT, path.join(dir, 'none.css')) });
    await daemon.listen();
    await page.waitForSelector('#lines .line.current', { timeout: 10_000 });
    // Only what being gone itself caused: the socket refused while sleeved was down
    expect(problems.filter(problem => !/WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource/.test(problem))).to.deep.equal([]);
  });

  it('cuts from one song to the next with --song-fade 0', async () => {
    type Faded = { document: { getElementById(id: string): { textContent: string; getAnimations(): unknown[] } } };
    const { page, problems } = await open(`?now=full&style=${encodeURIComponent('--song-fade:0')}`);
    await page.waitForFunction(() => (globalThis as unknown as Faded).document.getElementById('title').textContent === 'Title');
    await page.waitForSelector('#now-art:not([hidden])');
    player.set({ ...player.current()!, at: monotonic(), changedAt: monotonic(), track: { key: '/m/other.mp3', artist: 'Other Artist', title: 'Other', file: '/m/other.mp3', durationMs: 60_000 } });
    await page.waitForFunction(() => (globalThis as unknown as Faded).document.getElementById('title').textContent === 'Other');
    // No dip (a color transition from the page's first theme may still be running)
    expect(await page.evaluate(() => (globalThis as unknown as { document: { getElementById(id: string): { getAnimations(): Array<{ effect: { getKeyframes(): Array<Record<string, unknown>> } | null }> } } }).document
      .getElementById('status').getAnimations().filter(animation => animation.effect?.getKeyframes().some(frame => 'filter' in frame)).length)).to.equal(0);
    expect(problems).to.deep.equal([]);
  });

  it('lays a veil behind the lyrics area alone, colors the lyrics for it and drops the scrim', async () => {
    const { page, problems } = await open(`?lyrics-area=${HALF}&lyrics-background=${encodeURIComponent('#f0f0f0e6')}&style=${encodeURIComponent('--lyrics-background-radius:12px;--lyrics-art-size:512;--lyrics-art-blur:0')}`);
    await page.waitForSelector('#lyrics-backdrop', { state: 'visible' });
    await classes(page, ['art', 'lyrics-backdrop', 'themed'], problems);
    const box = await page.locator('#lyrics-backdrop').boundingBox();
    expect(box).to.deep.include({ x: 0, width: 640, height: 720 });
    expect(await computed(page, '#lyrics-backdrop', ['backgroundColor', 'borderTopLeftRadius'])).to.deep.equal({ backgroundColor: 'rgba(240, 240, 240, 0.9)', borderTopLeftRadius: '12px' });
    // A light veil: dark text for the lyrics, while the panel keeps the light text the window's dark cover gives it
    for (let tries = 0; (await computed(page, '#lyrics-area', ['--overlay-text']))['--overlay-text'] !== '18, 21, 28'; tries++) {
      if (tries > 50) throw new Error(`the lyrics kept ${JSON.stringify(await computed(page, '#lyrics-area', ['--overlay-text']))}`);
      await page.waitForTimeout(100);
    }
    expect((await computed(page, '#status', ['--overlay-text']))['--overlay-text']).to.equal('244, 246, 251');
    // No cover of its own for a veil, whatever its look says
    expect(await page.locator('#lyrics-art canvas').count()).to.equal(0);
    expect(await page.evaluate(() => (globalThis as unknown as { document: { documentElement: { classList: { contains(name: string): boolean } } } }).document.documentElement.classList.contains('scrim'))).to.equal(false);
    expect(problems).to.deep.equal([]);
  });

  it('fades each part by its own opacity, and the backgrounds by their alpha', async () => {
    // Held where it is: on a slow machine the line would be sung out, or changing, before the page is read
    player.set({ ...player.current()!, state: 'paused', positionMs: 5000, at: monotonic(), rate: 0, changedAt: monotonic() });
    const style = '--lyrics-opacity:0.9;--lyrics-current-opacity:0.8;--lyrics-coming-opacity:0.7;--lyrics-past-opacity:60%;--lyrics-background-opacity:0.5;'
      + '--background-opacity:0.5;--now-opacity:0.6;--now-cover-opacity:0.5;--now-text-opacity:0.4;--lyrics-current-glow:8px;--lyrics-glow-opacity:0.5';
    const { page, problems } = await open(`?now=card&lyrics-area=${HALF}&background=${encodeURIComponent('#102030')}&lyrics-background=${encodeURIComponent('#f0f0f0e6')}&style=${encodeURIComponent(style)}`);
    await page.waitForSelector('#now-art:not([hidden])');
    await page.waitForSelector('#lines .line.past');
    await page.waitForSelector('#lines .line.current');
    // Past the lines' own fade in
    await page.waitForTimeout(400);
    const opacity = async (selector: string) => (await computed(page, selector, ['opacity'])).opacity;
    expect(await opacity('#viewport')).to.equal('0.9');
    expect(await opacity('#lines .line.current')).to.equal('0.8');
    expect(await opacity('#lines .line.current ~ .line')).to.equal('0.7');
    expect(await opacity('#lines .line.past')).to.equal('0.6');
    expect(await opacity('#status')).to.equal('0.6');
    expect(await opacity('#now-art')).to.equal('0.5');
    expect(await opacity('#now-text')).to.equal('0.4');
    // The backgrounds: their alpha halved, not the element (so the text over them keeps its own)
    expect((await computed(page, '#lyrics-backdrop', ['backgroundColor'])).backgroundColor).to.equal('rgba(240, 240, 240, 0.45)');
    expect((await computed(page, 'html', ['backgroundColor'])).backgroundColor).to.equal('rgba(16, 32, 48, 0.5)');
    // The glow at half its alpha, once its transition is over
    let glow = '';
    for (let tries = 0; !/0\.3\) 0px 0px 8px$/.test(glow) && tries < 40; tries++) {
      if (tries) await page.waitForTimeout(100);
      glow = (await computed(page, '#lines .line.current', ['textShadow'])).textShadow;
    }
    expect(glow, glow).to.match(/0\.3\) 0px 0px 8px$/);
    expect(problems).to.deep.equal([]);
  });

  it('softens the backings: an ellipse, a blur behind it, and a halo on each line', async () => {
    const style = '--lyrics-background-shape:ellipse;--lyrics-background-edge:40%;--lyrics-background-blur:8px;--lyrics-halo:0.5;--lyrics-halo-size:0.3em';
    const { page, problems } = await open(`?lyrics-area=${HALF}&lyrics-background=${encodeURIComponent('#000000b0')}&style=${encodeURIComponent(style)}`);
    await page.waitForSelector('#lyrics-backdrop', { state: 'visible' });
    await page.waitForSelector('#lines .line.current > .halo > .text');
    const backdrop = await computed(page, '#lyrics-backdrop', ['maskImage']);
    expect(backdrop.maskImage).to.match(/^radial-gradient\(closest-side, rgb\(0, 0, 0\) calc\(60%\)|^radial-gradient\(closest-side, rgb\(0, 0, 0\) 60%/);
    expect((await computed(page, '#lyrics-frost', ['backdropFilter'])).backdropFilter).to.match(/^blur\(8px\)/);
    const halo = await computed(page, '#lines .line.current > .halo', ['backgroundColor', 'boxShadow', 'boxDecorationBreak']);
    expect(halo.backgroundColor).to.match(/^rgba\(\d+, \d+, \d+, 0\.5\)$/);
    expect(halo.boxShadow).to.match(/0\.5\) 0px 0px \d+(\.\d+)?px \d+(\.\d+)?px$/);
    expect(problems).to.deep.equal([]);
  });

  it('fades the lyrics out with an ellipse behind them, or any shape when asked, and not with --lyrics-mask off', async () => {
    type Mask = { getComputedStyle(element: unknown): { maskImage: string }; document: { getElementById(id: string): unknown } };
    const mask = (page: Page, wanted: string) => page.waitForFunction(expected => {
      const root = globalThis as unknown as Mask;
      const image = root.getComputedStyle(root.document.getElementById('lyrics-fade')).maskImage;
      return image.startsWith(expected) ? image : null;
    }, wanted).then(async handle => (await handle.jsonValue())!);
    const { page, problems } = await open(`?instance=mask&lyrics-area=${HALF}&lyrics-background=${encodeURIComponent('#000000b0')}&style=${encodeURIComponent('--lyrics-background-shape:ellipse;--lyrics-mask-edge:30%;--lyrics-anchor:60%;--lyrics-margin:100px')}`);
    await page.waitForSelector('#lines .line.current');
    expect(await mask(page, 'radial-gradient(closest-side')).to.match(/rgb\(0, 0, 0\) (calc\()?70%.*rgba\(0, 0, 0, 0\) 100%\)$/);
    expect((await page.locator('#lines').boundingBox())!.x).to.equal(100);
    // The line sung with its middle 60% down
    await page.waitForFunction(() => {
      const line = (globalThis as unknown as { document: { querySelector(selector: string): { getBoundingClientRect(): { top: number; bottom: number } } | null } }).document.querySelector('#lines .line.current')?.getBoundingClientRect();
      return line && Math.abs((line.top + line.bottom) / 2 - 432) < 5;
    });
    await display({ instance: 'mask', style: { '--lyrics-mask': 'off' } });
    await mask(page, 'none');
    await display({ instance: 'mask', style: { '--lyrics-mask': 'on', '--lyrics-background-shape': 'rect' } });
    await mask(page, 'linear-gradient(to right');
    await display({ instance: 'mask', style: { '--lyrics-mask': 'auto', '--lyrics-background-mask': 'linear-gradient(to left, #000 45%, transparent)' } });
    await mask(page, 'linear-gradient(to left');
    // With nothing behind them there is nothing to fade with
    await display({ instance: 'mask', lyricsBackground: 'none' });
    await mask(page, 'none');
    // A gradient alone is a background to fade with, and the fade's edge is set by hand
    await display({ instance: 'mask', style: { '--lyrics-background-gradient': 'linear-gradient(#000000c0, #00000000)', '--lyrics-mask-edge': '12%', '--lyrics-mask': 'on' } });
    await classes(page, ['lyrics-backdrop', 'lyrics-masked'], problems);
    await page.waitForFunction(() => {
      const root = globalThis as unknown as Styled;
      return (root.getComputedStyle(root.document.querySelector('#lyrics-fade')) as unknown as { getPropertyValue(name: string): string }).getPropertyValue('--edge').trim() === '12%';
    });
    await display({ instance: 'mask', reset: true });
    expect(problems).to.deep.equal([]);
  });

  it('blends the lyrics background and the panel\'s in: a gradient, a border, shadows out and in, frosted glass', async () => {
    const look = (part: string) => `--${part}-background-gradient:linear-gradient(160deg, #f0f0f0, #e0e0e0);--${part}-background-border:1px solid #ffffff40;--${part}-background-shadow:0 10px 30px #000000c0;`
      + `--${part}-background-inner-shadow:0 0 20px #000000;--${part}-background-blur:6px;--${part}-background-saturate:1.5;--${part}-background-opacity:0.8;--${part}-background-falloff:smooth`;
    const { page, problems } = await open(`?now=full&now-position=bottom-right&lyrics-area=${HALF}&lyrics-background=${encodeURIComponent('#00000000')}&style=${encodeURIComponent(`${look('lyrics')};${look('now')}`)}`);
    await classes(page, ['lyrics-backdrop', 'now-backed', 'lyrics-smooth', 'now-smooth'], problems);
    for (const [wrap, fill, frost] of [['#lyrics-pool', '#lyrics-backdrop', '#lyrics-frost'], ['#now-backdrop', '#now-fill', '#now-frost']]) {
      expect((await computed(page, wrap, ['filter'])).filter, wrap).to.match(/^drop-shadow\(rgba\(0, 0, 0, 0\.75\d*\) 0px 10px 30px\)$/);
      expect(await computed(page, frost, ['display', 'backdropFilter']), frost).to.deep.equal({ display: 'block', backdropFilter: 'blur(6px) saturate(1.5) brightness(1)' });
      const after = await page.evaluate(selector => {
        const root = globalThis as unknown as Styled;
        const style = root.getComputedStyle(root.document.querySelector(selector), '::after');
        return [style.backgroundImage, style.borderTopWidth, style.boxShadow, style.opacity];
      }, fill);
      expect(after, fill).to.deep.equal(['linear-gradient(160deg, rgb(240, 240, 240), rgb(224, 224, 224))', '1px', 'rgb(0, 0, 0) 0px 0px 20px 0px inset', '0.8']);
    }
    // The light gradients are counted under the text: dark letters on both
    for (const selector of ['#lyrics-area', '#status']) {
      await page.waitForFunction(wanted => {
        const root = globalThis as unknown as Styled;
        return (root.getComputedStyle(root.document.querySelector(wanted)) as unknown as { getPropertyValue(name: string): string }).getPropertyValue('--overlay-text').trim() === '18, 21, 28';
      }, selector);
    }
    expect(problems).to.deep.equal([]);
  });

  it('blends the lyrics background with the window, and takes the flicker, jitter, type and focus effects', async () => {
    const { page, problems } = await open(`?words=estimate&instance=fx&lyrics-area=${HALF}&lyrics-background=${encodeURIComponent('#80808080')}&lyrics-word-effects=flicker,jitter,type,focus&style=${encodeURIComponent('--lyrics-background-blend:multiply')}`);
    await page.waitForSelector('#lines .line.current .word.singing');
    expect((await computed(page, '#lyrics-behind', ['mixBlendMode'])).mixBlendMode).to.equal('multiply');
    expect(await page.locator('#lyrics-behind').boundingBox()).to.deep.equal(await page.locator('#lyrics-area').boundingBox());
    // The line after the one sung a step away, the one after two
    const away = await page.evaluate(() => Array.from((globalThis as unknown as { document: { querySelectorAll(selector: string): ArrayLike<{ style: { getPropertyValue(name: string): string } }> } }).document.querySelectorAll('#lines .line.current ~ .line')).slice(0, 2).map(line => line.style.getPropertyValue('--away')));
    expect(away).to.deep.equal(['1', '2']);
    await page.waitForFunction(() => {
      const root = globalThis as unknown as { document: { querySelector(selector: string): { getAnimations(): Array<{ effect: { getKeyframes(): Array<Record<string, unknown>> } }> } | null }; getComputedStyle(element: unknown): Record<string, string> };
      const word = root.document.querySelector('#lines .line.current .word.singing');
      const ahead = root.document.querySelector('#lines .line.current .word.ahead');
      const frames = word?.getAnimations().flatMap(animation => animation.effect.getKeyframes()) ?? [];
      return word && ahead && root.getComputedStyle(word)['webkitTextFillColor'] === 'rgba(0, 0, 0, 0)' && root.getComputedStyle(ahead)['opacity'] === '0'
        && frames.some(frame => 'translate' in frame) && frames.some(frame => 'opacity' in frame);
    });
    expect(problems).to.deep.equal([]);
  });

  it('takes the lettering, the other lines\' look, and an opacity for every part of the panel', async () => {
    const style = '--lyrics-font:Georgia, serif;--lyrics-font-style:italic;--lyrics-case:uppercase;--lyrics-letter-spacing:2px;--lyrics-outline:2px #000000;--lyrics-rest-blur:3px;--lyrics-tilt:20deg;'
      + '--lyrics-current-background:#ff000080;--now-title-opacity:0.9;--now-artist-opacity:0.7;--now-album-opacity:0.6;--now-source-opacity:0.5;--now-seek-opacity:0.4;--now-times-opacity:0.3;--now-badge-opacity:0.2;'
      + '--now-cover-radius:50%;--now-cover-spin:8s;--art-vignette:0.5';
    const { page, problems } = await open(`?now=full&style=${encodeURIComponent(style)}`);
    await page.waitForSelector('#lines .line.current');
    await classes(page, ['rest-blur', 'lyrics-tilted', 'playing', 'art'], problems);
    expect(await computed(page, '#lines .line.current', ['fontFamily', 'fontStyle', 'textTransform', 'letterSpacing', 'webkitTextStrokeWidth', 'filter']))
      .to.deep.equal({ fontFamily: 'Georgia, serif', fontStyle: 'italic', textTransform: 'uppercase', letterSpacing: '2px', webkitTextStrokeWidth: '2px', filter: 'none' });
    expect((await computed(page, '#lines .line.current', ['backgroundColor'])).backgroundColor).to.equal('rgba(255, 0, 0, 0.5)');
    expect((await computed(page, '#lines .line:not(.current)', ['filter'])).filter).to.equal('blur(3px)');
    expect((await computed(page, '#viewport', ['transform'])).transform).to.match(/^matrix3d/);
    for (const [selector, opacity] of [['#title', '0.9'], ['#artist', '0.7'], ['#album', '0.6'], ['#source', '0.5'], ['#seek', '0.4'], ['#times', '0.3'], ['#sync-badge', '0.2']]) {
      expect((await computed(page, selector, ['opacity'])).opacity, selector).to.equal(opacity);
    }
    expect(await computed(page, '#now-art', ['borderTopLeftRadius', 'animationName', 'animationPlayState'])).to.deep.equal({ borderTopLeftRadius: '50%', animationName: 'sleeve-now-spin', animationPlayState: 'running' });
    // The record stops with the music
    player.set({ ...player.current()!, state: 'paused', at: monotonic(), changedAt: monotonic() });
    await page.waitForSelector('html:not(.playing)');
    expect((await computed(page, '#now-art', ['animationPlayState'])).animationPlayState).to.equal('paused');
    expect(problems).to.deep.equal([]);
  });

  it('draws the cover behind the lyrics alone, sized by their area, when the window shows none', async () => {
    const { page, problems } = await open(`?background=transparent&lyrics-area=${HALF}&lyrics-background=cover`);
    await page.waitForSelector('#lyrics-art.art canvas.shown');
    // The window's own layer stays empty: one layer drawn
    expect(await page.locator('#art canvas').count()).to.equal(0);
    expect(await page.locator('#art').getAttribute('class')).to.equal('art-layer');
    // --art-scale (1.6) times the area's longer side (720), centered in it
    const canvas = await page.locator('#lyrics-art canvas.shown').boundingBox();
    expect(canvas!.width).to.be.closeTo(1152, 1);
    expect(canvas!.x + canvas!.width / 2).to.be.closeTo(320, 1);
    expect(await page.locator('#lyrics-art').getAttribute('class')).to.include('opaque');
    expect(problems).to.deep.equal([]);
  });

  it('gives the lyrics a cover of their own beside the window\'s, with its own look and shader', async () => {
    const style = '--lyrics-art-animation:sleeve-art-flow;--lyrics-art-blur:0;--lyrics-art-size:512;--lyrics-flow-resolution:0.5';
    const { page, problems } = await open(`?lyrics-area=${HALF}&lyrics-background=${encodeURIComponent('cover@0.8')}&style=${encodeURIComponent(style)}`);
    await page.waitForSelector('#lyrics-art.flow.art canvas.flow');
    await page.waitForSelector('#art.art canvas.shown');
    // The window keeps its still, blurred cover; only the lyrics' layer runs the shader, at half the area's size
    expect(await page.locator('#art canvas.flow').count()).to.equal(0);
    const size = await page.evaluate(() => {
      const flow = (globalThis as unknown as { document: { querySelector(selector: string): { width: number; height: number } } }).document.querySelector('#lyrics-art canvas.flow');
      return [flow.width, flow.height];
    });
    expect(size).to.deep.equal([320, 360]);
    expect(await computed(page, '#lyrics-art', ['opacity', '--art-blur', '--art-size'])).to.deep.equal({ opacity: '0.8', '--art-blur': '0', '--art-size': '512' });
    expect((await computed(page, '#art', ['--art-blur']))['--art-blur']).to.equal('6');
    expect(problems).to.deep.equal([]);
  });

  // A display change sent to sleeved, as sleeve ctl display does; scoped to an instance, so other cases never see it
  async function display(change: Record<string, unknown>): Promise<void> {
    const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/ws`);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    const reply = new Promise<{ ok: boolean; error?: string }>(resolve => {
      socket.onmessage = event => {
        const message = JSON.parse(String(event.data));
        if (message.type === 'reply' && message.id === 1) resolve(message);
      };
    });
    socket.send(JSON.stringify({ type: 'display', id: 1, ...change }));
    const answer = await reply;
    socket.close();
    if (!answer.ok) throw new Error(`display refused: ${answer.error}`);
  }

  it('takes a change that replaces its start options, and has them back on a reset', async () => {
    const { page, problems } = await open('?instance=swap&now=card&lyrics-align=right&lyrics-words=pop');
    await page.waitForSelector('html[data-now="card"][data-lyrics-align="right"][data-lyrics-words="pop"]');
    await display({ instance: 'swap', words: 'underline', replace: true });
    await page.waitForSelector('html[data-now="minimal"][data-lyrics-align="left"][data-lyrics-words="underline"]');
    await display({ instance: 'swap', align: 'center' });
    await page.waitForSelector('html[data-now="minimal"][data-lyrics-align="center"][data-lyrics-words="underline"]');
    await display({ instance: 'swap', reset: true });
    await page.waitForSelector('html[data-now="card"][data-lyrics-align="right"][data-lyrics-words="pop"]');
    expect(problems).to.deep.equal([]);
  });

  it('turns the lyrics background on and off live, never drawing the window\'s cover again', async () => {
    const { page, problems } = await open(`?instance=live&lyrics-area=${HALF}`);
    let fetched = 0;
    page.on('request', request => {
      if (request.url().includes('/art/current')) fetched++;
    });
    await page.waitForSelector('#art canvas.shown');
    fetched = 0;
    type Marked = { document: { querySelector(selector: string): { dataset: Record<string, string> } | null; querySelectorAll(selector: string): { length: number } } };
    // The window's canvas, marked, so a redraw (a new canvas cross-fading over it) shows
    await page.evaluate(() => { (globalThis as unknown as Marked).document.querySelector('#art canvas.shown')!.dataset.first = 'yes'; });
    const windowCanvases = () => page.evaluate(() => {
      const root = (globalThis as unknown as Marked).document;
      return [root.querySelectorAll('#art canvas').length, root.querySelector('#art canvas.shown')?.dataset.first ?? null];
    });
    await display({ instance: 'live', lyricsBackground: 'cover' });
    await page.waitForSelector('#lyrics-art.art canvas.shown');
    expect(await windowCanvases()).to.deep.equal([1, 'yes']);
    await display({ instance: 'live', lyricsBackground: 'none' });
    await page.waitForSelector('#lyrics-backdrop', { state: 'hidden' });
    await page.waitForFunction(() => !(globalThis as unknown as { document: { querySelector(selector: string): { classList: { contains(name: string): boolean } } } }).document.querySelector('#lyrics-art')!.classList.contains('art'));
    expect(await windowCanvases()).to.deep.equal([1, 'yes']);
    // Fetched once for the window, and never again for the lyrics
    expect(fetched).to.equal(0);
    await display({ instance: 'live', reset: true });
    expect(problems).to.deep.equal([]);
  });

  it('keeps the panel\'s cover through a style change, and asks for it again only when it comes back into the panel', async () => {
    const { page, problems } = await open('?instance=thumb&now=card&now-position=center');
    await page.waitForSelector('#now-art:not([hidden])');
    // Counts each time the cover is hidden or its source set again: a blink and a reload
    type Watched = { blinks: number; MutationObserver: new (callback: () => void) => { observe(target: unknown, options: unknown): void }; document: { getElementById(id: string): { hidden: boolean; getBoundingClientRect(): { width: number } } } };
    await page.evaluate(() => {
      const root = globalThis as unknown as Watched;
      root.blinks = 0;
      const art = root.document.getElementById('now-art');
      new root.MutationObserver(() => { if (art.hidden) root.blinks++; }).observe(art, { attributes: true, attributeFilter: ['hidden', 'src'] });
    });
    await display({ instance: 'thumb', style: { '--now-scale': '1.5' } });
    await page.waitForFunction(() => (globalThis as unknown as Watched).document.getElementById('now-art').getBoundingClientRect().width > 300);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (globalThis as unknown as Watched).blinks)).to.equal(0);
    // Out of the panel (lyrics alone) and back: shown again
    await display({ instance: 'thumb', preset: 'lyrics' });
    await page.waitForSelector('#now-art', { state: 'hidden' });
    await display({ instance: 'thumb', preset: 'card' });
    await page.waitForSelector('#now-art:not([hidden])');
    await display({ instance: 'thumb', reset: true });
    expect(problems).to.deep.equal([]);
  });

  // The current line's words as the page draws them: each --fill, whether it lifts (.singing), and what lies under it
  type WordRoot = { document: { querySelectorAll(selector: string): ArrayLike<{ style: { getPropertyValue(name: string): string }; classList: { contains(name: string): boolean } }> }; getComputedStyle(element: unknown, pseudo?: string): { content: string; display: string; transform: string } };
  const currentWords = (page: Page) => page.evaluate(() => {
    const root = globalThis as unknown as WordRoot;
    return Array.from(root.document.querySelectorAll('#lines .line.current .word')).map(word => ({
      fill: Number(word.style.getPropertyValue('--fill') || 0),
      singing: word.classList.contains('singing'),
      bar: root.getComputedStyle(word, '::after').content !== 'none',
      copy: root.getComputedStyle((word as unknown as { querySelector(selector: string): unknown }).querySelector('.fill')).display
    }));
  });
  const wordsShown = (page: Page) => page.waitForFunction(() => {
    const words = Array.from((globalThis as unknown as WordRoot).document.querySelectorAll('#lines .line.current .word'));
    return words.some(word => Number(word.style.getPropertyValue('--fill') || 0) > 0);
  });

  it('fills the words of the current line in each --lyrics-words style, and none of them for none', async () => {
    // Held where it is: on a slow machine the line would be sung out, or changing, before the page is read
    player.set({ ...player.current()!, state: 'paused', positionMs: 5000, at: monotonic(), rate: 0, changedAt: monotonic() });
    // Estimated words, at 5 s: the third line (4-6 s) half sung
    const fill = await open('?words=estimate');
    await wordsShown(fill.page);
    const sweep = await currentWords(fill.page);
    expect(sweep).to.have.length(5);
    expect(sweep.every(word => word.copy !== 'none' && !word.bar), JSON.stringify(sweep)).to.equal(true);
    // The word being sung is marked in every style, for --lyrics-word-*
    expect(sweep.filter(word => word.singing), JSON.stringify(sweep)).to.have.length(1);

    const word = await open('?words=estimate&lyrics-words=word');
    await wordsShown(word.page);
    const whole = await currentWords(word.page);
    expect(whole.every(each => each.fill === 0 || each.fill === 1)).to.equal(true);
    expect(whole[0].fill).to.equal(1);

    const pop = await open('?words=estimate&lyrics-words=pop');
    await pop.page.waitForSelector('#lines .line.current .word.singing');
    const popped = await currentWords(pop.page);
    expect(popped.filter(each => each.singing)).to.have.length(1);
    expect(popped.every(each => each.fill === 0 || each.fill === 1)).to.equal(true);

    const underline = await open('?words=estimate&lyrics-words=underline');
    await wordsShown(underline.page);
    const barred = await currentWords(underline.page);
    expect(barred.every(each => each.bar && each.copy === 'none')).to.equal(true);

    const none = await open('?words=estimate&lyrics-words=none&instance=plain');
    await none.page.waitForSelector('#lines .line.current');
    expect(await none.page.locator('#lines .word').count()).to.equal(0);
    // Changed live, the words come back without a reload
    await display({ instance: 'plain', words: 'fill' });
    await wordsShown(none.page);
    await display({ instance: 'plain', reset: true });
    for (const each of [fill, word, pop, underline, none]) expect(each.problems).to.deep.equal([]);
  });

  it('sweeps each word by animations on transforms, in steps of two letters with --lyrics-word-ease steps', async () => {
    type Animated = { getAnimations(): Array<{ effect: { getTiming(): { easing: string; duration: number }; getComputedTiming(): { progress: number | null } }; playState: string }> };
    type Swept = { document: { querySelectorAll(selector: string): ArrayLike<Animated & { querySelector(selector: string): Animated | null; firstChild: { textContent: string } | null }> } };
    const { page, problems } = await open('?words=estimate&lyrics-word-ease=steps');
    // A word being sung: its copy slides in and its text back, both running, both as far through. Read in the frame that
    // has one running: on a busy machine the word is over by the next call
    const sung = await page.waitForFunction(() => {
      const words = Array.from((globalThis as unknown as Swept).document.querySelectorAll('#lines .line.current .word')).map(word => {
        const copy = word.querySelector('.fill')?.getAnimations()[0];
        const text = word.querySelector('.fill > .sweep')?.getAnimations()[0];
        return {
          letters: (word.firstChild?.textContent ?? '').trim().length, easing: copy?.effect.getTiming().easing, running: copy?.playState,
          copy: copy?.effect.getComputedTiming().progress, text: text?.effect.getComputedTiming().progress
        };
      });
      return words.some(word => word.running === 'running') ? words : null;
    });
    const swept = (await sung.jsonValue())!;
    for (const word of swept) {
      expect(word.easing, JSON.stringify(word)).to.equal(`steps(${Math.ceil(word.letters / 2)}, jump-start)`);
      expect(Math.abs((word.copy ?? 0) - (word.text ?? 0)), JSON.stringify(word)).to.be.below(0.05);
    }
    // Paused part way through a word (5 s in, the third line's third word), the sweeps stop where they are
    player.set({ ...player.current()!, state: 'paused', positionMs: 5100, at: monotonic(), changedAt: monotonic() });
    const progress = () => page.evaluate(() => Array.from((globalThis as unknown as Swept).document.querySelectorAll('#lines .line.current .word'))
      .map(word => ({ playing: word.querySelector('.fill')!.getAnimations().some(animation => animation.playState === 'running'), at: word.querySelector('.fill')!.getAnimations()[0]?.effect.getComputedTiming().progress ?? null })));
    await page.waitForFunction(() => {
      const words = Array.from((globalThis as unknown as Swept).document.querySelectorAll('#lines .line.current .word')).map(word => word.querySelector('.fill')!.getAnimations());
      return !words.some(animations => animations.some(animation => animation.playState === 'running'))
        && words.some(animations => { const at = animations[0]?.effect.getComputedTiming().progress; return typeof at === 'number' && at > 0 && at < 1; });
    });
    const held = await progress();
    await page.waitForTimeout(400);
    expect(await progress()).to.deep.equal(held);
    expect(held.some(word => word.at !== null && word.at > 0 && word.at < 1), JSON.stringify(held)).to.equal(true);
    expect(problems).to.deep.equal([]);
  });

  it('counts in the line after a break with three dots that fill in turn, and drops them as it starts', async () => {
    // Playing from 5 s: after "first" at 0, nothing until 10 s, so the dots show over "after the break" from 7 s
    const lines = [{ time: 0, text: 'first' }, { time: 10_000, text: 'after the break' }, { time: 12_000, text: 'and on' }];
    answer = { ...answer, best: { ...answer.best!, id: '2', lyrics: { synced: true, instrumental: false, lines } } };
    await session.refresh();
    const { page, problems } = await open();
    type Dots = { document: { querySelectorAll(selector: string): ArrayLike<{ style: { getPropertyValue(name: string): string }; textContent: string }> } };
    const dots = () => page.evaluate(() => {
      const root = globalThis as unknown as Dots;
      const line = Array.from(root.document.querySelectorAll('#lines .line')).find(each => each.textContent === 'after the break');
      return Array.from((line as unknown as { querySelectorAll(selector: string): ArrayLike<{ style: { getPropertyValue(name: string): string } }> } | undefined)?.querySelectorAll('.count-in .dot') ?? [])
        .map(dot => Number(dot.style.getPropertyValue('--dot') || 0));
    });
    await page.waitForSelector('#lines .line .count-in', { timeout: 10_000 });
    // Some way in: the first dot fills before the second, the second before the third
    await page.waitForFunction(() => {
      const dot = (globalThis as unknown as { document: { querySelector(selector: string): { style: { getPropertyValue(name: string): string } } | null } }).document.querySelector('.count-in .dot:nth-child(2)');
      return Number(dot?.style.getPropertyValue('--dot') || 0) > 0;
    }, undefined, { timeout: 10_000 });
    const filled = await dots();
    expect(filled).to.have.length(3);
    expect(filled[0]).to.equal(1);
    expect(filled[1]).to.be.at.least(filled[2]);
    // Gone once the line starts
    await page.waitForSelector('#lines .count-in', { state: 'detached', timeout: 10_000 });
    expect(problems).to.deep.equal([]);
  });

  it('badges how the lyrics are timed by the times, in the full panel and the strip, live as they change', async () => {
    type Badge = { document: { getElementById(id: string): { textContent: string; getBoundingClientRect(): { width: number } } | null } };
    const badge = (page: Page) => page.evaluate(() => {
      const element = (globalThis as unknown as Badge).document.getElementById('sync-badge')!;
      return { text: element.textContent, shown: element.getBoundingClientRect().width > 0 };
    });
    const full = await open('?now=full');
    await full.page.waitForFunction(() => (globalThis as unknown as Badge).document.getElementById('sync-badge')?.textContent === 'lines');
    expect(await badge(full.page)).to.deep.equal({ text: 'lines', shown: true });
    const strip = await open('?now=strip&words=estimate');
    await strip.page.waitForFunction(() => (globalThis as unknown as Badge).document.getElementById('sync-badge')?.textContent === 'words est.');
    expect((await badge(strip.page)).shown).to.equal(true);
    // Lyrics with word times of their own come in: the badge follows
    const lines = [{ time: 0, text: 'one two', words: [{ time: 0, text: 'one ' }, { time: 500, text: 'two' }] }];
    answer = { ...answer, best: { ...answer.best!, id: '2', lyrics: { synced: true, instrumental: false, lines } } };
    await session.refresh();
    await full.page.waitForFunction(() => (globalThis as unknown as Badge).document.getElementById('sync-badge')?.textContent === 'words');
    for (const each of [full, strip]) expect(each.problems).to.deep.equal([]);
  });

  it('draws backing vocals, a line\'s parts in parentheses, smaller and dimmer, words and whole lines alike', async () => {
    const lines = [{ time: 0, text: 'first' }, { time: 4000, text: 'Just a word of advice (advice)' }, { time: 30_000, text: '(Come up to meet you)' }];
    answer = { ...answer, best: { ...answer.best!, id: '2', lyrics: { synced: true, instrumental: false, lines } } };
    await session.refresh();
    type Sized = { document: { querySelectorAll(selector: string): ArrayLike<{ textContent: string; className: string }> }; getComputedStyle(element: unknown): { fontSize: string; opacity: string } };
    const sizes = (page: Page, selector: string) => page.evaluate(found => {
      const root = globalThis as unknown as Sized;
      return Array.from(root.document.querySelectorAll(found)).map(each => ({ text: each.textContent, backing: each.className.includes('backing'), size: parseFloat(root.getComputedStyle(each).fontSize), opacity: Number(root.getComputedStyle(each).opacity) }));
    }, selector);
    // Words estimated: the current line's words, the echo backing
    const worded = await open('?words=estimate');
    await worded.page.waitForSelector('#lines .line.current .word.backing');
    const words = (await sizes(worded.page, '#lines .line.current .word')).map(word => ({ ...word, text: word.text.slice(0, word.text.length / 2) }));
    expect(words.map(word => [word.text, word.backing])).to.deep.equal([['Just', false], ['a', false], ['word', false], ['of', false], ['advice', false], ['(advice)', true]]);
    expect(words[5].size).to.be.closeTo(words[0].size * 0.8, 0.5);
    expect(words[5].opacity).to.equal(0.7);
    // Whole lines: the parts as spans, a line all in parentheses one of them
    const plain = await open(`?lyrics-words=none&style=${encodeURIComponent('--lyrics-backing-opacity:0.5')}`);
    await plain.page.waitForSelector('#lines .line .backing');
    expect((await sizes(plain.page, '#lines .line .backing')).map(part => [part.text, part.opacity])).to.deep.equal([['(advice)', 0.5], ['(Come up to meet you)', 0.5]]);
    for (const each of [worded, plain]) expect(each.problems).to.deep.equal([]);
  });

  it('colors the words sung with --lyrics-sung-color and its glow, filled or underlined', async () => {
    type Painted = { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown, pseudo?: string): { color: string; textShadow: string; backgroundColor: string } };
    const style = encodeURIComponent('--lyrics-sung-color:#ff4000;--lyrics-sung-glow:6px');
    const fill = await open(`?words=estimate&style=${style}`);
    await wordsShown(fill.page);
    await fill.page.waitForFunction(() => {
      const root = globalThis as unknown as Painted;
      return root.getComputedStyle(root.document.querySelector('#lines .line.current .word .fill')).color === 'rgb(255, 64, 0)';
    });
    const copy = await fill.page.evaluate(() => {
      const root = globalThis as unknown as Painted;
      return root.getComputedStyle(root.document.querySelector('#lines .line.current .word:not(.singing) .fill')).textShadow;
    });
    // The sung color at full alpha (--lyrics-glow-opacity 1), as color-mix gives it
    expect(copy).to.match(/^(rgb\(255, 64, 0\)|color\(srgb 1 0\.25\d* 0\)) 0px 0px 6px$/);
    // The line itself keeps its own colors
    const line = await fill.page.evaluate(() => {
      const root = globalThis as unknown as Painted;
      return root.getComputedStyle(root.document.querySelector('#lines .line.current')).color;
    });
    expect(line).to.not.equal('rgb(255, 64, 0)');

    const underline = await open(`?words=estimate&lyrics-words=underline&style=${style}`);
    await wordsShown(underline.page);
    await underline.page.waitForFunction(() => {
      const root = globalThis as unknown as Painted;
      return root.getComputedStyle(root.document.querySelector('#lines .line.current .word'), '::after').backgroundColor === 'rgb(255, 64, 0)';
    });
    for (const each of [fill, underline]) expect(each.problems).to.deep.equal([]);
  });

  it('styles the current line and the word being sung with --lyrics-current-* and --lyrics-word-*', async () => {
    type Styled = { document: { querySelector(selector: string): unknown; querySelectorAll(selector: string): ArrayLike<unknown> }; getComputedStyle(element: unknown): { color: string; textShadow: string; transform: string } };
    const style = encodeURIComponent('--lyrics-current-color:#00ff00;--lyrics-current-glow:3px;--lyrics-word-color:#ff00ff;--lyrics-word-glow:12px;--lyrics-word-scale:1.2');
    const fill = await open(`?words=estimate&style=${style}`);
    // Read in the step that finds the word grown to its size (its transition over): a moment later another may be sung
    const looks = await (await fill.page.waitForFunction(() => {
      const root = globalThis as unknown as Styled;
      const word = root.document.querySelector('#lines .line.current .word.singing');
      if (!word || !root.document.querySelector('#lines .line.current .word:not(.singing)') || !root.getComputedStyle(word).transform.startsWith('matrix(1.2, 0, 0, 1.2')) return null;
      const look = (selector: string) => root.getComputedStyle(root.document.querySelector(selector));
      return {
        lineShadow: look('#lines .line.current').textShadow,
        word: look('#lines .line.current .word.singing .fill').color, glow: look('#lines .line.current .word.singing').textShadow,
        other: look('#lines .line.current .word:not(.singing)').textShadow, otherFill: look('#lines .line.current .word:not(.singing) .fill').color
      };
    })).jsonValue() as { lineShadow: string; word: string; glow: string; other: string; otherFill: string };
    // A worded current line keeps its words to come in the coming color: the current one is in the sung part and the glow
    expect(looks.lineShadow).to.match(/rgba\(0, 255, 0, [0-9.]+\) 0px 0px [0-9.]+px$/);
    expect(looks.word).to.equal('rgb(255, 0, 255)');
    expect(looks.glow).to.include('rgb(255, 0, 255) 0px 0px 12px');
    // The rest keep the line's look: no glow of their own, and the sung part in the line's color
    expect(looks.other).to.include('rgba(255, 0, 255, 0) 0px 0px 0px');
    expect(looks.otherFill).to.equal('rgb(0, 255, 0)');

    // underline colors the word itself
    const underline = await open(`?words=estimate&lyrics-words=underline&style=${style}`);
    await underline.page.waitForFunction(() => {
      const root = globalThis as unknown as Styled;
      const word = root.document.querySelector('#lines .line.current .word.singing');
      return !!word && root.getComputedStyle(word).color === 'rgb(255, 0, 255)';
    });
    // A whole line is in it
    const whole = await open(`?words=estimate&lyrics-words=none&style=${style}`);
    await whole.page.waitForFunction(() => {
      const root = globalThis as unknown as Styled;
      const line = root.document.querySelector('#lines .line.current');
      return !!line && root.getComputedStyle(line).color === 'rgb(0, 255, 0)';
    });
    // Without them, the word being sung looks as the rest
    const plain = await open('?words=estimate');
    const same = await (await plain.page.waitForFunction(() => {
      const root = globalThis as unknown as Styled;
      const words = ['#lines .line.current .word.singing', '#lines .line.current .word:not(.singing)'].map(selector => root.document.querySelector(selector));
      return words.every(Boolean) ? words.map(word => ({ transform: root.getComputedStyle(word).transform })) : null;
    })).jsonValue() as Array<{ transform: string }>;
    expect(same.map(each => each.transform === 'none' ? 'matrix(1, 0, 0, 1, 0, 0)' : each.transform)).to.deep.equal(['matrix(1, 0, 0, 1, 0, 0)', 'matrix(1, 0, 0, 1, 0, 0)']);
    for (const each of [fill, underline, whole, plain]) expect(each.problems).to.deep.equal([]);
  });

  it('runs every word effect at once as animations, and takes them off live', async () => {
    type Node = { getAnimations(options?: { subtree: boolean }): Array<{ playState: string; transitionProperty?: string }>; querySelectorAll(selector: string): ArrayLike<Node>; classList: { contains(name: string): boolean } };
    type Effects = {
      document: { documentElement: { dataset: Record<string, string | undefined> }; querySelector(selector: string): Node | null; querySelectorAll(selector: string): ArrayLike<Node> };
      getComputedStyle(element: unknown, pseudo?: string): { opacity: string; content: string; transform: string; filter: string; color: string; webkitTextFillColor: string };
    };
    // A song of 28 lines over the track's minute, not 12: the steps below wait on what is sung (a word with all its
    // effects, the next line becoming current), and on a slow machine the 12 lines' 17 s from 5 s on can run out first
    const lines = Array.from({ length: 28 }, (_, at) => ({ time: at * 2000, text: `line ${at + 1} of the song` }));
    const best: ScoredCandidate = { ...answer.best!, lyrics: { ...answer.best!.lyrics, lines } };
    answer = { ...answer, best, candidates: [best] };
    const { page, problems } = await open('?words=estimate&instance=fx&lyrics-word-effects=trail,pulse,ripple,wave,swell,spotlight,bounce,rise');
    await wordsShown(page);
    await page.waitForSelector('#lines .line.current .bounce-ball');
    // A word sung and over (its afterglow part way faded), and one still to come
    await page.waitForFunction(() => {
      const root = globalThis as unknown as Effects;
      return root.document.querySelectorAll('#lines .line.current .word.ahead').length > 0
        && Array.from(root.document.querySelectorAll('#lines .line.current .word .afterglow')).some(glow => { const opacity = Number(root.getComputedStyle(glow).opacity); return opacity > 0 && opacity < 1; });
    });
    const seen = await page.evaluate(() => {
      const root = globalThis as unknown as Effects;
      const words = Array.from(root.document.querySelectorAll('#lines .line.current .word'));
      const singing = root.document.querySelector('#lines .line.current .word.singing');
      const count = (word: Node, selector: string) => word.querySelectorAll(selector).length;
      return {
        effects: root.document.documentElement.dataset.wordEffects,
        letters: words.map(word => count(word, ':scope > .letter')),
        copies: words.map(word => [count(word, '.fill > .sweep > .letter'), count(word, '.flash > .letter'), count(word, '.afterglow > .letter')]),
        animated: words.map(word => word.getAnimations({ subtree: true }).length),
        singingAt: words.findIndex(word => word === singing),
        hops: root.document.querySelector('#lines .line.current .bounce-ball')!.getAnimations().length,
        // Words still to come show neither their pulse nor their afterglow yet
        waiting: Array.from(root.document.querySelectorAll('#lines .line.current .word.ahead .flash, #lines .line.current .word.ahead .afterglow')).map(copy => root.getComputedStyle(copy).opacity),
        echo: singing ? root.getComputedStyle(singing, '::before').content : null,
        // The line after the current one: dimmed since the page opened, where the one before may still be on its way
        other: root.getComputedStyle(root.document.querySelector('#lines .line.current + .line')).opacity,
        // spotlight: the current line's other words, while one is sung
        dimmed: Array.from(root.document.querySelectorAll('#lines .line.current.has-singing .word')).flatMap(word => {
          if (word.classList.contains('singing')) return [];
          const look = root.getComputedStyle(word);
          // rise's: fainter while still to come, back to 1 by a transition as each starts
          const rising = word.classList.contains('ahead') || word.getAnimations().some(animation => animation.transitionProperty === 'opacity');
          return [{ opacity: look.opacity, fill: look.webkitTextFillColor, rising }];
        })
      };
    });
    expect(seen.effects).to.equal('pulse ripple wave swell spotlight bounce rise trail');
    expect(seen.letters.every(count => count > 0)).to.equal(true);
    // The letters in the sung copy, pulse's and trail's alike
    expect(seen.copies).to.deep.equal(seen.letters.map(count => [count, count, count]));
    // The word being sung: its sweep (2), pulse, ripple, trail and a wave per letter in each of its four copies, swell
    // when held (made as a word nears, gone once done with). All at once only early in the word: pulse, ripple and the
    // first letters' waves end before it does, and getAnimations leaves out the finished, so the count waits for a
    // frame with a word that has them all rather than being taken at whatever moment the page was read.
    const full = await page.waitForFunction(() => {
      const root = globalThis as unknown as Effects;
      const singing = root.document.querySelector('#lines .line.current .word.singing');
      if (!singing) return false;
      const letters = singing.querySelectorAll(':scope > .letter').length;
      return singing.getAnimations({ subtree: true }).length >= 2 + 3 + 4 * letters;
    }, undefined, { polling: 'raf' }).then(() => true, () => false);
    expect(full, JSON.stringify(seen)).to.equal(true);
    // A hop between each two words, those still to come
    expect(seen.hops).to.be.within(1, seen.letters.length - 1);
    expect(seen.waiting.length, JSON.stringify(seen)).to.be.above(0);
    expect(seen.waiting.every(opacity => opacity === '0'), JSON.stringify(seen)).to.equal(true);
    if (seen.echo !== null) expect(seen.echo).to.match(/^".+"$/);
    expect(seen.other).to.equal('0.4');
    // Dimmed by their glyphs' color, at half its alpha (settled or on the way), never by opacity: a word under 1 with
    // its sweep running is drawn offscreen every frame
    expect(seen.dimmed.length, JSON.stringify(seen)).to.be.above(0);
    // (but for rise's, by opacity while still to come and on their way back to 1)
    expect(seen.dimmed.every(word => word.rising || word.opacity === '1'), JSON.stringify(seen)).to.equal(true);
    expect(seen.dimmed.every(word => / \/ 0\.\d+\)$/.test(word.fill)), JSON.stringify(seen)).to.equal(true);
    // wave's letters on the current line only, split as it becomes current: the next line's words whole until then,
    // in the very place and width they have split (kerning off either way)
    expect(await page.locator('#lines .line:not(.current) .letter').count()).to.equal(0);
    type Placed = { document: { querySelector(selector: string): { dataset: Record<string, string>; querySelectorAll(selector: string): ArrayLike<{ offsetLeft: number; offsetTop: number; offsetWidth: number }> } | null } };
    const places = () => page.evaluate(() => {
      const line = (globalThis as unknown as Placed).document.querySelector('#lines .line[data-probe]')!;
      return Array.from(line.querySelectorAll('.word')).map(word => [word.offsetLeft, word.offsetTop, word.offsetWidth]);
    });
    await page.evaluate(() => { (globalThis as unknown as Placed).document.querySelector('#lines .line.current + .line')!.dataset.probe = ''; });
    const whole = await places();
    expect(await page.locator('#lines .line[data-probe] .letter').count()).to.equal(0);
    await page.waitForSelector('#lines .line.current[data-probe] .word > .letter');
    // Within a pixel: offsets round the subpixel layout, and a split word can round the other way (seen on CI's fonts)
    const split = await places();
    expect(split.length).to.equal(whole.length);
    split.forEach((word, index) => word.forEach((value, at) => expect(Math.abs(value - whole[index][at]), JSON.stringify({ split, whole })).to.be.at.most(1)));
    expect(await page.locator('#lines .line:not(.current) .letter').count()).to.equal(0);
    // What keeps them so, as these lines have no kerned pairs: split, AVATAR in Inter is 7px wider kerned, 0.05 not
    type Kerned = { document: { querySelector(selector: string): unknown }; getComputedStyle(element: unknown): { fontKerning: string; fontVariantLigatures: string } };
    expect(await page.evaluate(() => {
      const root = globalThis as unknown as Kerned;
      const look = root.getComputedStyle(root.document.querySelector('#lines .line:not(.current) .word'));
      return [look.fontKerning, look.fontVariantLigatures];
    })).to.deep.equal(['none', 'none']);
    // Off live: the letters joined again, the ball gone, the other lines as they were
    await display({ instance: 'fx', wordEffects: 'none' });
    await page.waitForFunction(() => (globalThis as unknown as Effects).document.documentElement.dataset.wordEffects === '');
    await wordsShown(page);
    expect(await page.locator('#lines .letter, #lines .flash, #lines .afterglow').count()).to.equal(0);
    expect(await page.locator('.bounce-ball').count()).to.equal(0);
    await page.waitForFunction(() => {
      const root = globalThis as unknown as Effects;
      return root.getComputedStyle(root.document.querySelector('#lines .line:not(.current)')).opacity === '1';
    });
    await display({ instance: 'fx', reset: true });
    expect(problems).to.deep.equal([]);
  });

  it('paints gradients across each line, the sung copies showing the part of it they sit under', async () => {
    type Painted = {
      document: { documentElement: { classList: { contains(name: string): boolean } }; querySelector(selector: string): unknown; querySelectorAll(selector: string): ArrayLike<unknown> };
      getComputedStyle(element: unknown, pseudo?: string): { color: string; backgroundImage: string; backgroundSize: string; backgroundPosition: string; filter: string; textShadow: string; getPropertyValue(name: string): string };
    };
    const style = encodeURIComponent('--lyrics-color:#ff0000 #0000ff;--lyrics-sung-color:135deg #00ff00 #ffffff #00ff00');
    const fill = await open(`?words=estimate&style=${style}`);
    await wordsShown(fill.page);
    await fill.page.waitForFunction(() => (globalThis as unknown as Painted).document.documentElement.classList.contains('gradients'));
    const painted = await fill.page.evaluate(() => {
      const root = globalThis as unknown as Painted;
      const look = (selector: string) => root.getComputedStyle(root.document.querySelector(selector));
      const words = Array.from(root.document.querySelectorAll('#lines .line.current .word')).map(word => root.getComputedStyle(word).getPropertyValue('--gx'));
      const fill = look('#lines .line.current .word .fill > .sweep');
      return {
        // A worded line: each word paints its part, the box of the words none
        current: look('#lines .line.current .word').backgroundImage, coming: look('#lines .line:not(.current):not(.past) .word').backgroundImage,
        box: look('#lines .line.current > .halo > .text').backgroundImage,
        textColor: look('#lines .line.current > .halo > .text').color, line: look('#lines .line.current'), shade: look('#lines .line.current > .shade').textShadow, words,
        fill: { image: fill.backgroundImage, color: fill.color, size: fill.backgroundSize, position: fill.backgroundPosition }
      };
    });
    // A worded current line: the words still to come under it (coming: the text's gradient, faded), the sung copy over it
    expect(painted.current).to.match(/^linear-gradient\(90deg, rgba\(255, 0, 0, [0-9.]+\), rgba\(0, 0, 255, [0-9.]+\)\)$/);
    expect(painted.coming).to.equal(painted.current);
    expect(painted.box).to.equal('none');
    expect(painted.textColor).to.equal('rgba(0, 0, 0, 0)');
    // The line's shadow is its copy's, behind the letters
    expect(painted.shade).to.include('rgba');
    expect(painted.line.filter).to.equal('none');
    expect(painted.line.textShadow).to.equal('none');
    expect(painted.fill).to.deep.include({ image: 'linear-gradient(135deg, rgb(0, 255, 0), rgb(255, 255, 255), rgb(0, 255, 0))', color: 'rgba(0, 0, 0, 0)' });
    // Sized to the row, each word moved by where it sits: the first at 0, the next further in
    expect(painted.fill.size).to.match(/^[0-9.]+px [0-9.]+px$/);
    expect(painted.words[0]).to.equal('0.0px');
    expect(parseFloat(painted.words[1])).to.be.above(0);

    const underline = await open(`?words=estimate&lyrics-words=underline&style=${style}`);
    await wordsShown(underline.page);
    await underline.page.waitForFunction(() => {
      const root = globalThis as unknown as Painted;
      return root.getComputedStyle(root.document.querySelector('#lines .line.current .word'), '::after').backgroundImage.startsWith('linear-gradient(135deg');
    });
    // A plain color beside a gradient one is a gradient of one color; no gradient at all leaves the page as it was
    const plain = await open(`?style=${encodeURIComponent('--lyrics-color:#ff0000')}`);
    await plain.page.waitForSelector('#lines .line.current');
    expect(await plain.page.locator('html.gradients').count()).to.equal(0);
    for (const each of [fill, underline, plain]) expect(each.problems).to.deep.equal([]);
  });

  it('tells sleeved the cover\'s own colors, though it draws no cover', async () => {
    const { page, problems } = await open('?background=transparent');
    await page.waitForSelector('#lines .line.current');
    const colors = async () => {
      const response = await fetch(`${base}/art/colors?key=${encodeURIComponent('/m/song.mp3')}`);
      return response.status === 200 ? await response.json() : null;
    };
    const deadline = Date.now() + STEP_MS;
    let found = await colors();
    while (!found && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 100));
      found = await colors();
    }
    // The 40, 120, 200 cover as it is, whatever the page lays over it
    expect(found).to.deep.include({ background: '#2878c8', main: [{ color: '#2878c8', share: 1 }] });
    expect(await page.locator('html.art').count()).to.equal(0);
    expect(problems).to.deep.equal([]);
  });

  it('lets an unused shader go after --art-release, and makes it anew when wanted again', async () => {
    const style = '--lyrics-art-animation:sleeve-art-flow;--art-release:0s';
    const { page, problems } = await open(`?instance=release&lyrics-area=${HALF}&lyrics-background=cover&style=${encodeURIComponent(style)}`);
    await page.waitForSelector('#lyrics-art.flow.art canvas.flow');
    await display({ instance: 'release', lyricsBackground: 'none' });
    // Let go at the next settings read, about a second on
    await page.waitForSelector('#lyrics-art canvas.flow', { state: 'detached' });
    await display({ instance: 'release', lyricsBackground: 'cover' });
    await page.waitForSelector('#lyrics-art.flow.art canvas.flow');
    expect(await page.locator('#lyrics-art canvas.flow').count()).to.equal(1);
    await display({ instance: 'release', reset: true });
    expect(problems).to.deep.equal([]);
  });

  it('draws the swirl as Sunamu did, in CSS', async () => {
    const { page, problems } = await open(`?style=${encodeURIComponent('--art-animation:sleeve-art-swirl-css')}`);
    await classes(page, ['swirl-css'], problems);
    expect(await page.locator('#art .swirl > div').count()).to.equal(2);
    expect(problems).to.deep.equal([]);
  });

  it('shows sleeve demo\'s card with each preset\'s settings, its arrow keys stepping through them and Space pausing', async () => {
    let stop!: () => void;
    const stopped = new Promise<void>(resolve => { stop = resolve; });
    let url = '';
    const io = { out: () => {}, err: () => {} };
    const running = demoCommand({ browser: true, interval: '600', start: 'pop' }, io, { openPlaying: noPlayers, stop: stopped, listening: at => { url = at; } });
    try {
      await until(() => !!url);
      // The page takes the token from its address, as sleeve demo --browser prints it
      const address = new URL(url);
      expect(address.hash).to.match(/^#token=[\w-]+$/);
      base = address.origin;
      const { page, problems } = await open(address.hash);
      await page.waitForSelector('#demo:not([hidden])');
      expect(await page.locator('#demo-name').textContent()).to.equal('pop');
      expect(await page.locator('#demo-options li').allTextContents()).to.deep.equal(['--lyrics-words pop']);
      await page.waitForSelector('html[data-lyrics-words="pop"]');
      await page.keyboard.press('ArrowRight');
      const next = PRESETS[PRESETS.findIndex(preset => preset.name === 'pop') + 1];
      await page.waitForFunction(name => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('demo-name').textContent === name, next.name);
      await page.waitForSelector('html[data-lyrics-words="underline"]');
      await page.keyboard.press(' ');
      await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('demo-count').textContent.endsWith('paused'));
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() => (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } } }).document.getElementById('demo-name').textContent === 'word');
      await page.keyboard.press('i');
      expect(await page.locator('#demo').isHidden()).to.equal(true);
      expect(problems).to.deep.equal([]);
      // q ends the demo from the page, as from the terminal
      await page.keyboard.press('q');
      expect(await running).to.equal(0);
      await page.close();
      pages = pages.filter(each => each !== page);
    } finally {
      stop();
    }
    expect(await running).to.equal(0);
  });

  it('runs the whole song in one row, the word sung held at the fixed point the alignment gives, and back to lines', async () => {
    type Row = {
      innerWidth: number;
      document: {
        documentElement: { dataset: Record<string, string | undefined> };
        getElementById(id: string): { getBoundingClientRect(): { left: number; right: number; top: number; bottom: number } } | null;
        querySelectorAll(selector: string): ArrayLike<{ getBoundingClientRect(): { left: number; right: number; top: number; bottom: number } }>;
        querySelector(selector: string): { getBoundingClientRect(): { left: number; right: number; top: number; bottom: number } } | null;
      };
    };
    const { page, problems } = await open('?words=estimate&instance=row');
    await wordsShown(page);
    for (const [align, share] of [['center', 0.5], ['left', 1 / 3], ['right', 2 / 3]] as const) {
      await display({ instance: 'row', direction: 'horizontal', align });
      await page.waitForSelector(`html[data-lyrics-direction="horizontal"][data-lyrics-align="${align}"] #lines .line.current .word.singing`);
      // The word being sung spans the fixed point (within its width and a little for the frame between), every line in
      // one row at the same height
      const seen = await page.waitForFunction(fixed => {
        const root = globalThis as unknown as Row;
        const viewport = root.document.getElementById('viewport')!.getBoundingClientRect();
        const word = root.document.querySelector('#lines .line.current .word.singing');
        if (!word) return null;
        const box = word.getBoundingClientRect();
        const point = viewport.left + (viewport.right - viewport.left) * fixed;
        // Lines of other heights (a translation under one) are centered on the row: their middles agree
        const middles = Array.from(root.document.querySelectorAll('#lines .line:not(.blank)')).map(line => { const at = line.getBoundingClientRect(); return Math.round((at.top + at.bottom) / 4); });
        const result = { left: box.left - point, right: box.right - point, rows: new Set(middles).size };
        // Once it has eased over from where the last alignment held it
        return result.left < 4 && result.right > -4 ? result : null;
      }, share, { timeout: 5000 });
      const { left, right, rows } = (await seen.jsonValue())!;
      expect(left, align).to.be.below(4);
      expect(right, align).to.be.above(-4);
      expect(rows, align).to.equal(1);
    }
    // Back to line under line: the lines stacked again
    await display({ instance: 'row', direction: 'vertical' });
    await page.waitForSelector('html[data-lyrics-direction="vertical"]');
    const tops = await page.evaluate(() => Array.from((globalThis as unknown as Row).document.querySelectorAll('#lines .line:not(.blank)')).map(line => Math.round(line.getBoundingClientRect().top)));
    expect(new Set(tops).size).to.be.above(1);
    await display({ instance: 'row', reset: true });
    expect(problems).to.deep.equal([]);
  });

  it('starts the ball\'s hops on the words as the alignment lays them out, when bounce and the alignment change together', async () => {
    type Ball = {
      document: { querySelector(selector: string): { parentElement: { querySelectorAll(selector: string): ArrayLike<{ offsetLeft: number; offsetWidth: number }> }; getAnimations(): Array<{ playState: string; effect: { getKeyframes(): Array<{ transform?: string }> } }> } | null };
    };
    const { page, problems } = await open('?words=estimate&instance=ball');
    await wordsShown(page);
    for (const align of ['center', 'right', 'left']) {
      await display({ instance: 'ball', align, wordEffects: 'bounce' });
      await page.waitForSelector(`html[data-lyrics-align="${align}"] #lines .line.current .bounce-ball`);
      // Where the next hop leaves from, against the middles of the words as they sit now
      const off = await page.waitForFunction(() => {
        const ball = (globalThis as unknown as Ball).document.querySelector('#lines .line.current .bounce-ball');
        const hop = ball?.getAnimations().find(animation => animation.playState === 'running');
        const from = /(-?[\d.]+)px/.exec(String(hop?.effect.getKeyframes()[0].transform ?? ''));
        if (!ball || !from) return null;
        const middles = Array.from(ball.parentElement.querySelectorAll('.word')).map(word => word.offsetLeft + word.offsetWidth / 2);
        // An object, so a distance of 0 ends the wait
        return { off: Math.min(...middles.map(middle => Math.abs(middle - Number(from[1])))) };
      });
      expect((await off.jsonValue())!.off, align).to.be.below(1);
      await display({ instance: 'ball', reset: true });
    }
    expect(problems).to.deep.equal([]);
  });
});
