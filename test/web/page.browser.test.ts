import { expect } from 'chai';
import { mkdirSync, rmSync } from 'node:fs';
import type { Browser, Page } from 'playwright-core';
import { chromeHere, launchChrome } from '../../src/bench/looks.ts';
import { openPresetsPage, type OpenedPage } from '../../src/cli/presetsWeb.ts';
import { ownPresets, ownPresetsDir } from '../../src/presets/own.ts';
import { ownStyles, ownStylesDir } from '../../src/presets/ownStyles.ts';
import { picturesDir, savePicture } from '../../src/presets/pictures.ts';
import { presetNamed } from '../../src/presets/catalogue.ts';
import { PROPERTIES } from '../../src/presets/properties.ts';
import { STYLE_KINDS } from '../../src/presets/kinds.ts';
import { PresetRatings } from '../../src/presets/ratings.ts';
import { noPlayers } from '../helpers/systemPlayers.ts';

// The preset page in headless Chrome, its frame showing the real page. Skipped without Chrome, as the page's own tests are
describe('the preset page in a browser', function () {
  this.timeout(60_000);
  let browser: Browser | null = null, page: Page, opened: OpenedPage, ratings: PresetRatings, errors: string[], applied: unknown[];
  before(async function () {
    if (!await chromeHere()) this.skip();
    browser = await launchChrome();
  });
  after(async () => { await browser?.close(); });
  beforeEach(async () => {
    mkdirSync(process.env.XDG_RUNTIME_DIR!, { recursive: true });
    errors = [];
    applied = [];
    ratings = new PresetRatings();
    opened = await openPresetsPage({ ratings, openPlaying: noPlayers, apply: async look => { applied.push(look); }, costs: { host: 'here', looks: new Map() } });
    page = await browser!.newPage({ viewport: { width: 1400, height: 900 } });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  });
  afterEach(async () => {
    await page?.close();
    await opened?.close();
    for (const name of ratings?.all().keys() ?? []) ratings.forget(name);
    ratings?.close();
    for (const dir of [ownPresetsDir(), ownStylesDir(), picturesDir()]) rmSync(dir, { recursive: true, force: true });
  });
  const open = async (at?: Parameters<OpenedPage['address']>[0]) => {
    await page.goto(opened.address(at));
    await page.locator('.property').first().waitFor();
  };
  // What a stylesheet variable is in the page the frame shows, once it is so
  const inFrame = (name: string, value: string) => page.frameLocator('#frame').locator('html').evaluate(async (root, [variable, wanted]) => {
    const { getComputedStyle: computed, performance: clock, setTimeout: later } = root.ownerDocument.defaultView as unknown as { getComputedStyle: (node: unknown) => { getPropertyValue: (name: string) => string }; performance: { now: () => number }; setTimeout: (run: () => void, ms: number) => void };
    const until = clock.now() + 5000;
    while (computed(root).getPropertyValue(variable).trim() !== wanted && clock.now() < until) await new Promise<void>(resolve => { later(resolve, 30); });
    return computed(root).getPropertyValue(variable).trim();
  }, [name, value] as const);

  it('opens at the preset in its address, its token gone from there, and draws it in the frame', async () => {
    await open({ name: 'karaoke', chosen: { colors: 'blue' } });
    expect(page.url()).to.match(/\/presets\?preset=karaoke&colors=blue$/);
    expect(await page.textContent('#name')).to.equal('karaoke, changed');
    expect(await page.inputValue('#style-colors')).to.equal('blue');
    expect(await inFrame('--lyrics-sung-color', '#89f7fe #66a6ff')).to.equal('#89f7fe #66a6ff');
    expect(errors).to.deep.equal([]);
  });

  it('has a control for every setting, in the kind it is of', async () => {
    await open();
    const seen: string[] = [];
    for (const kind of STYLE_KINDS) {
      await page.click(`#kind-${kind}`);
      seen.push(...await page.locator('.property').evaluateAll(rows => rows.map(row => (row as unknown as { title: string }).title)));
      expect(await page.locator('.property:not(:has(input, select))').count(), kind).to.equal(0);
    }
    expect(seen.sort()).to.deep.equal(PROPERTIES.map(({ name }) => name).sort());
    await page.fill('#find', 'halo size');
    expect(await page.locator('.property').count(), 'a search is over every kind').to.equal(2);
    expect(errors).to.deep.equal([]);
  });

  it('keeps the changes not saved, and its frame\'s look, over a reload', async () => {
    await open({ name: 'defaults' });
    const frame = () => page.getAttribute('#frame', 'src');
    const before = await frame();
    await page.locator('#set-lyrics-scale').fill('1.5');
    expect(await inFrame('--lyrics-scale', '1.5')).to.equal('1.5');
    page.on('dialog', dialog => void dialog.accept());
    await page.reload();
    await page.locator('.property').first().waitFor();
    expect(await page.textContent('#name')).to.equal('defaults, changed');
    expect(await inFrame('--lyrics-scale', '1.5')).to.equal('1.5');
    expect(new URL((await frame())!, page.url()).searchParams.get('instance')).to.equal(new URL(before!, page.url()).searchParams.get('instance')).and.to.match(/^web-/);
    expect(errors).to.deep.equal([]);
  });

  it('sends the newest change though one before it failed', async () => {
    await open({ name: 'defaults' });
    let fail: () => void = () => {};
    const failing = new Promise<void>(resolve => { fail = resolve; });
    let asked = 0;
    await page.route('**/show', async route => {
      if (asked++) return route.continue();
      await failing;
      return route.abort();
    });
    await page.locator('#set-lyrics-scale').fill('1.4');
    await page.locator('#set-lyrics-scale').fill('1.5');
    fail();
    expect(await inFrame('--lyrics-scale', '1.5')).to.equal('1.5');
  });

  it('shows a slider, a typed value and a color as they change, and goes back a change at a time', async () => {
    await open({ name: 'defaults' });
    await page.locator('#set-lyrics-scale').fill('1.5');
    expect(await inFrame('--lyrics-scale', '1.5')).to.equal('1.5');
    const typed = page.locator('.property[title="--lyrics-margin"] input.value');
    await typed.fill('wide');
    await typed.press('Enter');
    expect(await page.textContent('.property[title="--lyrics-margin"] .problem')).to.include('a number with its unit (cqw)');
    await typed.fill('12');
    await typed.press('Enter');
    expect(await inFrame('--lyrics-margin', '12cqw')).to.equal('12cqw');
    await page.click('#kind-colors');
    await page.locator('.property[title="--lyrics-color"] input[type=color]').fill('#ff8800');
    expect(await inFrame('--lyrics-color', '#ff8800')).to.equal('#ff8800');
    await page.click('.property[title="--lyrics-color"] button:text("Add a color")');
    expect(await inFrame('--lyrics-color', '#ff8800 #ff8800')).to.equal('#ff8800 #ff8800');
    await page.click('.property[title="--lyrics-color"] .back');
    expect(await inFrame('--lyrics-color', 'auto')).to.equal('auto');
    for (let step = 0; step < 4; step++) await page.click('#undo');
    expect(await inFrame('--lyrics-margin', '8cqw')).to.equal('8cqw');
    expect(await inFrame('--lyrics-scale', '1.5')).to.equal('1.5');
    await page.click('#clear');
    expect(await inFrame('--lyrics-scale', '1')).to.equal('1');
    expect(await page.textContent('#name')).to.equal('defaults');
    expect(errors).to.deep.equal([]);
  });

  it('filters, rates, saves, applies and deletes', async () => {
    await open();
    await page.fill('#filter', 'background=flow');
    const found = await page.locator('#presets .preset-name').allTextContents();
    expect(found).to.include('flow').and.to.not.include('karaoke');
    await page.click('#presets button:has(.preset-name:text-is("flow"))');
    await page.click('#rating button:nth-child(3)');
    await page.locator('#presets button[aria-current=true] .marks:has-text("\u2605\u2605\u2605")').waitFor();
    expect(ratings.all().get('flow')?.get('')).to.equal(3);
    await page.click('#apply');
    await page.locator('#notice:has-text("flow is on every open page")').waitFor();
    expect(applied).to.have.length(1);

    await page.selectOption('#style-words', 'ball');
    await page.click('#save');
    await page.fill('#save-name', 'karaoke');
    await page.click('#save-go');
    await page.locator('#save-go:text-is("Replace it")').waitFor();
    await page.fill('#save-name', 'my-flow');
    await page.click('#save-go');
    await page.locator('#name:text-is("my-flow")').waitFor();
    expect(ownPresets().presets.map(({ name, styles }) => [name, styles.words])).to.deep.equal([['my-flow', 'ball']]);
    page.once('dialog', dialog => void dialog.accept());
    await page.click('#delete');
    await page.locator('#notice:has-text("Deleted my-flow")').waitFor();
    expect(ownPresets().presets).to.deep.equal([]);
    // Chrome itself logs the 409 that asked about the name
    expect(errors.filter(text => !text.includes('409'))).to.deep.equal([]);
  });

  it('keeps a kind as a style of one\'s own, chosen at once, and deletes it', async () => {
    await open({ name: 'pop' });
    await page.click('#kind-colors');
    await page.locator('.property[title="--lyrics-color"] input[type=color]').fill('#b7410e');
    await page.click('#save-style:text-is("Save as a colors style")');
    await page.fill('#save-name', 'rust');
    await page.click('#save-go');
    await page.locator('#notice:has-text("Saved rust")').waitFor();
    expect(await page.inputValue('#style-colors')).to.equal('rust');
    await page.locator('.property .back:visible').waitFor({ state: 'hidden' });
    expect(await inFrame('--lyrics-color', '#b7410e')).to.equal('#b7410e');
    expect(ownStyles().styles.colors!.map(({ name }) => name)).to.deep.equal(['rust']);
    page.once('dialog', dialog => void dialog.accept());
    await page.click('#delete-style:text-is("Delete rust")');
    await page.locator('#notice:has-text("Deleted rust")').waitFor();
    expect(await page.inputValue('#style-colors')).to.equal('');
    expect(await inFrame('--lyrics-color', 'auto')).to.equal('auto');
    expect(errors).to.deep.equal([]);
  });

  it('shows the picture of each preset that has one', async () => {
    const jpeg = await page.screenshot({ type: 'jpeg' });
    savePicture('pop', presetNamed('pop')!.change, jpeg);
    await open({ name: 'pop' });
    await page.locator('#presets button[data-preset=pop] img.picture[src^="data:image/jpeg"]').waitFor();
    expect(await page.locator('#presets img').count()).to.equal(1);
    expect(errors).to.deep.equal([]);
  });

  it('fits a narrow window with nothing past its side', async () => {
    await page.setViewportSize({ width: 480, height: 900 });
    await open();
    const [inner, wide] = await page.evaluate(() => { const root = (globalThis as unknown as { document: { documentElement: { clientWidth: number; scrollWidth: number } } }).document.documentElement; return [root.clientWidth, root.scrollWidth]; });
    expect(wide).to.equal(inner);
  });
});
