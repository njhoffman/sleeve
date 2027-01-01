// What the help says besides the program's commands, arguments and switches (program.ts): usage forms where the
// arguments alone do not tell them, argument rows, examples, environment, files and see-also, by command path. docs.ts
// puts the two together for the help, the manpage, the completions and the README's usage; a test checks every
// command has its examples here.
import { CTL_ACTION_HELP, CTL_ACTIONS } from './ctl.ts';
import { MUSIXMATCH_METHOD_HELP, MUSIXMATCH_METHODS } from './musixmatch.ts';
import type { Row } from './helpFormat.ts';
import { kindNamed, SONG } from './helpValues.ts';

export interface CommandHelp {
  // Usage lines after `sleeve PATH`; by default one made from the arguments
  usage?: string[];
  // Argument rows; by default one per argument, from its description
  arguments?: Row[];
  examples: Row[];
  environment?: Row[];
  files?: Row[];
  seeAlso?: string[];
}

// A directory of the library, for examples that run as they are (SONG, a file of it, is in helpValues.ts)
const ALBUMS = '~/Music/Sorted/Rated/Rock';
const SOCKET_FILE: Row = ['$XDG_RUNTIME_DIR/sleeve/sleeved.sock', 'sleeved\'s Unix socket'];
const OWN_STYLES: Row = ['$XDG_CONFIG_HOME/sleeve/styles/KIND/NAME.json', 'your own styles'];
const OWN_PRESETS: Row = ['$XDG_CONFIG_HOME/sleeve/presets/NAME.json', 'your own presets'];
const DB_FILE: Row = ['$XDG_DATA_HOME/sleeve/sleeve.db', 'stored answers, picks, offsets and reports'];
const MPD_ENV: Row[] = [
  ['MPD_HOST, MPD_PORT', 'where MPD is, when --mpd is not given; before musicman\'s paths.json'],
  ['XDG_STATE_HOME', 'where musicman\'s paths.json is read from: the library and MPD']
];
const TRACK_ARGS: Row[] = [['FILE', 'an audio file whose tags give the track; or --artist and --title']];
const MS: Row = ['MS', 'milliseconds or seconds: 250, +100, -250, 2.5s'];
const PARAMS: Row = ['NAME=VALUE', 'Musixmatch\'s parameters, e.g. artist_id=118 or chart_name=top country=us'];

// The top-level help's own parts
export const PROGRAM_HELP = {
  usage: ['COMMAND [ARGS] [switches]', '--version | --help'],
  examples: [
    ['sleeve now', 'Lyrics for what MPD or Spotify plays, line by line'],
    ['sleeve lyrics -a Radiohead -t "Everything In Its Right Place"', 'The best synced lyrics for a song, as LRC'],
    ['sleeve ctl nudge +250', 'Show the playing song\'s lyrics a quarter second later'],
    ['sleeve help ctl', 'The help of sleeve ctl']
  ] as Row[]
};

// sleeve help, which commander does not define. Its arguments go on with the kinds of value (docs.ts, helpValues.ts).
export const HELP_COMMAND = {
  summary: 'Print the help of sleeve, of a command, or of a value it takes',
  usage: ['[COMMAND [SUBCOMMAND | ACTION]]', 'KIND [VALUE]', 'VALUE'],
  arguments: [
    ['COMMAND', 'a command, as sleeve --help lists them'],
    ['SUBCOMMAND', 'one of its commands (sleeve cache clear)'],
    ['ACTION', 'what sleeve ctl does, or the method sleeve musixmatch asks (sleeve ctl nudge)'],
    ['KIND', 'a kind of value a switch or argument takes, one of those below: its values'],
    ['VALUE', 'a value one takes (card, bounce): what it does, and where it goes']
  ] as Row[],
  examples: [
    ['sleeve help lyrics', 'The same as sleeve lyrics --help'],
    ['sleeve help cache fill', 'The help of sleeve cache fill'],
    ['sleeve help ctl nudge', 'What sleeve ctl nudge does, the same as sleeve ctl nudge --help'],
    ['sleeve help word-effect', 'Every word effect, and the switches that take them'],
    ['sleeve help bounce', 'What bounce is, as a word effect and as a preset']
  ] as Row[]
};

