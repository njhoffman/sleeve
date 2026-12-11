#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SleevedNotRunning } from '../daemon/client.ts';
import { Command, CommanderError } from 'commander';
import pkg from '../../package.json' with { type: 'json' };
import { cacheClearCommand, cacheFillCommand, cacheHistoryCommand, cacheStatsCommand, type CacheOptions, type ClearCommandOptions, type FillCommandOptions, type HistoryCommandOptions } from './cache.ts';
import { DEFAULT_PROVIDERS } from '../core/fetchLyrics.ts';
import { DEFAULT_DELAY_MS, DEFAULT_JOBS } from '../core/tagger.ts';
import { DEFAULT_HOST, DEFAULT_PORT } from '../daemon/paths.ts';
import { CTL_ACTIONS, ctlCommand, type CtlOptions } from './ctl.ts';
import { lineCommand, type LineOptions } from './line.ts';
import { shellCommand } from './shell.ts';
import { DEFAULT_INTERVAL_S, demoCommand, type DemoCommandOptions } from './demo.ts';
import { MUSIXMATCH_METHODS, musixmatchCommand, type MusixmatchOptions } from './musixmatch.ts';
import { daemonCommand, type DaemonCommandOptions } from './daemon.ts';
import { bashCompletion, manPage, zshCompletion } from './docs.ts';
import { errStyle, FORMATS, lyricsCommand, outStyle, type Io, type LyricsOptions } from './lyrics.ts';
import { nowCommand, type NowOptions } from './now.ts';
import { offsetCommand, pickCommand, type TrackCommandOptions } from './prefs.ts';
import { reportsCommand, type ReportsOptions } from './reports.ts';
import { reviewCommand, type ReviewOptions } from './review.ts';
import { stylesCommand, type StylesOptions } from './styles.ts';
import { tagCommand, type TagCommandOptions } from './tag.ts';
import { paint, streamStyle } from './style.ts';
import { UsageError } from './usage.ts';
import { DEFAULT_FILL_DELAY_MS, DEFAULT_FILL_JOBS } from '../core/fill.ts';

const stdio: Io = {
  out: text => process.stdout.write(`${text}\n`),
  err: text => process.stderr.write(`${text}\n`),
  styles: { out: streamStyle(process.stdout), err: streamStyle(process.stderr) },
  live: text => process.stderr.write(text)
};

// The options that name a track and the providers to look it up with, shared by pick and offset
function trackOptions(command: Command): Command {
  return command
    .option('-a, --artist <artist>', 'artist (overrides the file\'s tag)')
    .option('-t, --title <title>', 'title (overrides the file\'s tag)')
    .option('--album <album>', 'album, to narrow the match')
    .option('-d, --duration <length>', 'track length in seconds or m:ss')
    .option('-p, --providers <names>', 'comma-separated providers, as for sleeve lyrics')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)');
}

// The options that choose players, providers and stores, shared by now and daemon. Defaults are applied by
// openSession rather than here, so `sleeve now` can tell an option given from one left out.
function sessionOptions(command: Command): Command {
  return command
    .option('--mpd <address>', 'MPD as host, host:port, password@host:port, [IPv6 address]:port or a socket path (default: MPD_HOST, then musicman\'s paths.json, then localhost:6600)')
    .option('--no-mpd', 'leave MPD out')
    .option('--music-dir <dir>', 'MPD\'s music directory, to find the files it plays (default: musicman\'s)')
    .option('--mpris <names>', 'comma-separated MPRIS players to follow (default: spotify,soloist); * and ? match names that change every run, as firefox*')
    .option('--no-mpris', 'leave MPRIS players (Spotify) out')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)')
    .option('--no-cache', 'neither read nor store online answers')
    .option('--no-prefs', 'ignore your picks and offsets')
    .option('--no-prefetch', 'do not look up the song MPD has queued next ahead of time');
}

