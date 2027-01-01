// The literal values sleeve's switches and arguments take, as the completions offer them and the help explains them:
// each kind of value (a preset, a provider, a word effect...) with a one-line summary of every value, and where each
// kind is used (VALUE_USES). docs.ts makes from them the values each switch lists in its help, the completions'
// descriptions, the manpage's VALUES and the `sleeve help TOPIC` pages: `sleeve help KIND` for a kind,
// `sleeve help VALUE` and `sleeve help KIND VALUE` for a value. A test fails when a value the code takes lacks its
// summary here, or a summary names a value the code does not take.
import type { Row } from './helpFormat.ts';
import { DEFAULT_PROVIDERS } from '../core/fetchLyrics.ts';
import { LYRICS_ALIGNS, LYRICS_DIRECTIONS, NOW_POSITIONS, NOW_PRESETS, WORD_EASES, WORD_EFFECTS, WORD_STYLES } from '../protocol/messages.ts';
import { PRESETS } from '../presets/catalogue.ts';
import { STYLE_KINDS, type StyleKind } from '../presets/kinds.ts';
import { STYLES } from '../presets/styles.ts';
import { FORMATS } from './output.ts';

export interface ValueKind {
  // Its topic, sleeve help NAME: never a command's name or a value's
  name: string;
  // Line 1 of its page, at most 70 characters
  summary: string;
  // One of its values, in a sentence: "a word style"
  noun: string;
  // Its page's Description
  description: string;
  // Its placeholder in its page's usage: PRESET
  placeholder: string;
  // Every value it has, in the code's order, each with its one-line summary (at most 70 characters)
  values: readonly Row[];
  // Longer words on a value than its summary, for its page
  details?: Record<string, string>;
  // The value its page's examples show
  sample: string;
}

