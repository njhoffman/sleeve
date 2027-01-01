import { STYLE_KINDS, stylesKey, type Rating, type StyleKind } from '../presets/kinds.ts';
import { numberOf, type Control } from '../presets/properties.ts';
import { API_PATH, TOKEN_HEADER, type Catalogue, type PresetShown, type Shown } from './api.ts';
import { chosenIn, colorText, Editor, filterPresets, hardHere, ownStyleText, parseColor, RATING_FILTERS, rowsOf, valueProblem, withUnit, type Colors, type RatingFilter, type Row, type Kept } from './state.ts';

// The preset page (docs/specs/presets.md): the presets on the left, the chosen one in the real page's own frame, a picker
// for each kind of style under it, and every setting with a control on the right. The server makes the look
// (src/presets/web.ts); what is chosen and changed is in state.ts, which holds all there is to decide.

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, { text, ...rest }: Partial<Omit<HTMLElementTagNameMap[K], 'style' | 'children'>> & { text?: string } = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const made = Object.assign(document.createElement(tag), rest);
  if (text !== undefined) made.textContent = text;
  made.append(...children);
  return made;
}

// The token comes once in the address; it stays for this tab, and leaves the address and the history
const TOKEN_KEY = 'sleeve.token';
const given = new URLSearchParams(location.hash.slice(1)).get('token');
if (given) {
  sessionStorage.setItem(TOKEN_KEY, given);
  history.replaceState(null, '', location.pathname + location.search);
}
const token = given ?? sessionStorage.getItem(TOKEN_KEY) ?? '';

class Failed extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// A picture as an address an <img> takes: asked for with the token, which an <img> cannot send
async function pictureAddress(name: string): Promise<string> {
  const response = await fetch(`${API_PATH}picture/${encodeURIComponent(name)}`, { headers: { [TOKEN_HEADER]: token } });
  if (!response.ok) throw new Failed(response.status, `No picture of ${name}`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error(`No picture of ${name}`));
    reader.readAsDataURL(blob);
  });
}

async function ask<T>(what: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_PATH + what, { headers: { [TOKEN_HEADER]: token, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  } catch {
    throw new Failed(0, 'sleeve presets web has stopped: start it again and open the page it prints');
  }
  const answer = await response.json() as T & { error?: string };
  if (!response.ok) throw new Failed(response.status, answer.error ?? `It answered ${response.status}`);
  return answer;
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;
function notice(text: string, bad = false): void {
  const box = $('notice');
  box.textContent = text;
  box.classList.toggle('bad', bad);
  clearTimeout(noticeTimer);
  if (text) noticeTimer = setTimeout(() => { box.textContent = ''; }, bad ? 12_000 : 5000);
}
const failed = (error: unknown) => notice(error instanceof Error ? error.message : String(error), true);

// A reload keeps the frame's instance, so the server holds one look for this page, and the changes not saved. Only a
// reload: a tab duplicated has the same storage, and is a page of its own
const reloaded = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
const INSTANCE_KEY = 'sleeve-presets-instance', DRAFTS_KEY = 'sleeve-presets-drafts';
const instance = (reloaded && sessionStorage.getItem(INSTANCE_KEY)) || `web-${Math.random().toString(36).slice(2, 12)}`;
sessionStorage.setItem(INSTANCE_KEY, instance);
let catalogue: Catalogue;
let editor: Editor;
let shown: Shown = { look: {}, base: {}, options: [] };
let kind: StyleKind = 'layout';

const preset = (): PresetShown => catalogue.presets.find(({ name }) => name === editor.name) ?? catalogue.presets[0];

// The look, asked for after each change: the newest one only, one at a time, however fast a slider moves
let asking = false, askAgain = false;
async function show(): Promise<void> {
  sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(editor.kept()));
  if (asking) {
    askAgain = true;
    return;
  }
  asking = true;
  do {
    askAgain = false;
    try {
      const answer = await ask<Shown>('show', { ...editor.made, instance });
      // A newer change is on its way: its answer is the one to draw
      if (!askAgain) {
        shown = answer;
        drawProperties();
      }
    } catch (error) {
      failed(error);
    }
  } while (askAgain);
  asking = false;
}

function changed(): void {
  drawList();
  drawHead();
  drawStyles();
  const params = new URLSearchParams({ preset: editor.name, ...editor.draft.chosen });
  history.replaceState(null, '', `${location.pathname}?${params}`);
  void show();
}

// The list

const stars = (rating: Rating | undefined) => (rating === 0 ? 'hidden' : '\u2605'.repeat(rating ?? 0));

// The pictures loaded, by their file's name, which changes with the look; each is asked for as it comes into sight
const pictures = new Map<string, Promise<string>>();
const loaded = new Map<string, string>();
const inSight = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    inSight.unobserve(target);
    const { name = '', file = '' } = (target as HTMLImageElement).dataset;
    if (!pictures.has(file)) pictures.set(file, pictureAddress(name));
    pictures.get(file)!.then(address => {
      loaded.set(file, address);
      (target as HTMLImageElement).src = address;
    }, () => pictures.delete(file));
  }
}, { rootMargin: '400px' });

