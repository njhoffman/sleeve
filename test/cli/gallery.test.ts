import { expect } from 'chai';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fzfAction, galleryLacks, GalleryRun } from '../../src/cli/gallery.ts';
import { costsHere } from '../../src/cli/costsHere.ts';
import type { PresetMeasurement } from '../../src/presets/costs.ts';
import { lookOf, presetNamed } from '../../src/presets/catalogue.ts';
import { ownPresets, ownPresetsDir } from '../../src/presets/own.ts';
import { PresetRatings } from '../../src/presets/ratings.ts';
import { noPlayers } from '../helpers/systemPlayers.ts';

const measured = (look: string, host = 'here', cpuPercent = 20): PresetMeasurement => ({ at: '2026-12-31', version: '1', host, gpu: '', gpuSource: 'fdinfo', geometry: '', look, gpuPercent: 5, cpuPercent, memoryMb: 1 });

describe('the preset gallery\'s fzf list', () => {
  let run: GalleryRun, applied: unknown[];
  const io = { out: () => {}, err: () => {} };
  beforeEach(() => {
    mkdirSync(process.env.XDG_RUNTIME_DIR!, { recursive: true });
    applied = [];
    run = new GalleryRun(io, { openPlaying: noPlayers, apply: async look => { applied.push(look); }, costs: costsHere([measured('pop'), measured('colors=blue', 'here', 90)], 'here') });
  });
  afterEach(async () => {
    await run.close();
    rmSync(ownPresetsDir(), { recursive: true, force: true });
    const ratings = new PresetRatings();
    for (const name of ratings.all().keys()) ratings.forget(name);
    ratings.close();
  });
  const key = (action: string, name = 'pop', query = '') => run.answer(`/${action}`, name, query, 120);

  it('lists every preset by name, and says in the preview what makes one and what it costs', async () => {
    const rows = run.list().trimEnd().split('\n');
    expect(rows[0]).to.match(/^defaults\t/);
    const preview = await run.answer('/preview', 'pop', '', 60);
    expect(preview).to.include('pop (defaults with other styles)').and.to.include('light, 5% of the GPU, 20% of a core').and.to.include('--lyrics-words pop');
    expect(Math.max(...preview.split('\n').filter(line => !line.includes('--')).map(line => line.length))).to.be.at.most(60);
    expect(await run.answer('/preview', '', '')).to.equal('No preset matches');
    const { gallery } = run, hard = 'Can be hard to read: ink on sharp-dark';
    expect(await run.answer('/preview', 'paper', '')).to.not.include('hard to read');
    gallery.kind = 'background';
    for (let step = 0; step < 60 && gallery.entry('paper')!.chosen.background !== 'sharp-dark'; step++) gallery.stepStyle('paper', 1);
    expect(await run.answer('/preview', 'paper', '')).to.include(hard);
    gallery.drop('paper');
    expect(await key('style-next', '')).to.equal('');
  });

  it('marks styles chosen and ratings on the row, and applies the look as chosen', async () => {
    while (run.gallery.kind !== 'colors') await key('kind-next');
    while (run.gallery.entry('pop')!.chosen.colors !== 'blue') await key('style-next');
    await key('rate-3');
    expect(run.list()).to.match(/^pop\t.*\*\*\*.*colors=blue/m);
    expect(await run.answer('/preview', 'pop', '')).to.include('colors=blue alone: heavy');
    expect(await key('apply')).to.include('pop is on every open page');
    expect(applied).to.deep.equal([lookOf(presetNamed('pop')!, { colors: 'blue' })]);
    await key('rate-none');
    await key('drop');
    expect(run.list()).to.not.match(/colors=blue|\*/);
  });

  it('opens the web page at the preset with its styles, and lists what is saved there', async () => {
    const opened: string[] = [];
    await run.close();
    run = new GalleryRun(io, { openPlaying: noPlayers, apply: async () => {}, costs: costsHere([], 'here'), openBrowser: async address => { opened.push(address); } });
    while (run.gallery.kind !== 'colors') await key('kind-next');
    await key('style-next');
    const { colors } = run.gallery.entry('pop')!.chosen;
    expect(await key('web')).to.include('pop is opening in your browser');
    const response = await fetch(opened[0], { redirect: 'manual' });
    const location = new URL(response.headers.get('location')!, opened[0]);
    expect(location.search).to.equal(`?preset=pop&colors=${colors}`);
    const saved = await fetch(new URL('/presets/api/save', location), { method: 'POST', headers: { 'x-sleeve-token': location.hash.slice('#token='.length) }, body: JSON.stringify({ name: 'pop', as: 'from-the-page' }) });
    expect(saved.status).to.equal(200);
    expect(run.list()).to.match(/^from-the-page\t/m);
  });

  it('saves under a name typed in the prompt, asking again before it replaces one, and the cursor goes there', async () => {
    expect(await key('save', 'pop', 'po')).to.include('disable-search').and.to.include('change-query(my-pop)');
    expect(await key('style-next'), 'other keys while typing').to.equal('');
    expect(await key('enter', 'pop', 'karaoke')).to.include('Enter again');
    expect(ownPresets().presets).to.deep.equal([]);
    let refused = '';
    await key('enter', 'pop', 'Not A Name').catch(error => { refused = error.message; });
    expect(refused).to.include('small letters');
    expect(await key('enter', 'pop', 'my-pop')).to.include('enable-search').and.to.include('Saved my-pop');
    expect(ownPresets().presets.map(({ name }) => name)).to.deep.equal(['my-pop']);
    expect(await run.answer('/loaded', '', '')).to.equal(`pos(${run.gallery.entries().length})+refresh-preview`);
    expect(await run.answer('/loaded', '', '')).to.equal('');
    await key('save', 'pop', 'po');
    expect(await key('escape'), 'the query is put back').to.include('change-query(po)');
    expect(await key('escape')).to.equal('abort');
  });

  it('deletes only one of the user\'s own, and only when asked twice in a row', async () => {
    expect(await key('delete', 'pop')).to.include('not one of yours');
    await key('save');
    await key('enter', 'pop', 'my-pop');
    await key('delete', 'my-pop');
    await key('rate-1', 'my-pop');
    expect(await key('delete', 'my-pop')).to.include('Alt-d again');
    expect(ownPresets().presets).to.have.length(1);
    expect(await key('delete', 'my-pop')).to.include('Deleted my-pop');
    expect(ownPresets().presets).to.deep.equal([]);
  });

  it('answers on a socket in a directory of its own, gone afterwards, and tells what failed in the header', async () => {
    await run.close();
    run = new GalleryRun(io, { openPlaying: noPlayers, apply: async () => { throw new Error('sleeved is not running (x)'); } });
    await run.listen();
    const ask = (route: string) => new Promise<string>((resolve, reject) => {
      http.get({ socketPath: run.socket, path: route }, response => {
        let text = '';
        response.setEncoding('utf8').on('data', chunk => { text += chunk; }).on('end', () => resolve(text));
      }).on('error', reject);
    });
    expect(await ask('/list')).to.equal(run.list());
    const failed = await ask('/apply?name=pop&q=&width=120');
    expect(failed).to.match(/^change-header/).and.to.include('sleeved is not running (x)');
    const { directory } = run;
    await run.close();
    expect(existsSync(directory)).to.equal(false);
    run = new GalleryRun(io, { openPlaying: noPlayers });
  });

  it('gives fzf text in delimiters it does not have, and says what is missing to run', () => {
    expect(fzfAction('change-header', 'a (b) [c]')).to.equal('change-header{a (b) [c]}');
    expect(galleryLacks(() => null)).to.equal('fzf');
    expect(galleryLacks(() => '--listen[=ADDR]')).to.include('newer fzf');
    expect(galleryLacks(file => (file === 'fzf' ? '--id-nth --listen=SOCKET_PATH' : null))).to.equal('curl');
    expect(galleryLacks(() => '--id-nth --listen=SOCKET_PATH')).to.equal(null);
    expect(costsHere([measured('pop', 'there')], 'here').host).to.equal('there');
  });

  // fzf checks its bindings as it starts, with --filter too
  (spawnSync('fzf', ['--version']).status === 0 && galleryLacks() === null ? it : it.skip)('gives fzf arguments it accepts', () => {
    const args = run.fzfArguments().filter(arg => !arg.startsWith('--listen'));
    const { status, stdout, stderr } = spawnSync('fzf', [...args, '--filter=karaoke'], { input: run.list(), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: path.dirname(run.directory) } });
    expect(stderr).to.equal('');
    expect(status).to.equal(0);
    expect(stdout).to.match(/^karaoke\t/m);
  });
});
