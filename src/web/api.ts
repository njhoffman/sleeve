import type { Cost, Look, Rating, StyleKind, Styles } from '../presets/kinds.ts';

// What the preset page and its server (src/presets/web.ts) say to each other, as JSON under API. Types and the two
// names only: the page imports it, so nothing here needs Node.

export const PAGE_PATH = '/presets';
export const API_PATH = '/presets/api/';
// The token goes in a header no other site's page can send without asking first
export const TOKEN_HEADER = 'x-sleeve-token';

export interface CostShown {
  level: Cost;
  gpu: number;
  cpu: number;
}

export interface PresetShown {
  name: string;
  description: string;
  // The preset this is with other styles
  of: string | null;
  own: boolean;
  styles: Styles;
  // The kinds it has settings of its own for, over the style
  changed: StyleKind[];
  // By the styles chosen over it ('' for none), as stylesKey writes them
  ratings: Record<string, Rating>;
  cost: CostShown | null;
  // Its picture, for GET picture/NAME; null when none was taken of it as it is
  picture: string | null;
}

export interface StyleShown {
  name: string;
  summary: string;
  own: boolean;
  cost: CostShown | null;
}

// GET catalogue
export interface Catalogue {
  version: string;
  // The machine the costs were measured on
  host: string;
  presets: PresetShown[];
  styles: Record<StyleKind, StyleShown[]>;
  // What each property is in a window where no look sets it; '' for what is worked out
  defaults: Record<string, string>;
  // Files of the user's that hold no preset or style
  problems: string[];
}

// A preset, the styles chosen over it, and single settings over those
export interface Made {
  name: string;
  chosen: Styles;
  edits: Look;
}

// POST show: the look goes to the page's frame (an instance of its own)
export interface ShowRequest extends Made {
  instance: string;
}
export interface Shown {
  look: Look;
  // The same without the edits
  base: Look;
  // sleeve shell's options for it
  options: string[];
}

// POST save: 409 with what is in the way, unless replace
export interface SaveRequest extends Made {
  as: string;
  description?: string;
  replace?: boolean;
}
// POST save-style: what the look has of a kind, kept as a style of the user's own; 409 as for save
export interface SaveStyleRequest extends Made {
  kind: StyleKind;
  as: string;
  summary?: string;
  replace?: boolean;
}
// POST rate: null takes the rating back
export interface RateRequest {
  name: string;
  chosen: Styles;
  rating: Rating | null;
}
// POST delete takes { name }, POST delete-style { kind, name }, POST apply a Made. Those that save, rate and delete
// answer with the Catalogue as it is then; GET picture/NAME with a JPEG; a failure is { error } with a status of 400 or more