function pictureOf({ name, picture }: PresetShown): HTMLImageElement {
  const image = element('img', { className: 'picture', alt: '', width: 1280, height: 720 });
  const address = loaded.get(picture!);
  if (address) image.src = address;
  else {
    Object.assign(image.dataset, { name, file: picture! });
    inSight.observe(image);
  }
  return image;
}

function drawList(): void {
  inSight.disconnect();
  const list = $('presets');
  const found = filterPresets(catalogue.presets, $<HTMLInputElement>('filter').value, $<HTMLSelectElement>('rating-filter').value as RatingFilter, $<HTMLInputElement>('variants').checked);
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.preset : undefined;
  list.replaceChildren(...found.map(each => {
    const marks = [editor.touched(each.name) ? 'changed' : '', each.own ? 'yours' : '', stars(each.ratings[''])].filter(Boolean).join(' ');
    const button = element('button', { type: 'button' }, ...(each.picture ? [pictureOf(each)] : []), element('span', { className: 'line' }, element('span', { className: 'preset-name', text: each.name }), element('span', { className: 'marks', text: marks })), element('span', { className: 'what', text: each.description }));
    button.dataset.preset = each.name;
    button.setAttribute('aria-current', String(each.name === editor.name));
    button.onclick = () => choose(each.name);
    return element('li', {}, button);
  }));
  if (!found.length) list.append(element('li', { className: 'none', text: 'No preset matches. Try fewer words, or Show: all.' }));
  $('count').textContent = found.length === catalogue.presets.length ? String(found.length) : `${found.length} of ${catalogue.presets.length}`;
  if (focused) list.querySelector<HTMLElement>(`[data-preset="${focused}"]`)?.focus({ preventScroll: true });
}

function choose(name: string): void {
  editor.select(name);
  changed();
}

// Its name, its rating and what can be done with it

function drawHead(): void {
  const at = preset(), { chosen, edits } = editor.draft;
  const touched = editor.touched(at.name);
  $('name').textContent = touched ? `${at.name}, changed` : at.name;
  $('description').textContent = `${at.description}${at.of ? ` (${at.of} with other styles)` : ''}`;
  $<HTMLButtonElement>('undo').disabled = !editor.canUndo;
  $<HTMLButtonElement>('redo').disabled = !editor.canRedo;
  $<HTMLButtonElement>('clear').disabled = !touched;
  $('delete').hidden = !at.own;
  const rating = at.ratings[stylesKey(chosen)];
  // A rating is of a preset with styles: single settings have no name to keep one under
  const edited = Object.keys(edits).length > 0;
  const choices: Array<readonly [Rating, string, string]> = [[1, '\u2605', '1 of 3'], [2, '\u2605\u2605', '2 of 3'], [3, '\u2605\u2605\u2605', '3 of 3'], [0, 'Hide', 'Hide it from the lists']];
  $('rating').replaceChildren(...choices.map(([value, text, title]) => {
    const button = element('button', { type: 'button', text, title: edited ? 'Save your changes first, then rate the preset they make' : title, disabled: edited });
    button.setAttribute('aria-label', title);
    button.setAttribute('aria-pressed', String(rating === value));
    button.onclick = () => void change('rate', { name: at.name, chosen, rating: rating === value ? null : value });
    return button;
  }));
  const cost = touched ? null : at.cost;
  $('cost').textContent = cost ? `${cost.level[0].toUpperCase()}${cost.level.slice(1)} to draw: ${cost.gpu}% of the GPU, ${cost.cpu}% of a core over a monitor on ${catalogue.host}` : touched ? 'Cost not measured with these changes' : 'Cost not measured';
}

