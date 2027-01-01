import { spawn as nodeSpawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_INTERVAL_S } from '../core/defaults.ts';
import { DemoStage } from '../demo/stage.ts';
import type { DisplayRequest } from '../daemon/server.ts';
import type { Styles } from '../presets/catalogue.ts';
import { costOf, type PresetMeasurement } from '../presets/costs.ts';
import { Gallery, type GalleryEntry } from '../presets/gallery.ts';
import { partOf, STYLE_KINDS } from '../presets/kinds.ts';
import { allPresets, deletePreset, ownPresets, savePreset } from '../presets/own.ts';
import { PresetRatings, type Rating } from '../presets/ratings.ts';
import { hardPair } from '../presets/readable.ts';
import { DEFAULT_STYLES, STYLES, styleNamed } from '../presets/styles.ts';
import { costsHere, type Costs } from './costsHere.ts';
import { systemSession, type OpenPlaying } from './demo.ts';
import { wrap } from './helpFormat.ts';
import { presetSummary } from './helpValues.ts';
import { errStyle, outStyle, problem, type Io } from './output.ts';
import { applyLook, kindText } from './presets.ts';
import { openInBrowser, openPresetsPage, type OpenedPage } from './presetsWeb.ts';
import { shellCommand } from './shell.ts';
import { pad, paint, type Paint } from './style.ts';

// `sleeve presets` in a terminal: the gallery (src/presets/gallery.ts) as an fzf list. This process holds the state, the
// demo's server and the window; fzf's keys ask it what to do over a Unix socket in a directory of this run's own, with
// curl, and it answers with fzf's actions. The tour and the window's keys move the list through fzf's own socket.

const KEYS: ReadonlyArray<readonly [key: string, action: string, shown: string, text: string]> = [
  ['enter', 'enter', 'Enter', 'show it in the window; again: close the window'],
  ['tab', 'kind-next', 'Tab', 'the next kind of style (Shift-Tab: back)'],
  ['btab', 'kind-back', '', ''],
  ['shift-right', 'style-next', 'Shift-Left/Right', 'the previous or next style of that kind'],
  ['shift-left', 'style-back', '', ''],
  ['alt-u', 'drop', 'Alt-u', 'back to its own styles'],
  ['alt-1', 'rate-1', 'Alt-1 to Alt-3', 'rate it, with the styles chosen'],
  ['alt-2', 'rate-2', '', ''],
  ['alt-3', 'rate-3', '', ''],
  ['alt-0', 'rate-0', 'Alt-0', 'hide it (Alt-Backspace: take the rating back)'],
  ['alt-bspace', 'rate-none', '', ''],
  ['alt-h', 'hidden', 'Alt-h', 'list the hidden ones too, or not'],
  ['alt-s', 'save', 'Alt-s', 'save it as a preset of your own'],
  ['alt-d', 'delete', 'Alt-d', 'delete one of your own (asks once)'],
  ['alt-e', 'web', 'Alt-e', 'open it on the web page, every setting with a control'],
  ['ctrl-o', 'apply', 'Ctrl-o', 'put it on the overlay and windows open now'],
  ['ctrl-d', 'tour', 'Ctrl-d', `tour from here, ${DEFAULT_INTERVAL_S} s each; again: stop`],
  ['esc', 'escape', 'Esc', 'quit, the window too']
];

// An fzf action with an argument, between delimiters the text does not have
export function fzfAction(name: string, text: string): string {
  const pair = ['()', '[]', '{}', '<>', '~~', '!!', '@@', '##', '%%', '^^', '&&', '**', ';;', '||'].find(([open, close]) => !text.includes(open) && !text.includes(close));
  return pair ? `${name}${pair[0]}${text}${pair[1]}` : `${name}(${text.replace(/[()]/g, '')})`;
}

// What fzf lacks to run the gallery; null when it has it all
export function galleryLacks(run: (file: string, args: string[]) => string | null = helpOf): string | null {
  const help = run('fzf', ['--help']);
  if (help === null) return 'fzf';
  if (!help.includes('--id-nth') || !help.includes('--listen=SOCKET_PATH')) return 'a newer fzf (0.77)';
  return run('curl', ['--version']) === null ? 'curl' : null;
}

function helpOf(file: string, args: string[]): string | null {
  const { status, stdout } = spawnSync(file, args, { encoding: 'utf8', timeout: 5000 });
  return status === 0 ? stdout : null;
}

