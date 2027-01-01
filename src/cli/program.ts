import { SleevedNotRunning } from '../daemon/client.ts';
import { Command, CommanderError } from 'commander';
import pkg from '../../package.json' with { type: 'json' };
import type { CacheOptions, ClearCommandOptions, FillCommandOptions, HistoryCommandOptions } from './cache.ts';
import { DEFAULT_DELAY_MS, DEFAULT_FILL_DELAY_MS, DEFAULT_FILL_JOBS, DEFAULT_INTERVAL_S, DEFAULT_JOBS } from '../core/defaults.ts';
import { DEFAULT_HOST, DEFAULT_PORT } from '../daemon/paths.ts';
import type { CtlOptions } from './ctl.ts';
import type { LineOptions } from './line.ts';
import type { DemoCommandOptions } from './demo.ts';
import type { PresetsWebOptions } from './presetsWeb.ts';
import type { PresetApplyOptions, PresetListOptions, PresetSaveOptions, PresetSaveShownOptions, PresetSaveStyleOptions, PresetShowOptions } from './presets.ts';
import type { MusixmatchOptions } from './musixmatch.ts';
import type { DaemonCommandOptions } from './daemon.ts';
import { helpColor, helpRequest, helpWidth } from './helpCache.ts';
import type { LyricsOptions } from './lyrics.ts';
import type { NowOptions } from './now.ts';
import type { CheckOptions } from './check.ts';
import type { TrackCommandOptions } from './prefs.ts';
import type { ReportsOptions } from './reports.ts';
import type { ReviewOptions } from './review.ts';
import type { StylesOptions } from './styles.ts';
import type { TagCommandOptions } from './tag.ts';
import { paint, streamStyle } from './style.ts';
import { UsageError } from './usage.ts';
import { errStyle, type Io, outStyle } from './output.ts';

const stdio: Io = {
  out: text => process.stdout.write(`${text}\n`),
  err: text => process.stderr.write(`${text}\n`),
  styles: { out: streamStyle(process.stdout), err: streamStyle(process.stderr) },
  live: text => process.stderr.write(text)
};

// The options that name a track and the providers to look it up with, shared by pick and offset
function trackOptions(command: Command): Command {
  return command
    .option('-a, --artist <artist>', 'the artist, over the file\'s tag')
    .option('-t, --title <title>', 'the title, over the file\'s tag')
    .option('--album <album>', 'the album, to narrow the match')
    .option('-d, --duration <length>', 'the track\'s length in seconds or m:ss')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)');
}

// The options that choose players, providers and stores, shared by now and daemon. Defaults are applied by
// openSession rather than here, so `sleeve now` can tell an option given from one left out.
function sessionOptions(command: Command): Command {
  return command
    .option('--mpd <address>', 'MPD as host, host:port, password@host:port, [IPv6 address]:port or a socket path (default: MPD_HOST, then musicman\'s paths.json, then localhost:6600)')
    .option('--no-mpd', 'leave MPD out')
    .option('--music-dir <dir>', 'MPD\'s music directory, to find the files it plays (default: musicman\'s)')
    .option('--mpris <names>', 'comma-separated MPRIS players to follow; * and ? match names that change every run, as firefox* (default: spotify,soloist)')
    .option('--no-mpris', 'leave MPRIS players (Spotify) out')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)')
    .option('--no-cache', 'neither read nor store online answers')
    .option('--no-prefs', 'ignore your picks and offsets')
    .option('--no-prefetch', 'do not look up the song MPD has queued next ahead of time');
}