// What changes the presets themselves answers with the catalogue as it is then
async function change(what: string, body: unknown, then = () => {}): Promise<boolean> {
  try {
    catalogue = await ask<Catalogue>(what, body);
  } catch (error) {
    failed(error);
    return false;
  }
  then();
  if (!catalogue.presets.some(({ name }) => name === editor.name)) editor.select(catalogue.presets[0].name);
  changed();
  return true;
}

// The styles

function drawStyles(): void {
  const at = preset(), { chosen } = editor.draft;
  const focused = document.activeElement?.id;
  $('styles').replaceChildren(...STYLE_KINDS.map(each => {
    const styles = catalogue.styles[each];
    const select = element('select', { id: `style-${each}` }, element('optgroup', { label: 'The preset\'s own' }, element('option', { value: '', text: ownStyleText(catalogue, at, each) })), ...[['In its place', false], ['Yours', true]].map(([label, own]) => [label as string, styles.filter(style => style.own === own)] as const).filter(([, some]) => some.length)
      .map(([label, some]) => element('optgroup', { label }, ...some.map(({ name }) => element('option', { value: name, text: hardHere(catalogue, at, editor.draft, each, name) ? `${name} (hard to read here)` : name })))));
    select.value = chosen[each] ?? '';
    const pick = (name: string) => {
      editor.style(each, name || undefined);
      changed();
    };
    select.onchange = () => pick(select.value);
    const step = (delta: number, text: string, label: string) => {
      const button = element('button', { type: 'button', text, id: `style-${each}-${delta}` });
      button.setAttribute('aria-label', `${label} ${each} style`);
      button.onclick = () => pick(select.options[(select.selectedIndex + delta + select.options.length) % select.options.length].value);
      return button;
    };
    const named = styles.find(({ name }) => name === (chosen[each] ?? at.styles[each] ?? styles[0].name));
    const box = element('div', { className: `style-picker${chosen[each] ? ' chosen' : ''}` }, element('label', { htmlFor: select.id }, element('span', { text: each }), element('small', { text: chosen[each] ? 'changed' : '' })), step(-1, '\u2039', 'Previous'), select, step(1, '\u203a', 'Next'),
      element('p', { text: `${named?.summary ?? ''}${chosen[each] && named?.cost && named.cost.level !== 'light' ? `. ${named.cost.level[0].toUpperCase()}${named.cost.level.slice(1)} to draw` : ''}` }));
    const hard = each === 'colors' ? hardHere(catalogue, at, editor.draft) : null;
    if (hard) box.append(element('p', { className: 'hard', text: `${hard.colors} can be hard to read on ${hard.background}` }));
    return box;
  }));
  if (focused?.startsWith('style-')) document.getElementById(focused)?.focus();
}

// The settings. A row is kept while its kind shows, so a slider being dragged or a field being typed in stays itself

interface Drawn {
  root: HTMLElement;
  update: (row: Row) => void;
}
let drawn = new Map<string, Drawn>();

function set(name: string, value: string | undefined, drag = false): void {
  editor.set(name, value, drag);
  drawHead();
  if (!drag) drawList();
  void show();
}

function drawKinds(): void {
  $('kinds').replaceChildren(...STYLE_KINDS.map(each => {
    const button = element('button', { type: 'button', text: each, id: `kind-${each}` });
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(each === kind));
    button.tabIndex = each === kind ? 0 : -1;
    button.classList.toggle('edited', rowsOf(each, { ...shown, edits: editor.draft.edits, defaults: catalogue.defaults }).some(({ edited }) => edited));
    button.onclick = () => {
      kind = each;
      $<HTMLInputElement>('find').value = '';
      drawProperties();
    };
    return button;
  }));
}