const stars = (rating: Rating | null) => (rating === 0 ? 'hidden' : '*'.repeat(rating ?? 0));
const changesText = (chosen: Styles) => STYLE_KINDS.filter(kind => chosen[kind]).map(kind => `${kind}=${chosen[kind]}`).join(' ');

const costText = (cost: PresetMeasurement, paints: Paint): string => {
  const level = costOf(cost);
  const color = { light: paints.green, medium: paints.yellow, heavy: paints.red }[level];
  return `${color(level)}, ${cost.gpuPercent.toFixed(0)}% of the GPU, ${cost.cpuPercent.toFixed(0)}% of a core`;
};

// The list, a line each: the name for fzf, a tab, and what it shows
export function galleryRows(entries: GalleryEntry[], paints: Paint): string[] {
  const width = Math.max(0, ...entries.map(({ preset }) => preset.name.length));
  return entries.map(({ preset, chosen, rating, own, shown }) => {
    const changes = changesText(chosen);
    return [`${preset.name}\t${shown ? paints.green('>') : ' '}`, (own ? paints.magenta : paints.cyan)(pad(preset.name, width)), paints.yellow(pad(stars(rating), 6)), ...(changes ? [paints.yellow(changes)] : []), paints.dim(presetSummary(preset))].join(' ');
  });
}

export function galleryPreview(gallery: Gallery, name: string, costs: Costs, paints: Paint, width = 80): string[] {
  const entry = gallery.entry(name);
  if (!entry) return ['No preset matches'];
  const { preset, chosen, rating, own, shown } = entry;
  const { bold, dim, cyan, green, yellow } = paints;
  const lines = [
    `${bold(name)}${own ? dim(' (yours)') : preset.of ? dim(` (${preset.of} with other styles)`) : ''}${shown ? green(gallery.touring ? '  touring' : '  in the window') : ''}`, ...wrap(preset.description, width), '',
    bold('Styles')
  ];
  for (const kind of STYLE_KINDS) {
    const here = kind === gallery.kind;
    const choices = here ? dim(`  ${gallery.styleChoices(name).indexOf(chosen[kind]) + 1} of ${gallery.styleChoices(name).length}`) : '';
    lines.push(`${here ? green('>') : ' '} ${cyan(pad(kind, 11))}${(chosen[kind] ? yellow : String)(kindText(preset, chosen, kind))}${choices}`);
    const style = here ? styleNamed(kind, chosen[kind] ?? preset.styles[kind] ?? STYLES[kind][0].name) : null;
    if (style) for (const line of wrap(style.summary, width - 13)) lines.push(dim(`             ${line}`));
  }
  const hard = hardPair({ styles: preset.styles, changed: STYLE_KINDS.filter(kind => Object.keys(partOf(preset.own, kind)).length > 0) }, chosen, DEFAULT_STYLES);
  if (hard) for (const line of wrap(`Can be hard to read: ${hard.colors} on ${hard.background}`, width)) lines.push(yellow(line));
  lines.push('', `${bold('Rating')}  ${rating === null ? 'none' : rating === 0 ? 'hidden' : `${rating} of 3`}`, '');
  const measured = costs.looks.get(name);
  lines.push(`${bold('Cost')}${dim(` over a whole monitor on ${costs.host}`)}`, `  ${measured && !own ? costText(measured, paints) : 'not measured'}`);
  for (const kind of STYLE_KINDS) {
    const cost = chosen[kind] && costs.looks.get(`${kind}=${chosen[kind]}`);
    if (cost) lines.push(`  ${kind}=${chosen[kind]} alone: ${costText(cost, paints)}`);
  }
  const options = gallery.options(name);
  lines.push('', bold('Made by these sleeve shell options'), ...(options.length ? options : ['(the defaults)']).map(option => `  ${option}`), '', bold('Keys'));
  for (const [, , shown, text] of KEYS) {
    if (shown) wrap(text, width - 20).forEach((line, at) => lines.push(`  ${cyan(pad(at ? '' : shown, 18))}${line}`));
  }
  for (const line of wrap('In the window: Left and Right step, Space tours, s switches to what your players play, i names the look', width - 2)) lines.push(dim(`  ${line}`));
  return lines;
}

export interface GalleryCommandDeps {
  // fzf, given its arguments, the first list and its environment
  spawn?: typeof nodeSpawn;
  openShell?: typeof shellCommand;
  lacks?: () => string | null;
  // Applies a look to the pages sleeved serves (ctrl-o); throws when it cannot
  apply?: typeof applyLook;
  costs?: Costs;
  openBrowser?: typeof openInBrowser;
  // The session over the system's players
  openPlaying?: OpenPlaying;
}