// The first clause of a sentence, for a summary of at most 70 characters (a test holds every summary to 70)
export const firstClause = (text: string): string => text.split(/[,;:](?= )| \(/)[0].trim();

// The presets whose first clause is longer than a summary
const PRESET_SUMMARIES: Record<string, string> = {
  'side-fade': 'A dark panel from the left edge, thinning out along a gradient',
  'sharp-turning': 'Sharp copies of the cover turning evenly through each other'
};

export const presetSummary = ({ name, description }: { name: string; description: string }): string => PRESET_SUMMARIES[name] ?? firstClause(description);

// A kind of value for each kind of preset style: style-layout and so on
const STYLE_KIND_SUMMARIES: Record<StyleKind, string> = {
  layout: 'Where the lyrics and the song\'s panel stand',
  background: 'What is behind them: the cover, a color, a panel of their own',
  colors: 'The text\'s colors, glows and strengths',
  lettering: 'The font, its weight, outline and case',
  words: 'How words show and move as they are sung'
};
const STYLE_NOUNS: Record<StyleKind, string> = { layout: 'layout', background: 'background', colors: 'color', lettering: 'lettering', words: 'word movement' };
const STYLE_SAMPLES: Record<StyleKind, string> = { layout: 'panel-left', background: 'turning-blue', colors: 'blue', lettering: 'book', words: 'popping' };
const styleKinds: ValueKind[] = STYLE_KINDS.map(kind => ({
  name: `style-${kind}`,
  summary: `The ${STYLE_NOUNS[kind]} styles a preset can take`,
  noun: `a ${STYLE_NOUNS[kind]} style`,
  description: `${STYLE_KIND_SUMMARIES[kind]}. A style given to sleeve presets show or apply takes the place of all the preset has of its kind and leaves the rest (sleeve help style-kind).`,
  placeholder: 'STYLE',
  values: STYLES[kind].map(style => [style.name, style.summary] as const),
  sample: STYLE_SAMPLES[kind]
}));

const rows = <T extends string>(order: readonly T[], summaries: Record<T, string>): Row[] => order.map(value => [value, summaries[value]] as const);

const PROVIDER_SUMMARIES: Record<string, string> = {
  sidecar: 'An .lrc file beside the audio file, with the same name',
  embedded: 'The lyrics in the audio file\'s own tags',
  lrclib: 'LRCLIB, a free database of synced lyrics; no account needed',
  musixmatch: 'Musixmatch\'s API, with your own key; word times on some plans',
  netease: 'NetEase Cloud Music: synced lines, word times for many songs'
};

const PLACES: Record<typeof NOW_POSITIONS[number], string> = {
  'top-left': 'The top left corner',
  'top-center': 'The middle of the top edge',
  'top-right': 'The top right corner',
  'center-left': 'The middle of the left edge',
  center: 'The middle of the page; set the areas to keep it from the lyrics',
  'center-right': 'The middle of the right edge',
  'bottom-left': 'The bottom left corner',
  'bottom-center': 'The middle of the bottom edge',
  'bottom-right': 'The bottom right corner'
};

export const VALUE_KINDS: readonly ValueKind[] = [
  {
    name: 'format',
    summary: 'How sleeve lyrics prints the lyrics it finds',
    noun: 'an output format',
    description: 'sleeve lyrics prints the best lyrics found as LRC by default, the format players and sleeve read; plain leaves the timestamps out.',
    placeholder: 'FORMAT',
    values: rows(FORMATS as ('lrc' | 'plain')[], { lrc: 'LRC: each line with its time, [mm:ss.xx], word times kept', plain: 'The words alone, line by line, without timestamps' }),
    sample: 'plain'
  },
  {
    name: 'provider',
    summary: 'Where sleeve looks for lyrics',
    noun: 'a lyrics provider',
    description: 'sleeve asks each provider in turn and keeps the lyrics that fit the track best. sidecar and embedded read the file itself and are exact; the others are asked online, and their answers are stored in sleeve.db.',
    placeholder: 'NAME',
    values: DEFAULT_PROVIDERS.map(provider => [provider.name, PROVIDER_SUMMARIES[provider.name] ?? ''] as const),
    sample: 'lrclib'
  },
  {
    name: 'preset',
    summary: 'What the page shows besides the lyrics',
    noun: 'a now-playing preset',
    description: 'The now-playing panel beside the lyrics, at one of nine places (sleeve help place). The overlay starts with lyrics and a window with minimal; full, card and strip show how the lyrics are timed, and all grow with --now-scale.',
    placeholder: 'PRESET',
    values: rows(NOW_PRESETS, {
      lyrics: 'Nothing but the lyrics',
      minimal: 'A line with the artist and title',
      full: 'The cover, title, artist and album, a seek bar and the times',
      card: 'The same as full, with a large cover and the text beneath it',
      strip: 'Title, artist, seek bar and times on one line along an edge'
    }),
    sample: 'card'
  },
  {
    name: 'place',
    summary: 'Where the now-playing panel stands on the page',
    noun: 'a place on the page',
    description: 'One of nine places for the now-playing panel (sleeve help preset); the lyrics keep clear of it, but in the center, where --now-area and --lyrics-area keep the two apart. strip goes along the top edge for a top place, else along the bottom.',
    placeholder: 'PLACE',
    values: rows(NOW_POSITIONS, PLACES),
    sample: 'bottom-left'
  },
  {
    name: 'align',
    summary: 'How the lyrics line up, or where a row holds the word sung',
    noun: 'an alignment',
    description: 'Lines under each other line up on the left, in the middle or on the right; in one row (sleeve help direction) the word sung is held a third in, in the middle, or two thirds in.',
    placeholder: 'SIDE',
    values: rows(LYRICS_ALIGNS, {
      left: 'Lines on the left; in a row, the word sung held a third in',
      center: 'Lines centered; in a row, the word sung held in the middle',
      right: 'Lines on the right; in a row, the word sung held two thirds in'
    }),
    sample: 'center'
  },
  {
    name: 'direction',
    summary: 'How the lyrics run: line under line, or in one row',
    noun: 'a direction',
    description: 'vertical shows the lines under each other, the current one at the anchor; horizontal runs the whole song in one row, right to left, the word sung held where the alignment says (sleeve help align).',
    placeholder: 'DIRECTION',
    values: rows(LYRICS_DIRECTIONS, {
      vertical: 'Line under line, the current one at the anchor',
      horizontal: 'The whole song in one row, running right to left'
    }),
    sample: 'horizontal'
  },
  {
    name: 'word-style',
    summary: 'How the current line shows its words being sung',
    noun: 'a word style',
    description: 'For lines with word times, their own or estimated (--estimate-words). Effects go over any style (sleeve help word-effect), and fill and underline move as the ease says (sleeve help word-ease).',
    placeholder: 'STYLE',
    values: rows(WORD_STYLES, {
      fill: 'A color sweeps through each word as it is sung',
      word: 'Each word lights up whole as it starts',
      pop: 'Each word lights up whole, the one sung lifted',
      underline: 'A bar sweeps under the line, word by word',
      none: 'Whole lines, without following the words'
    }),
    sample: 'pop'
  },
  {
    name: 'word-ease',
    summary: 'How fill and underline move through a word',
    noun: 'a word ease',
    description: 'The pace of the sweeping word styles, fill and underline (sleeve help word-style), through each word; the other styles light words whole.',
    placeholder: 'EASE',
    values: rows(WORD_EASES, {
      linear: 'At a steady rate',
      'ease-out': 'Quick at first, then slowing',
      'ease-in-out': 'Slow at both ends',
      steps: 'In jumps, one for every two letters'
    }),
    sample: 'ease-out'
  },
  {
    name: 'word-effect',
    summary: 'Effects over the word style, as many as wanted',
    noun: 'a word effect',
    description: 'Effects over any word style (sleeve help word-style), each timed from the word\'s own start and length. Give several with commas between (pulse,ripple); none for none.',
    placeholder: 'EFFECTS',
    values: [['none', 'No effects'], ...rows(WORD_EFFECTS, {
      pulse: 'The word sung flashes to the word color and settles',
      ripple: 'An echo of the word sung goes out from it',
      wave: 'The letters of the word sung rise and fall in a wave',
      swell: 'A held word grows as it is sung',
      spotlight: 'Everything but the word sung dims',
      bounce: 'A ball hops from word to word, karaoke style',
      rise: 'Each word rises into place as it starts',
      trail: 'The words just sung keep a fading glow',
      flicker: 'The word sung catches like a neon tube',
      jitter: 'The word sung shakes',
      type: 'Words come in only as they are sung',
      focus: 'The other lines blur by how far they are'
    })],
    sample: 'bounce'
  },
  {
    name: 'look',
    summary: 'The presets: whole looks the page can take',
    noun: 'a preset',
    description: 'A preset is a whole look: a layout, a background, colors, lettering and a way the words move, each a style that can be swapped (sleeve help style-kind). sleeve presets lists, shows and applies them, and sleeve demo shows them in turn over its own song.',
    placeholder: 'PRESET',
    values: PRESETS.map(preset => [preset.name, presetSummary(preset)] as const),
    details: Object.fromEntries(PRESETS.map(preset => [preset.name, preset.description])),
    sample: 'karaoke'
  },
  {
    name: 'style-kind',
    summary: 'The kinds of style a preset is made of',
    noun: 'a kind of style',
    description: 'A preset takes one style of each kind, and any of them can be swapped for another: sleeve presets styles lists them.',
    placeholder: 'KIND',
    values: rows(STYLE_KINDS, STYLE_KIND_SUMMARIES),
    sample: 'colors'
  },
  ...styleKinds,
  {
    name: 'mode',
    summary: 'How sleeve shell shows the page: an overlay or a window',
    noun: 'a shell mode',
    description: 'The overlay is the default; --window is the same as --mode window.',
    placeholder: 'MODE',
    values: [
      ['overlay', 'Transparent and click-through, on the desktop'],
      ['window', 'A window the window manager places']
    ],
    sample: 'window'
  },
  {
    name: 'layer',
    summary: 'Where the overlay is stacked: under or over the windows',
    noun: 'an overlay layer',
    description: 'backdrop stacks the overlay where this says when it runs, else sleeve does (sleeve help stack). The default is below.',
    placeholder: 'PLACE',
    values: [
      ['below', 'Just above the wallpaper, under every window'],
      ['above', 'Over every window']
    ],
    sample: 'above'
  },
  {
    name: 'stack',
    summary: 'Who stacks the overlay: backdrop or sleeve itself',
    noun: 'a way to stack the overlay',
    description: 'backdrop finds sleeve\'s overlay and stacks it with its own visualizer when it runs; without it sleeve stacks the overlay itself. The default is auto.',
    placeholder: 'HOW',
    values: [
      ['auto', 'backdrop when it runs, else sleeve'],
      ['backdrop', 'backdrop only: refuse to start without it'],
      ['self', 'sleeve itself, always']
    ],
    sample: 'self'
  },
  {
    name: 'mark',
    summary: 'What sleeve ctl mark says of the playing track',
    noun: 'a mark',
    description: 'A mark stays with the track, as a pick does, until sleeve ctl unpick forgets it.',
    placeholder: 'MARK',
    values: [
      ['none', 'No lyrics found are right for the track'],
      ['instrumental', 'The track has no words']
    ],
    sample: 'instrumental'
  },
  {
    name: 'offset-reset',
    summary: 'The word sleeve ctl offset takes to forget an offset',
    noun: 'the word that forgets an offset',
    description: 'In place of milliseconds, sleeve ctl offset takes reset: the playing player\'s offset for the track is forgotten, and the shared one applies again.',
    placeholder: 'reset',
    values: [['reset', 'Forget the offset, falling back to the shared one']],
    sample: 'reset'
  },
  {
    name: 'completion-shell',
    summary: 'The shells sleeve completion writes a completion for',
    noun: 'a shell',
    description: 'Both completions offer the same commands, switches and values; zsh\'s describes each.',
    placeholder: 'SHELL',
    values: [
      ['zsh', 'The zsh completion, _sleeve, describing every item'],
      ['bash', 'The bash completion']
    ],
    sample: 'zsh'
  }
];

export const kindNamed = (name: string): ValueKind | undefined => VALUE_KINDS.find(kind => kind.name === name);

// Where each kind is used, by `PATH --switch`, `PATH argument`, or `PATH argument FIRST` for an argument whose values
// follow the first argument (ctl's mark and offset): its usage line, an example and what the example does,
// VALUE standing for the value. A test fails when a switch or argument that takes a kind has no entry, or an entry
// names none.
export interface ValueUse {
  usage: string;
  example: string;
  text: string;
}

// A file of the library, for examples that run as they are
export const SONG = '~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3"';

export const VALUE_USES: Record<string, ValueUse> = {
  'lyrics --format': { usage: 'sleeve lyrics FILE --format=VALUE', example: `sleeve lyrics ${SONG} -f VALUE`, text: 'The lyrics of this song as VALUE' },
  'lyrics --providers': { usage: 'sleeve lyrics FILE --providers=VALUE', example: `sleeve lyrics ${SONG} -p VALUE`, text: 'The lyrics of this song from VALUE alone' },
  'now --providers': { usage: 'sleeve now --providers=VALUE', example: 'sleeve now --no-daemon -p VALUE', text: 'Follow what plays, asking VALUE alone' },
  'daemon --providers': { usage: 'sleeve daemon --providers=VALUE', example: 'sleeve daemon -p VALUE', text: 'Run sleeved asking VALUE alone' },
  'pick --providers': { usage: 'sleeve pick [FILE] CANDIDATE --providers=VALUE', example: `sleeve pick ${SONG} 1 -p VALUE`, text: 'Pick the first candidate VALUE has for this song' },
  'offset --providers': { usage: 'sleeve offset [FILE] [OFFSET] --providers=VALUE', example: `sleeve offset ${SONG} -p VALUE`, text: 'The offsets of this song, its lyrics looked up in VALUE' },
  'check --providers': { usage: 'sleeve check PATH ... --providers=VALUE', example: `sleeve check ${SONG} -p VALUE`, text: 'Whether the lyrics VALUE has for this song are what is sung' },
  'review --providers': { usage: 'sleeve review PATH ... --providers=VALUE', example: 'sleeve review --list -p VALUE ~/Music/Sorted/Rated/Rock', text: 'The doubtful lyrics VALUE has for these files' },
  'tag --providers': { usage: 'sleeve tag PATH ... --providers=VALUE', example: 'sleeve tag -p VALUE ~/Music/Sorted/Rated/Rock', text: 'What VALUE alone would write into these mp3s; nothing is written' },
  'cache fill --providers': { usage: 'sleeve cache fill PATH ... --providers=VALUE', example: 'sleeve cache fill --limit 50 -p VALUE ~/Music/Sorted/Rated', text: 'Ask VALUE alone about the first 50 files' },
  'cache clear --provider': { usage: 'sleeve cache clear --provider=VALUE', example: 'sleeve cache clear -p VALUE', text: 'Forget every answer VALUE gave, so it is asked again' },
  'ctl --preset': { usage: 'sleeve ctl display --preset=VALUE', example: 'sleeve ctl display --preset VALUE', text: 'Every page shows the VALUE preset' },
  'ctl --position': { usage: 'sleeve ctl display --position=VALUE', example: 'sleeve ctl display --position VALUE', text: 'Every page puts its panel at VALUE' },
  'ctl --align': { usage: 'sleeve ctl display --align=VALUE', example: 'sleeve ctl display --align VALUE', text: 'Every page with its lyrics aligned VALUE' },
  'ctl --direction': { usage: 'sleeve ctl display --direction=VALUE', example: 'sleeve ctl display --direction VALUE', text: 'Every page with its lyrics running VALUE' },
  'ctl --words': { usage: 'sleeve ctl display --words=VALUE', example: 'sleeve ctl display --words VALUE', text: 'Every page with the VALUE word style' },
  'ctl --word-ease': { usage: 'sleeve ctl display --word-ease=VALUE', example: 'sleeve ctl display --word-ease VALUE', text: 'Every page with the VALUE word ease' },
  'ctl --word-effects': { usage: 'sleeve ctl display --word-effects=VALUE', example: 'sleeve ctl display --word-effects VALUE', text: 'Every page with the word effects: VALUE' },
  'ctl args mark': { usage: 'sleeve ctl mark VALUE', example: 'sleeve ctl mark VALUE', text: 'Mark the playing track: VALUE' },
  'ctl args offset': { usage: 'sleeve ctl offset VALUE', example: 'sleeve ctl offset VALUE', text: 'Forget the playing player\'s offset for the track' },
  'shell --mode': { usage: 'sleeve shell --mode=VALUE', example: 'sleeve shell --mode VALUE', text: 'The page as VALUE' },
  'shell --position': { usage: 'sleeve shell --position=VALUE', example: 'sleeve shell --position VALUE', text: 'The overlay stacked VALUE the windows' },
  'shell --stack': { usage: 'sleeve shell --stack=VALUE', example: 'sleeve shell --stack VALUE', text: 'The overlay, stacked as VALUE says' },
  'shell --now': { usage: 'sleeve shell --now=VALUE', example: 'sleeve shell --now VALUE', text: 'The overlay with the VALUE preset' },
  'shell --now-position': { usage: 'sleeve shell --now-position=VALUE', example: 'sleeve shell --now card --now-position VALUE', text: 'The overlay with the card panel at VALUE' },
  'shell --lyrics-align': { usage: 'sleeve shell --lyrics-align=VALUE', example: 'sleeve shell --lyrics-align VALUE', text: 'The overlay with its lyrics aligned VALUE' },
  'shell --lyrics-direction': { usage: 'sleeve shell --lyrics-direction=VALUE', example: 'sleeve shell --lyrics-direction VALUE', text: 'The overlay with its lyrics running VALUE' },
  'shell --lyrics-words': { usage: 'sleeve shell --lyrics-words=VALUE', example: 'sleeve shell --lyrics-words VALUE', text: 'The overlay with the VALUE word style' },
  'shell --lyrics-word-ease': { usage: 'sleeve shell --lyrics-word-ease=VALUE', example: 'sleeve shell --lyrics-word-ease VALUE', text: 'The overlay with the VALUE word ease' },
  'shell --lyrics-word-effects': { usage: 'sleeve shell --lyrics-word-effects=VALUE', example: 'sleeve shell --lyrics-word-effects VALUE', text: 'The overlay with the word effects: VALUE' },
  'demo --start': { usage: 'sleeve demo --start=VALUE', example: 'sleeve demo --start VALUE', text: 'The demo\'s tour, from the VALUE preset' },
  'presets show preset': { usage: 'sleeve presets show VALUE [switches]', example: 'sleeve presets show VALUE', text: 'The styles and options that make VALUE' },
  'presets apply preset': { usage: 'sleeve presets apply VALUE [switches]', example: 'sleeve presets apply VALUE', text: 'Every open page takes the VALUE look' },
  'presets save preset': { usage: 'sleeve presets save VALUE NAME [switches]', example: 'sleeve presets save VALUE my-VALUE', text: 'Save VALUE as a preset of your own, to change' },
  'presets save-style preset': { usage: 'sleeve presets save-style VALUE KIND NAME [switches]', example: 'sleeve presets save-style VALUE colors my-colors', text: 'Save the colors of VALUE as a style of your own' },
  'presets save-style kind': { usage: 'sleeve presets save-style PRESET VALUE NAME [switches]', example: 'sleeve presets save-style sunamu VALUE my-VALUE', text: 'Save what sunamu has of VALUE as a style of your own' },
  'presets delete-style kind': { usage: 'sleeve presets delete-style VALUE NAME', example: 'sleeve presets delete-style VALUE my-VALUE', text: 'Delete your VALUE style my-VALUE' },
  'presets properties kind': { usage: 'sleeve presets properties VALUE', example: 'sleeve presets properties VALUE', text: 'Every setting a VALUE style can have' },
  'presets styles kind': { usage: 'sleeve presets styles VALUE', example: 'sleeve presets styles VALUE', text: 'Every VALUE style' },
  ...Object.fromEntries(STYLE_KINDS.flatMap(kind => [
    [`presets show --${kind}`, { usage: `sleeve presets show PRESET --${kind}=VALUE`, example: `sleeve presets show sunamu --${kind} VALUE`, text: `What makes sunamu with the VALUE ${kind}` }],
    [`presets apply --${kind}`, { usage: `sleeve presets apply PRESET --${kind}=VALUE`, example: `sleeve presets apply sunamu --${kind} VALUE`, text: `Every open page takes sunamu with the VALUE ${kind}` }],
    [`presets save-style --${kind}`, { usage: `sleeve presets save-style PRESET KIND NAME --${kind}=VALUE`, example: `sleeve presets save-style sunamu ${kind} my-VALUE --${kind} VALUE`, text: `Save the VALUE ${kind} as a style of your own, to change` }],
    [`presets save --${kind}`, { usage: `sleeve presets save PRESET NAME --${kind}=VALUE`, example: `sleeve presets save sunamu my-sunamu --${kind} VALUE`, text: `Save sunamu with the VALUE ${kind} as your own` }]
  ])),
  'completion shell': { usage: 'sleeve completion VALUE', example: 'sleeve completion VALUE', text: 'Print the VALUE completion' }
};
