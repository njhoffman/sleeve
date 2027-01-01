import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { DisplayRequest } from '../daemon/server.ts';
import { requestUrl, SOURCE_ROOT, type StaticFiles } from '../daemon/static.ts';
import { tokenMatches } from '../daemon/token.ts';
import { API_PATH, PAGE_PATH, TOKEN_HEADER, type Catalogue, type CostShown, type Made, type RateRequest, type SaveRequest, type SaveStyleRequest, type Shown, type ShowRequest } from '../web/api.ts';
import { lookOf, presetNamed, presetOptions, propertyDefaults, stylesheetDefaults, type Preset, type Styles } from './catalogue.ts';
import { costOf, type PresetMeasurement } from './costs.ts';
import { presetMadeOf, type GalleryDeps } from './gallery.ts';
import { over, partOf, STYLE_KINDS, type Look, type StyleKind } from './kinds.ts';
import { PRESET_NAME, readOwnPreset, type OwnPreset } from './own.ts';
import { OWN_NAME, OWN_NAME_RULE } from './ownStyles.ts';
import { pictureName, picturesHere, readPicture } from './pictures.ts';
import { stylesKey } from './ratings.ts';
import { isOwnStyle, STYLES, stylesOf } from './styles.ts';

// The preset page's side of the server (docs/specs/presets.md): what sleeve presets web adds to the demo's server. The
// page (src/web/) asks for the presets, sends what is chosen and changed, and this makes the look of it, shows it in the
// page's frame, and saves, rates, deletes and applies. It keeps nothing of what a page is at.

export interface PresetsWebDeps extends Pick<GalleryDeps, 'presets' | 'save' | 'remove' | 'own' | 'ratings'> {
  files: StaticFiles;
  token: string;
  version: string;
  saveStyle: (kind: StyleKind, name: string, style: { summary: string; display: Look }) => void;
  removeStyle: (kind: StyleKind, name: string) => boolean;
  display: (request: DisplayRequest) => void;
  // To the pages sleeved serves; throws when it cannot
  apply: (look: Look) => Promise<void>;
  problems?: () => string[];
  costs?: { host: string; looks: ReadonlyMap<string, PresetMeasurement> };
  // After a save, a rating or a delete
  onChange?: () => void;
  now?: () => number;
}

class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_BODY_BYTES = 64 << 10;
// How long an address from admit() opens the page
const ADMIT_MS = 60_000;
// The page names its frame's instance itself; only these, so it moves no other page's look
const INSTANCE = /^web-[a-z0-9]{1,32}$/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function kindGiven(kind: unknown): StyleKind {
  if (!(STYLE_KINDS as readonly unknown[]).includes(kind)) throw new Refused(400, `No kind of style ${String(kind)}`);
  return kind as StyleKind;
}

const costShown = (cost: PresetMeasurement | undefined): CostShown | null => (cost ? { level: costOf(cost), gpu: Math.round(cost.gpuPercent), cpu: Math.round(cost.cpuPercent) } : null);

export class PresetsWeb {
  private deps: PresetsWebDeps;
  private defaults = stylesheetDefaults();
  private codes = new Map<string, { until: number; query: string }>();
  private now: () => number;