export function buildProgram(io: Io, setExit: (code: number) => void): Command {
  const program = new Command('sleeve')
    .description('Synced lyrics from several sources')
    .version(pkg.version)
    .exitOverride()
    .configureOutput({
      writeOut: text => io.out(text.trimEnd()), writeErr: text => io.err(text.trimEnd()),
      getOutHasColors: () => outStyle(io).depth > 1, getErrHasColors: () => errStyle(io).depth > 1,
      outputError: (text, write) => write(text.replace(/^error:/, paint(errStyle(io)).red('error:')))
    });
  const help = paint(outStyle(io));
  program.configureHelp({
    styleTitle: text => help.bold(text), styleCommandText: text => help.cyan(text), styleSubcommandText: text => help.cyan(text),
    styleOptionText: text => help.green(text), styleArgumentText: text => help.yellow(text), styleDescriptionText: text => text
  });

  program.command('lyrics')
    .description('Find lyrics for a local file (from its tags) or for --artist and --title; LRC goes to stdout, the source to stderr')
    .argument('[file]', 'an audio file; its tags give the artist, title, album and duration')
    .option('-a, --artist <artist>', 'artist (overrides the file\'s tag)')
    .option('-t, --title <title>', 'title (overrides the file\'s tag)')
    .option('--album <album>', 'album, to narrow the match')
    .option('-d, --duration <length>', 'track length in seconds or m:ss, to match the right version')
    .option('-p, --providers <names>', `comma-separated providers to ask: ${DEFAULT_PROVIDERS.map(provider => provider.name).join(', ')}`)
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)')
    .option('-f, --format <format>', `output format: ${FORMATS.join(' or ')}`, 'lrc')
    .option('--all', 'list every candidate with its score instead of printing lyrics')
    .option('--json', 'print the query and every candidate as JSON')
    .option('--words', 'print one row per word instead: start and end (ms, offset applied), line, source or estimate, the word; TSV, or JSON with --json')
    .option('--no-cache', 'neither read nor store online answers')
    .option('--refresh', 'ask online providers again even when their answer is stored, and store the new one')
    .option('--no-prefs', 'ignore your picks and offsets (sleeve pick, sleeve offset)')
    .action(async (file: string | undefined, options: LyricsOptions) => {
      setExit(await lyricsCommand(file, options, io));
    });

  sessionOptions(program.command('now'))
    .description('Follow what MPD or Spotify plays and print its lyrics line by line; + and - move them 100 ms (saved), q quits. Shows sleeved\'s session when it runs.')
    .option('--once', 'print the track, where playback is and the current line, then exit')
    .option('--json', 'with --once, print it all as JSON')
    .option('--daemon', 'only through sleeved; fail when it is not running')
    .option('--no-daemon', 'open the players here even when sleeved runs (any player, provider or store option does too)')
    .option('--socket <path>', 'sleeved\'s Unix socket (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .option('--estimate-words', 'in a terminal, fill every line word by word, timed by word length, not only lines with word times')
    .action(async (options: NowOptions) => {
      setExit(await nowCommand(options, io));
    });

  sessionOptions(program.command('daemon'))
    .description('Run sleeved: follow the players and serve lyrics and playback to displays over a WebSocket and a Unix socket')
    .option('--host <address>', 'address for the WebSocket', DEFAULT_HOST)
    .option('--port <port>', `port for the WebSocket, at /ws (default: ${DEFAULT_PORT})`)
    .option('--no-websocket', 'leave the WebSocket out')
    .option('--socket <path>', 'the Unix socket, one JSON message per line (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .option('--no-socket', 'leave the Unix socket out')
    .option('--allow-origin <origin...>', 'web origins that may connect besides localhost pages, file:// and sleeved\'s own page (* for any)')
    .option('--no-notify', 'send no desktop notification when it starts or restarts')
    .action(async (options: DaemonCommandOptions) => {
      setExit(await daemonCommand(options, io));
    });

  program.command('ctl')
    .description('Tell the running sleeved what to do with what plays, e.g. from an i3 binding: nudge <ms>, offset <ms|reset> (for the playing player; --shared for every player without its own), offsets (every one stored for the track), tap (as the current line or word starts: the offset that puts it here), pick <provider:id|n>, mark <none|instrumental>, unpick, wrong, mistimed, words, unreport, refresh, candidates, display, latency [ms|+ms|-ms] [player], sync (how far the player is from the lyrics\' clock), version (the running sleeved\'s; exits 3 when none runs)')
    .argument('<action>', `${CTL_ACTIONS.slice(0, -1).join(', ')} or ${CTL_ACTIONS.at(-1)}`)
    .argument('[args...]', 'for nudge and offset, milliseconds or seconds (+100, -250, 2.5s; offset reset forgets it, falling back to the shared one), a candidate for pick, for latency milliseconds (200, +50) and a player')
    .option('--socket <path>', 'sleeved\'s Unix socket (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .option('--json', 'with candidates, sync, nudge, offset, offsets or version, print the answer as JSON')
    .option('--shared', 'with nudge or offset: the offset shared by every player without its own, not the playing player\'s')
    .option('--instance <name>', 'with display: only the page of this instance (the shell\'s --instance); otherwise every page')
    .option('--preset <name>', 'with display: lyrics, minimal, full, card or strip')
    .option('--position <place>', 'with display: where the panel goes, e.g. bottom-left or center')
    .option('--align <side>', 'with display: left, center or right, for the lyrics (horizontal: where the word sung is held)')
    .option('--direction <direction>', 'with display: vertical (line under line) or horizontal (the whole song in one row, right to left)')
    .option('--words <style>', 'with display: how words are shown being sung: fill, word, pop, underline or none')
    .option('--word-ease <ease>', 'with display: how fill and underline move through a word: linear, ease-out, ease-in-out or steps')
    .option('--word-effects <effects>', 'with display: effects over the word style, spaces or commas between: pulse, ripple, wave, swell, spotlight, bounce, rise, trail, flicker, jitter, type, focus; none for none')
    .option('--lyrics-area <area>', 'with display: where the lyrics go inside the window, WxH+X+Y in pixels or percent, or none')
    .option('--now-area <area>', 'with display: the area the now-playing panel stands in')
    .option('--background <fill>', 'with display: transparent, #rrggbb, #rrggbbaa, cover or cover@0.6, the alpha the background\'s alone')
    .option('--lyrics-background <fill>', 'with display: behind the lyrics area alone: none, #rrggbb, #rrggbbaa, cover or cover@0.6; the cover\'s look from --lyrics-art-* over --art-*')
    .option('--style <name=value>', 'with display: a stylesheet variable over the page\'s stylesheet, e.g. --art-animation=sleeve-art-swirl; give it once for each, an empty value to remove one', (value: string, previous: string[] = []) => [...previous, value])
    .option('--hide', 'with display: hide the lyrics and the panel; the background stays')
    .option('--show', 'with display: show it again')
    .option('--reset', 'with display: forget the changes made, for this instance or for every page')
    .option('--replace', 'with display: this change instead of the page\'s start options, not over them: what it leaves out goes back to the defaults; it drops the earlier change, and --reset brings the start options back')
    .action(async (action: string, args: string[], options: CtlOptions) => {
      setExit(await ctlCommand(action, args, options, io));
    });

  program.command('shell')
    .description('Open the Electron window: an overlay, --window, or --managed for a program that places it (see docs/ for backdrop). Its options follow, and go to the shell')
    .allowUnknownOption()
    .allowExcessArguments()
    .helpOption(false)
    .action(async (_options: unknown, command: Command) => {
      setExit(await shellCommand(command.args, io));
    });

  program.command('demo')
    .description('Show what the page can look like: a tour of presets over a song of its own with a time for every word, in a window of its own, each preset named with the settings that make it. Left and Right (in the window or the terminal) step through them, Space pauses, s shows them over what your players play and back, q quits. Leaves sleeved alone')
    .option('--interval <seconds>', `how long each preset shows before the next (default: ${DEFAULT_INTERVAL_S})`)
    .option('--start <preset>', 'the preset to start with, by name or number (see --list)')
    .option('--list', 'print the presets and the options that make each, and exit')
    .option('--browser', 'print the page\'s address instead of opening the shell\'s window, and run until Ctrl-C')
    .option('--port <port>', 'port for the demo\'s own server (default: a free one)')
    .option('--user-css', 'load your own stylesheet ($XDG_CONFIG_HOME/sleeve/style.css) too; without it, each preset is set against sleeve\'s defaults')
    .action(async (options: DemoCommandOptions) => {
      setExit(await demoCommand(options, io));
    });

  program.command('styles')
    .description('Print every stylesheet variable a page takes (--style, sleeve ctl display --style) with its default, as sleeve\'s stylesheet gives it')
    .option('--json', 'as one JSON object, name to default')
    .action((options: StylesOptions) => {
      setExit(stylesCommand(options, io));
    });

  program.command('musixmatch')
    .description('Ask Musixmatch one of its catalogue methods (tracks, artists, albums, charts, genres) or track.lyrics.analysis.get with your key, and print its body as JSON (null for nothing), for musicman. Paced and counted against the plan\'s daily limits with sleeve\'s lookups. Exits 4 without a key, 5 for a method the plan does not include, 6 at a daily limit; a failure is also JSON on stderr')
    .argument('<method>', `one of ${MUSIXMATCH_METHODS.join(', ')}`)
    .argument('[params...]', 'Musixmatch\'s parameters as name=value, e.g. artist_id=118 or chart_name=top country=us')
    .option('--for <track>', 'for track.get and track.lyrics.analysis.get: the track by spotify:ID or isrc:CODE, its id the one sleeve stored when it found the lyrics, else matched')
    .option('--artist <name>', 'with --title: the track by its names instead')
    .option('--title <name>', 'with --artist')
    .option('--timeout <seconds>', 'give up after this long (default: 20)')
    .action(async (method: string, params: string[], options: MusixmatchOptions) => {
      setExit(await musixmatchCommand(method, params, options, io));
    });

  program.command('line')
    .description('Print the line playing each time it changes, for status bars (polybar, i3blocks); an empty line for none. Waits for sleeved, and comes back to it when it restarts')
    .option('--socket <path>', 'sleeved\'s Unix socket (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .option('--between <text>', 'print this instead of an empty line while the track has synced lyrics but no line is playing')
    .option('--word', 'print the word being sung, for lyrics with word times (the line for the rest)')
    .option('--split', 'for a bar that draws the line itself: KIND<TAB>SUNG<TAB>REST on every change, KIND words or lines, SUNG the words already sung (by word times only)')
    .action(async (options: LineOptions) => {
      setExit(await lineCommand(options, io));
    });

  trackOptions(program.command('pick'))
    .description('Show these lyrics for a track from now on, even if they score under the threshold')
    .argument('[args...]', '[file] <candidate>: provider:id, or the number sleeve lyrics --all gives it')
    .option('--none', 'no lyrics are right for this track: show and write none, whatever is found')
    .option('--instrumental', 'the track has no words: show and write none, whatever is found')
    .option('--reset', 'forget the pick or mark, so the ranking decides again')
    .action(async (args: string[], options: TrackCommandOptions) => {
      setExit(await pickCommand(args, options, io));
    });

  trackOptions(program.command('offset'))
    .description('Shift the lyrics shown for a track in time, for every player or for one (--player); without a value, show the offsets')
    .argument('[args...]', '[file] [offset]: milliseconds (250, -1200) or seconds (2.5s), positive for later lyrics, negative for sooner; 0 removes it')
    .option('--player <name>', 'the offset of this player alone (mpd, spotify), which wins over the shared one; without it, the offset shared by every player without its own')
    .option('--reset', 'remove the offset')
    .action(async (args: string[], options: TrackCommandOptions) => {
      setExit(await offsetCommand(args, options, io));
    });

  program.command('reports')
    .description('List the lyrics you reported as wrong, mistimed or with wrong word times (sleeve ctl wrong, mistimed, words; the x, t and w keys); --reset forgets those of a track')
    .argument('[file]', 'with --reset: an audio file; its tags give the track')
    .option('-a, --artist <artist>', 'with --reset: artist (overrides the file\'s tag)')
    .option('-t, --title <title>', 'with --reset: title (overrides the file\'s tag)')
    .option('-d, --duration <length>', 'with --reset: track length in seconds or m:ss')
    .option('--reset', 'forget what was reported about the track named')
    .option('--all', 'with --reset: about every track')
    .option('--json', 'print them as JSON')
    .action(async (file: string | undefined, options: ReportsOptions) => {
      setExit(await reportsCommand(file, options, io));
    });

  program.command('review')
    .description('Go through files with synced lyrics held back as not fitting (sleeve tag calls them doubtful), closest match first: write them, look at them, try another, skip, or mark the track')
    .argument('<paths...>', 'mp3 files, or directories to go through')
    .option('--list', 'only list them, closest first, without asking (also when not at a terminal)')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics (the file\'s own lyrics never count)')
    .action(async (paths: string[], options: ReviewOptions) => {
      setExit(await reviewCommand(paths, options, io));
    });

  program.command('tag')
    .description('Write synced lyrics into mp3 files (their USLT frame, as LRC text), leaving lyrics that are there alone; only says what it would write without --write')
    .argument('<paths...>', 'mp3 files, or directories to go through')
    .option('--write', 'write the lyrics (otherwise only say what would be written)')
    .option('--force', 'replace lyrics a file has already')
    .option('--unsynced', 'write unsynced lyrics when no synced ones are found')
    .option('--retry-now', 'ask about files deferred for a failing provider now, not after their pause')
    .option('--recheck-fallbacks', 'only ask a provider that kept failing again about the files written without it, replacing their lyrics with its own when those fit')
    .option('--fix-reported', 'only replace lyrics you reported as wrong or mistimed in the files that hold them, when others fit')
    .option('--delay <ms>', 'least time between two requests to one service, in milliseconds (LRCLIB: never under 700, one at a time) (default: ' + DEFAULT_DELAY_MS + ')')
    .option('-j, --jobs <count>', 'files looked up at once (default: ' + DEFAULT_JOBS + ')')
    .option('--limit <count>', 'stop after this many files written (or that would be)')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics (the file\'s own lyrics never count)')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)')
    .option('--no-cache', 'neither read nor store online answers')
    .option('--no-prefs', 'ignore your picks and offsets')
    .option('-v, --verbose', 'a line for every file, also those passed by')
    .action(async (paths: string[], options: TagCommandOptions) => {
      setExit(await tagCommand(paths, options, io));
    });

  // cache's own --json, which commander gives to cache wherever it stands: refused where nothing prints JSON
  const noJson = (command: Command, name: string) => {
    if (command.optsWithGlobals().json) throw new UsageError(`--json is not for sleeve cache ${name} (only sleeve cache and cache history print JSON)`);
  };
  const cache = program.command('cache')
    .description('Show what online providers answered and is stored, by provider')
    .option('--json', 'print the counts as JSON')
    .action((options: CacheOptions) => {
      setExit(cacheStatsCommand(options, io));
    });

  cache.command('clear')
    .description('Forget stored answers, so providers are asked again')
    .option('-p, --provider <name>', 'only this provider\'s answers')
    .option('--not-found', 'only the answers without lyrics')
    .option('--expired', 'only the answers past their time (half a year with lyrics, a week without), as sleeved does when it starts')
    .action((options: ClearCommandOptions, command: Command) => {
      noJson(command, 'clear');
      setExit(cacheClearCommand(options, io));
    });

  cache.command('history')
    .description('Show what the last runs of sleeve cache fill found, side by side: by status, by source, and what each provider had')
    .option('-n, --runs <count>', 'how many runs, the latest last (default: 5)')
    .option('--changes [run]', 'the files whose result changed from the last run before over the same paths (the latest run\'s, or this one\'s)')
    .option('--json', 'print it as JSON')
    // --json is cache's own option too, and commander gives it to cache wherever it stands: read it from both
    .action((options: HistoryCommandOptions, command: Command) => {
      setExit(cacheHistoryCommand({ ...options, json: Boolean(command.optsWithGlobals().json) }, io));
    });

  cache.command('fill')
    .description('Look up mp3 files as playback would, word times included, and store the answers, so each song shows at once; files are not written')
    .argument('<paths...>', 'mp3 files, or directories to go through')
    .option('--delay <ms>', 'least time between two requests to one service, in milliseconds (LRCLIB: never under 700, one at a time) (default: ' + DEFAULT_FILL_DELAY_MS + ')')
    .option('-j, --jobs <count>', 'files looked up at once (default: ' + DEFAULT_FILL_JOBS + ')')
    .option('--limit <count>', 'stop after this many files')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)')
    .option('--no-prefs', 'ignore your picks, marks and offsets')
    .option('-v, --verbose', 'a line for every file, not only those that failed')
    .action(async (paths: string[], options: FillCommandOptions, command: Command) => {
      noJson(command, 'fill');
      setExit(await cacheFillCommand(paths, options, io));
    });

  program.command('completion')
    .description('Print the shell completion script for zsh or bash (just install-docs puts both in place)')
    .argument('<shell>', 'zsh or bash')
    .action((shell: string) => {
      if (shell !== 'zsh' && shell !== 'bash') {
        io.err(`Unknown shell: ${shell} (zsh or bash)`);
        setExit(2);
        return;
      }
      io.out((shell === 'zsh' ? zshCompletion(program) : bashCompletion(program)).trimEnd());
    });

  // The manpage, for just man and just install-docs (docs/sleeve.1)
  program.command('manpage', { hidden: true })
    .description('Print the manpage, in roff')
    .action(() => {
      io.out(manPage(program).trimEnd());
    });

  return program;
}

// A negative offset with a unit (-1.5s, -250ms) as whole milliseconds (-1500, -250): commander passes a bare negative
// number on as an argument but takes anything else after a dash for an option. No option of sleeve's starts with a
// dash and a digit, and parseOffset reads both forms alike.
const NEGATIVE_OFFSET = /^-(\d+(?:\.\d+)?)(ms|s)$/;
export function negativeOffsets(argv: string[]): string[] {
  // Only where an offset is an argument (sleeve offset, sleeve ctl nudge and offset): elsewhere -1s is a value as it
  // stands (a title, say)
  const offsets = argv[0] === 'offset' || (argv[0] === 'ctl' && (argv[1] === 'nudge' || argv[1] === 'offset'));
  if (!offsets) return argv;
  return argv.map(arg => {
    const match = NEGATIVE_OFFSET.exec(arg);
    if (!match) return arg;
    const ms = match[2] === 's' ? Math.round(Number(match[1]) * 1000) : Number(match[1]);
    return Number.isInteger(ms) ? String(-ms) : arg;
  });
}

// Resolves to the process exit code
export async function main(argv: string[], io: Io = stdio): Promise<number> {
  let code = 0;
  const program = buildProgram(io, value => { code = value; });
  try {
    await program.parseAsync(negativeOffsets(argv), { from: 'user' });
  } catch (error) {
    // Help and --version end the parse at 0; anything else commander stops on is a usage error, which exits 2 as the
    // ones sleeve finds itself do (UsageError); sleeved not running exits 3, and any other failure 1
    if (error instanceof CommanderError) return error.exitCode === 0 ? 0 : 2;
    const message = error instanceof Error ? error.message : String(error);
    io.err(errStyle(io).rich ? `${paint(errStyle(io)).red('error:')} ${message}` : `Error: ${message}`);
    return error instanceof UsageError ? 2 : error instanceof SleevedNotRunning ? 3 : 1;
  }
  return code;
}

// Run as a script (including through the npm bin symlink), not when imported by tests
const invoked = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) process.exitCode = await main(process.argv.slice(2));