export const COMMAND_HELP: Record<string, CommandHelp> = {
  lyrics: {
    usage: ['FILE [switches]', '--artist=ARTIST --title=TITLE [switches]'],
    examples: [
      ['sleeve lyrics -a Radiohead -t "Everything In Its Right Place" -d 4:11', 'The best synced lyrics for a song by its names, as LRC'],
      [`sleeve lyrics ${SONG}`, 'The best lyrics for a file, from its tags'],
      [`sleeve lyrics ${SONG} --all`, 'Every candidate, numbered, with its ref and score, rejected ones too'],
      [`sleeve lyrics ${SONG} -p sidecar,embedded -f plain`, 'Only the file\'s own lyrics, as text without timestamps'],
      [`sleeve lyrics ${SONG} --words --json`, 'One record per word: start, end, line and where its time comes from']
    ],
    seeAlso: ['sleeve pick', 'sleeve offset', 'sleeve tag']
  },
  now: {
    examples: [
      ['sleeve now', 'Lyrics for what MPD or Spotify plays, line by line, through sleeved when it runs'],
      ['sleeve now --once', 'The track, where it is, and the current line'],
      ['sleeve now --once --json', 'The same with the lyrics, for scripts and status bars'],
      ['sleeve now --no-mpris --estimate-words', 'MPD only, opened here, every line filled word by word']
    ],
    environment: MPD_ENV,
    seeAlso: ['sleeve line', 'sleeve daemon']
  },
  daemon: {
    examples: [
      ['sleeve daemon', 'Run sleeved in the foreground, as its systemd unit does'],
      ['sleeve daemon --port 6621 --no-notify', 'On another port, without the desktop notification'],
      ['sleeve daemon --no-websocket', 'Only the Unix socket, for sleeve ctl, now and line']
    ],
    environment: MPD_ENV,
    files: [SOCKET_FILE, DB_FILE],
    seeAlso: ['sleeve ctl', 'sleeve now', 'sleeve shell']
  },
  ctl: {
    usage: ['ACTION [ARGS] [switches]', 'display [display switches]'],
    arguments: [
      ...CTL_ACTIONS.map(action => CTL_ACTION_HELP[action]),
      MS
    ],
    examples: [
      ['sleeve ctl nudge +250', 'Show the playing song\'s lyrics a quarter second later (-250: sooner)'],
      ['sleeve ctl candidates', 'The candidates found for the playing song, numbered'],
      ['sleeve ctl pick 2', 'Show candidate 2 for the playing song from now on'],
      ['sleeve ctl display --preset card --position bottom-left', 'Every page shows the card panel, at the bottom left'],
      ['sleeve ctl version', 'The running sleeved\'s version; exits 3 when none runs']
    ],
    files: [SOCKET_FILE],
    seeAlso: ['sleeve daemon', 'sleeve shell', 'sleeve styles']
  },
  shell: {
    usage: ['[switches] [CHROMIUM_SWITCH ...]'],
    arguments: [['CHROMIUM_SWITCH', 'any other switch, for Chromium, such as --no-sandbox']],
    examples: [
      ['sleeve shell', 'The overlay on the desktop, under every window'],
      ['sleeve shell --window --now card', 'A window the window manager places, with the card panel'],
      ['sleeve shell --position above --lyrics-words pop', 'The overlay over every window, each word popping as it is sung']
    ],
    seeAlso: ['sleeve ctl', 'sleeve demo', 'sleeve styles']
  },
  demo: {
    examples: [
      ['sleeve demo', 'A tour of the page\'s looks, in a window of its own'],
      ['sleeve demo --interval 4 --start pop', '4 seconds a look, from the pop preset'],
      ['sleeve demo --list', 'The presets and the options that make each']
    ],
    files: [['$XDG_CONFIG_HOME/sleeve/style.css', 'your stylesheet, with --user-css']],
    seeAlso: ['sleeve presets', 'sleeve shell', 'sleeve styles']
  },
  presets: {
    usage: ['', 'COMMAND [switches]'],
    examples: [
      ['sleeve presets', 'The gallery: browse, show, restyle, rate and save presets'],
      ['sleeve presets apply sunamu --colors blue', 'Every open page takes a preset, with other colors']
    ],
    files: [OWN_PRESETS, [DB_FILE[0], 'their ratings']],
    seeAlso: ['sleeve demo', 'sleeve ctl display', 'sleeve styles']
  },
  'presets list': {
    examples: [
      ['sleeve presets list', 'Every preset, with what it looks like'],
      ['sleeve presets list --all', 'With the variants: presets with other styles under names of their own']
    ]
  },
  'presets show': {
    examples: [
      ['sleeve presets show karaoke', 'The styles karaoke is made of, and the options that give its look'],
      ['sleeve presets show karaoke --background flow --json', 'The same over flowing colors, as JSON']
    ]
  },
  'presets apply': {
    examples: [
      ['sleeve presets apply sharp-turning', 'Every open page takes the look'],
      ['sleeve presets apply sharp-turning --layout strip --background turning-blue', 'With the song on a strip, and the covers in blue'],
      ['sleeve presets apply karaoke --background clear', 'On the overlay, over the wallpaper itself']
    ],
    files: [SOCKET_FILE],
    seeAlso: ['sleeve ctl display']
  },
  'presets save': {
    examples: [
      ['sleeve presets save karaoke my-karaoke --colors blue', 'Karaoke in blue, as a preset of your own'],
      ['sleeve presets save karaoke my-karaoke --colors rose --force', 'The same in rose, in place of it']
    ],
    files: [OWN_PRESETS],
    seeAlso: ['sleeve presets styles', 'sleeve presets delete']
  },
  'presets delete': {
    examples: [
      ['sleeve presets delete my-karaoke', 'Delete it, its ratings too'],
      ['sleeve presets delete karaoke', 'Delete yours of that name: sleeve\'s own karaoke is back']
    ],
    files: [OWN_PRESETS],
    seeAlso: ['sleeve presets save']
  },
  'presets save-shown': {
    examples: [
      ['sleeve presets save-shown my-overlay', 'The look of the page that is open'],
      ['sleeve presets save-shown my-overlay --page overlay --force', 'The overlay\'s, in place of the one saved before']
    ],
    files: [OWN_PRESETS],
    seeAlso: ['sleeve ctl display', 'sleeve presets save']
  },
  'presets save-style': {
    examples: [
      ['sleeve presets save-style karaoke colors my-gold', 'The colors of karaoke, for any preset'],
      ['sleeve presets save-style defaults colors my-mint --set --lyrics-color=#b8f2dc', 'A color style from a setting of your own'],
      ['sleeve presets save-style pop lettering my-letters --force', 'In place of your my-letters']
    ],
    files: [OWN_STYLES],
    seeAlso: ['sleeve presets properties', 'sleeve presets delete-style']
  },
  'presets delete-style': {
    examples: [
      ['sleeve presets delete-style colors my-gold', 'Delete it, and the ratings given with it'],
      ['sleeve presets delete-style lettering my-letters', 'The same for a style of the lettering']
    ],
    files: [OWN_STYLES],
    seeAlso: ['sleeve presets save-style', 'sleeve presets styles']
  },
  'presets web': {
    examples: [
      ['sleeve presets web --open', 'The page, in your browser'],
      ['sleeve presets web --port 8790', 'On a port of your choice, its address printed']
    ],
    files: [OWN_PRESETS, [DB_FILE[0], 'their ratings']],
    seeAlso: ['sleeve presets', 'sleeve styles']
  },
  'presets properties': {
    examples: [
      ['sleeve presets properties colors', 'What a color style can set'],
      ['sleeve presets properties --json', 'Every setting, for programs such as backdrop']
    ],
    seeAlso: ['sleeve styles', 'sleeve presets styles']
  },
  'presets styles': {
    examples: [
      ['sleeve presets styles', 'Every style, by kind'],
      ['sleeve presets styles background', 'The backgrounds alone']
    ]
  },
  styles: {
    examples: [
      ['sleeve styles', 'Every stylesheet variable with its default'],
      ['sleeve styles --json', 'The same as one JSON object, for programs such as backdrop']
    ],
    files: [['$XDG_CONFIG_HOME/sleeve/style.css', 'your stylesheet over the page\'s']],
    seeAlso: ['sleeve ctl', 'sleeve shell']
  },
  musixmatch: {
    usage: ['METHOD [NAME=VALUE ...] [switches]'],
    arguments: [
      ...MUSIXMATCH_METHODS.map(method => [method, MUSIXMATCH_METHOD_HELP[method]] as const),
      PARAMS
    ],
    examples: [
      ['sleeve musixmatch artist.get artist_id=118', 'An artist by Musixmatch\'s id'],
      ['sleeve musixmatch chart.tracks.get chart_name=top country=us', 'The top tracks in the US'],
      ['sleeve musixmatch track.get --artist Radiohead --title Creep', 'A track by its names']
    ],
    environment: [['MUSIXMATCH_API_KEY', 'the Musixmatch API key, over the key file']],
    files: [['$XDG_CONFIG_HOME/sleeve/musixmatch-api-key', 'the Musixmatch API key, its first line']]
  },
  line: {
    examples: [
      ['sleeve line', 'The line playing, printed each time it changes'],
      ['sleeve line --between " "', 'The same, with a space during a synced track\'s gaps'],
      ['sleeve line --split', 'KIND<TAB>SUNG<TAB>REST for a bar that colors the words sung']
    ],
    files: [SOCKET_FILE],
    seeAlso: ['sleeve now']
  },
  pick: {
    usage: ['[FILE] CANDIDATE [switches]', '[FILE] --none | --instrumental | --reset [switches]'],
    arguments: [...TRACK_ARGS, ['CANDIDATE', 'provider:id, or the number sleeve lyrics --all gives it']],
    examples: [
      [`sleeve pick ${SONG} 2`, 'Show candidate 2 of sleeve lyrics --all for this track from now on'],
      ['sleeve pick -a Radiohead -t Creep 1', 'Candidate 1 for a track named by its artist and title'],
      [`sleeve pick --reset ${SONG}`, 'Let the ranking decide again']
    ],
    files: [DB_FILE],
    seeAlso: ['sleeve lyrics', 'sleeve ctl']
  },
  offset: {
    usage: ['[FILE] [OFFSET] [switches]'],
    arguments: [...TRACK_ARGS, ['OFFSET', 'milliseconds (250, -1200) or seconds (2.5s), positive for later lyrics, negative for sooner; 0 removes it']],
    examples: [
      [`sleeve offset ${SONG} -250`, 'Show this track\'s lyrics 250 ms sooner'],
      [`sleeve offset ${SONG} 2.5s --player spotify`, '2.5 seconds later, only when Spotify plays it'],
      [`sleeve offset ${SONG}`, 'Show the offsets']
    ],
    files: [DB_FILE],
    seeAlso: ['sleeve ctl']
  },
  check: {
    examples: [
      [`sleeve check ${SONG}`, 'Whether the lyrics shown for this song are right and in time'],
      [`sleeve check --limit 10 ${ALBUMS}`, 'Ten of the doubtful and reported ones here; the next run goes on from there'],
      [`sleeve check ${SONG} --player mpd`, 'The same, at the offset MPD shows them with'],
      [`sleeve check --json ${SONG}`, 'The same as JSON']
    ],
    files: [DB_FILE, ['$XDG_DATA_HOME/sleeve/listen/model.onnx', 'the model it listens with'], ['$XDG_CACHE_HOME/sleeve/heard/', 'what was heard in the last 20 songs']],
    seeAlso: ['sleeve offset', 'sleeve pick', 'sleeve review']
  },
  reports: {
    usage: ['[switches]', '--reset [FILE] [switches]', '--reset --all'],
    examples: [
      ['sleeve reports', 'The lyrics reported as wrong, mistimed or with wrong word times'],
      [`sleeve reports --reset ${SONG}`, 'Forget what was reported about this track'],
      ['sleeve reports --json', 'The reports as JSON']
    ],
    files: [DB_FILE],
    seeAlso: ['sleeve ctl', 'sleeve tag']
  },
  review: {
    examples: [
      [`sleeve review ${ALBUMS}`, 'Go through the doubtful lyrics in these files, closest match first'],
      [`sleeve review --list ${ALBUMS}`, 'Only list them']
    ],
    seeAlso: ['sleeve tag']
  },
  tag: {
    examples: [
      [`sleeve tag ${ALBUMS}`, 'What synced lyrics would go into these mp3s; nothing is written'],
      [`sleeve tag --write ${ALBUMS}`, 'Write them into the files\' tags'],
      [`sleeve tag --write --fix-reported ${ALBUMS}`, 'Replace lyrics you reported, when others fit']
    ],
    seeAlso: ['sleeve review', 'sleeve cache fill']
  },
  cache: {
    usage: ['[switches]', 'COMMAND [switches]'],
    examples: [
      ['sleeve cache', 'How many answers are stored, by provider'],
      ['sleeve cache --json', 'The counts as JSON']
    ],
    files: [DB_FILE]
  },
  'cache clear': {
    examples: [
      ['sleeve cache clear --not-found', 'Forget "no lyrics" answers, so those tracks are asked again'],
      ['sleeve cache clear -p netease', 'Forget every NetEase answer']
    ],
    files: [DB_FILE]
  },
  'cache history': {
    examples: [
      ['sleeve cache history', 'The last fills side by side: by status, by source, what each provider had'],
      ['sleeve cache history --changes', 'The files whose result changed since the fill before']
    ]
  },
  'cache fill': {
    examples: [
      ['sleeve cache fill ~/Music/Sorted', 'Look up the whole library now, word times included'],
      ['sleeve cache fill --missing ~/Music/Sorted', 'Again, only the songs still without word times, and new ones'],
      ['sleeve cache fill --limit 50 -v ~/Music/Sorted/Rated', 'The first 50 files, a line for each']
    ],
    seeAlso: ['sleeve cache history', 'sleeve tag']
  },
  completion: {
    arguments: [['zsh', 'the zsh completion, _sleeve'], ['bash', 'the bash completion']],
    examples: [
      ['sleeve completion zsh > ~/.local/share/zsh/site-functions/_sleeve', 'Install the zsh completion, as just install-docs does'],
      ['sleeve completion bash > ~/.local/share/bash-completion/completions/sleeve', 'Install the bash completion']
    ],
    seeAlso: ['sleeve manpage']
  },
  manpage: {
    examples: [
      ['sleeve manpage > ~/.local/share/man/man1/sleeve.1', 'Install the manual page, as just install-docs does'],
      ['sleeve manpage | man -l -', 'Read it without installing it']
    ],
    seeAlso: ['sleeve completion']
  }
};