  constructor(deps: PresetsWebDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  // A path that opens the page once, soon: it goes on to the page with the token, which so never stands in a browser's
  // arguments, where every user of the machine can read it
  admit(open: { name?: string; chosen?: Styles } = {}): string {
    for (const [code, { until }] of this.codes) if (until < this.now()) this.codes.delete(code);
    const code = randomBytes(18).toString('base64url');
    const query = new URLSearchParams({ ...(open.name ? { preset: open.name } : {}), ...open.chosen }).toString();
    this.codes.set(code, { until: this.now() + ADMIT_MS, query });
    return `${PAGE_PATH}/open/${code}`;
  }

  catalogue(): Catalogue {
    const { presets, own, ratings, costs, problems, version } = this.deps;
    const mine = own(), rated = ratings.all(), pictures = picturesHere();
    const pictureOf = (name: string, look: Look) => [pictureName(name, look)].find(file => pictures.has(file)) ?? null;
    return {
      version, host: costs?.host ?? '', problems: problems?.() ?? [], defaults: propertyDefaults(this.defaults),
      presets: presets().map(({ name, description, of, styles, own: settings, change }) => ({
        name, description, of, own: mine.has(name), styles, changed: STYLE_KINDS.filter(kind => Object.keys(partOf(settings, kind)).length > 0),
        // Measured as sleeve has it: one of the user's with its name is another look
        ratings: Object.fromEntries(rated.get(name) ?? []), cost: mine.has(name) ? null : costShown(costs?.looks.get(name)),
        picture: pictureOf(name, change)
      })),
      styles: Object.fromEntries(STYLE_KINDS.map(kind => [kind, stylesOf(kind).map(({ name, summary }) => ({ name, summary, own: isOwnStyle(kind, name), cost: costShown(costs?.looks.get(`${kind}=${name}`)) }))])) as Catalogue['styles']
    };
  }

  // Answers a request for the page or its API; false for any other
  async serve(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
    const route = requestUrl(request)?.pathname;
    if (route === PAGE_PATH) return this.deps.files.send(path.join(SOURCE_ROOT, 'web', 'index.html'), request, response);
    if (route?.startsWith(`${PAGE_PATH}/open/`)) {
      this.open(route.slice(`${PAGE_PATH}/open/`.length), response);
      return true;
    }
    if (!route?.startsWith(API_PATH)) return false;
    try {
      const given = request.headers[TOKEN_HEADER];
      if (!tokenMatches(Array.isArray(given) ? given[0] : given, this.deps.token)) throw new Refused(401, 'The page needs its address with the token: open it again from sleeve presets web');
      const what = route.slice(API_PATH.length);
      if (what === 'catalogue' && request.method === 'GET') json(response, 200, this.catalogue());
      else if (what.startsWith('picture/') && request.method === 'GET') {
        const picture = this.picture(what.slice('picture/'.length));
        response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': picture.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' }).end(picture);
      } else if (request.method !== 'POST') throw new Refused(404, `No ${what} to read`);
      else json(response, 200, await this.run(what, await body(request)));
    } catch (error) {
      // Anything else is the server's own failure, or a file it could not write: said as it is, to the user's own page
      json(response, error instanceof Refused ? error.status : 500, { error: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }

  private open(code: string, response: ServerResponse): void {
    const found = this.codes.get(code);
    this.codes.delete(code);
    if (!found || found.until < this.now()) {
      response.writeHead(410, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('This address opens the page once, within a minute of being made: use the one sleeve presets web prints\n');
      return;
    }
    response.writeHead(303, { Location: `${PAGE_PATH}${found.query ? `?${found.query}` : ''}#token=${this.deps.token}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
  }

  private async run(what: string, given: Record<string, unknown>): Promise<unknown> {
    switch (what) {
      case 'show': {
        const { instance } = given as unknown as ShowRequest;
        if (typeof instance !== 'string' || !INSTANCE.test(instance)) throw new Refused(400, 'No instance of the page\'s own');
        const { preset, chosen, look } = this.made(given);
        this.deps.display({ instance, reset: true, ...look });
        return { look, base: lookOf(preset, chosen), options: presetOptions({ change: look }, this.defaults) } satisfies Shown;
      }
      case 'apply':
        await this.deps.apply(this.made(given).look);
        return {};
      case 'save': return this.save(given);
      case 'rate': {
        const { rating } = given as unknown as RateRequest;
        if (rating !== null && ![0, 1, 2, 3].includes(rating)) throw new Refused(400, 'A rating is 0 to 3, or null');
        const { preset, chosen } = this.made(given);
        this.deps.ratings.rate(preset.name, chosen, rating);
        return this.changed();
      }
      case 'delete': {
        const name = String(given.name);
        if (!this.deps.own().has(name) || !this.deps.remove(name)) throw new Refused(400, `${name} is not one of yours`);
        // Its ratings go with it, but for a preset of sleeve's it stood in for
        if (!presetNamed(name)) this.deps.ratings.forget(name);
        return this.changed();
      }
      case 'save-style': return this.saveStyle(given);
      case 'delete-style': {
        const kind = kindGiven(given.kind), name = String(given.name);
        const presets = this.deps.presets();
        if (!isOwnStyle(kind, name)) throw new Refused(400, `${name} is not one of your ${kind} styles`);
        const users = presets.filter(preset => preset.styles[kind] === name).map(preset => preset.name);
        if (users.length) throw new Refused(409, `${users.join(', ')} ${users.length > 1 ? 'are' : 'is'} made with ${name}: delete or save ${users.length > 1 ? 'those' : 'that'} without it first`);
        if (!this.deps.removeStyle(kind, name)) throw new Refused(400, `${name} is not one of your ${kind} styles`);
        this.unrate(kind, name);
        return this.changed();
      }
      default: throw new Refused(404, `No ${what} here`);
    }
  }

  // The preset named, with the styles and settings given over it, checked as a file of the user's is
  private made(given: Record<string, unknown>): { preset: Preset; chosen: Styles; own: OwnPreset; look: Look; edited: boolean } {
    const { name, chosen = {}, edits = {} } = given as unknown as Partial<Made>;
    const preset = this.deps.presets().find(each => each.name === name);
    if (!preset) throw new Refused(400, `No preset ${String(name)}`);
    if (!isObject(chosen) || !isObject(edits)) throw new Refused(400, 'chosen and edits are objects');
    const made = presetMadeOf(preset, chosen as Styles);
    const display = over(made.display ?? {}, edits as Look);
    const own: OwnPreset = { ...made, ...(Object.keys(display).length ? { display } : {}) };
    try {
      return { preset, chosen: chosen as Styles, own, look: readOwnPreset(preset.name, JSON.stringify(own)).change, edited: Object.keys(edits).length > 0 };
    } catch (error) {
      throw new Refused(400, error instanceof Error ? error.message : String(error));
    }
  }

  private save(given: Record<string, unknown>): Catalogue {
    const { as, description, replace } = given as unknown as SaveRequest;
    if (typeof as !== 'string' || !PRESET_NAME.test(as)) throw new Refused(400, 'A name has small letters, digits and hyphens, at most 40');
    const { preset, chosen, own, edited } = this.made(given);
    const mine = this.deps.own();
    if (replace !== true) {
      if (mine.has(as)) throw new Refused(409, `You have a ${as} already`);
      if (presetNamed(as)) throw new Refused(409, `${as} is one of sleeve's own: yours would stand in for it`);
    }
    const rating = edited ? undefined : this.deps.ratings.all().get(preset.name)?.get(stylesKey(chosen));
    const text = typeof description === 'string' ? description.trim() : '';
    this.deps.save(as, { ...own, description: text || `${own.description}${edited ? ', with changes of your own' : ''}` });
    // The rating of what was saved goes with it; another look's does not stay on the name
    if (rating !== undefined) this.deps.ratings.rate(as, {}, rating);
    else if (edited && mine.has(as)) this.deps.ratings.rate(as, {}, null);
    return this.changed();
  }

  private saveStyle(given: Record<string, unknown>): Catalogue {
    const { as, summary, replace } = given as unknown as SaveStyleRequest;
    const kind = kindGiven(given.kind);
    if (typeof as !== 'string' || !OWN_NAME.test(as)) throw new Refused(400, `A name has ${OWN_NAME_RULE}`);
    if (STYLES[kind].some(({ name }) => name === as)) throw new Refused(400, `${as} is one of sleeve's own ${kind} styles: take another name`);
    const { preset, look } = this.made(given);
    const had = isOwnStyle(kind, as);
    if (had && replace !== true) {
      const users = this.deps.presets().filter(each => each.styles[kind] === as).map(({ name }) => name);
      throw new Refused(409, `You have a ${kind} style ${as} already${users.length ? `, and ${users.join(', ')} would change with it` : ''}`);
    }
    const text = typeof summary === 'string' ? summary.trim() : '';
    this.deps.saveStyle(kind, as, { summary: text || `From ${preset.name}`, display: partOf(look, kind) });
    // What was thought of it is of the look it had
    if (had) this.unrate(kind, as);
    return this.changed();
  }

  // Takes back every rating of a preset with this style chosen over it
  private unrate(kind: StyleKind, name: string): void {
    for (const [preset, rated] of this.deps.ratings.all()) {
      for (const key of rated.keys()) {
        const chosen: Styles = Object.fromEntries(key.split(' ').filter(Boolean).map(each => each.split('=')));
        if (chosen[kind] === name) this.deps.ratings.rate(preset, chosen, null);
      }
    }
  }

  private picture(name: string): Buffer {
    const preset = this.deps.presets().find(each => each.name === name);
    const picture = preset && readPicture(pictureName(name, preset.change));
    if (!picture) throw new Refused(404, `No picture of ${name}`);
    return picture;
  }

  private changed(): Catalogue {
    this.deps.onChange?.();
    return this.catalogue();
  }
}

function json(response: ServerResponse, status: number, value: unknown): void {
  const text = JSON.stringify(value);
  response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' }).end(text);
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Refused(413, 'Too much at once');
    chunks.push(chunk);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (isObject(value)) return value;
  } catch { /* said below */ }
  throw new Refused(400, 'Not a JSON object');
}