// A run of the gallery: the state, the server behind it and the window
export class GalleryRun {
  readonly gallery: Gallery;
  readonly directory: string;
  readonly socket: string;
  readonly fzfSocket: string;
  private ratings = new PresetRatings();
  private costs: Costs;
  private paints: Paint;
  private stage: DemoStage | null = null;
  private opening: Promise<void> | null = null;
  // The web page (Alt-e), on a server of its own: what its frame shows leaves the window alone
  private page: Promise<OpenedPage> | null = null;
  private look: DisplayRequest = {};
  private window: ChildProcess | null = null;
  private server: http.Server;
  private deps: GalleryCommandDeps;
  private notice = '';
  // The terminal's, as fzf last said
  private columns = process.stdout.columns || 100;
  // A name being typed for a save, with the query to put back; `sure` once told it replaces something
  private naming: { from: string; query: string; sure: string | null } | null = null;
  private deleting: string | null = null;
  // Where the cursor goes once the list is in
  private moveTo: string | null = null;

  constructor(io: Io, deps: GalleryCommandDeps = {}) {
    this.deps = deps;
    this.paints = paint(outStyle(io));
    this.costs = deps.costs ?? costsHere();
    const { problems } = ownPresets();
    if (problems.length) this.notice = `Left out: ${problems[0]}${problems.length > 1 ? ` and ${problems.length - 1} more` : ''}`;
    this.directory = mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'sleeve-gallery-'));
    this.socket = path.join(this.directory, 'gallery.sock');
    this.fzfSocket = path.join(this.directory, 'fzf.sock');
    this.gallery = new Gallery({
      presets: () => allPresets(), own: () => new Set(ownPresets().presets.map(preset => preset.name)),
      save: savePreset, remove: deletePreset, ratings: this.ratings, intervalMs: DEFAULT_INTERVAL_S * 1000,
      display: request => {
        this.look = request;
        if (!this.opening) this.stage?.daemon.display(request);
      },
      useSong: song => this.stage ? this.stage.useSong(song) : Promise.resolve(),
      openWindow: () => void this.openWindow(),
      closeWindow: () => this.closeWindow(),
      onMove: name => void this.moved(name)
    });
    this.server = http.createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://gallery');
      this.answer(url.pathname, url.searchParams.get('name') ?? '', url.searchParams.get('q') ?? '', Number(url.searchParams.get('width')) || undefined).then(text => response.end(text), error => {
        this.notice = error instanceof Error ? error.message : String(error);
        response.end(this.header());
      });
    });
  }

  listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.socket, resolve);
    });
  }

  list(): string {
    return galleryRows(this.gallery.entries(), this.paints).map(row => `${row}\n`).join('');
  }

  fzfArguments(): string[] {
    const ask = (what: string, width = 'FZF_COLUMNS') => `curl -s -G --unix-socket ${shellQuote(this.socket)} http://gallery/${what} --data-urlencode name={1} --data-urlencode q={q} -d width=$${width}`;
    return [
      `--listen=${this.fzfSocket}`, '--with-shell=sh -c', '--ansi', '--no-multi', '--no-sort', '--layout=reverse', '--height=100%', '--delimiter=\t', '--with-nth=2', '--id-nth=1', '--track',
      '--prompt=preset> ', `--header=${this.headerText()}`, '--preview-window=right,55%,wrap,nohidden', `--preview=${ask('preview', 'FZF_PREVIEW_COLUMNS')}`,
      `--bind=load:transform:${ask('loaded')}`, ...KEYS.map(([key, action]) => `--bind=${key}:transform:${ask(action)}`)
    ];
  }

  // What a request gets: the list, the preview's text, or for a key fzf's actions
  async answer(route: string, name: string, query: string, width?: number): Promise<string> {
    const what = route.slice(1);
    if (width && what !== 'preview') this.columns = width;
    if (what === 'list') return this.list();
    if (what === 'preview') return galleryPreview(this.gallery, name, this.costs, this.paints, width).join('\n');
    if (what === 'loaded') return this.loaded();
    this.notice = '';
    if (this.naming) return this.named(what, query);
    const deleting = this.deleting;
    this.deleting = null;
    if (what === 'escape') return 'abort';
    if (what === 'hidden') {
      this.gallery.showHidden = !this.gallery.showHidden;
      this.notice = this.gallery.showHidden ? 'The hidden ones too' : '';
      return this.redraw();
    }
    if (what === 'kind-next' || what === 'kind-back') {
      this.gallery.nextKind(what === 'kind-next' ? 1 : -1);
      return `refresh-preview+${this.header()}`;
    }
    const entry = this.gallery.entry(name);
    if (!entry) return '';
    if (what === 'enter') this.gallery.toggle(name);
    else if (what === 'style-next' || what === 'style-back') this.gallery.stepStyle(name, what === 'style-next' ? 1 : -1);
    else if (what === 'drop') this.gallery.drop(name);
    else if (what === 'tour') this.gallery.tour(name);
    else if (what === 'save') {
      this.naming = { from: name, query, sure: null };
      this.notice = 'A name for it, then Enter (Esc: do not save)';
      return ['disable-search', fzfAction('change-prompt', 'save as> '), fzfAction('change-query', this.gallery.nameFor(name)), this.header()].join('+');
    } else if (what === 'delete') {
      if (!entry.own) this.notice = `${name} is not one of yours: Alt-0 hides it`;
      else if (deleting !== name) {
        this.deleting = name;
        this.notice = `Alt-d again deletes ${name}`;
      } else if (this.gallery.remove(name)) this.notice = `Deleted ${name}`;
    } else if (what === 'web') {
      await this.openPage(name, entry.chosen);
      this.notice = `${name} is opening in your browser; what you save there shows here`;
    } else if (what === 'apply') {
      await (this.deps.apply ?? applyLook)(this.gallery.look(name)!);
      this.notice = `${name} is on every open page; sleeve ctl display --reset goes back`;
    } else {
      const rating = /^rate-(?:([0-3])|none)$/.exec(what);
      if (!rating) return '';
      this.gallery.rate(name, rating[1] === undefined ? null : Number(rating[1]) as Rating);
      // A look gone from sight: say how to get it back
      if (rating[1] === '0') this.notice = `Hid ${name}${changesText(entry.chosen) ? ` with ${changesText(entry.chosen)}` : ''}; Alt-h lists the hidden`;
    }
    return this.redraw();
  }

  async close(): Promise<void> {
    this.gallery.close();
    await this.opening?.catch(() => {});
    this.closeWindow();
    await this.stage?.close();
    await this.page?.then(page => page.close(), () => {});
    this.ratings.close();
    this.server.close();
    this.server.closeAllConnections();
    rmSync(this.directory, { recursive: true, force: true });
  }

  private async openPage(name: string, chosen: Styles): Promise<void> {
    this.page ??= openPresetsPage({
      ratings: this.ratings, costs: this.costs, openPlaying: this.deps.openPlaying, ...(this.deps.apply ? { apply: this.deps.apply } : {}),
      onChange: () => {
        this.gallery.refresh();
        if (!this.naming) void this.tell(this.redraw());
      }
    }).catch(error => {
      this.page = null;
      throw error;
    });
    await (this.deps.openBrowser ?? openInBrowser)((await this.page).address({ name, chosen }));
  }

  // A key while a name is typed: only Enter and Esc do anything
  private named(what: string, query: string): string {
    const naming = this.naming!;
    if (what !== 'enter' && what !== 'escape') return '';
    if (what === 'enter') {
      const name = query.trim();
      const taken = this.gallery.taken(name, naming.from);
      if (taken && naming.sure !== name) {
        naming.sure = name;
        this.notice = `${taken}: Enter again replaces it, or type another name`;
        return this.header();
      }
      // A refusal (a name no preset can have) leaves the name to be corrected
      this.gallery.save(naming.from, name);
      this.moveTo = name;
      this.notice = `Saved ${name}`;
    }
    this.naming = null;
    // Saved: the whole list, so the new one is in it
    return ['enable-search', fzfAction('change-prompt', 'preset> '), fzfAction('change-query', what === 'enter' ? '' : naming.query), this.redraw()].join('+');
  }

  private loaded(): string {
    const name = this.moveTo;
    this.moveTo = null;
    const at = name === null ? -1 : this.gallery.entries().findIndex(({ preset }) => preset.name === name);
    return at < 0 ? '' : `pos(${at + 1})+refresh-preview`;
  }

  private redraw(): string {
    // The header before the reload: fzf passes over what follows one until the list is in
    return [this.header(), 'refresh-preview', fzfAction('reload-sync', `curl -s --unix-socket ${shellQuote(this.socket)} http://gallery/list`)].join('+');
  }

  private headerText(): string {
    const { dim, bold, yellow } = this.paints;
    return `${STYLE_KINDS.map(kind => (kind === this.gallery.kind ? bold(`[${kind}]`) : dim(kind))).join(' ')}\n${this.notice ? wrap(this.notice, Math.max(20, Math.floor(this.columns * 0.45) - 8)).map(yellow).join('\n') : dim('Enter shows it, Tab and Shift-Right change its styles')}`;
  }

  private header(): string {
    return fzfAction('change-header', this.headerText());
  }

  private async openWindow(): Promise<void> {
    if (this.opening) return;
    this.opening = (async () => {
      if (this.stage) return;
      const stage = new DemoStage({ demo: this.gallery, openPlaying: this.deps.openPlaying ?? systemSession, onSong: song => this.gallery.songChanged(song) });
      await stage.open();
      this.stage = stage;
    })();
    try {
      await this.opening;
    } catch (error) {
      this.opening = null;
      await this.windowGone(`The demo's server did not start: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.opening = null;
    this.stage!.daemon.display(this.look);
    // Closed again while the server started, or already open
    if (this.gallery.shown === null || this.window) return;
    let child: ChildProcess | null = null;
    const said: string[] = [];
    const open = (this.deps.openShell ?? shellCommand)(['--window', '--url', this.stage!.url, '--title', 'sleeve presets'], { out: () => {}, err: text => said.push(text) }, {
      spawn: (file, args, options) => {
        // Its output would draw over the list
        child = nodeSpawn(file, args, { ...options, stdio: ['ignore', 'ignore', 'pipe'] });
        child.stderr!.setEncoding('utf8').on('data', (text: string) => { said.push(...text.trim().split('\n')); said.splice(0, said.length - 5); });
        this.window = child;
        return child;
      }
    });
    const status = await open;
    // Another window since: this one was closed for it
    if (child !== null && this.window !== child) return;
    this.window = null;
    await this.windowGone(status === 0 ? '' : `The window closed (${status}): ${said.at(-1) ?? 'it says nothing of why'}`);
  }

  private closeWindow(): void {
    this.window?.kill('SIGINT');
    this.window = null;
  }

  private async windowGone(notice: string): Promise<void> {
    this.gallery.windowClosed();
    this.notice = notice;
    await this.tell(this.redraw());
  }

  // The list follows the tour; where a query hides the preset, it stays
  private async moved(name: string): Promise<void> {
    if (this.naming) return;
    const shown = JSON.parse(await this.fzf('GET', '/?limit=1000') || '{}') as { matches?: Array<{ text: string }> };
    const at = shown.matches?.findIndex(({ text }) => text.startsWith(`${name}\t`)) ?? -1;
    await this.tell([...(at < 0 ? [] : [`pos(${at + 1})`]), this.redraw()].join('+'));
  }

  private tell(actions: string): Promise<string> {
    return this.fzf('POST', '/', actions);
  }

  // fzf may be gone, or going: then there is nothing to tell
  private fzf(method: string, route: string, body = ''): Promise<string> {
    return new Promise(resolve => {
      const request = http.request({ socketPath: this.fzfSocket, method, path: route, headers: { 'content-length': Buffer.byteLength(body) }, timeout: 2000 }, response => {
        let text = '';
        response.setEncoding('utf8').on('data', chunk => { text += chunk; }).on('end', () => resolve(text)).on('error', () => resolve(''));
      });
      request.on('error', () => resolve('')).on('timeout', () => request.destroy());
      request.end(body);
    });
  }
}

const shellQuote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

export async function galleryCommand(io: Io, deps: GalleryCommandDeps = {}): Promise<number> {
  const run = new GalleryRun(io, deps);
  const stop: Array<() => void> = [];
  try {
    await run.listen();
    const fzf = (deps.spawn ?? nodeSpawn)('fzf', run.fzfArguments(), { stdio: ['pipe', 'ignore', 'inherit'] });
    fzf.stdin!.on('error', () => {});
    fzf.stdin!.end(run.list());
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      const end = () => { fzf.kill('SIGTERM'); };
      process.on(signal, end);
      stop.push(() => process.off(signal, end));
    }
    const status = await new Promise<number>((resolve, reject) => {
      fzf.once('error', reject);
      fzf.once('exit', (code, signal) => resolve(code ?? (signal ? 130 : 1)));
    });
    // 2 is an error of fzf's own, which it printed; anything else is the list left
    if (status === 2) problem(io, `fzf could not show the gallery${errStyle(io).tty ? ' (its message is above)' : ''}`);
    return status === 2 ? 1 : 0;
  } finally {
    await run.close();
    for (const each of stop) each();
  }
}