// The page of a word a command takes first, as a subcommand of its own (sleeve ctl nudge, sleeve musixmatch artist.get):
// what `sleeve ctl nudge --help` and `sleeve help ctl nudge` print. Its usage comes from the command's argument rows,
// its description is its row's text.
export interface ActionHelp {
  // Line 1, at most 70 characters
  summary: string;
  arguments?: Row[];
  // The command's switches it takes (the others are in the command's help)
  switches?: string[];
  examples: Row[];
}

const valueRows = (kind: string): Row[] => [...kindNamed(kind)!.values];

export const CTL_ACTION_PAGES: Record<typeof CTL_ACTIONS[number], ActionHelp> = {
  nudge: {
    summary: 'Move the playing track\'s lyrics in time from where they are',
    arguments: [MS],
    switches: ['--shared', '--json'],
    examples: [
      ['sleeve ctl nudge +250', 'Show the playing song\'s lyrics a quarter second later'],
      ['sleeve ctl nudge -100 --shared', 'Sooner by 100 ms, for every player without an offset of its own']
    ]
  },
  offset: {
    summary: 'Set the playing track\'s offset, or forget it',
    arguments: [MS, ...valueRows('offset-reset')],
    switches: ['--shared', '--json'],
    examples: [
      ['sleeve ctl offset 1.5s', 'The playing song\'s lyrics 1.5 seconds later, for the playing player'],
      ['sleeve ctl offset reset', 'Forget that offset: the shared one applies again'],
      ['sleeve ctl offset -300 --shared', '300 ms sooner for every player without its own offset']
    ]
  },
  offsets: {
    summary: 'Every offset stored for the playing track',
    switches: ['--json'],
    examples: [['sleeve ctl offsets', 'The offsets, by player'], ['sleeve ctl offsets --json', 'The same as JSON']]
  },
  tap: {
    summary: 'Set the offset that puts the current line or word here, now',
    examples: [['sleeve ctl tap', 'As a line starts being sung: time the lyrics to it, e.g. from a key binding']]
  },
  pick: {
    summary: 'Show this candidate for the playing track from now on',
    arguments: [['CANDIDATE', 'provider:id, or its number from sleeve ctl candidates']],
    examples: [['sleeve ctl pick 2', 'Show candidate 2 of sleeve ctl candidates from now on']]
  },
  mark: {
    summary: 'Mark the playing track: no lyrics are right, or it has no words',
    arguments: valueRows('mark'),
    examples: [
      ['sleeve ctl mark instrumental', 'The playing track has no words: show none'],
      ['sleeve ctl mark none', 'No lyrics found are right for it: show none']
    ]
  },
  unpick: {
    summary: 'Forget the pick or mark, so the ranking decides again',
    examples: [['sleeve ctl unpick', 'Let the ranking choose the playing track\'s lyrics again']]
  },
  wrong: {
    summary: 'Report the playing track\'s lyrics as wrong',
    examples: [['sleeve ctl wrong', 'Report them, as the x key does; sleeve reports lists them']]
  },
  mistimed: {
    summary: 'Report the playing track\'s lyrics as mistimed',
    examples: [['sleeve ctl mistimed', 'Report them, as the t key does; sleeve reports lists them']]
  },
  words: {
    summary: 'Report the playing track\'s word times as wrong',
    examples: [['sleeve ctl words', 'Report them, as the w key does; sleeve reports lists them']]
  },
  unreport: {
    summary: 'Forget what was reported about the playing track',
    examples: [['sleeve ctl unreport', 'Take back a report made by mistake']]
  },
  refresh: {
    summary: 'Look the playing track up again, asking online providers anew',
    examples: [['sleeve ctl refresh', 'Ask again, e.g. after a provider was down']]
  },
  candidates: {
    summary: 'List the candidates found for the playing track, numbered',
    switches: ['--json'],
    examples: [['sleeve ctl candidates', 'The candidates, numbered, for sleeve ctl pick'], ['sleeve ctl candidates --json', 'The same as JSON']]
  },
  display: {
    summary: 'Change how the pages show the lyrics, as they play',
    examples: [
      ['sleeve ctl display --preset card --position bottom-left', 'Every page shows the card panel, at the bottom left'],
      ['sleeve ctl display --words pop --word-effects bounce,spotlight', 'Words popping as they are sung, a ball on them, the rest dimmed'],
      ['sleeve ctl display --hide', 'Hide the lyrics and the panel; --show brings them back'],
      ['sleeve ctl display --reset', 'Forget the changes made, on every page']
    ]
  },
  latency: {
    summary: 'Show or set a player\'s output latency',
    arguments: [
      ['MS', 'whole milliseconds the lyrics show later; +MS or -MS moves it from where it is'],
      ['PLAYER', 'the player: mpd, or an MPRIS player\'s name; the playing one by default']
    ],
    examples: [
      ['sleeve ctl latency', 'The playing player\'s latency'],
      ['sleeve ctl latency 120 mpd', 'MPD\'s output is 120 ms late: show lyrics that much later'],
      ['sleeve ctl latency +20', '20 ms more for the playing player']
    ]
  },
  sync: {
    summary: 'How far the player is from the lyrics\' clock',
    switches: ['--json'],
    examples: [['sleeve ctl sync', 'The player\'s position against the lyrics\' clock'], ['sleeve ctl sync --json', 'The same as JSON']]
  },
  version: {
    summary: 'The running sleeved\'s version',
    switches: ['--json'],
    examples: [['sleeve ctl version', 'Its version; exits 3 when none runs'], ['sleeve ctl version --json', 'The same as JSON']]
  },
  page: {
    summary: 'The page\'s address with the token its WebSocket wants',
    switches: ['--json'],
    examples: [['sleeve ctl page', 'The lyrics page\'s address, to open in a browser'], ['sleeve ctl page --json', 'The address and the token as JSON']]
  }
};