function drawProperties(): void {
  const focused = document.activeElement?.id;
  drawKinds();
  if (focused?.startsWith('kind-')) document.getElementById(focused)?.focus();
  const words = $<HTMLInputElement>('find').value.toLowerCase().split(/\s+/).filter(Boolean);
  const given = { look: shown.look, base: shown.base, edits: editor.draft.edits, defaults: catalogue.defaults };
  // A search is over every kind
  const rows = (words.length ? STYLE_KINDS : [kind]).flatMap(each => rowsOf(each, given))
    .filter(({ property: { name, label, help } }) => words.every(word => `${name} ${label} ${help}`.toLowerCase().includes(word)))
    .filter(({ differs, edited }) => differs || edited || !$<HTMLInputElement>('differs').checked);
  const box = $('properties');
  if ([...drawn.keys()].join() !== rows.map(({ property }) => property.name).join()) {
    drawn = new Map(rows.map(row => [row.property.name, propertyRow(row)]));
    box.replaceChildren(...[...drawn.values()].map(({ root }) => root));
    if (!rows.length) box.append(element('p', { className: 'none', text: words.length ? 'No setting matches.' : 'Nothing of this kind is set: every setting is as a window has it.' }));
    box.scrollTop = 0;
  }
  for (const row of rows) drawn.get(row.property.name)!.update(row);
  // A search is over every kind, and a style is of one
  $('style-actions').hidden = words.length > 0;
  $('save-style').textContent = `Save as a ${kind} style`;
  const mine = ownStyleHere();
  $('delete-style').hidden = !mine;
  $('delete-style').textContent = `Delete ${mine ?? ''}`;
}

// The style of the user's own the kind has now, the preset's or chosen
function ownStyleHere(): string | null {
  const name = editor.draft.chosen[kind] ?? preset().styles[kind];
  return catalogue.styles[kind].find(style => style.own && style.name === name)?.name ?? null;
}

function propertyRow({ property }: Row): Drawn {
  const { name, label, help, control } = property;
  const id = `set-${name.replace(/^--/, '')}`;
  const back = element('button', { type: 'button', className: 'back', text: 'Undo change' });
  back.onclick = () => set(name, undefined);
  const made = controlFor(control, id, label, (value, drag) => set(name, value, drag));
  const root = element('div', { className: 'property', title: name },
    element('div', { className: 'head' }, element('label', { className: 'label', htmlFor: id, text: label }), back), element('p', { className: 'help', text: help }), made.root);
  return {
    root,
    update: ({ value, before, edited, differs }) => {
      root.classList.toggle('differs', differs);
      back.hidden = !edited;
      back.title = `Back to ${before || 'the default'}`;
      made.update(value);
    }
  };
}

type Change = (value: string, drag?: boolean) => void;
interface Made {
  root: HTMLElement;
  update: (value: string) => void;
}