// The program: every command, each loading its module only when it runs (`sleeve ctl` from a key starts fast), its arguments and switches, its line-1 summary (.summary) and longer text (.description).
// The help, the manpage, the completions and the README's usage are all made from it (docs.ts, with helpSpec.ts).
export function buildProgram(io: Io, setExit: (code: number) => void): Command {
  const program = new Command('sleeve')
    .summary('Synced lyrics for what MPD or Spotify plays, from several sources')
    .description('Synced lyrics for what MPD or Spotify plays, from several sources')
    .version(pkg.version, '-V, --version', 'print the version and exit')
    .helpOption('-h, --help', 'print the help of sleeve or of a command and exit')
    .exitOverride()
    .configureOutput({
      writeOut: text => io.out(text.trimEnd()), writeErr: text => io.err(text.trimEnd()),
      outputError: (text, write) => write(text.replace(/^error:/, paint(errStyle(io)).red('error:')))
    });

  program.command('lyrics')
    .summary('Find lyrics for a file or an artist and title, as LRC')
    .description('Finds lyrics for a local file (from its tags) or for --artist and --title. The lyrics go to stdout, LRC by default, and a line naming their source to stderr; the exit status is 0 with lyrics and 1 without.')
    .argument('[file]', 'an audio file; its tags give the artist, title, album and duration')
    .option('-a, --artist <artist>', 'the artist, over the file\'s tag')
    .option('-t, --title <title>', 'the title, over the file\'s tag')
    .option('--album <album>', 'the album, to narrow the match')
    .option('-d, --duration <length>', 'the track\'s length in seconds or m:ss, to match the right version')
    .option('-p, --providers <names>', 'comma-separated providers to ask, in this order')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)')
    .option('-f, --format <format>', 'output format', 'lrc')
    .option('--all', 'list every candidate with its score instead of printing lyrics')
    .option('--json', 'print the query and every candidate as JSON')
    .option('--words', 'print one row per word instead: start and end (ms, offset applied), line, source or estimate, the word; TSV, or JSON with --json')
    .option('--no-cache', 'neither read nor store online answers')
    .option('--refresh', 'ask online providers again even when their answer is stored, and store the new one')
    .option('--no-prefs', 'ignore your picks and offsets, as sleeve pick and sleeve offset set them')
    .action(async (file: string | undefined, options: LyricsOptions) => {
      setExit(await (await import('./lyrics.ts')).lyricsCommand(file, options, io));
    });

  sessionOptions(program.command('now'))
    .summary('Follow what MPD or Spotify plays and print its lyrics line by line')
    .description('Follows what MPD or Spotify plays and prints its lyrics line by line. In a terminal, + and - move them 100 ms (saved) and q quits. Shows sleeved\'s session when it runs; any player, provider or store switch opens the players here instead.')
    .option('--once', 'print the track, where playback is and the current line, then exit')
    .option('--json', 'with --once, print it all as JSON')
    .option('--daemon', 'only through sleeved; fail when it is not running')
    .option('--no-daemon', 'open the players here even when sleeved runs')
    .option('--socket <path>', 'sleeved\'s Unix socket (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .option('--estimate-words', 'in a terminal, fill every line word by word, timed by word length, not only lines with word times')
    .action(async (options: NowOptions) => {
      setExit(await (await import('./now.ts')).nowCommand(options, io));
    });

  sessionOptions(program.command('daemon'))
    .summary('Run sleeved, serving lyrics and playback to displays')
    .description('Runs sleeved: it follows the players and serves the lyrics and playback to displays over a WebSocket and a Unix socket, the page and the cover over HTTP. sleeved is the same as sleeve daemon.')
    .option('--host <address>', 'address for the WebSocket', DEFAULT_HOST)
    .option('--port <port>', `port for the WebSocket, at /ws (default: ${DEFAULT_PORT})`)
    .option('--no-websocket', 'leave the WebSocket out')
    .option('--socket <path>', 'the Unix socket, one JSON message per line (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .option('--no-socket', 'leave the Unix socket out')
    .option('--allow-origin <origin...>', 'web origins that may connect besides localhost pages, file:// and sleeved\'s own page; * for any')
    .option('--no-token', 'let WebSocket and cover clients in without the token, so every user of this machine can send commands')
    .option('--no-notify', 'send no desktop notification when it starts or restarts')
    .action(async (options: DaemonCommandOptions) => {
      setExit(await (await import('./daemon.ts')).daemonCommand(options, io));
    });

  program.command('ctl')
    .summary('Tell the running sleeved what to do with what plays')
    .description('Tells the running sleeved what to do with what plays, e.g. from an i3 binding: move the lyrics in time, pick or report them, or change how the pages show them (display). Exits 3 when sleeved is not running.')
    .argument('<action>', 'what to do')
    .argument('[args...]', 'the action\'s arguments')
    .option('--socket <path>', 'sleeved\'s Unix socket (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .option('--json', 'with candidates, sync, nudge, offset, offsets, version or page, print the answer as JSON')
    .option('--shared', 'with nudge or offset: the offset shared by every player without its own, not the playing player\'s')
    .option('--instance <name>', 'with display: only the page of this instance (the shell\'s --instance); otherwise every page')
    .option('--preset <name>', 'with display: what shows besides the lyrics')
    .option('--position <place>', 'with display: where the now-playing panel goes')
    .option('--align <side>', 'with display: how the lyrics line up; horizontal: where the word sung is held')
    .option('--direction <direction>', 'with display: how the lyrics run, line under line or the whole song in one row, right to left')
    .option('--words <style>', 'with display: how words are shown being sung')
    .option('--word-ease <ease>', 'with display: how fill and underline move through a word')
    .option('--word-effects <effects>', 'with display: effects over the word style, commas between; none for none')
    .option('--lyrics-area <area>', 'with display: where the lyrics go inside the window, WxH+X+Y in pixels or percent, or none')
    .option('--now-area <area>', 'with display: the area the now-playing panel stands in')
    .option('--background <fill>', 'with display: transparent, #rrggbb, #rrggbbaa, cover or cover@0.6 (artist, artist@0.6: the artist\'s picture), the alpha the background\'s alone')
    .option('--lyrics-background <fill>', 'with display: behind the lyrics area alone: none, #rrggbb, #rrggbbaa, cover or cover@0.6 (or artist); the cover\'s look from --lyrics-art-* over --art-*')
    .option('--style <name=value>', 'with display: a stylesheet variable over the page\'s stylesheet, e.g. --art-animation=sleeve-art-swirl; once for each, an empty value removes one', (value: string, previous: string[] = []) => [...previous, value])
    .option('--hide', 'with display: hide the lyrics and the panel; the background stays')
    .option('--show', 'with display: show them again')
    .option('--reset', 'with display: forget the changes made, for this instance or for every page')
    .option('--replace', 'with display: this change instead of the page\'s start options, not over them: what it leaves out goes back to the defaults; it drops the earlier change, and --reset brings the start options back')
    .action(async (action: string, args: string[], options: CtlOptions) => {
      setExit(await (await import('./ctl.ts')).ctlCommand(action, args, options, io));
    });

  program.command('shell')
    .summary('Open the lyrics window: a desktop overlay, or a window')
    .description('Opens the Electron window: an overlay on the desktop, --window, or --managed for a program that places it (backdrop). Its switches go to the shell; any other switch goes to Chromium, as --no-sandbox does. Needs just shell-install first.')
    .allowUnknownOption()
    .allowExcessArguments()
    .helpOption(false)
    .action(async (_options: unknown, command: Command) => {
      setExit(await (await import('./shell.ts')).shellCommand(command.args, io));
    });

  program.command('demo')
    .summary('A tour of the looks the page can take, over what plays or its own song')
    .description('Shows what the page can look like: a tour of presets in a window of its own, each named with the settings that make it. They show over what your players play while it has synced lyrics, else over a song of the demo\'s own with a time for every word. Left and Right (in the window or the terminal) step through them, Space pauses, s switches the song by hand and keeps it, q quits. Leaves sleeved alone.')
    .option('--interval <seconds>', `how long each preset shows before the next (default: ${DEFAULT_INTERVAL_S})`)
    .option('--start <preset>', 'the preset to start with, by name or number')
    .option('--list', 'print the presets and the options that make each, and exit')
    .option('--browser', 'print the page\'s address instead of opening the shell\'s window, and run until Ctrl-C')
    .option('--port <port>', 'port for the demo\'s own server (default: a free one)')
    .option('--user-css', 'load your own stylesheet ($XDG_CONFIG_HOME/sleeve/style.css) too; without it, each preset is set against sleeve\'s defaults')
    .action(async (options: DemoCommandOptions) => {
      setExit(await (await import('./demo.ts')).demoCommand(options, io));
    });

  const presets = program.command('presets')
    .summary('Browse the looks the page can take, and apply, rate and save them')
    .description('Opens the preset gallery in a terminal: an fzf list, with a window that shows the look chosen over what your players play, or the demo\'s song (needs fzf 0.77 and curl). Anywhere else it lists the presets: whole looks the page can take, each made of a layout, a background, colors, lettering and a way the words move. Each of those is a style, and any of them can be swapped for another.')
    .action(async () => {
      setExit(await (await import('./presets.ts')).presetsCommand(io));
    });
  const withStyles = (command: Command): Command => command
    .option('--layout <style>', 'where the lyrics and the panel stand, in place of the preset\'s')
    .option('--background <style>', 'what is behind them, in place of the preset\'s')
    .option('--colors <style>', 'the text\'s colors, in place of the preset\'s')
    .option('--lettering <style>', 'the font and its weight, in place of the preset\'s')
    .option('--words <style>', 'how the words move, in place of the preset\'s');

  presets.command('list')
    .summary('List the presets, each with what it looks like')
    .option('-a, --all', 'the variants too: presets with other styles under names of their own')
    .option('--json', 'as JSON, with the styles and the display settings of each')
    .action(async (options: PresetListOptions) => {
      setExit((await import('./presets.ts')).presetsListCommand(options, io));
    });

  withStyles(presets.command('show')
    .summary('Show the styles and the options that make a preset')
    .description('Shows what a preset is made of: its style of each kind, and the sleeve shell options that give the look.')
    .argument('<preset>', 'the preset'))
    .option('--json', 'as JSON, with the display settings')
    .action(async (preset: string, options: PresetShowOptions) => {
      setExit((await import('./presets.ts')).presetsShowCommand(preset, options, io));
    });

  withStyles(presets.command('apply')
    .summary('Give the open pages the look of a preset')
    .description('Gives every page sleeved serves, the overlay too, the look of a preset in place of the one it started with, until sleeve ctl display --reset. It outlasts a restart of sleeved, but for windows backdrop places and for a look given to one --instance. A page with a change of its own (--instance) keeps that. Most looks cover the wallpaper: --background clear lets it show. Exits 3 when sleeved is not running.')
    .argument('<preset>', 'the preset'))
    .option('--instance <name>', 'only the page of this instance (the shell\'s --instance)')
    .option('--socket <path>', 'sleeved\'s Unix socket (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .action(async (preset: string, options: PresetApplyOptions) => {
      setExit(await (await import('./presets.ts')).presetsApplyCommand(preset, options, io));
    });

  withStyles(presets.command('save')
    .summary('Save a preset, with styles of your choice, as one of your own')
    .description('Saves a preset under a name of your own, with the styles given in place of its own. The gallery, sleeve demo and the other presets commands then have it too.')
    .argument('<preset>', 'the preset to start from')
    .argument('<name>', 'the name to save it under: small letters, digits and hyphens'))
    .option('--description <text>', 'what it looks like (default: the preset\'s, and the styles changed)')
    .option('--force', 'replace your preset of that name, or stand in for sleeve\'s')
    .action(async (preset: string, name: string, options: PresetSaveOptions) => {
      setExit((await import('./presets.ts')).presetsSaveCommand(preset, name, options, io));
    });

  presets.command('save-shown')
    .summary('Save what a page shows now as a preset of your own')
    .description('Saves the look of an open page under a name of your own: the options it started with, and every change made since, with sleeve ctl display say. The styles it turns out to be made of are named in it. Exits 3 when sleeved is not running.')
    .argument('<name>', 'the name to save it under: small letters, digits and hyphens')
    .option('--page <name>', 'the page, when those open look different: its instance, or overlay or window for one without')
    .option('--description <text>', 'what it looks like')
    .option('--force', 'replace your preset of that name, or stand in for sleeve\'s')
    .option('--socket <path>', 'sleeved\'s Unix socket (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .action(async (name: string, options: PresetSaveShownOptions) => {
      setExit(await (await import('./presets.ts')).presetsSaveShownCommand(name, options, io));
    });

  presets.command('delete')
    .summary('Delete a preset of your own')
    .argument('<name>', 'your preset')
    .action(async (name: string) => {
      setExit((await import('./presets.ts')).presetsDeleteCommand(name, io));
    });

  withStyles(presets.command('save-style')
    .summary('Save what a preset has of one kind as a style of your own')
    .description('Saves the settings a preset has of one kind, with those you set over them, as a style any preset can take: in the gallery, on the preset page and with show, apply and save. Its name cannot be one of sleeve\'s.')
    .argument('<preset>', 'the preset to start from (defaults: sleeve\'s own look)')
    .argument('<kind>', 'the kind of style')
    .argument('<name>', 'the name to save it under: small letters, digits and hyphens'))
    .option('--set <setting=value...>', 'a setting of that kind and its value (sleeve presets properties lists them)')
    .option('--summary <text>', 'what it looks like (default: the preset it is from)')
    .option('--force', 'replace your style of that name')
    .action(async (preset: string, kind: string, name: string, options: PresetSaveStyleOptions) => {
      setExit((await import('./presets.ts')).presetsSaveStyleCommand(preset, kind, name, options, io));
    });

  presets.command('delete-style')
    .summary('Delete a style of your own')
    .description('Deletes a style of your own, and the ratings given with it. One that a preset of yours is made with stays until that preset is saved without it or deleted.')
    .argument('<kind>', 'the kind of style')
    .argument('<name>', 'your style')
    .action(async (kind: string, name: string) => {
      setExit((await import('./presets.ts')).presetsDeleteStyleCommand(kind, name, io));
    });

  presets.command('styles')
    .summary('List the styles presets are made of, by kind')
    .argument('[kind]', 'only the styles of this kind')
    .option('--json', 'as JSON, with the display settings of each')
    .action(async (kind: string | undefined, options: { json?: boolean }) => {
      setExit((await import('./presets.ts')).presetsStylesCommand(kind, options, io));
    });

  presets.command('properties')
    .summary('List every setting a look can have, with what it takes')
    .description('Lists every setting a look can have, by the kind of style it is of: the page\'s own (as sleeve ctl display has them over the socket) and its stylesheet variables, each with a line of help and the values it takes. A style sets only what is of its kind. A range is where looks are made, not what is accepted.')
    .argument('[kind]', 'only the settings of this kind')
    .option('--json', 'as JSON, with the default, the version each came in and the control it has on the preset page')
    .action(async (kind: string | undefined, options: { json?: boolean }) => {
      setExit((await import('./presets.ts')).presetsPropertiesCommand(kind, options, io));
    });

  presets.command('web')
    .summary('Browse the presets on a web page, with a control for every setting')
    .description('Serves the preset page until Ctrl-C and prints an address that opens it once, within a minute: every preset drawn as sleeve draws it over what your players play, or the demo\'s song when that has no synced lyrics, a picker for each kind of style, and a control for every setting. What you make of one can be saved as a preset of your own, put on the pages open now, or copied as sleeve shell options. Leaves sleeved alone until you apply a look.')
    .option('-o, --open', 'open it in your browser (xdg-open)')
    .option('--port <port>', 'port for its server (default: a free one)')
    .action(async (options: PresetsWebOptions) => {
      setExit(await (await import('./presetsWeb.ts')).presetsWebCommand(options, io));
    });

  program.command('styles')
    .summary('Print every stylesheet variable a page takes, with its default')
    .description('Prints every stylesheet variable a page takes (--style, sleeve ctl display --style) with its default, as sleeve\'s stylesheet gives it.')
    .option('--json', 'as one JSON object, name to default')
    .action(async (options: StylesOptions) => {
      setExit(await (await import('./styles.ts')).stylesCommand(options, io));
    });

  program.command('musixmatch')
    .summary('Ask Musixmatch a catalogue method and print its body as JSON')
    .description('Asks Musixmatch one of its catalogue methods (tracks, artists, albums, charts, genres) or track.lyrics.analysis.get with your key, and prints its body as JSON (null for nothing), for musicman. Paced and counted against the plan\'s daily limits with sleeve\'s lookups. Exits 4 without a key, 5 for a method the plan does not include, 6 at a daily limit; a failure is also JSON on stderr.')
    .argument('<method>', 'the method')
    .argument('[params...]', 'Musixmatch\'s parameters')
    .option('--for <track>', 'for track.get and track.lyrics.analysis.get: the track by spotify:ID or isrc:CODE, its id the one sleeve stored when it found the lyrics, else matched')
    .option('--artist <name>', 'with --title: the track by its names instead')
    .option('--title <name>', 'with --artist: the track by its names instead')
    .option('--timeout <seconds>', 'give up after this long (default: 20)')
    .action(async (method: string, params: string[], options: MusixmatchOptions) => {
      setExit(await (await import('./musixmatch.ts')).musixmatchCommand(method, params, options, io));
    });

  program.command('line')
    .summary('Print the line playing each time it changes, for status bars')
    .description('Prints the line playing each time it changes, for status bars (polybar, i3blocks); an empty line for none. Waits for sleeved, and comes back to it when it restarts.')
    .option('--socket <path>', 'sleeved\'s Unix socket (default: $XDG_RUNTIME_DIR/sleeve/sleeved.sock)')
    .option('--between <text>', 'print this instead of an empty line while the track has synced lyrics but no line is playing')
    .option('--word', 'print the word being sung, for lyrics with word times; the line for the rest')
    .option('--split', 'for a bar that draws the line itself: KIND<TAB>SUNG<TAB>REST on every change, KIND words or lines, SUNG the words already sung, by word times only')
    .action(async (options: LineOptions) => {
      setExit(await (await import('./line.ts')).lineCommand(options, io));
    });

  trackOptions(program.command('pick'))
    .summary('Show these lyrics for a track from now on')
    .description('Shows these lyrics for a track from now on, even if they score under the threshold; or marks the track as having no right lyrics, or no words. The track is a file, or --artist and --title.')
    .argument('[args...]', 'the file and the candidate')
    .option('--none', 'no lyrics are right for this track: show and write none, whatever is found')
    .option('--instrumental', 'the track has no words: show and write none, whatever is found')
    .option('--reset', 'forget the pick or mark, so the ranking decides again')
    .action(async (args: string[], options: TrackCommandOptions) => {
      setExit(await (await import('./prefs.ts')).pickCommand(args, options, io));
    });

  trackOptions(program.command('offset'))
    .summary('Shift the lyrics shown for a track in time')
    .description('Shifts the lyrics shown for a track in time, for every player or for one (--player); without a value, shows the offsets. The track is a file, or --artist and --title.')
    .argument('[args...]', 'the file and the offset')
    .option('--player <name>', 'the offset of this player alone (mpd, spotify), which wins over the shared one; without it, the offset shared by every player without its own')
    .option('--reset', 'remove the offset')
    .action(async (args: string[], options: TrackCommandOptions) => {
      setExit(await (await import('./prefs.ts')).offsetCommand(args, options, io));
    });

  trackOptions(program.command('check'))
    .summary('Listen to songs and say whether their lyrics are right and in time')
    .description(`Listens to a song and says whether the lyrics shown for it are what is sung and in time, or what to run when they are not: an offset, or a pick of other lyrics found for it. It changes nothing itself, and says it cannot tell unless it is sure: for about three songs in ten with the right lyrics it is not. Times less than a second off are called in time. Listening takes about half the song's length and 2.5 GB of memory; what was heard is kept for the last 20 songs. With several files or a directory it listens to those whose lyrics sleeve tag calls doubtful or you reported, one at a time; the answers are stored, so a run can be stopped and the next goes on from there, and sleeve review says them. It needs ffmpeg and an extra install: just listen-install, in sleeve's directory.`)
    .argument('<paths...>', 'an audio file, whose tags give the track; or several mp3 files, or directories to go through')
    .option('--player <name>', 'check with the offset this player shows them at (mpd, spotify); without it, the player with an offset of its own for the track, else the shared offset')
    .option('--all', 'of several files: every one, not only those in doubt or reported')
    .option('--again', 'of several files: those checked before too')
    .option('--limit <count>', 'of several files: stop after listening to this many')
    .option('--json', 'print the answer as JSON: verdict (right, offset, other, unknown), lyrics, offsetMs, commands, player; of several files a line for each, with file')
    .action(async (paths: string[], options: CheckOptions) => {
      setExit(await (await import('./check.ts')).checkPathsCommand(paths, options, io));
    });

  program.command('reports')
    .summary('List the lyrics you reported as wrong or mistimed')
    .description('Lists the lyrics you reported as wrong, mistimed or with wrong word times (sleeve ctl wrong, mistimed, words; the x, t and w keys); --reset forgets those of a track, named by a file or --artist and --title.')
    .argument('[file]', 'with --reset: an audio file; its tags give the track')
    .option('-a, --artist <artist>', 'with --reset: the artist, over the file\'s tag')
    .option('-t, --title <title>', 'with --reset: the title, over the file\'s tag')
    .option('-d, --duration <length>', 'with --reset: the track\'s length in seconds or m:ss')
    .option('--reset', 'forget what was reported about the track named')
    .option('--all', 'with --reset: about every track')
    .option('--json', 'print them as JSON')
    .action(async (file: string | undefined, options: ReportsOptions) => {
      setExit(await (await import('./reports.ts')).reportsCommand(file, options, io));
    });

  program.command('review')
    .summary('Go through files whose synced lyrics were held back as doubtful')
    .description('Goes through files with synced lyrics held back as not fitting (sleeve tag calls them doubtful), closest match first: write them, look at them, try another, skip, or mark the track.')
    .argument('<paths...>', 'mp3 files, or directories to go through')
    .option('--list', 'only list them, closest first, without asking; also when not at a terminal')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics; the file\'s own lyrics never count')
    .action(async (paths: string[], options: ReviewOptions) => {
      setExit(await (await import('./review.ts')).reviewCommand(paths, options, io));
    });

  program.command('tag')
    .summary('Write synced lyrics into mp3 files')
    .description('Writes synced lyrics into mp3 files (their USLT frame, as LRC text), leaving lyrics that are there alone. Without --write it only says what it would write.')
    .argument('<paths...>', 'mp3 files, or directories to go through')
    .option('--write', 'write the lyrics; without it, only say what would be written')
    .option('--force', 'replace lyrics a file has already')
    .option('--unsynced', 'write unsynced lyrics when no synced ones are found')
    .option('--retry-now', 'ask about files deferred for a failing provider now, not after their pause')
    .option('--recheck-fallbacks', 'only ask a provider that kept failing again about the files written without it, replacing their lyrics with its own when those fit')
    .option('--fix-reported', 'only replace lyrics you reported as wrong or mistimed in the files that hold them, when others fit')
    .option('--delay <ms>', `least time between two requests to one service, in milliseconds; LRCLIB never under 700, one at a time (default: ${DEFAULT_DELAY_MS})`)
    .option('-j, --jobs <count>', `files looked up at once (default: ${DEFAULT_JOBS})`)
    .option('--limit <count>', 'stop after this many files written, or that would be')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics; the file\'s own lyrics never count')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)')
    .option('--no-cache', 'neither read nor store online answers')
    .option('--no-prefs', 'ignore your picks and offsets')
    .option('-v, --verbose', 'a line for every file, also those passed by')
    .action(async (paths: string[], options: TagCommandOptions) => {
      setExit(await (await import('./tag.ts')).tagCommand(paths, options, io));
    });

  // cache's own --json, which commander gives to cache wherever it stands: refused where nothing prints JSON
  const noJson = (command: Command, name: string) => {
    if (command.optsWithGlobals().json) throw new UsageError(`--json is not for sleeve cache ${name} (only sleeve cache and cache history print JSON)`);
  };
  const cache = program.command('cache')
    .summary('Show the stored answers of online providers, by provider')
    .description('Shows how many answers of online providers are stored, by provider; its commands clear them, fill them ahead of playback, and show what the last fills found.')
    .option('--json', 'print the counts as JSON')
    .action(async (options: CacheOptions) => {
      setExit(await (await import('./cache.ts')).cacheStatsCommand(options, io));
    });

  cache.command('clear')
    .summary('Forget stored answers, so providers are asked again')
    .option('-p, --provider <name>', 'only this provider\'s answers')
    .option('--not-found', 'only the answers without lyrics')
    .option('--expired', 'only the answers without lyrics past their week, as sleeved does when it starts (any with lyrics stay)')
    .action(async (options: ClearCommandOptions, command: Command) => {
      noJson(command, 'clear');
      setExit(await (await import('./cache.ts')).cacheClearCommand(options, io));
    });

  cache.command('history')
    .summary('Show what the last runs of sleeve cache fill found, side by side')
    .description('Shows what the last runs of sleeve cache fill found, side by side: by status, by source, and what each provider had. A run that left files out (--missing, --limit) is set against the one before over its own files, and a now column follows it: each file\'s newest result, against the last run through them all.')
    .option('-n, --runs <count>', 'how many runs, the latest last (default: 5)')
    .option('--changes [run]', 'the files whose result changed from the last run before over the same paths: the latest run\'s, or RUN\'s')
    .option('--json', 'print it as JSON')
    // --json is cache's own option too, and commander gives it to cache wherever it stands: read it from both
    .action(async (options: HistoryCommandOptions, command: Command) => {
      setExit(await (await import('./cache.ts')).cacheHistoryCommand({ ...options, json: Boolean(command.optsWithGlobals().json) }, io));
    });

  cache.command('fill')
    .summary('Look up mp3 files ahead of playback and store the answers')
    .description('Looks up mp3 files as playback would, word times included, and stores the answers, so each song shows at once; the files are not written.')
    .argument('<paths...>', 'mp3 files, or directories to go through')
    .option('--delay <ms>', `least time between two requests to one service, in milliseconds; LRCLIB never under 700, one at a time (default: ${DEFAULT_FILL_DELAY_MS})`)
    .option('-j, --jobs <count>', `files looked up at once (default: ${DEFAULT_FILL_JOBS})`)
    .option('--limit <count>', 'stop after this many files')
    .option('-m, --missing', 'only files the last runs found without word times, and new ones')
    .option('-p, --providers <names>', 'comma-separated providers to ask, as for sleeve lyrics')
    .option('--timeout <seconds>', 'per-provider timeout in seconds (default: 10)')
    .option('--no-prefs', 'ignore your picks, marks and offsets')
    .option('-v, --verbose', 'a line for every file, not only those that failed')
    .action(async (paths: string[], options: FillCommandOptions, command: Command) => {
      noJson(command, 'fill');
      setExit(await (await import('./cache.ts')).cacheFillCommand(paths, options, io));
    });

  program.command('completion')
    .summary('Print the shell completion script for zsh or bash')
    .description('Prints the completion script for zsh or bash; just install-docs puts both where the shells load them.')
    .argument('<shell>', 'the shell')
    .action(async (shell: string) => {
      if (shell !== 'zsh' && shell !== 'bash') {
        io.err(`Unknown shell: ${shell} (zsh or bash)`);
        setExit(2);
        return;
      }
      const { bashCompletion, zshCompletion } = await import('./docs.ts');
      io.out((shell === 'zsh' ? zshCompletion(program) : bashCompletion(program)).trimEnd());
    });

  program.command('manpage')
    .summary('Print the manual page, in roff')
    .description('Prints the manual page, in roff; just man writes it to docs/sleeve.1 and just install-docs to ~/.local/share/man/man1.')
    .action(async () => {
      const { manPage } = await import('./docs.ts');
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

export interface MainOptions {
  // How the help looks; by default from the environment and stdout (as io's styles say)
  help?: { width: number; color: boolean };
  env?: NodeJS.ProcessEnv;
  // Called with the help printed, for index.ts to keep it (helpCache.ts)
  onHelp?: (text: string) => void;
}

// Resolves to the process exit code
export async function main(argv: string[], io: Io = stdio, { help, env = process.env, onHelp }: MainOptions = {}): Promise<number> {
  let code = 0;
  const program = buildProgram(io, value => { code = value; });
  // --help, -h and help [COMMAND]: the help in help-format v1 (helpFormat.ts), not commander's; --version stays commander's
  const request = helpRequest(argv);
  if (request && !argv.includes('--version') && !argv.includes('-V')) {
    const look = help ?? { width: helpWidth(env, outStyle(io).columns), color: helpColor(env, outStyle(io).depth > 1) };
    const [{ helpPage }, { renderHelp }] = await Promise.all([import('./docs.ts'), import('./helpFormat.ts')]);
    try {
      const page = helpPage(program, request.words, { strict: argv[0] === 'help' });
      const text = renderHelp(page, look);
      io.out(text);
      if (!page.passing) onHelp?.(`${text}\n`);
      return 0;
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      io.err(errStyle(io).rich ? `${paint(errStyle(io)).red('error:')} ${error.message}` : `Error: ${error.message}`);
      return 2;
    }
  }
  try {
    await program.parseAsync(negativeOffsets(argv), { from: 'user' });
  } catch (error) {
    // --version ends the parse at 0; anything else commander stops on is a usage error, which exits 2 as the
    // ones sleeve finds itself do (UsageError); sleeved not running exits 3, and any other failure 1
    if (error instanceof CommanderError) return error.exitCode === 0 ? 0 : 2;
    const message = error instanceof Error ? error.message : String(error);
    io.err(errStyle(io).rich ? `${paint(errStyle(io)).red('error:')} ${message}` : `Error: ${message}`);
    return error instanceof UsageError ? 2 : error instanceof SleevedNotRunning ? 3 : 1;
  }
  return code;
}