// The albums of artist 118, for the methods that need an album
const ALBUM = '"$(sleeve musixmatch artist.albums.get artist_id=118 | jq \'.album_list[0].album.album_id\')"';

const METHOD_PAGES: Record<typeof MUSIXMATCH_METHODS[number], ActionHelp> = {
  'matcher.track.get': {
    summary: 'The track that best matches an artist and title',
    examples: [['sleeve musixmatch matcher.track.get q_artist=Radiohead q_track=Creep', 'Creep by Radiohead, as Musixmatch matches it']]
  },
  'track.get': {
    summary: 'A track by its id, by --for, or by --artist and --title',
    switches: ['--for', '--artist', '--title'],
    examples: [
      ['sleeve musixmatch track.get --artist Radiohead --title Creep', 'A track by its names'],
      ['sleeve musixmatch track.get --for isrc:GBAYE9200070', 'A track by its ISRC']
    ]
  },
  'track.search': {
    summary: 'Tracks matching a search',
    examples: [['sleeve musixmatch track.search q_artist=Radiohead page_size=5', 'Five tracks by Radiohead']]
  },
  'track.lyrics.analysis.get': {
    summary: 'The analysis of a track\'s lyrics: moods and themes',
    switches: ['--for', '--artist', '--title'],
    examples: [
      ['sleeve musixmatch track.lyrics.analysis.get --artist Radiohead --title Creep', 'What Creep\'s lyrics are about'],
      ['sleeve musixmatch track.lyrics.analysis.get --for isrc:GBAYE9200070', 'The same, the track by its ISRC']
    ]
  },
  'artist.get': {
    summary: 'An artist by Musixmatch\'s id',
    examples: [['sleeve musixmatch artist.get artist_id=118', 'The artist with id 118']]
  },
  'artist.search': {
    summary: 'Artists matching a search',
    examples: [['sleeve musixmatch artist.search q_artist=Radiohead', 'Artists named like Radiohead']]
  },
  'artist.albums.get': {
    summary: 'An artist\'s albums',
    examples: [['sleeve musixmatch artist.albums.get artist_id=118 page_size=10', 'Ten albums by artist 118']]
  },
  'artist.related.get': {
    summary: 'Artists related to one',
    examples: [['sleeve musixmatch artist.related.get artist_id=118', 'Artists related to artist 118']]
  },
  'album.get': {
    summary: 'An album by Musixmatch\'s id',
    examples: [[`sleeve musixmatch album.get album_id=${ALBUM}`, 'The first album of artist 118']]
  },
  'album.tracks.get': {
    summary: 'An album\'s tracks',
    examples: [[`sleeve musixmatch album.tracks.get album_id=${ALBUM}`, 'The tracks of the first album of artist 118']]
  },
  'chart.artists.get': {
    summary: 'The top artists of a chart',
    examples: [['sleeve musixmatch chart.artists.get country=us page_size=10', 'The ten top artists in the US']]
  },
  'chart.tracks.get': {
    summary: 'The top tracks of a chart',
    examples: [['sleeve musixmatch chart.tracks.get chart_name=top country=us', 'The top tracks in the US']]
  },
  'music.genres.get': {
    summary: 'Every music genre Musixmatch knows',
    examples: [['sleeve musixmatch music.genres.get', 'The genres, with their ids']]
  }
};

// Every method takes Musixmatch's parameters
export const MUSIXMATCH_METHOD_PAGES = Object.fromEntries(Object.entries(METHOD_PAGES).map(([method, page]) => [method, { arguments: [PARAMS], ...page }])) as Record<typeof MUSIXMATCH_METHODS[number], ActionHelp>;