function controlFor(control: Control, id: string, label: string, change: Change): Made {
  const root = element('div', { className: 'control' });
  const words = ('words' in control ? control.words ?? [] : []).map(word => {
    const button = element('button', { type: 'button', className: 'word', text: word });
    button.onclick = () => change(word);
    return [word, button] as const;
  });
  const markWords = (value: string) => { for (const [word, button] of words) button.setAttribute('aria-pressed', String(word === value)); };
  const typed = typedField(control, change);

  switch (control.type) {
    case 'choice': {
      const select = element('select', { id }, ...control.values.map(value => element('option', { value, text: value })));
      select.onchange = () => change(select.value);
      root.append(select);
      return { root, update: value => { select.value = value; } };
    }
    case 'several': {
      const boxes = control.values.map(value => element('input', { type: 'checkbox', value }));
      boxes[0].id = id;
      const read = () => boxes.filter(box => box.checked).map(box => box.value).join(',') || 'none';
      for (const box of boxes) box.onchange = () => change(read());
      root.append(element('div', { className: 'several' }, ...boxes.map(box => element('label', {}, box, ` ${box.value}`))));
      return { root, update: value => { const on = value.split(/[ ,]+/); for (const box of boxes) box.checked = on.includes(box.value); } };
    }
    case 'number': {
      const range = element('input', { type: 'range', id, min: String(control.min), max: String(control.max), step: String(control.step) });
      range.oninput = () => {
        typed.input.value = `${range.value}${control.unit}`;
        change(typed.input.value, true);
      };
      range.onchange = () => {
        editor.settle();
        drawList();
      };
      typed.input.setAttribute('aria-label', `${label}, typed`);
      root.append(range, typed.input, ...words.map(([, button]) => button), typed.problem);
      return {
        root,
        update: value => {
          const amount = numberOf(control, value);
          if (amount !== null && document.activeElement !== range) range.value = String(amount);
          typed.update(value);
          markWords(value);
        }
      };
    }
    case 'color': {
      const pickers = element('span', { className: 'control' });
      let colors: Colors | null = null;
      let drawnStops = 0;
      const put = (next: Colors, drag = false) => {
        colors = next;
        change(colorText(next), drag);
      };
      // The pickers stay while their number does: one open must not be taken away from under the pointer
      const draw = (value: string) => {
        colors = parseColor(value, control);
        const stops = colors?.stops ?? ['#808080'];
        const more = pickers.querySelector<HTMLElement>('.more');
        // No color to add one to while it is a word
        if (more) more.hidden = !colors;
        if (drawnStops === stops.length) {
          [...pickers.querySelectorAll<HTMLInputElement>('input[type=color]')].forEach((input, at) => { if (document.activeElement !== input) input.value = stops[at]; });
          const alpha = pickers.querySelector<HTMLInputElement>('.alpha');
          if (alpha && document.activeElement !== alpha) alpha.value = String(colors?.alpha ?? 1);
          const angle = pickers.querySelector<HTMLInputElement>('.angle');
          if (angle && document.activeElement !== angle) angle.value = String(colors?.angle ?? 90);
          return;
        }
        drawnStops = stops.length;
        const now = (): Colors => colors ?? { stops: [...stops], alpha: 1, angle: null };
        const made: HTMLElement[] = stops.map((stop, at) => {
          const input = element('input', { type: 'color', value: stop });
          input.setAttribute('aria-label', stops.length > 1 ? `${label}, color ${at + 1}` : label);
          input.oninput = () => put({ ...now(), stops: now().stops.map((each, index) => (index === at ? input.value : each)) }, true);
          input.onchange = () => editor.settle();
          return input;
        });
        if (control.alpha) {
          const alpha = element('input', { type: 'range', className: 'alpha', min: '0', max: '1', step: '0.05', value: String(colors?.alpha ?? 1), title: 'How much of it shows' });
          alpha.setAttribute('aria-label', `${label}, opacity`);
          alpha.oninput = () => put({ ...now(), alpha: Number(alpha.value) }, true);
          alpha.onchange = () => editor.settle();
          made.push(alpha);
        }
        if (control.gradient) {
          if (stops.length < 4) {
            const more = element('button', { type: 'button', className: 'word more', text: 'Add a color', hidden: !colors });
            more.onclick = () => put({ ...now(), stops: [...now().stops, now().stops.at(-1)!] });
            made.push(more);
          }
          if (stops.length > 1) {
            const fewer = element('button', { type: 'button', className: 'word', text: 'Remove one' });
            fewer.onclick = () => put({ ...now(), stops: now().stops.slice(0, -1) });
            const angle = element('input', { type: 'number', className: 'angle', min: '0', max: '360', step: '5', value: String(colors?.angle ?? 90), title: 'The gradient\'s angle, in degrees: 90 is left to right' });
            angle.setAttribute('aria-label', `${label}, angle in degrees`);
            angle.onchange = () => put({ ...now(), angle: angle.value === '' || Number(angle.value) === 90 ? null : Number(angle.value) });
            made.push(fewer, angle);
          }
        }
        pickers.replaceChildren(...made);
      };
      typed.input.id = id;
      typed.input.classList.add('wide');
      root.append(pickers, ...words.map(([, button]) => button), typed.input, typed.problem);
      return { root, update: value => { draw(value); typed.update(value); markWords(value); } };
    }
    case 'text': {
      typed.input.id = id;
      typed.input.classList.add('wide');
      typed.input.placeholder = control.example;
      root.append(typed.input, ...words.map(([, button]) => button), typed.problem);
      return { root, update: value => { typed.update(value); markWords(value); } };
    }
  }
}

