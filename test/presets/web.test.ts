import { expect } from 'chai';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { openInBrowser, openPresetsPage, presetsWebCommand, type OpenedPage } from '../../src/cli/presetsWeb.ts';
import { lookOf, presetNamed } from '../../src/presets/catalogue.ts';
import { partOf, type Look } from '../../src/presets/kinds.ts';
import { ownPresets, ownPresetsDir } from '../../src/presets/own.ts';
import { ownStyles, ownStylesDir } from '../../src/presets/ownStyles.ts';
import { picturesDir, savePicture } from '../../src/presets/pictures.ts';
import { PROPERTIES } from '../../src/presets/properties.ts';
import { PresetRatings } from '../../src/presets/ratings.ts';
import { API_PATH, TOKEN_HEADER, type Catalogue, type Shown } from '../../src/web/api.ts';
import { noPlayers } from '../helpers/systemPlayers.ts';

const cost = (look: string, cpuPercent: number) => [look, { at: '', version: '1', host: 'here', gpu: '', gpuSource: 'fdinfo', geometry: '', look, gpuPercent: 5, cpuPercent, memoryMb: 1 }] as const;

describe('the preset page\'s server', () => {
  let page: OpenedPage, ratings: PresetRatings, origin: string, token: string, applied: Look[], changes: number;
  beforeEach(async () => {
    mkdirSync(process.env.XDG_RUNTIME_DIR!, { recursive: true });
    applied = [];
    changes = 0;
    ratings = new PresetRatings();
    page = await openPresetsPage({ ratings, openPlaying: noPlayers, apply: async look => { applied.push(look); }, onChange: () => { changes++; }, costs: { host: 'here', looks: new Map([cost('pop', 20), cost('background=flow', 70)]) } });
    const address = new URL(page.address());
    origin = address.origin;
    const opened = await fetch(address, { redirect: 'manual' });
    token = new URL(opened.headers.get('location')!, origin).hash.slice('#token='.length);
  });
  afterEach(async () => {
    await page.close();
    for (const name of ratings.all().keys()) ratings.forget(name);
    ratings.close();
    for (const dir of [ownPresetsDir(), ownStylesDir(), picturesDir()]) rmSync(dir, { recursive: true, force: true });
  });
  const ask = async (what: string, body?: unknown, headers: Record<string, string> = { [TOKEN_HEADER]: token }) => {
    const response = await fetch(`${origin}${API_PATH}${what}`, { headers, ...(body === undefined ? {} : { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const shown = (name: string, chosen = {}, edits = {}) => ask('show', { instance: 'web-a', name, chosen, edits });

  it('opens once from an address without the token in it, at the preset asked for', async () => {
    const address = page.address({ name: 'pop', chosen: { colors: 'blue' } });
    expect(address).to.not.include(token);
    const first = await fetch(address, { redirect: 'manual' });
    expect([first.status, first.headers.get('location')]).to.deep.equal([303, `/presets?preset=pop&colors=blue#token=${token}`]);
    expect((await fetch(address, { redirect: 'manual' })).status).to.equal(410);
    const html = await fetch(`${origin}/presets`);
    expect([html.status, html.headers.get('content-type')]).to.deep.equal([200, 'text/html; charset=utf-8']);
    expect(html.headers.get('content-security-policy')).to.include('default-src \'self\'');
    for (const file of ['/src/web/main.ts', '/src/web/page.css', '/src/presets/properties.ts', '/src/presets/readable.ts', '/src/presets/kinds.ts']) expect((await fetch(origin + file)).status, file).to.equal(200);
    for (const file of ['/src/presets/web.ts', '/src/presets/own.ts']) expect((await fetch(origin + file)).status, file).to.equal(404);
  });

  it('answers nobody without the token', async () => {
    for (const headers of [{}, { [TOKEN_HEADER]: 'wrong' }] as Array<Record<string, string>>) {
      expect((await ask('catalogue', undefined, headers)).status).to.equal(401);
      expect((await ask('delete', { name: 'x' }, headers)).status).to.equal(401);
    }
  });

  it('lists the presets with their styles, ratings and costs, and every property\'s default', async () => {
    ratings.rate('pop', { colors: 'blue' }, 2);
    const { body } = await ask('catalogue') as { body: Catalogue };
    const pop = body.presets.find(({ name }) => name === 'pop')!;
    expect(pop).to.deep.include({ of: 'defaults', own: false, ratings: { 'colors=blue': 2 }, cost: { level: 'light', gpu: 5, cpu: 20 } });
    expect(body.styles.background.find(({ name }) => name === 'flow')!.cost!.level).to.equal('heavy');
    expect(Object.keys(body.defaults)).to.deep.equal(PROPERTIES.map(({ name }) => name));
    expect(body.defaults).to.include({ preset: 'minimal', background: 'cover', wordEffects: 'none', lyricsArea: '', '--lyrics-current-weight': '700', '--lyrics-color': 'auto' });
  });

  it('makes the look of a preset with styles and settings over it, and says what it was without them', async () => {
    const { status, body } = await shown('karaoke', { background: 'flow' }, { align: 'right', style: { '--lyrics-scale': '2' } }) as { status: number; body: Shown };
    const base = lookOf(presetNamed('karaoke')!, { background: 'flow' });
    expect(status).to.equal(200);
    expect(body.base).to.deep.equal(base);
    expect(body.look).to.deep.equal({ ...base, align: 'right', style: { ...base.style, '--lyrics-scale': '2' } });
    expect(body.options).to.include('--lyrics-align right').and.to.include('--style --lyrics-scale=2');
  });

  it('refuses what no page would take, and says why', async () => {
    for (const [name, chosen, edits, why] of [
      ['nope', {}, {}, 'No preset nope'], ['pop', { colors: 'nope' }, {}, 'no colors style nope'], ['pop', {}, { align: 'up' }, 'align'], ['pop', {}, { visible: false }, 'visible'],
      ['pop', {}, { style: { '--lyrics-font': 'url(x)' } }, '--lyrics-font'], ['pop', {}, { style: { '--nope': '1' } }, '--nope'], ['pop', [], {}, 'objects']
    ] as const) {
      const { status, body } = await shown(name, chosen, edits) as { status: number; body: { error: string } };
      expect(status, why).to.equal(400);
      expect(body.error).to.include(why);
    }
    expect((await ask('show', { instance: '*', name: 'pop' })).status, 'only its own frame').to.equal(400);
    expect((await ask('show', 'not json')).status).to.equal(400);
    expect((await ask('show', JSON.stringify({ name: 'x'.repeat(70_000) }))).status).to.equal(413);
    expect((await ask('nothing', {})).status).to.equal(404);
    expect((await ask('save')).status, 'a GET changes nothing').to.equal(404);
  });

  it('saves what was made, asking before it takes the place of another', async () => {
    const made = { name: 'pop', chosen: { colors: 'blue' }, edits: { align: 'right' } };
    const { look } = (await shown(made.name, made.chosen, made.edits)).body as Shown;
    const { body } = await ask('save', { ...made, as: 'mine' });
    expect((body as Catalogue).presets.at(-1)).to.deep.include({ name: 'mine', own: true, changed: ['layout'] });
    expect(ownPresets().presets[0]).to.deep.include({ name: 'mine', change: look });
    expect(ownPresets().presets[0].description).to.match(/with colors blue, with changes of your own$/);
    expect((await ask('save', { ...made, as: 'mine' }))).to.deep.equal({ status: 409, body: { error: 'You have a mine already' } });
    expect((await ask('save', { ...made, as: 'karaoke' })).status).to.equal(409);
    expect((await ask('save', { ...made, as: 'Not A Name' })).status).to.equal(400);
    expect((await ask('save', { ...made, edits: {}, as: 'mine', description: ' Mine, all mine ', replace: true })).status).to.equal(200);
    expect(ownPresets().presets[0]).to.deep.include({ description: 'Mine, all mine', own: {} });
    expect(changes).to.equal(2);
  });

  it('rates a preset with its styles, and what is saved of it keeps the rating', async () => {
    const at = { name: 'pop', chosen: { colors: 'blue' } };
    expect(((await ask('rate', { ...at, rating: 3 })).body as Catalogue).presets.find(({ name }) => name === 'pop')!.ratings).to.deep.equal({ 'colors=blue': 3 });
    await ask('save', { ...at, as: 'mine' });
    expect(ratings.all().get('mine')?.get('')).to.equal(3);
    await ask('save', { ...at, edits: { align: 'right' }, as: 'mine', replace: true });
    expect(ratings.all().get('mine')?.get(''), 'another look now').to.equal(undefined);
    await ask('rate', { ...at, rating: null });
    expect(ratings.all().get('pop')?.size ?? 0).to.equal(0);
    expect((await ask('rate', { ...at, rating: 7 })).status).to.equal(400);
  });

  it('keeps what a look has of a kind as a style, for any preset, asking before it changes one', async () => {
    const made = { name: 'pop', chosen: { colors: 'blue' }, edits: { align: 'right', style: { '--lyrics-current-color': '#ff0000' } } };
    const { look } = (await shown(made.name, made.chosen, made.edits)).body as Shown;
    const { status, body } = await ask('save-style', { ...made, kind: 'colors', as: 'mine' }) as { status: number; body: Catalogue };
    expect(status).to.equal(200);
    expect(body.styles.colors.at(-1)).to.deep.equal({ name: 'mine', summary: 'From pop', own: true, cost: null });
    expect(ownStyles().styles).to.deep.equal({ colors: [{ name: 'mine', summary: 'From pop', look: partOf(look, 'colors') }] });
    expect(((await shown('karaoke', { colors: 'mine' })).body as Shown).look.style).to.include({ '--lyrics-current-color': '#ff0000' });
    expect((await ask('save-style', { ...made, kind: 'colors', as: 'blue', replace: true })).status, 'sleeve\'s own keeps its look').to.equal(400);
    expect((await ask('save-style', { ...made, kind: 'nope', as: 'other' })).status).to.equal(400);
    expect((await ask('save-style', { ...made, kind: 'colors', as: '../x' })).status).to.equal(400);

    await ask('rate', { name: 'karaoke', chosen: { colors: 'mine', words: 'ball' }, rating: 2 });
    await ask('save', { name: 'pop', chosen: { colors: 'mine' }, as: 'made-of-mine' });
    expect(await ask('save-style', { ...made, kind: 'colors', as: 'mine' })).to.deep.equal({ status: 409, body: { error: 'You have a colors style mine already, and made-of-mine would change with it' } });
    expect((await ask('save-style', { ...made, kind: 'colors', as: 'mine', summary: ' Red ', replace: true })).status).to.equal(200);
    expect(ownStyles().styles.colors![0].summary).to.equal('Red');
    expect(ratings.all().get('karaoke')?.size ?? 0, 'a rating of the look it had').to.equal(0);
    expect(await ask('delete-style', { kind: 'colors', name: 'mine' })).to.deep.equal({ status: 409, body: { error: 'made-of-mine is made with mine: delete or save that without it first' } });
    await ask('delete', { name: 'made-of-mine' });
    expect((await ask('delete-style', { kind: 'colors', name: 'blue' })).status).to.equal(400);
    expect((await ask('delete-style', { kind: 'colors', name: 'mine' })).status).to.equal(200);
    expect(ownStyles()).to.deep.equal({ styles: {}, problems: [] });
    expect((await shown('karaoke', { colors: 'mine' })).status).to.equal(400);
  });

  it('has the picture taken of a preset as it is, and none once its look is another', async () => {
    const pop = presetNamed('pop')!;
    savePicture('pop', { align: 'left' }, Buffer.from('old'));
    const listed = async () => ((await ask('catalogue')).body as Catalogue).presets.find(({ name }) => name === 'pop')!.picture;
    expect(await listed()).to.equal(null);
    savePicture('pop', pop.change, Buffer.from('jpeg'));
    expect(readdirSync(picturesDir())).to.deep.equal([await listed()]);
    const get = (name: string, given = token) => fetch(`${origin}${API_PATH}picture/${name}`, { headers: { [TOKEN_HEADER]: given } });
    const picture = await get('pop');
    expect([picture.headers.get('content-type'), await picture.text()]).to.deep.equal(['image/jpeg', 'jpeg']);
    expect((await get('pop', 'wrong')).status).to.equal(401);
    expect((await get('karaoke')).status).to.equal(404);
    expect((await get('..%2f..%2fx')).status).to.equal(404);
    await ask('save', { name: 'pop', as: 'pop', edits: { align: 'right' }, replace: true });
    expect(await listed(), 'the user\'s own in its place').to.equal(null);
  });

  it('deletes only the user\'s own, and applies a look to the open pages', async () => {
    await ask('save', { name: 'pop', as: 'mine' });
    expect((await ask('delete', { name: 'pop' })).status).to.equal(400);
    expect((await ask('delete', { name: '../mine' })).status).to.equal(400);
    expect((await ask('delete', { name: 'mine' })).status).to.equal(200);
    expect(ownPresets().presets).to.deep.equal([]);
    expect((await ask('apply', { name: 'pop', chosen: { colors: 'blue' } })).status).to.equal(200);
    expect(applied).to.deep.equal([lookOf(presetNamed('pop')!, { colors: 'blue' })]);
  });

  it('prints its address, opens it when asked, and says when there is no browser to open it with', async () => {
    const out: string[] = [], err: string[] = [], opened: string[] = [];
    const io = { out: (text: string) => out.push(text), err: (text: string) => err.push(text) };
    expect(await presetsWebCommand({ open: true }, io, { openPlaying: noPlayers, stop: Promise.resolve(), openBrowser: async address => { opened.push(address); } })).to.equal(0);
    expect(out[0]).to.match(/^http:\/\/127\.0\.0\.1:\d+\/presets\/open\/[\w-]{24}$/);
    expect(opened).to.deep.equal([out[0]]);
    await presetsWebCommand({ open: true }, io, { openPlaying: noPlayers, stop: Promise.resolve(), openBrowser: async () => { throw new Error('no browser'); } });
    expect(err.join('\n')).to.include('no browser');
    const missing = await openInBrowser('http://x/', ((_: string, args: string[], options: object) => spawn('/nonexistent/xdg-open', args, options)) as never).then(() => null, (error: Error) => error.message);
    expect(missing).to.include('xdg-open did not start');
  });
});
