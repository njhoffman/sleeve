// What the help says besides the program's commands, arguments and switches (program.ts): usage forms where the
// arguments alone do not tell them, argument rows, examples, environment, files and see-also, by command path. docs.ts
// puts the two together for the help, the manpage, the completions and the README's usage; a test checks every
// command has its examples here.
import { CTL_ACTION_HELP, CTL_ACTIONS } from './ctl.ts';
import { MUSIXMATCH_METHOD_HELP, MUSIXMATCH_METHODS } from './musixmatch.ts';
import type { Row } from './helpFormat.ts';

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

// A file and a directory of the library, for examples that run as they are
const SONG = '~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3"';
const ALBUMS = '~/Music/Sorted/Rated/Rock';
const SOCKET_FILE: Row = ['$XDG_RUNTIME_DIR/sleeve/sleeved.sock', 'sleeved\'s Unix socket'];
const DB_FILE: Row = ['$XDG_DATA_HOME/sleeve/sleeve.db', 'stored answers, picks, offsets and reports'];
const MPD_ENV: Row[] = [
  ['MPD_HOST, MPD_PORT', 'where MPD is, when --mpd is not given; before musicman\'s paths.json'],
  ['XDG_STATE_HOME', 'where musicman\'s paths.json is read from: the library and MPD']
];
const TRACK_ARGS: Row[] = [['FILE', 'an audio file whose tags give the track; or --artist and --title']];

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

// sleeve help, which commander does not define
export const HELP_COMMAND = {
  summary: 'Print the help of sleeve or of a command',
  usage: ['[COMMAND [SUBCOMMAND]]'],
  arguments: [['COMMAND', 'a command, as sleeve --help lists them'], ['SUBCOMMAND', 'one of its commands (sleeve cache clear)']] as Row[],
  examples: [['sleeve help lyrics', 'The same as sleeve lyrics --help'], ['sleeve help cache fill', 'The help of sleeve cache fill']] as Row[]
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
      ['MS', 'milliseconds or seconds: 250, +100, -250, 2.5s']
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
    seeAlso: ['sleeve shell', 'sleeve styles']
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
      ['NAME=VALUE', 'Musixmatch\'s parameters, e.g. artist_id=118 or chart_name=top country=us']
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