// A field for a value as a look has it, taken on Enter or as it loses the focus, and said to be wrong where it is
function typedField(control: Control, change: Change): { input: HTMLInputElement; problem: HTMLElement; update: (value: string) => void } {
  const input = element('input', { className: 'value', autocomplete: 'off', spellcheck: false });
  const problem = element('span', { className: 'problem', hidden: true });
  const say = (text: string | null) => {
    problem.hidden = text === null;
    problem.textContent = text === null ? '' : `This takes ${text}`;
    input.setAttribute('aria-invalid', String(text !== null));
  };
  let last = '';
  input.onchange = () => {
    const value = input.value.trim();
    if (!value || value === last) {
      input.value = last;
      return say(null);
    }
    const wrong = valueProblem(control, value);
    say(wrong);
    if (wrong === null) change(withUnit(control, value));
  };
  return {
    input, problem,
    update: value => {
      const moved = value !== last;
      last = value;
      if (document.activeElement === input && !moved) return;
      if (moved || problem.hidden) {
        input.value = value;
        say(null);
      }
    }
  };
}

// The frame: the page at a monitor's size, shrunk to fit, so the look has the proportions it has there

const SIZES: ReadonlyArray<readonly [label: string, width: number, height: number]> = [
  ['1920 x 1080', 1920, 1080], ['2560 x 1440', 2560, 1440], ['3440 x 1440, wide', 3440, 1440], ['1080 x 1920, on its side', 1080, 1920], ['1000 x 700, a window', 1000, 700]
];

function fit(): void {
  const [, width, height] = SIZES[$<HTMLSelectElement>('size').selectedIndex];
  const stage = $('stage'), screen = $('screen');
  const scale = Math.min(stage.clientWidth / width, stage.clientHeight / height);
  Object.assign(screen.style, { width: `${width}px`, height: `${height}px`, transform: `scale(${scale})`, left: `${(stage.clientWidth - width * scale) / 2}px`, top: `${(stage.clientHeight - height * scale) / 2}px` });
}

function loadFrame(): void {
  const overlay = $<HTMLInputElement>('overlay').checked;
  $('screen').classList.toggle('desktop', overlay);
  $<HTMLIFrameElement>('frame').src = `/?instance=${instance}${overlay ? '&mode=overlay' : ''}#token=${token}`;
}

// Saving

// What the dialog saves: the preset as it is now, or the kind shown as a style
let saving: StyleKind | null = null;

function askName(): void {
  const at = preset();
  saving = null;
  $('save-title').textContent = 'Save as a preset of your own';
  $<HTMLInputElement>('save-name').value = at.own ? at.name : `my-${at.name}`.slice(0, 40);
  $<HTMLInputElement>('save-description').value = at.own ? at.description : '';
  $<HTMLInputElement>('save-description').placeholder = at.description;
  openDialog();
}

function askStyleName(): void {
  saving = kind;
  const mine = ownStyleHere();
  $('save-title').textContent = `Save as a ${kind} style of your own`;
  $<HTMLInputElement>('save-name').value = mine ?? `my-${editor.draft.chosen[kind] ?? preset().styles[kind] ?? preset().name}`.slice(0, 40);
  $<HTMLInputElement>('save-description').value = catalogue.styles[kind].find(({ name }) => name === mine)?.summary ?? '';
  $<HTMLInputElement>('save-description').placeholder = `From ${preset().name}`;
  openDialog();
}

function openDialog(): void {
  sure = null;
  sayProblem('');
  $<HTMLDialogElement>('save-dialog').showModal();
  $<HTMLInputElement>('save-name').select();
}
// The name that was said to be taken: saving it again replaces that one
let sure: string | null = null;
function sayProblem(text: string): void {
  $('save-problem').textContent = text;
  $('save-go').textContent = sure === null ? 'Save' : 'Replace it';
}

async function save(): Promise<void> {
  const as = $<HTMLInputElement>('save-name').value.trim();
  const at = preset(), of = saving, description = $<HTMLInputElement>('save-description').value;
  try {
    // One's own, saved over itself, is not asked about
    catalogue = of ? await ask<Catalogue>('save-style', { ...editor.made, kind: of, as, summary: description, replace: sure === as })
      : await ask<Catalogue>('save', { ...editor.made, as, description, replace: sure === as || (at.own && as === at.name) });
  } catch (error) {
    sure = error instanceof Failed && error.status === 409 ? as : null;
    sayProblem(error instanceof Error ? error.message : String(error));
    return;
  }
  $<HTMLDialogElement>('save-dialog').close();
  // The look stays as it is: what was changed of the kind is the style now
  if (of) editor.style(of, as);
  else editor.saved(as);
  changed();
  notice(`Saved ${as}`);
}

function listen(): void {
  $('filter').oninput = drawList;
  $('rating-filter').onchange = drawList;
  $('variants').onchange = drawList;
  $('find').oninput = drawProperties;
  $('differs').onchange = drawProperties;
  const step = (move: () => void) => () => {
    move();
    changed();
  };
  const undo = step(() => editor.undo()), redo = step(() => editor.redo());
  $('undo').onclick = undo;
  $('redo').onclick = redo;
  $('clear').onclick = step(() => editor.clear());
  $('copy').onclick = () => {
    const text = ['sleeve shell', ...shown.options].join(' ');
    navigator.clipboard.writeText(text).then(() => notice(`Copied: ${text}`), () => notice(`The browser did not let the page copy. The options: ${text}`, true));
  };
  $('apply').onclick = () => void ask('apply', editor.made).then(() => notice(`${editor.name} is on every open page; sleeve ctl display --reset goes back`), failed);
  $('save').onclick = askName;
  $('save-cancel').onclick = () => $<HTMLDialogElement>('save-dialog').close();
  $('save-name').oninput = () => {
    sure = null;
    sayProblem('');
  };
  $('save-dialog').querySelector('form')!.onsubmit = event => {
    event.preventDefault();
    void save();
  };
  $('delete').onclick = () => {
    const { name } = preset();
    if (!confirm(`Delete ${name}? There is no way back.`)) return;
    void change('delete', { name }).then(done => {
      if (!done) return;
      editor.forget(name);
      changed();
      notice(`Deleted ${name}`);
    });
  };
  $('save-style').onclick = askStyleName;
  $('delete-style').onclick = () => {
    const name = ownStyleHere(), of = kind;
    if (!name || !confirm(`Delete the ${of} style ${name}? There is no way back.`)) return;
    void change('delete-style', { kind: of, name }, () => editor.forgetStyle(of, name)).then(done => { if (done) notice(`Deleted ${name}`); });
  };
  $('kinds').onkeydown = event => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    const next = STYLE_KINDS[(STYLE_KINDS.indexOf(kind) + delta + STYLE_KINDS.length) % STYLE_KINDS.length];
    document.getElementById(`kind-${next}`)!.click();
    document.getElementById(`kind-${next}`)!.focus();
  };
  $('presets').onkeydown = event => {
    const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const buttons = [...$('presets').querySelectorAll<HTMLButtonElement>('button')];
    const next = buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + delta];
    if (!delta || !next) return;
    event.preventDefault();
    next.focus();
    next.click();
  };
  addEventListener('keydown', event => {
    // A field being typed in has an undo of its own
    const typing = event.target instanceof HTMLInputElement && !['range', 'checkbox', 'color'].includes(event.target.type);
    if (typing || $<HTMLDialogElement>('save-dialog').open || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
    event.preventDefault();
    (event.shiftKey ? redo : undo)();
  });
  addEventListener('beforeunload', event => { if (editor.unsaved.length) event.preventDefault(); });
  $('size').onchange = fit;
  $('overlay').onchange = loadFrame;
  new ResizeObserver(fit).observe($('stage'));
}

async function start(): Promise<void> {
  catalogue = await ask<Catalogue>('catalogue');
  const params = new URLSearchParams(location.search);
  const wanted = params.get('preset');
  const first = catalogue.presets.find(({ name }) => name === wanted) ?? catalogue.presets[0];
  editor = new Editor(first.name, chosenIn(params, catalogue));
  if (reloaded) editor.restore(JSON.parse(sessionStorage.getItem(DRAFTS_KEY) ?? '[]') as Kept, catalogue);
  $('rating-filter').append(...RATING_FILTERS.map(value => element('option', { value, text: value })));
  $('size').append(...SIZES.map(([text]) => element('option', { text })));
  listen();
  fit();
  loadFrame();
  changed();
  $('presets').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'center' });
  if (wanted && first.name !== wanted) notice(`There is no preset ${wanted}`, true);
  else if (catalogue.problems.length) notice(`Left out: ${catalogue.problems.join('; ')}`, true);
}

start().catch(failed);

