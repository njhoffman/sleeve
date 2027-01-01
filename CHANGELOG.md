# Changelog

All notable changes to sleeve are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.125.0] - 2027-01-01

### Added

- `sleeve check` takes several files or a directory: it listens to those whose lyrics are in doubt or reported, one at a time,
  and a run that is stopped goes on from there the next time. `sleeve review` says what was heard and offers the lyrics that are
  sung first.
- `sleeve presets save-shown` saves what a page shows now as a preset of your own: the options it started with, and every
  `sleeve ctl display` change since.

### Changed

- A look put on the open pages (`sleeve presets apply`, the gallery, the preset page) outlasts a restart of sleeved, until
  `sleeve ctl display --reset`. Windows backdrop places are left to backdrop.

## [0.124.0] - 2027-01-01

### Added

- `sleeve presets save-style` saves what a preset has of one kind (its colors, say), with settings of yours over it (`--set`),
  as a style any preset can take; `delete-style` deletes one.

### Changed

- `sleeve demo`, the gallery and the preset page show what sleeved has while it runs, rather than asking the players and the
  lyrics sources again each.

### Fixed

- The windows of `sleeve demo` and the gallery remember a place of their own and no longer move the real window's, and keep
  their titles, for window manager rules.
- The preset page keeps changes you have not saved when it is reloaded, and sends the newest change even when one before it
  failed.
- A preset saved over another of yours has its own rating, not the old one's: one saved over a hidden preset shows in the list.
- A pick, offset or report made in the demo, the gallery or with a command shows in every open window within a second, and is no
  longer overwritten by the next nudge there.
- `sleeve check` counts a player's own offset, which the display's keys set, and proposes one for that player. `--player` names
  another.
- A song with many LRCLIB records beside NetEase's no longer holds sleeved up as it starts.

## [0.123.0] - 2027-01-01

### Added

- `just preset-videos` records a video clip of each preset, your own too, into `~/Videos/sleeve`: 12 silent seconds of the demo's
  song at 1280x720. `--look NAME` records only some. It needs Chrome and ffmpeg.

## [0.122.0] - 2027-01-01

### Changed

- `sleeve demo`, the preset gallery and the preset page (`sleeve presets web`) show the looks over what MPD or Spotify plays, and
  follow it as it starts and stops. The demo's own song is used only when nothing plays, from 5 seconds after it stops, or when
  the song playing has no synced lyrics. `s` in the demo and the gallery's window still switches by hand, and your choice then stays.

### Fixed

- Two quick presses of `s` in the gallery's window end on the second.

## [0.121.0] - 2027-01-01

### Changed

- NetEase's lyrics come last, behind unsynced ones too, when LRCLIB or Musixmatch has the song with clearly other words and
  neither has NetEase's: about 2% of them are another song's. A song played from Spotify showed those before (34 of 6,880
  looked up here). `sleeve pick` still chooses them where they are right after all.

## [0.120.0] - 2027-01-01

### Changed

- `sleeve tag` no longer writes another song's lyrics from NetEase when LRCLIB or Musixmatch shows they are: about 2% of NetEase's
  are filed under the wrong song. It writes the other source's instead, or calls the file doubtful, for `sleeve review`, when
  those have no times. NetEase's are still written when no other source has the song.

## [0.119.3] - 2027-01-01

### Fixed

- A test of filling the cache without a network no longer fails for time on a slow machine.

## [0.119.2] - 2027-01-01

### Fixed

- A test of `sleeve tag` without a network no longer fails for time on a slow machine.

## [0.119.1] - 2027-01-01

### Fixed

- `sleeve check` checks the lyrics a display shows: for a file with synced lyrics of its own, those. It took the best of all
  sources instead, so its answer, and the offset it gave, could be about other lyrics than the ones shown.
- `sleeve check` no longer proposes other lyrics that are the same words with their lines split another way.

## [0.119.0] - 2027-01-01

### Added

- `sleeve check FILE` listens to a song and says whether the lyrics shown for it are what is sung, and in time. When they are
  more than a second off it gives the offset that puts them right, and when other lyrics found for the song are the ones sung it
  names those, with the command to run; it changes nothing itself, and says it cannot tell unless it is sure. It needs
  ffmpeg and an install of its own, `just listen-install` (1.5 GB); the rest of sleeve stays as light as it was.

## [0.118.1] - 2027-01-01

### Fixed

- Lyrics no longer show the question mark in a diamond where NetEase lost a character (O.P.P. by Naughty By Nature). The
  apostrophe of a contraction is put back ("DJ's"), other marks are left out, and a line of nothing else is a pause.

## [0.118.0] - 2027-01-01

### Added

- Styles of your own: on the preset page, `Save as a colors style` (or of any other kind) keeps what the look has of that kind
  under a name, in `~/.config/sleeve/styles/KIND/NAME.json`. Any preset takes it from then on: on the page, in the gallery, with
  `sleeve presets apply karaoke --colors NAME`, and in the completions. The names of sleeve's styles stay sleeve's.
- Each preset on the page has its picture in the list, once `just preset-pictures` has taken them (a minute or so; yours too).
  A preset whose look has changed has none until the next time.
- Colors that are hard to read on a background, or a background under them, are marked on the page and in the gallery: dark
  ink on anything but paper, and light colors on paper. Every color style was measured on every background.
- `sleeve presets properties`: every setting a look can have, with what it takes; with `--json` also its default and the version
  it came in. `sleeve presets styles --json` says which styles are yours and which are hard to read together. backdrop
  will offer sleeve's styles from these.

## [0.117.0] - 2027-01-01

### Added

- `sleeve presets web` (`--open` for your browser): the presets on a web page. The chosen one is drawn by sleeve itself over the demo's
  song, at the size of a monitor of your choice or as the overlay, with a picker for each kind of style and a control for every
  setting a look has, each with a line of help: 172 of them, as sliders, colors, gradients and choices. Undo and redo; filter
  by word, style (`background=flow`) and rating; rate, hide, save as a preset of your own, delete, put it on the pages open now, or copy
  it as `sleeve shell` options.
- `Alt-e` in the gallery (`sleeve presets`) opens the preset there, with the styles chosen; what you save on the page shows in the
  gallery.

### Changed

- A preset file of yours with a setting sleeve does not have is named and left out; the setting was passed over without a word
  before.

## [0.116.0] - 2027-01-01

### Added

- Soft focus for the cover drawn by a shader (`sleeve-art-flow` and `sleeve-art-swirl`): `--art-soft` blurs it as it is
  drawn, `--art-soft-second` gives the swirl's second copy a blur of its own (a sharp one over a soft one), and with
  `--art-soft-to` and `--art-soft-period` the picture comes into focus and melts again, once a song with
  `--art-soft-repeat: once`, or the two copies in turn with `--art-soft-phase: 0.5`. `--art-soft-shape` keeps the middle
  sharp (`lens`) or soft under the lyrics (`rim`), or sends a band of focus across (`sweep`).
- `--swirl-blend`: how the shader swirl's two copies mix: `exclusion` as before, `screen`, `lighten`, `multiply`, `average` or
  `overlay`.
- Six presets of them (`focus-pull`, `focus-trade`, `sharp-over-soft`, `focus-rim`, `focus-sweep` and `develop`), and ten backgrounds
  (`sleeve presets styles`), which also hold `sharp-in-haze`, `sharp-in-shadow`, `bokeh` and `focus-lens`.
- The soft layer behind the lyrics (`--lyrics-scrim: auto`) follows a soft focus: no dark box over a picture that is soft
  there, and it comes as the picture sharpens.

## [0.115.3] - 2027-01-01

### Changed

- `docs/harmonic.md` is now an agreed contract: which fields of `sleeve lyrics --json` and `--words --json` another program can
  rely on, what they mean, and the exit codes.

### Fixed

- The glow on words sung (`--lyrics-sung-glow`) ended at each word's box, which drew a faint box around every word in one color
  (`neon`) and dark seams between words in a gradient with `spotlight`. It now fades out freely.

## [0.115.2] - 2026-12-31

### Added

- `docs/harmonic.md`: what `sleeve lyrics --json` and `--words --json` give another program, and what real word times are like.

### Fixed

- A line whose words repeat could take word times from a later line when they came from another source (the last word of "call
  it what you want" 26 s late), so it never finished filling. Times more than a second into the next line are left out.

## [0.115.1] - 2026-12-31

### Changed

- Lyrics in a gradient take about half the CPU they did (`blue-show` from 117% to 68% of a core, every line in the sky
  gradient from 102% to 46%): a line's shadow and the glow of the words sung are drawn once, not at every frame. Looks
  whose words are outlined, dim or come in as they are sung are drawn as before.

## [0.115.0] - 2026-12-31

### Added

- A gallery of presets: `sleeve presets` in a terminal. Show any of them in a window over the demo's song, step through the
  styles of each kind, rate and hide them, save your own, put one on the overlay, or tour them. The preview says what makes
  each look and what it costs in GPU and CPU. Needs fzf 0.77 and curl; without a terminal the command still prints the list.
- `sleeve presets save` and `delete`: presets of your own, as files in `~/.config/sleeve/presets`. `sleeve demo`, the other
  presets commands, completion and `sleeve help NAME` know them too.

## [0.114.0] - 2026-12-31

### Added

- Eleven presets for what none showed: `artist-wall`, `artist-card`, `blue-show`, `mint-strip`, `framed-cover`, `slow-ink`,
  `busy-ink`, `duet`, `paper`, `tall` (a monitor on its side) and `subtitles`, and the styles they are made of.
- 19 styles: six backgrounds (the artist's picture, slow and busy flow, a framed cover, paper), four layouts, five colors
  and more (`sleeve presets styles`).
- `sleeve demo`'s band has pictures of its own, so the looks that show the artist can be seen without one.

### Changed

- The artist's picture as a background is shown as wide as it is, not cropped to a square first.

### Fixed

- Letters in a gradient stay readable with `--lyrics-outline`: the outline covered them.
- `--lyrics-halo` behind a gradient stays dark: the line's glow was cast from its box and turned it gray.
- Stored lyrics that a new version's matching refuses are never deleted any more: they are passed over, asked for again, and
  used again when a later version accepts them. `sleeve cache clear --expired` removes only answers that hold no lyrics.

## [0.113.0] - 2026-12-31

### Added

- `sleeve presets`: the looks the page can take, without the demo. `list` names them, `show` says what makes one, and `apply`
  gives the overlay or window you have open that look, until `sleeve ctl display --reset`.
- Presets are made of styles of five kinds: layout, background, colors, lettering and words. Any of them can be swapped,
  as in `sleeve presets apply sharp-turning --layout strip --colors blue`; `sleeve presets styles` lists all 84.

### Changed

- The presets that differed from another only in a style are variants of it now: `sleeve presets` lists 47, and `--all`
  the 20 variants too. Every name still gives the look it did, and `sleeve demo` still shows all 67.
- `sleeve help demo-preset` is `sleeve help look`.

## [0.112.1] - 2026-12-31

### Changed

- Offsets go to 10 minutes either way at most, and an LRC `[offset:]` tag beyond that is ignored.
- Names with a comma are looked up whole for the artist's pictures before the first of them is, so Earth, Wind & Fire no
  longer get Earth's.

### Fixed

- `sleeve tag --recheck-fallbacks` writes lyrics with the offset you set for them, finds its files through a symlinked
  folder, and forgets files that are gone.
- Word times no longer run backwards when words start before their line, and a repeated line has its own at each place.
- Enhanced LRC in a FLAC, APE or MP4 file's lyrics comment shows as words, not with its tags in the text.
- A command whose reader has gone (`sleeve lyrics ... | head`) ends quietly.
- `sleeve review` no longer crashes on two digits at once, nor takes an arrow key for a letter.
- `just install-service` writes the directory of node (and of musicman and notifyd) into sleeved's unit, so it starts the
  first time at boot. Run it once to get this.
- `just install-shell-service` takes areas in percent and arguments with spaces.
- sleeved lets go of refused and closed WebSockets whose client keeps its side open, no longer removes the socket of
  one started while it stops, and looks again for musicman's pictures when they were missing at first.

### Security

- mocha's glob updated past two advisories (tests only).

## [0.112.0] - 2026-12-31

### Added

- `--motion` (a style setting): `auto` keeps the page still when the system asks for less motion
  (`prefers-reduced-motion`): no cover animations or spinning cover, no word effects that move, and the lyrics cut from
  line to line. `full` moves whatever the system says, `reduced` never does.

### Changed

- Skipping through tracks no longer starts musicman for each one: what plays next is asked for once a track has played a
  second, and artists are looked up one at a time, leaving out those skipped past.

### Fixed

- Spotify's next track is asked for again when the first answer had nothing, and once more near the end of the track, so
  its lyrics are more often ready when it starts.
- A player that gives a track's length after its title gets lyrics matched by that length.
- With `background: artist`, a new artist whose picture is slow to come shows the cover after a second, not the last
  artist's picture for six.
- A word filling as it is sung no longer blinks empty near its end after a small correction of the position.
- A new line no longer restyles every word of the song.
- Unsynced lyrics over a cover, a color or the desktop show in full, not half faded.
- Backing vocals after an emoji are marked from the right letter.
- Ctrl+wheel and pinching over the lyrics zoom the page again, and a sideways swipe moves the horizontal row.

## [0.111.3] - 2026-12-31

### Fixed

- Lyrics in a file whose words were run together ("Sailingonmyeverystep") give way to an online answer with spaces; they
  are still shown when there is none.
- Titles, artists and lines with an okina, a modifier apostrophe or a micro sign ("Hawaiʻi", "Donʼt Stop", "µ-Ziq") are no
  longer refused as another alphabet.
- `.lrc` files in UTF-16 or Windows-1252 are read as they were written.
- A pick made before a file had its ISRC is found again once it has one, along with an offset stored under the ISRC.
- Many small `sleeve cache fill` runs no longer push the library's own run out of the history `--missing` goes by.
- LRCLIB's search for word times no longer times out while it waits its turn behind other files.
- After the clock is set back, Musixmatch is asked again at once; a lookup that ends while it waits its turn counts no call.

## [0.111.2] - 2026-12-31

### Changed

- Every command starts faster: `sleeve ctl`, as a key binding runs it, in about 0.17 s instead of 0.45 s. A command
  loads only the code it needs, and Node keeps the compiled code in `~/.cache/sleeve/compile/`.

## [0.111.1] - 2026-12-31

### Fixed

- Edits to your `style.css` show on an open page whole: the halo, the lyrics background's shape, blur, gradient and opacity,
  `--background-opacity` and `--now-art` waited for a reload.
- A current line in a bolder weight that wraps onto another row stays where the line sung belongs.
- "No lyrics found" and the other messages can be read on a light background or cover.
- The text's colors follow a live change of `--art-dim`, `--art-opacity` or `--bg`, as they do on a fresh page.
- `sleeve shell --window` remembers where it was on Linux, and opens where it can be seen when that monitor is gone.
- The overlay moves when a monitor is added, removed or changes its resolution, and when backdrop's visualizer does, unless
  `--geometry` places it.

## [0.111.0] - 2026-12-31

### Added

- LRCLIB is searched once more without "- 2024 Remaster", "(feat. X)" and the like when it has nothing under the title as it
  is.

### Fixed

- A song played by MPD no longer runs late from start to end when sleeved was busy as it began, or MPD's answer was slow:
  the position is taken from the middle of the exchange with MPD, and asked for again when that took over 50 ms.
- sleeved stays responsive while it reads the stored answers again after an update: it works about 15 ms at a
  time, where it held everything up for as long as 700 ms.
- With a latency set for a player (`sleeve ctl latency`), the page, `sleeve now` and `sleeve line` no longer run ahead by it
  from a song's start. On the wire `positionMs` can be below 0 there (docs/protocol.md).
- Stopping sleeved no longer hangs, until systemd kills it, on a connection that never sent a request.

## [0.110.5] - 2026-12-31

### Fixed

- An offset on a file's own lyrics no longer moves the lyrics that replace them (an `.lrc` timed anew, `sleeve tag --force
  --write`): it applies only while their line times are those it was set against, and `sleeve offset` says when they are not.
  Offsets set before this version apply as they did until set again. A pick still follows the file's lyrics as they change.
- Offsets (set from now on) and picks on a file's own lyrics survive the file being moved. `sleeve.db` moves to schema 21,
  which older sleeves refuse.

## [0.110.4] - 2026-12-31

### Fixed

- LRCLIB's synced lyrics are found when its first answer is plain text or marked instrumental: a synced record of the same
  song beside it was ignored, by `sleeve tag` too. Stored LRCLIB answers without synced lyrics are asked for again as
  their songs come up. `sleeve.db` moves to schema 20, which older sleeves refuse.
- Lyrics a service found before are shown when it fails now (a plan that ended with the key still there, no network, a
  server error, a failed `--refresh`), however old; before, only when it could not be asked at all.
- NetEase's lyrics are kept when its request for another version of the song fails.

## [0.110.3] - 2026-12-31

### Fixed

- Bands written with "&" in one place and "and" in another ("Simon & Garfunkel", "Echo & the Bunnymen") get their lyrics:
  the two were taken for different artists, and the right lyrics refused.
- Looking up stored answers by ISRC or Spotify id no longer reads all of a provider's answers: on a cache of 23,000 it
  took up to 180 ms for each provider, and sleeved stood still meanwhile.
- A new artist's portrait and background both show when a page wants the two: one was lost for the whole track. The now
  panel asks for a portrait once more after 10 s, as the background did, and shows the cover until it is there.

## [0.110.2] - 2026-12-30

### Fixed

- sleeved listens at once on a large cache: it took 35 s on a 275 MB `sleeve.db`, reading every stored answer again
  before listening. It now prunes expired answers after it listens, and reads the stored answers again only once
  per sleeve version, a few hundred at a time. `sleeve.db` moves to schema 19, which older sleeves refuse.

## [0.110.1] - 2026-12-30

### Fixed

- An artist musicman had never looked up got no pictures: the first lookup takes about 7 s, and sleeved ended it at
  6 s, before musicman saved anything, and did not ask again for an hour. The lookup now runs to its end while the
  request answers 404 after 6 s, and the page asks once more 10 s later.

## [0.110.0] - 2026-12-30

### Added

- sleeved serves pictures of the playing track's artist at `/art/artist?key=&kind=portrait|background`, from
  musicman's artist pictures (read-only), asking `musicman artists pictures` once for an artist it never looked up.
  One picture of each kind is picked at random and kept for the whole track.
- `background: artist` and `artist@0.6` (and the same for the lyrics background) show the artist's wide picture in the
  cover's place, with the cover's looks; `--now-art: artist` puts the artist's portrait in the now panel's cover place.
  Both show the cover when there is no picture of the artist.

## [0.109.0] - 2026-12-29

### Changed

- Lyrics a service gave are kept after it can no longer be asked. Without a Musixmatch key, or at its daily limit,
  Musixmatch is not asked, but its stored answers still count, those with lyrics at any age, so its word times stay
  when the plan ends (before, it was left out of the lookup, stored answers and all). The same holds for word times it
  lays over a file's own lines.
- sleeved's start and `sleeve cache clear --expired` prune only answers without lyrics past their week; answers with
  lyrics past their 180 days stay until their service answers again.
- `sleeve lyrics` says a service at its daily limit is "not asked until ..., stored answers only".

## [0.108.2] - 2026-12-29

### Fixed

- `npm audit` is clean again: the test runner's glob and minimatch are held at their fixed versions (dev-only;
  nothing sleeve ships used them).

## [0.108.1] - 2026-12-28

### Fixed

- The browser test of the word effects no longer fails now and then on a busy machine (it read the animations at an
  arbitrary moment, and its song could run out).

## [0.108.0] - 2026-12-28

### Changed

- sleeved's cover and its colors (`/art/current`, `/art/colors`) want the token its WebSocket wants, as `&token=`, and
  answer 401 without it, since they tell what is playing; the page adds it, and backdrop 3.116.0 sends the one
  sleeved's hello says. `sleeved --no-token` lets anyone have them, as before.

### Fixed

- A MusicBrainz id that is not a UUID is no longer read from a file's tags: some files hold a Spotify track id in
  the UFID frame for musicbrainz.org.

## [0.107.1] - 2026-12-28

### Changed

- Dependencies: music-metadata 13.10.0 (it reads every file of the library exactly as 13.2.2 did), TypeScript 7.1.2,
  playwright-core 1.66.1, and Electron 45.8.2 and x11 4.4.1 for the shell.

## [0.107.0] - 2026-12-28

### Changed

- `sleeve cache history` sets a run that left files out (`--missing`, `--limit`) against the run before over its own
  files only, so a `--missing` run's counts say what it gained instead of dropping by the files it skipped. A `now`
  column follows such a run: each file's newest result since the last run through them all, against that run
  (`now` in `--json`).

## [0.106.0] - 2026-12-19

### Added

- `sleeve cache fill --missing` (`-m`) looks up only the songs the newest fill runs found without word times (an
  instrumental needs none) and songs no run has looked up yet, so a follow-up run, one a day while Musixmatch's daily
  limit lasts, skips the rest of the library.

## [0.105.0] - 2026-12-12

### Added

- `sleeve ctl page` prints the lyrics page's address with the token sleeved's WebSocket now wants, to open in a browser
  (`--json` gives the token too).
- `sleeve shell --socket PATH`: the socket of the sleeved serving the page, which gives the shell the token (backdrop
  passes its forwarded one when the lyrics come from another machine).

### Changed

- sleeved's WebSocket wants a token: before, any user of the machine could seek, change the display, pick and set
  offsets through its port on 127.0.0.1, and so could any user of a machine forwarding it. The token is kept in
  `$XDG_RUNTIME_DIR/sleeve/token` (0600) and said in `hello` over the Unix socket only; the shell and `sleeve demo` pass
  it to their pages, and a page opened from `sleeve ctl page` keeps it for later visits. A page opened at the bare
  address is refused until given it once. `sleeved --no-token` lets any client in, as before. A shell older than
  0.105.0 cannot load from a sleeved this new: update both together.

## [0.104.0] - 2026-12-12

### Added

- `sleeve help TOPIC` explains the values switches and arguments take: `sleeve help preset` (or `provider`,
  `word-effect`, `place`, `demo-preset`... `sleeve help` lists them) gives a kind's values, each with a line on what it
  does, and the switches that take them; `sleeve help card` gives one value's page: what it is, the switches that take it
  and examples. A value named like a command has its page as `sleeve help KIND VALUE` (`sleeve help preset lyrics`).
- Each `sleeve ctl` action and `sleeve musixmatch` method has a help page of its own: `sleeve ctl nudge --help`,
  `sleeve help ctl nudge`, `sleeve musixmatch artist.get --help`, with its arguments, the switches it takes and examples.
- The manpage lists every value, by kind (VALUES).

### Changed

- The zsh completion describes every value it offers (presets, places, word styles and effects, providers, demo
  presets, the shell's modes...), every `sleeve ctl` action and `sleeve musixmatch` method, in the code's order, each kind
  under a tag of its own; `sleeve help <Tab>` completes the kinds of value too, and then their values, actions or
  subcommands (bash as well).
- `sleeve ctl ACTION --help` prints the action's page rather than `sleeve ctl`'s.

### Fixed

- `sleeve help lyrics nope` no longer prints `sleeve lyrics`'s help from the help cache after `sleeve lyrics nope --help`
  put it there: `sleeve help WORDS` is kept apart from `WORDS --help`.

## [0.103.0] - 2026-12-12

### Changed

- `sleeve --help`, `sleeve COMMAND --help`, `-h` and `sleeve help COMMAND` print help in one layout (help-format v1): a
  one-line summary, then Usage, Description, Commands, Arguments, Switches, Environment, Files, Examples and See also.
  Switches read `-f, --format=FORMAT`, with the values each takes and its default last; every command has examples;
  `sleeve ctl --help` lists each action with its arguments, and `sleeve musixmatch --help` each method. The help wraps
  to `FZF_PREVIEW_COLUMNS`, `COLUMNS` or the terminal (at most 100), is colored on a terminal or with
  `CLICOLOR_FORCE=1`, never with `NO_COLOR`, and an unknown command exits 2 with the error on stderr.
- Help is kept in `~/.cache/sleeve/help/` once printed, so asking again (as fzf-tab's previews do on every move) takes a
  fraction of the time.
- `sleeve manpage` is listed with the other commands; the manpage shows every command's usage and examples.
- The zsh completion describes commands by their summaries under the `command` tag and names the command in its
  context (`sleeve-lyrics`), for fzf-tab's help previews; `sleeve help <Tab>` completes commands.
- The README's usage is every command's examples, made from the program (`just readme`).

### Fixed

- The zsh completion's descriptions of switches without a short form no longer end in a stray quote when the shell sets
  `rc_quotes`.

## [0.102.0] - 2026-12-11

### Added

- `sleeve styles` prints every stylesheet variable a page takes with its default (`--json` for programs such as
  backdrop), so a client need not copy the defaults from the stylesheet.

### Changed

- `--lyrics-mask-edge` defaults to `auto` (25%, or the background's edge when more), a keyword to send back rather
  than a CSS expression.
- `--lyrics-background-gradient` shows with no `--lyrics-background`, as the panel's does.

## [0.101.0] - 2026-12-11

### Added

- Word effects: `flicker` (a neon tube catching), `jitter` (a shake), `type` (words come in as they are sung) and
  `focus` (lines blur the further they are from the one sung).
- `--lyrics-background-blend` mixes the lyrics background with the window behind it: `multiply`, `screen`, `soft-light`
  and the like.
- `sleeve demo` presets for them: `neon`, `jitter`, `typed`, `focus` and `blend-screen`.

## [0.100.0] - 2026-12-11

### Added

- The lyrics fade out with the background behind them, gone by its edge: `--lyrics-mask` (`auto`, `on`, `off`) and
  `--lyrics-mask-edge`, with `--lyrics-margin` and `--lyrics-anchor` to place the lines inside it.
- Containers that blend in: the lyrics background and the now panel's backing take a gradient, a mask of your own, a
  smooth falloff, a drop shadow, an inner shadow, a border and frosted glass (`--lyrics-background-*`,
  `--now-background-*`).
- An opacity for every part that had none: the panel's title, artist, album, source, seek bar, times, badge, shadow
  and backing, the words sung, being sung and to come, the word effects, translations, the count-in, messages, the
  text's shadow and the whole cover.
- The lettering: fonts, italics, case, spacing, an outline, the size and blur of the lines not being sung, a plate
  behind the one that is, and a tilt into the distance (`--lyrics-tilt`).
- `--art-vignette` darkens the cover toward its corners; the panel's cover can be round and turn like a record
  (`--now-cover-radius`, `--now-cover-spin`).
- `sleeve demo` shows the looks backdrop has (the cover sharp, Sunamu's turning copies sharp, soft, tinted and vivid, the
  veil, the blend, the cover alone) and the new settings: 30 more presets.

### Changed

- Lyrics over an ellipse (`--lyrics-background-shape: ellipse`) no longer show outside it; `--lyrics-mask: off` is as before.
- The `card` panel's cover has the corners and shadow of the `full` one.

## [0.99.2] - 2026-12-10

### Fixed

- `sleeve line` with options that do not go together no longer leaves signal handlers behind.
- Tests: a run whose test blocks is killed after 60 seconds, naming the test, rather than taking a CPU core until
  someone notices.

## [0.99.1] - 2026-12-10

### Fixed

- Lyrics show for what Spotify's Soloist plays: sleeve follows the MPRIS player `soloist` as well as `spotify`, and
  takes it first when both say they play (the app mirrors it). `--mpris` still names the players to follow.

## [0.99.0] - 2026-12-10

### Added

- Spotify tracks are looked up by the ISRC musicman's queue gives for them (from when they are queued next): an exact
  Musixmatch match rather than one by name, and stored answers, picks and offsets shared with the library file of the
  same recording. The playback's `track` carries `isrc` (protocol).

### Changed

- Dependencies: music-metadata 13.2.2, playwright-core 1.66.0, and Electron 45.7.0 for the shell.
- Musixmatch's lyrics-call limit blocks only its lyrics calls (and so its lookups), not its catalogue calls; the limit
  of all calls, and its 402, still leave it out for the day. `sleeve musixmatch` stops at three quarters of each limit,
  leaving the rest to lyrics lookups.
- A 429 from Musixmatch is asked again once after a pause, and a second leaves it out for 15 minutes rather than the
  day. Its calls keep one pace across processes (sleeved, `sleeve tag`, `sleeve musixmatch`), through sleeve.db.

### Fixed

- Lyrics in a USLT frame that hold LRC are read as written again, with music-metadata 13.2 (which parses them into
  timed lines in its common lyrics): ID3 lyrics come from the frames themselves.
- A cover the player names after the title (MPRIS `mpris:artUrl` arriving late) is shown, and a changed one replaces
  the old: sleeved keeps covers by key, cover URL and file, and the page asks again when the cover URL changes.
- Internet radio and one-page web players: an MPRIS player that keeps one track id and one url for every song is
  followed by url, artist and title, so each song is looked up; metadata that comes in pieces (the title, then the
  artist) waits for the player's settle time, so it is one track. An MPD stream's songs are told apart by their title,
  split into artist and title at " - " when the station sends them as one, each timed from where it started.
- `sleeve musixmatch --for` no longer uses the Musixmatch id of a song sleeve rejected: a stored id counts only when
  its candidate scores as a match for the track and was not reported wrong or mistimed, and the matcher's answer by
  names only when it scores as a match. Metadata or analysis fetched by `--for spotify:` with 0.98.0 is worth checking.
- `sleeve musixmatch --for isrc:` takes an ISRC the matcher refuses (400) as no match (`null`, exit 0), and
  `--artist` and `--title` can now come with `--for`, as the names to match by when the ISRC finds nothing.
- Stored answers whose every candidate is the wrong song, length or script are kept 7 days, as answers with nothing,
  not 180; those stored before are counted again when sleeved starts and by `sleeve cache`.

## [0.98.0] - 2026-12-10

### Added

- `sleeve musixmatch METHOD name=value...`: Musixmatch's catalogue methods (tracks, artists, albums, charts, genres)
  and `track.lyrics.analysis.get` with your key, the body printed as JSON (`null` for nothing), for musicman. Calls are
  paced and counted against the plan's daily limits with the lookups'. `--for spotify:ID`, `--for isrc:CODE` or
  `--artist` and `--title` name the track, its Musixmatch id taken from what sleeve stored when it can be. It exits 4
  without a key, 5 for a method the plan does not include and 6 at a daily limit, and puts a failure on stderr as JSON.

### Changed

- Musixmatch calls are counted in three kinds in `sleeve cache`: `lyrics`, `matcher` and `catalogue` (track, artist,
  album and chart calls, which count only against the calls in all).

## [0.97.0] - 2026-12-10

### Added

- A horizontal mode, `--lyrics-direction horizontal` (`sleeve shell --lyrics-direction`, `sleeve ctl display
  --direction`, `direction` in a display change, `?lyrics-direction=`): the whole song in one row moving right to left,
  the word being sung held a third in, in the middle or two thirds in by `--lyrics-align`. Lines without word times pass
  at an even rate, the row glides across the gaps between lines, and every word style and effect works on it.
  `--lyrics-row-gap` sets the space between lines and `--lyrics-fade-side` the fade at either side.
- `sleeve demo` presets for it (`ticker`, `ticker-bounce`, `ticker-band`) and more combinations of the settings:
  `karaoke`, `word-look`, `minimal-right`, `panel-backed`, `cover-ellipse` and `breathe-strip-top`.

### Fixed

- `sleeve demo`'s card lists `s` and `q` among its keys.

## [0.96.0] - 2026-12-10

### Added

- `sleeve demo`: `s` (in the window or the terminal) shows the presets over what your players play instead of the
  demo's song, and back. It follows the players as sleeved does, with the same stored lyrics, picks and offsets.
- `sleeve demo`: `q` in the window quits too, not only in the terminal.

### Changed

- `sleeve demo` shows each preset for 20 seconds by default (was 8).

### Fixed

- The bounce ball hopped from where the words stood before a change of alignment: turning on bounce and centered (or
  right-aligned) lyrics together, as `sleeve demo`'s bounce preset and backdrop's looks do, left it off its words. The
  words are measured again after every change of look and when a font finishes loading, which also keeps gradient
  sweeps in place.

## [0.95.0] - 2026-12-09

### Changed

- Lyrics with swear words masked by asterisks ("f**k", "b***h", as NetEase gives some songs) rank below synced lyrics
  without them, even when the masked ones have word times; their word times can still be laid over the lyrics shown.

## [0.94.0] - 2026-12-09

### Added

- `sleeve demo`: a tour of the looks the page can take, over a song of its own with a time for every word and a cover
  it draws, in a window of its own, never touching sleeved. A card names each preset and gives the settings that make
  it as `sleeve shell` options; Left and Right (in the window or the terminal) step through them, Space pauses, `i`
  hides the card. `--interval` sets how long each shows, `--start` where to begin, `--list` prints them, `--browser`
  serves the page without opening the window and `--user-css` loads your own stylesheet too.
- `sleeve ctl display --replace` (`replace: true` on the `display` command): the change stands instead of the page's
  start options rather than over them, so what it leaves out goes back to the defaults; `--reset` brings the start
  options back. For backdrop, which can now switch between looks without restarting the page.
- The `demo` message and command in the protocol, sent and answered only by `sleeve demo`'s server.

## [0.93.0] - 2026-12-08

### Added

- Completions for `sleeve ctl mark` (none, instrumental) and `sleeve ctl offset` (reset); `sleeve cache clear -p`
  offers only the providers with stored answers.

### Changed

- The fill history keeps the last 20 runs, the oldest going with their files as a new one starts, and counts each
  run in the database rather than reading it file by file.
- `sleeve cache history --changes` sets a run against the last one before it over the same paths, so a run over one
  album in between no longer narrows the next library run's changes to that album.
- What `sleeve cache history` counts each provider as having follows the ranking: lyrics you reported as wrong count
  as rejected, and a file without a length is scored against the typical one.
- `sleeve cache clear` and `sleeve cache fill` refuse `--json` (exit 2) rather than taking it silently and printing
  text.
- The overlay no longer runs `backdrop restack` when backdrop 3.33.0 or later runs, since that backdrop finds the
  marked window itself: one Node process less each time the overlay maps or backdrop restarts. An older backdrop is
  still asked.

### Fixed

- sleeved's start notification goes through notify-send when notifyd is installed but fails (its server not
  running), not only when notifyd is missing.
- LRCLIB's lyrics are kept when its follow-up search for word-timed copies is slow (LRCLIB overloaded during a
  fill): the search gets only the lookup's time left less a second, and past it LRCLIB's first answer is used and
  asked about again next time. It was lost with the timeout, leaving the song with nothing or a weaker source's
  lines.
- NetEase word-timed lines keep words sung before the first timed one ("Oh" in "Oh yeah"), timed from the line's
  start: they were dropped from the line.
- A wildcard player name (`firefox*`) whose newest match never answers is followed through an older match that does,
  rather than retrying the broken one.
- sleeved's start notification says "restarted after a crash" when the last one never stopped, and a second sleeved
  (a dev one on another port) no longer makes the main one's next start a restart.
- `sleeve ctl` gives up after 30 s without a reply (exit 1) rather than waiting for ever on a sleeved that greeted
  and then stalled, which also held backdrop's display changes.

## [0.92.1] - 2026-12-08

### Fixed

- `sleeve shell` no longer closes its own window within two seconds of starting (0.91.0): Electron's launcher stands
  between them, so the window now checks that `sleeve shell` still exists rather than that it is its parent. A
  `sleeve shell` killed outright still takes its window with it.
- `sleeve cache history --json` and `--changes --json` print JSON (the table and the text came out), and a run asked
  for that is not kept exits 1, not 2.
- `sleeve cache fill` and `sleeve tag` stop when the network is down even with a provider left out (Musixmatch without
  an API key or past its daily limit): they went through the whole library counting every file short.
- The fill history keeps each file by its whole path, so a run over `.` and one over the same folder by name compare
  file by file rather than listing every file as gone and new.
- A Spotify (MPRIS) player that never answers is tried five times, waiting longer each time, rather than every two
  seconds for as long as it runs; one gone meanwhile keeps saying it is not running.
- `sleeve line` asks sleeved for the lyrics shown only, not every other candidate with them.
- A value that looks like a negative offset (`-1s`) is read as an offset only by `sleeve offset` and `sleeve ctl nudge`
  and `offset`: `sleeve lyrics -t -1s` looked for the title "-1000".
- `sleeve tag`'s Ctrl-C message says what happens: the lookups under way are cut short and asked about again next run.
- Help, manpage and completions: `--changes [run]` shown with its value optional, `cache fill` completes file paths,
  and defaults read alike in `--help` (`(default: 10)`, no quotes). Docs brought up to date: the README's status, the
  page's ping liveness and `subscribe` against older sleeved in docs/protocol.md, `ctl`'s exit 1 for a sleeved that
  does not answer, AGENTS.md's layout.

## [0.92.0] - 2026-12-08

### Added

- `sleeve cache fill` keeps each run in sleeve.db, with what it found for every file: the status, the source shown, the
  provider whose word times were laid over it, and what each provider asked had. `sleeve cache history` shows the last
  runs side by side with each count's change, to follow the sources over time, and `--changes` lists the files whose
  result changed from the run before (`lines from lrclib -> words from lrclib + netease`); both take `--json`.

## [0.91.0] - 2026-12-08

### Added

- sleeved shows a desktop notification as it starts, with its version: "sleeved 0.91.0 started", or "restarted" when
  one stopped within the minute before, saying the version it came from (an upgrade) or how long it was down.
  notifyd sends it when installed, else notify-send; `sleeve daemon --no-notify` leaves it out.
- `sleeve ctl version` prints the running sleeved's version (`--json`: it and this sleeve's), to tell one not
  restarted after an upgrade; it exits 3 when none runs.
- `subscribe` takes `lyrics: "best"`: that client's `lyrics` messages come without the other candidates and the
  rejected ones, for followers that need only what shows (backdrop's pages, over a relay). `lyrics: "all"` sends
  them whole again; `lines` is now optional when `lyrics` is given.

### Changed

- Lyrics count as word-timed (ranked over a better match without word times, and counted `words` by `sleeve cache
  fill`) only when at least half their sung lines have word times; with fewer they rank as line-timed, and words
  from another source are laid over the rest.

### Fixed

- A TSRC tag with no well-formed ISRC in it ("N/A", "0") no longer hides musicman's `TXXX:sp_isrc`: the ISRC is read
  from there instead, rather than sent as it is (a refused Musixmatch call on every lookup).
- When Musixmatch's track found by ISRC has no lyrics to give and the name finds the same track, its lyrics are not
  asked for a second time against the daily limit.
- A file is counted `offline` by `sleeve cache fill` and `sleeve tag` only when every online provider asked failed
  for want of a network. One host out of reach (blocked by DNS, say) while the others answer is that provider
  failing: the run no longer stops after three files for it, and `sleeve tag` waits it out and falls back as for any
  failure.
- `sleeve cache fill`'s Ctrl-C message says what happens: the lookups under way are cut short and asked again on the
  next run (it said they would finish).
- A style sent to sleeved over the socket (`display`) is kept as checked: a value of only spaces drops its name, as
  an empty one does, and padding no longer carries a value past the length limit to every page.
- zsh completion shows options' descriptions whole (`--mpd`'s "host:port", `--no-mpris`'s "(Spotify)"), not stripped
  of colons and cut at the first parenthesis; run `just install-docs` again to get them.
- Spotify (or another MPRIS player named plainly) is followed again when its bus name went and came back while
  sleeve was reading it, or when that read failed as it started: sleeve said it was not running until its next
  restart.
- A lyrics page in a background browser tab no longer reconnects to sleeved every minute while nothing changes: the
  page gives a connection up only when a ping it sent goes unanswered, not after a quiet spell, which a throttled
  tab's once-a-minute timers always saw.
- The now panel's cover no longer blinks and loads again on every look change (a `--style` change, backdrop
  switching presets): it is asked for again only when it comes back into the panel.
- An overlay started by `sleeve shell` goes away when that command is killed outright (SIGKILL) or crashes: Electron
  watches for its wrapper and quits within two seconds. It stayed on screen, and a new start put a second one beside
  it.

## [0.90.0] - 2026-12-08

### Added

- `sleeve cache fill` names each file a provider failed for (a timeout, a server error), counts them as `short` on
  its progress line, and ends saying how many there were and which providers failed: running it again asks only those.

### Changed

- Only usage errors exit 2 now: a failure that is not one (a data directory that cannot be made, sleeved already
  running, a port in use) exits 1, as the manpage's EXIT STATUS always meant. sleeved not running is still 3.
- A sleeved that takes the connection but is slow to greet (busy with the database during a fill, or reached through
  a slow tunnel) gets 10 seconds, not 1, and then `sleeve ctl` says it does not answer and exits 1; it said sleeved was
  not running (3).

### Fixed

- A Musixmatch match by ISRC no longer scores 1 whatever its length: an ISRC can name another edition, so a length
  10 or more seconds off rules it out as for any other match, and a smaller difference ranks it lower. Only the file's
  own lyrics (sidecar, embedded) score 1 regardless.
- NetEase's word-timed lyrics mark their breaks with a blank line, as Musixmatch's do, so the last line before an
  instrumental break no longer stays lit through it. The NetEase lyrics stored since 0.88.0 lack them and are dropped
  from sleeve.db (schema 16), to be asked for again; run `sleeve cache fill` again to have them all at once. A yrc line
  without word times keeps its text.
- `sleeve cache fill` and `sleeve tag` no longer time out a lookup while its Musixmatch or LRCLIB calls wait behind
  another file's (those services are asked one call at a time): a provider's timeout runs only while its own calls are
  out, which should end most of the Musixmatch timeouts of a fill with `--jobs 2`.
- When LRCLIB's search for word-timed records fails after its first answer, that answer is shown but no longer
  stored for half a year as LRCLIB's whole answer: the next lookup asks again, and the failure is reported with the
  lookup's errors.
- Negative offsets with a unit (`sleeve ctl nudge -1.5s`, `sleeve offset ... -250ms`) are taken as offsets; they were
  refused as unknown options, so only `-1500` or `-- -1.5s` worked.

## [0.89.2] - 2026-12-08

### Fixed

- A track whose ISRC Musixmatch's matcher refuses (a 400 with no reason, for some well-formed codes) is looked for
  there by artist and title, as one it does not know is. Musixmatch failed for those tracks and had no lyrics stored.

## [0.89.1] - 2026-12-08

### Fixed

- A file whose ISRC tag holds several codes (a remaster's and the original's, `GBBKS0700111;GBBKS9200024`) is looked up
  by the first one. The whole string went to Musixmatch, which answered 400 for every such file, and the stored answers
  were not shared by ISRC.

## [0.89.0] - 2026-12-08

### Added

- `sleeve cache fill PATHS`: looks up every mp3 under the paths as playback would, word times included, and stores
  the answers, so each song shows at once when it plays. Files are not written; a run that stops picks up where it
  left off.

### Changed

- Lyrics with word times come before better-scored lyrics without them, among those that pass the match: their
  sources time lines closer too. A file's own lyrics still come first and borrow the words; a pick, and lyrics you
  tuned an offset on, still win. `sleeve tag` writes the lines of word-timed lyrics when it finds them.

## [0.88.0] - 2026-12-08

### Added

- Word times from NetEase (its `yrc`), asked in the same request as its lyrics: about 40% of songs have them, and
  NetEase answers for most of a library. When they come, the lines are timed from them too, which is closer to the
  singing than NetEase's LRC (a median 100 ms off against 271 ms, measured on 25 songs against LRCLIB's word times).
  NetEase is now also asked for words when the lyrics shown have none.

### Changed

- The lyrics NetEase found before are asked for again as each track comes up (schema 15), so they get its word times.
  Its misses, picks, offsets and reports are kept; a pick keeps the lyrics it was made with.

## [0.87.0] - 2026-12-08

### Changed

- Every usage error exits 2, an unknown command or option included (1 before).
- `sleeve ctl` and `sleeve now --daemon` exit 3 when sleeved is not running (2 before), so a script, and backdrop,
  can tell that from a usage error. backdrop 3.61.1 reads both.

## [0.86.0] - 2026-12-08

### Added

- sleeved's own page works from another machine on the LAN (`sleeve daemon --host 0.0.0.0`, the page opened at
  `http://ADDRESS:6620/`): its WebSocket takes a page from the host and port the request names, which only sleeved's
  page has, without `--allow-origin`.

### Fixed

- `sleeve now` following sleeved no longer says "sleeved stopped" (and exits 1) when you quit it with `q`, Ctrl-C or
  SIGTERM.
- An MPRIS player that quits just as sleeve starts reading it is shown as not running, rather than with a D-Bus error
  or a stale playback; with a wildcard name (`firefox*`), sleeve goes on to the next matching player.
- A change of volume (or of anything else that is not the track, state, rate or position) on an MPRIS player no
  longer goes out to every page and status bar as a new playback.
- sleeved's WebSocket server refuses a close frame no client may send (codes 1005, 1006, 1015 and the unassigned
  ones, a one-byte payload, a reason that is not UTF-8), as RFC 6455 asks, instead of echoing it.

## [0.85.1] - 2026-12-08

### Fixed

- A `sleeve shell --managed` window stops when its stdin, a pipe or a socket, ends: the program that started it gone
  (backdrop killed or crashed) no longer leaves it on screen. A start with stdin at `/dev/null` or a terminal goes on
  as before.

## [0.85.0] - 2026-12-08

### Added

- The `ping` command: answered at once with nothing, for a client to check that its connection still works.

### Fixed

- The page keeps the lines shown when the same lyrics come again (`r`, `sleeve ctl refresh`, or a lookup's first and
  final answers agreeing): they used to be built anew, faded in from nothing, with the scroll snapped and the word
  effects restarted.
- A key held down on the page acts once: Space no longer taps again and again, and a long press of `x`, `t` or `w`
  no longer files the report twice. `+` and `-` still go on nudging while held.
- A cover that failed to load (Spotify's server busy, the network down for a moment) is asked for again after 2, 10
  and 30 seconds: the background, the panel's thumbnail and the colors sent to backdrop used to stay missing until the
  song changed.
- The flow background no longer moves in jumps on a page left open for days.
- An error while drawing one frame no longer freezes the page: it is logged once and the page goes on.
- A page whose connection to sleeved is half gone (sleeved's machine asleep, a network dropped) notices within about
  half a minute, shows "Waiting for sleeved" and connects again; it used to play on from the last playback it heard.

## [0.84.2] - 2026-12-08

### Fixed

- `sleeve line` no longer gathers a listener for every sleeved restart it lives through (and Node's warning about
  them, after ten).
- The manpage has an EXIT STATUS section, and its ENVIRONMENT names `NO_COLOR`, `FORCE_COLOR` and `XDG_STATE_HOME`.
- The list of page variables at the top of `style.css` names `--lyrics-words`, `--lyrics-word-ease` and
  `--lyrics-word-effects`.
- `docs/protocol.md` lists the `artUrl` of a track, and the `display` and `cover` messages that `state` sends again.

## [0.84.1] - 2026-12-08

### Fixed

- `sleeve tag` forgets deferred files under a library given through a symlink, and `--recheck-fallbacks` finds a
  file's record through any path to it: both are kept by the file's real path now.
- `sleeve tag` no longer writes to an ID3 tag whose frame sizes are wrong (a v2.4 size written as a plain number, as
  some taggers do): it used to keep only the frames before the bad one, losing the rest, musicman's `TXXX:sp_*`
  fields among them. Such a file is reported as an error and left alone.

## [0.84.0] - 2026-12-08

### Added

- `sleeve cache clear --expired` removes the stored answers past their time (half a year with lyrics, a week
  without), and sleeved does the same as it starts, so `sleeve.db` no longer grows with every track ever looked up.

### Fixed

- A time in brackets inside a lyric line (`[00:12.00]Meet me at [10:30] tonight`) is kept as text; it used to cut the
  line's words and add a second line at that time.
- sleeved and another sleeve command (`sleeve tag`, `sleeve ctl offset`) writing `sleeve.db` at once no longer fail
  with "database is locked": a transaction takes its write lock from the start, and the other waits.
- `sleeve tag` checks lyrics Musixmatch found by ISRC against the file's length as it does any others: another
  edition's were written unchecked.
- Stored lyrics answers are shared between a file and Spotify (by ISRC or Spotify id) only when their lengths are
  within 2 seconds: another length is another master or edit, and its lyrics are asked for on their own. Picks and
  offsets are still shared at any length.
- `sleeve lyrics` with an offset moves where each line ends with it: the closing word time stayed put, before the
  line's last word, and was lost when the LRC was read again.

## [0.83.6] - 2026-12-08

### Fixed

- An MPRIS player that sends the same track id for every song (or the spec's NoTrack) is followed from song to song:
  sleeve tells them apart by url, or artist and title, once the player has sent one id for two songs. The lyrics and
  the cover used to stay on the first song.

## [0.83.5] - 2026-12-08

### Fixed

- `MPD_HOST` and `--mpd` take an IPv6 address: bare (`::1`, the port from `MPD_PORT`) or in brackets (`[::1]:6600`).
  `::1` used to mean host `:` on port 1.
- A remote MPD whose link dies without closing (its host off, a VPN or Wi-Fi change) is noticed within about 40 s,
  reported, and connected to again; sleeve used to go on showing the song as playing for good. An MPD that does not
  answer when connected to is given up after 10 s instead of the system's 2 minutes, and stopping sleeved no longer
  waits for it.

## [0.83.4] - 2026-12-08

### Fixed

- `sleeve line` (and a status bar on it) goes on to the next lines while lyrics are looked up again with the old ones
  shown: on a refresh, a pick, a report, or while slower providers are still answering. It stayed on one line until
  the lookup ended.

## [0.83.3] - 2026-12-08

### Fixed

- sleeved no longer stops on a request whose target is not a URL (`GET //[/`, from any local user, or the network with
  `--host`): it answers 400. Anything else a request or WebSocket upgrade runs into answers 500 or ends that
  connection, logged, instead of ending sleeved.

## [0.83.2] - 2026-12-05

### Changed

- The wave effect takes about 7% less CPU on the overlay: only the line being sung is split into letters. Its words
  are no longer kerned, so they do not move as a line becomes current (split letters were never kerned anyway).

## [0.83.1] - 2026-12-05

### Changed

- The spotlight effect takes about 16% less CPU on the overlay: the current line's other words dim by their color
  rather than by opacity, which looks the same.

## [0.83.0] - 2026-12-05

### Added

- A manpage (`man sleeve`, `docs/sleeve.1`) and zsh and bash completions, all made from the program itself: every
  command, option and argument, with the values they take (ctl actions, presets, positions, word styles, eases and
  effects, formats, providers, files). `sleeve completion zsh|bash` prints a completion script; `just install-docs`
  puts the manpage and both scripts in `~/.local/share`, and `just install` now does too.
- `sleeve shell --help` prints the shell's own options; it used to start the shell.

### Fixed

- `sleeve ctl --help` names the `mark` action in its summary.

## [0.82.0] - 2026-12-05

### Added

- A halo for the now panel, like the lyrics': `--now-halo` (0 to 1, `0` none) backs each line of its text and the
  times with a soft pill in the shadow's color, reaching `--now-halo-size` (`0.35em`) past the text. Lines cut short
  with an ellipsis keep it.

## [0.81.0] - 2026-12-05

### Added

- `--song-fade` (`800ms` by default, `0` for the cut) eases a change of song: the now panel dips out and back, its
  text and cover swapped at the bottom of the dip, its colors ease over the same time, and the new song's lyrics fade
  in over half of it. The window's cover still crossfades over `--art-fade`.

## [0.80.0] - 2026-12-05

### Added

- The now panel's own look, as stylesheet variables: `--now-text-scale` and `--now-cover-scale`, `--now-color` (title
  and artist) and `--now-color-dim` (album, source, seek bar and times), `--now-glow`, `--now-weight` and
  `--now-title-weight`, and a backing, `--now-background` (`#rrggbb` or `#rrggbbaa`, the text's automatic colors
  worked out for it) with `--now-background-padding`, `--now-background-radius`, `--now-background-edge` and
  `--now-background-shape` (`rect` or `ellipse`).

### Fixed

- A browser test of the glow's opacity read it before its transition was over, now and then.

## [0.79.0] - 2026-12-05

### Added

- Soft backings for the lyrics: `--lyrics-background-shape: ellipse` (the lyrics background and the scrim as the
  largest ellipse in the area, fading over `--lyrics-background-edge`), `--lyrics-background-blur` (what shows behind
  the lyrics background, blurred; costly under a moving cover), and `--lyrics-halo` with `--lyrics-halo-size` (a soft
  pill in the shadow's color behind each row of every line).

## [0.78.0] - 2026-12-05

### Added

- An opacity for each part, 0 to 1 or a percentage, all 1 by default, as stylesheet variables (`?style=`,
  `sleeve ctl display --style`, `~/.config/sleeve/style.css`): `--lyrics-opacity` (the lyrics whole),
  `--lyrics-current-opacity`, `--lyrics-coming-opacity`, `--lyrics-past-opacity`, `--lyrics-glow-opacity` (the
  current line's, the sung words' and the sung word's glows), `--lyrics-background-opacity` and `--background-opacity`
  (the lyrics' and the window's background: a color's alpha or the cover's, times this, so the text keeps its colors for
  what shows behind it), `--now-opacity`, `--now-cover-opacity` and `--now-text-opacity`.

## [0.77.4] - 2026-12-05

### Changed

- The word effects pulse, ripple, swell, trail, wave and bounce run as animations the browser plays on its own
  (opacity and transforms), kept in step with the playback like the word fill, rather than being set from script every
  frame; each word's are made just before it is sung and dropped once over. On a 2560x1440 overlay with a 60-line song,
  every effect at once went from about 127% to 112% CPU, and its memory from 543 MB to 464 MB. They look as they did;
  a seek, a pause or a speed change moves them with the song.

## [0.77.3] - 2026-12-05

### Changed

- Word fill costs about half the CPU it did: `fill` and `underline` now sweep through each word as animations the
  browser runs on its own (transforms), kept in step with the playback, rather than being redrawn from script every
  frame. On a 2560x1440 overlay with a 60-line song, word fill went from about 44% to 22% CPU (whole lines: 11%).
  Pausing, seeking, speed and offsets move the sweeps as before.
- `just bench-gpu` plays a song of 60 lines from its start in every scene, rather than 900 lines played on, and keeps
  the song's length with each result (a `lines` column); results from before are averaged apart.

## [0.77.2] - 2026-12-05

### Fixed

- The word effects cost less: each sets only its own variables on the words, so one effect no longer restyles the words
  for all of them (pulse alone takes about half the time per frame it did).

## [0.77.1] - 2026-12-05

### Added

- `just bench-gpu` scenes for the word effects: every effect at once, and spotlight alone, over word fill on long lines.

## [0.77.0] - 2026-12-05

### Added

- The current line and the word being sung get looks of their own: `--lyrics-current-color` for the current line (the
  words sung follow it), and `--lyrics-word-color`, `--lyrics-word-glow`, `--lyrics-word-scale` and `--lyrics-word-lift`
  for the word being sung in every `--lyrics-words` style, so a little glow on the line and a lot on the word stands it
  out. Both colors take gradients.
- Word effects, any of them at once over any word style: `--lyrics-word-effects` (`?lyrics-word-effects=`,
  `sleeve ctl display --word-effects`, `sleeve shell --lyrics-word-effects`) with `pulse` (a flash to the word color
  that settles as fast as the word goes), `ripple` (an echo spreading from the word), `wave` (its letters rise in turn),
  `swell` (a held word grows), `spotlight` (all but the word dims), `bounce` (a ball hops from word to word), `rise`
  (words rise into place as they start) and `trail` (a fading glow behind). Each is timed by the word's own length
  and follows pausing and seeking.

### Fixed

- A live `sleeve ctl display --word-ease` alone now changes the page; it waited for another change before.
- `pop` with a gradient lyric color no longer loses the lifted word's colors.

## [0.76.0] - 2026-12-05

### Added

- Gradient lyric colors: `--lyrics-color`, `--lyrics-color-coming` and `--lyrics-sung-color` each take 2 to 4 `#rrggbb`
  stops, left to right across each row of a line, with an optional angle first (`#ff9a8b #ff6a88 #ff99ac`, `135deg
  #a18cd1 #fbc2eb`). A sung gradient sweeps in with `fill`, lights words with `word` and `pop`, and colors
  `underline`'s bar, each word showing the part of its row's gradient it sits under. The shadow follows the stop
  that reads worst. Backing vocals keep their size but not their fainter color in a gradient.

## [0.75.0] - 2026-12-05

### Added

- Offsets per player: the same song often plays from another master in MPD than in Spotify, so each player can have its
  own offset for a track, which wins over the offset shared by every player without one (offsets set before are
  shared). `sleeve ctl nudge`, `offset`, `tap`, the window's keys and Space save the playing player's own; `--shared`
  saves the shared one. `sleeve ctl offset reset` forgets the player's own, falling back to the shared one, and `sleeve
  ctl offsets` lists every offset stored for the track (`--json` for scripts). `sleeve offset --player NAME` does the
  same for a file.
- Offsets take seconds as well as milliseconds: `2.5s`, `-1.2s`, `+300ms`.
- The window's status and toasts say whose offset shows: `+2.5 s shared`, `Offset +2.5 s (mpd)`.
- Protocol: `nudge` and `offset` take `scope` (`player` or `shared`) and reply `{ offsetMs, scope, player }`; new
  `unoffset` and `offsets` commands; `offsetScope` in the lyrics result and the `offset` message.

### Changed

- `sleeve ctl nudge` and `offset` now save for the playing player alone, not for every player; replies say whose
  (`Offset +100ms (spotify)`). `sleeve offset` without a value lists the shared offset and each player's.

## [0.74.0] - 2026-12-05

### Added

- `sleeve line --split`, for a status bar that draws the line itself: `KIND<TAB>SUNG<TAB>REST` on every change, KIND
  `words` or `lines` (how the lyrics are timed), SUNG the words already started by the line's own word times and REST
  the rest. polybar's `sleeve-line.sh` uses it to color the words sung and show an icon for word-synced lyrics.

## [0.73.1] - 2026-12-05

### Fixed

- `just words-playlist` leaves out musicman's working directories (`.musicman/`) by name, rather than every hidden
  directory on the mistaken ground that MPD does not index them; it does.

## [0.73.0] - 2026-12-05

### Added

- The player panel badges how the lyrics are timed, by the times in the `full`, `card` and `strip` presets: `words`,
  `words est.`, `lines` or `unsynced`.

## [0.72.0] - 2026-12-05

### Added

- `sleeve ctl sync` (or `s` in the window) reads the playing player's position again, MPD on a connection of its
  own and MPRIS through `Position`, and says how far it is from the clock the lyrics run on, with the round trip and
  the player's latency: `mpd: off by +12 ms, round trip 3 ms`. `sleeve now --once` adds it too (`sync` in `--json`),
  and `--json` gives it whole. A new protocol command, `sync`.
- `just words-playlist [scan.jsonl]`: an MPD playlist of the songs the word-time scan found word-timed LRCLIB records
  for, to try the word display on real songs.
- Backing vocals, the parts of a line in parentheses (an echo "(mine)", a whole line "(Come up to meet you)"), are
  drawn smaller and dimmer, word by word too: `--lyrics-backing-size` (0.8em) and `--lyrics-backing-opacity` (0.7);
  `1em` and `1` draw them as the rest of the line.
- `just bench-gpu` measures word fill: scenes with every line filled word by word, on short lines and twelve-word ones.

## [0.71.0] - 2026-12-05

### Fixed

- Several sleeve processes opening a new `sleeve.db` at once could still fail with "database is locked": the wait for
  the lock now starts before the file is turned to WAL.

### Added

- Where the word times come from is shown: the page's source line says `words: lrclib` (or the provider they are
  borrowed from, or `words estimated` with `?words=estimate`), the pick panel says `word timing` or `word timing from
  musixmatch`, and so do `sleeve lyrics` and `sleeve now` (`words estimated` with `--estimate-words`).
- A third report: `w` in the window (or the pick panel's button, or `sleeve ctl words`) says the lines are timed right
  but their word times are not. The same lyrics stay up line by line, without word times of their own or borrowed;
  files are untouched, since they hold no word times.

## [0.70.0] - 2026-12-05

### Added

- A count-in: after 5 s or more without singing (a break, or a song's start), three dots over the next line fill in
  turn over the last 3 s before it, as karaoke does. `--lyrics-count-in` sets how long (`2.5s`, `800ms`) or turns it
  `off`, in the stylesheet or with `--style`.

## [0.69.0] - 2026-12-05

### Added

- `--mpris` takes names with `*` and `?` (`firefox*`, `chromium*`) for players whose bus name changes every run:
  the newest one running is followed, then the next newest when it goes. The player is named without the wildcard.
- `--lyrics-word-ease` sets how the fill (and the underline bar) moves through each word: `linear` (as before),
  `ease-out` (quick, then slowing), `ease-in-out` (slow at both ends) or `steps` (a jump per two letters). Set it in
  the stylesheet, `?lyrics-word-ease=`, `sleeve shell --lyrics-word-ease` or live with `sleeve ctl display --word-ease`.

## [0.68.0] - 2026-12-05

### Added

- `--lyrics-sung-color` and `--lyrics-sung-glow` color the current line's words as they are sung, apart from the rest of
  the line, in every `--lyrics-words` style (the fill, the word lit, the bar under it). By default the sung part keeps
  `--lyrics-color`, as before; with several fixed colors, the one that reads worst sets the shadow.
- A click on a word plays from that word when the lyrics have word times (a click elsewhere on the line, or on
  estimated words, plays from the line as before).
- `sleeve line --word` prints the word being sung, for status bars and tmux, when the lyrics have word times of their
  own (the whole line for lines without them).
- `sleeve lyrics --words` prints one row per word (start and end in ms with the offset applied, the line, whether the
  times are the source's own or estimated, the word), as TSV or, with `--json`, a JSON array, for checking timing
  against the audio.
- Tap to sync: Space in the window, or `sleeve ctl tap`, pressed as a line or word starts in the song, sets the
  offset that puts it there (the start shown nearest the press, within 10 s), saved for the track like a nudge. A `tap`
  command in the protocol.

## [0.67.2] - 2026-12-05

### Fixed

- A pick made before its provider gave word times (LRCLIB records picked before 0.59.0) now takes them when the
  provider answers the same record with words; the pick and its offset are kept.
- Musixmatch: a track matched by ISRC counts as the same recording, so another edition's length no longer rejects it,
  and when that track has no lyrics the artist and title are asked as well.

## [0.67.1] - 2026-12-05

### Fixed

- A Musixmatch richsync body with a line missing its start now falls back to the synced lines, a line with a broken
  word keeps its own text, and a line without an end no longer leaves a blank line that stayed current for the rest of
  the song (answers stored with one are asked again). Richsync and LRCLIB word-timed lines are put in time order.
- Two sleeve processes opening the database for the first time after an upgrade no longer fail on a migration run
  twice.
- `MPD_HOST=@name` (an abstract socket) connects, and so does `password@@name`.
- A cover download that failed for now (the network, a timeout, a 5xx or 429) is tried again at the next request
  instead of leaving the track without a cover.
- A second sleeved started on the same port no longer removes the running one's socket; sleeved refuses a socket
  directory another user could write to (in /tmp without `XDG_RUNTIME_DIR`).
- Other websites can no longer tell which track plays by loading the cover, and sleeved answers only requests
  addressed to localhost, an IP address or its own `--host` (against DNS rebinding).
- A WebSocket message split into more than 1,024 frames is refused.
- With two players playing and neither Spotify, the one started last is followed, not the first configured.
- `sleeve tag` no longer makes an extra LRCLIB search per track for word times it does not write (and does not store
  that partial answer, so sleeved still finds the words).

## [0.67.0] - 2026-12-05

### Added

- Word highlight styles, `--lyrics-words`: `fill` (as before, a sweep through each word), `word` (each word lit whole
  as it starts, easier to read at a glance), `pop` (lit whole, and the word being sung lifts and brightens),
  `underline` (the line keeps its color and a bar sweeps under it) and `none` (whole lines, even with word times). Set
  in the stylesheet, as `?lyrics-words=` in the URL, `sleeve shell --lyrics-words` or live with
  `sleeve ctl display --words` (protocol: `display`'s `words`).

## [0.66.0] - 2026-12-05

### Added

- A fixed output latency per player (`mpd`, `spotify`, ...), for sound that reaches you late on every track alike
  (Bluetooth, MPD's httpd, a relay): set in `config.json` (`"latency": {"mpd": 200}`) or live with `sleeve ctl latency
  [ms | +ms | -ms] [player]`, which saves it there. Lines and words follow it on top of each track's offset; seeking
  allows for it.
- The `latency` command in the protocol.
- sleeved and `sleeve now` warn about a config.json they cannot use, and go on without the bad fields.

## [0.65.0] - 2026-12-04

### Added

- Musixmatch's daily limits are kept: every request is counted in sleeve.db (shared by sleeved and the commands), and at
  the plan's limit (Grow's by default: 20,000 calls, 2,000 lyrics calls) or Musixmatch's own 402 or 429, Musixmatch
  is left out until 00:00 UTC instead of failing every lookup. `sleeve tag` goes on with the other sources rather than
  deferring the library, `sleeve lyrics` notes the skip, and `sleeve cache` shows the day's calls and any block.
- `~/.config/sleeve/config.json` (`$XDG_CONFIG_HOME`), for settings made once; its first is `musixmatch.dailyCalls`
  and `musixmatch.dailyLyricsCalls` for plans other than Grow.

### Fixed

- A Musixmatch 402 (usage limit reached) was taken as "not in the plan" and that request type was not asked again until
  sleeved restarted; only 403 means that now.

## [0.64.1] - 2026-12-04

### Fixed

- With MPD on another machine, lyrics no longer run a couple of network round trips late: the position is stamped as MPD
  reports it, not after the requests for the song that follow.
- With Spotify (MPRIS), the regular position check no longer nudges the word fill by a few milliseconds every 5 seconds:
  a position within 30 ms of the running clock is left alone, and a real correction is stamped at the middle of the
  request rather than its end.

## [0.64.0] - 2026-12-04

### Added

- `hello` carries sleeved's clock (`now`), and pages correct for the difference: a page on another machine (reached over
  SSH or the network, as backdrop's audio relay does) no longer shows lines and words early or late by however far
  apart the two clocks are.

### Fixed

- An open page reloads when it reconnects to a new sleeved (another version or protocol), so it runs the new renderer
  rather than the old code against the new daemon.
- The shell reloads a page whose process crashed or was killed (waiting 2 s, doubling to a minute when it keeps
  happening), and ends and reloads one that hangs for 10 s; before, the overlay stayed blank.

## [0.63.1] - 2026-12-04

### Fixed

- A track whose offset you tuned keeps those lyrics (and the offset) when a better-ranked candidate turns up later, such
  as one with word times; its words are laid over the tuned lyrics instead.
- A line from LRCLIB or Musixmatch whose words lack a time or do not make up the line keeps its own text without word
  times: "I love you" with "love" untimed no longer shows, or is tagged, as "I you".
- A Musixmatch excerpt (the shortened lyrics of restricted plans, ending "This Lyrics is NOT for Commercial use") is no
  longer shown or stored as the lyrics.
- `sleeve ctl display` exits 1, not 2, for a `--style` it refuses, and refuses `--hide` with `--show`: 2 is for sleeved
  not running, as backdrop expects.

## [0.63.0] - 2026-12-04

### Changed

- `?words=estimate` (`--estimate-words`) is closer to the singing: a slower pace a letter, a pause after punctuation and a
  longer last word. Measured on 500 songs with real word times, a word's start is off by 0.20 s at the median (was 0.25)
  and by under a second for 90% of words (was 1.2 s).

### Added

- `just bench-words` measures the estimate against LRCLIB records with word times (`--grid` tries other shapes).

## [0.62.1] - 2026-12-04

### Fixed

- With Spotify (MPRIS), pausing, resuming or changing the speed no longer throws the lyrics off until the next resync:
  after a long pause they ran ahead by the whole pause, and a pause could snap them back several seconds.
- Without a Musixmatch key, lookups stored "Musixmatch has nothing" for a week, so tracks played before the key was added
  did not ask it once it was. Musixmatch is now left out until there is a key, a key added or changed later counts at the
  next lookup without restarting sleeved, and those stored misses are asked again once.
- A Musixmatch call the plan refuses (word times on the free plan) no longer loses the synced lines and words it does
  allow: it falls back to them, and is not asked again.

## [0.62.0] - 2026-12-04

### Added

- Line ends: lyrics with word times now know when each line's singing ends (Musixmatch's richsync, LRCLIB's
  lyricsfile, or a closing time in enhanced LRC, `<00:11.00>` after the last word, which `sleeve lyrics` now writes back),
  so a held last note fills over the whole note instead of rushing or crawling to the next line. Words laid over other
  lyrics bring their line's end with them. Stored answers with word times are fetched again once to get their ends.

### Fixed

- Musixmatch's punctuation and the parts of a contraction ("don", "'", "t") were separate words, each with its own
  time; a word is now what is sung between spaces, a leading "(" joined to the word after it.

## [0.61.0] - 2026-12-04

### Added

- Word times for lyrics that have none: when the lyrics shown are synced without words (a file's own tags or `.lrc`,
  a pick, NetEase), LRCLIB and Musixmatch are asked too, and their word times are laid over the lines shown, which keep
  their text, times, offset and pick. Lines are matched word by word, so small differences in wording (a dropped g, a
  backing "(ooh)", "Oh" for "But") still match, and a word only the shown lyrics have is timed between its neighbours.
  The lyrics show at once and fill word by word when the words arrive, at any point in the song. `sleeve lyrics
  --json` names the source of the words as `wordsFrom`; `sleeve tag`, which keeps no word times, asks for none.

### Fixed

- Files whose tags hold synced lyrics never got word times, since nothing went online for them.

## [0.60.0] - 2026-12-04

### Added

- Musixmatch, with your own API key (`~/.config/sleeve/musixmatch-api-key` or `MUSIXMATCH_API_KEY`): word times
  (richsync) on the plans that include them, else synced lines, else the words; looked up by the file's ISRC first,
  then by artist and title. Without a key it is left out, as before. A long gap between lines gets a blank line, so
  breaks show as they do with LRC.

## [0.59.1] - 2026-12-04

### Added

- The `lyrics` and `line` messages carry `trackKey`, the track's own key (`playback.track.key`), beside `key`
  (`player:track key`), so a client need not cut `key` at a colon, which a player's name may hold.

## [0.59.0] - 2026-12-04

### Added

- Word times from LRCLIB: its word-synced records (`hasWordSync`, the times in its `lyricsfile`) now give each word
  its start, so they fill word by word as they are sung, as enhanced LRC does. Lines take the record's word-synced
  times, and its blank lines still end a line before a break. Records without word times, or with a lyricsfile that
  cannot be read, show as before. LRCLIB's exact match (`/api/get`) usually answers with an older record without
  them, so when it does, sleeve also searches LRCLIB and adds the word-synced records of the right length: one more
  request for most tracks, so a `sleeve tag` run over a library takes up to twice as long at LRCLIB's pace.

### Changed

- The first start after upgrading forgets LRCLIB's stored answers (picks, offsets and reports stay), since they were
  kept without word times: each track asks LRCLIB once more as it comes up.

## [0.58.1] - 2026-12-04

### Changed

- `just bench-gpu` measures more: the CPU (all of the shell's processes) and memory of each scene beside the GPU, and
  new scenes for the shader and CSS swirls, the whole cover, the lyrics area's color veil, cover and flow, a sharp lyrics
  cover over the flow, and a 1280x720 window (still, flow and both swirls). The table shows the new columns.

### Fixed

- `just bench-gpu` measures the GPU on NVIDIA's own driver too (with `nvidia-smi pmon`), where it showed 0%, and finds
  the monitor's size when xrandr marks none as primary, instead of assuming 1920x1080.

## [0.58.0] - 2026-12-04

### Added

- The cover's colors for other programs: the page tells sleeved the colors of each cover it loads (its average, its
  commonest colors with their shares, and its dark vibrant color, as the cover is, before the page's own tint or dim),
  and sleeved hands them on as a `cover` message and at `GET /art/colors?key=`. backdrop's cover palette can read them
  instead of fetching and decoding each cover again. The page loads the cover for this even when it does not draw it.
  Known only while a page is open; see `docs/protocol.md`.

## [0.57.4] - 2026-12-04

### Changed

- music-metadata 13 reads the local files' tags (its renamed `isrcs` and `mbRecordingId`; nothing changes in what sleeve
  reads), and the shell runs Electron 45.6.1 (Chromium security fixes) with x11 4.4.0. playwright-core and @types/node
  take their patch releases.

## [0.57.3] - 2026-12-04

### Fixed

- A shader or CSS swirl a cover layer no longer uses is let go after `--art-release` (30 seconds): its WebGL context,
  textures and canvas, or the swirl's two full-size layers. Before, the lyrics cover's shader stayed for the life of the
  page once it had run, though the lyrics background was off, as did the window's after a look without one.

## [0.57.2] - 2026-12-04

### Fixed

- A fixed `--lyrics-color-coming` goes through the contrast check too: the weaker of the sung and coming colors decides
  the shadow and its strength, so dark coming lines over a dark cover get a light shadow.
- `--style` refuses `--lyrics-area`, `--lyrics-align` and `--lyrics-background`, which 0.56.0 let through: they are the
  page's own options, checked as such, and through `style` they took effect a second late.
- A `display` for the instance `__proto__` is refused, where it answered ok and was lost.
- `sleeve shell` refuses one of its options given no value (a trailing `--style`, which threw a confusing error, or a bare
  `--background`, which was dropped), or given the next option as its value (`--title --managed`).

### Changed

- `docs/protocol.md` documents `GET /art/current` and `/user.css`, and `--lyrics-veil` among the names `style` refuses.

## [0.57.1] - 2026-12-04

### Fixed

- Turning the lyrics background on or off, or changing its look, no longer draws the window's cover again (with a
  visible dip in a whole cover as the copies cross-fade) nor fetches it again: each cover layer changes on its own, and
  the cover is fetched once per track.
- A cover that finishes loading after a display change is no longer drawn on a layer that stopped wanting it, where it
  stayed until the next track.
- Text over an opaque `cover` background, the window's or the lyrics', is colored for the page's own dark color while the
  cover loads or when the track has none, no longer for what is behind the window.

## [0.57.0] - 2026-12-04

### Added

- `--lyrics-background` lays a background behind the lyrics area alone, over whatever the window shows: `none`, a veil
  (`#rrggbb`, `#rrggbbaa`), or the cover (`cover`, `cover@0.6`), edged by `--lyrics-background-edge` and rounded by
  `--lyrics-background-radius`. Set it in the stylesheet, on `sleeve shell`, with `?lyrics-background=`, or live with
  `sleeve ctl display --lyrics-background`. Its cover is a layer of its own, sized by the lyrics area, with the window's
  look unless `--lyrics-art-*`, `--lyrics-flow-*` or `--lyrics-swirl-*` say otherwise, so a sharp cover can stand behind
  the lyrics over a blurred one in the window. A cover in one place still costs one layer; a second only draws when both
  show one. The lyrics are colored for what they stand on, the panel keeps the window's colors, and the scrim gives way.

### Fixed

- `npm run typecheck` checks the page's own scripts (`main.ts`, `flow.ts`) again: the renderer's settings inherited the
  root's exclusion of them, so they were never checked.

## [0.56.0] - 2026-12-04

### Added

- Lyric text options a page can set, in its stylesheet, through `--style` and `?style=`, and live through
  `sleeve ctl display --style`: `--lyrics-scale` (the text's size), `--lyrics-color` (the current line and the words
  sung) and `--lyrics-color-coming` (the lines and words to come), each `auto` or `#rrggbb`, `--lyrics-weight`,
  `--lyrics-current-weight` and `--lyrics-current-glow`. A fixed color is kept whatever is behind it; its shadow takes
  the one of light and dark further from it, and grows as its contrast falls.
- `--style` takes any `--lyrics-*` variable, so the edge fades (`--lyrics-fade-top`, `--lyrics-fade-bottom`,
  `--lyrics-clear-top`, `--lyrics-clear-bottom`) can be set live too.

## [0.55.1] - 2026-12-04

### Fixed

- The seek bar grows with `--now-scale`, its track, fill and the area that takes a click with it, so at backdrop's scale
  2 to 3 the card's bar is no longer a hairline under a large cover and title.
- The shell's window-size test runs Electron in a temporary profile of its own, no longer in `~/.config/sleeve-shell`,
  the profile the overlay itself uses.

## [0.55.0] - 2026-12-04

### Added

- The shell says on stderr when Chromium draws without the GPU (`sleeve shell: drawing without the GPU (gpu_compositing:
  disabled_software)`), and when the GPU comes back. A broken GL driver, such as NVIDIA's userspace upgraded under the
  loaded kernel module, leaves a moving cover to one CPU core, which stutters at 1440p; backdrop 3.20.0 notifies and keeps
  its covers still when it sees the line.

## [0.54.0] - 2026-11-28

### Added

- `--lyrics-area: none` leaves the lyrics out altogether, and their messages ("No lyrics found") with them, for a page
  that shows only the now-playing panel or the cover. It works wherever a lyrics area does: the stylesheet,
  `?lyrics-area=none`, the shell's `--lyrics-area none` and `sleeve ctl display --lyrics-area none`. A whole cover
  (`--art-fit: contain`) then stands in the middle of the window.

## [0.53.0] - 2026-11-28

### Added

- Two more now-playing layouts for `--now-preset`, `?now=`, `sleeve ctl display --preset` and the shell's `--now`:
  `card`, a large cover with title, artist, album, the seek bar and the times beneath it, and `strip`, title, artist,
  seek bar and times on one line across the panel's area, along its top edge for a `top-*` position and its bottom one
  otherwise. Both grow with `--now-scale`.
- A `center` position for the panel, in the middle of its area (`--now-area`). The lyrics do not move aside for it, so
  give the two areas of their own.

## [0.52.1] - 2026-11-28

### Fixed

- Under a tinted swirl the text's colors are worked out from the cover as it shows, tinted, not from the cover as it is:
  a strong tint can turn a white cover deep blue, and dark text chosen for white became hard to read on it.

## [0.52.0] - 2026-11-28

### Changed

- `--swirl-tint: cover` tints with the hue of the cover's dark vibrant at full strength, its brightest channel full.
  A dark cover's dark vibrant can be near black, and tinting by it left the swirl black (a grey cover went from 0.01
  to 0.15 mean brightness, simulated). A colorless cover's tint becomes white, so it shows untinted.

## [0.51.0] - 2026-11-28

### Added

- `--swirl-tint` tints the shader's `sleeve-art-swirl` too, multiplying each turning copy with the color before its
  brightness and saturation, as the CSS swirl does.

## [0.50.0] - 2026-11-28

### Added

- `--swirl-tint` for `sleeve-art-swirl-css`: each turning copy of the cover multiplied with a color, as Sunamu's
  background does with its `--color-bg`. `cover` uses the cover's dark vibrant color, worked out as node-vibrant (and so
  Sunamu) picks it; `#rrggbb` a color of your own; `none` (the default) no tint.

## [0.49.0] - 2026-11-28

### Added

- `--style` (and a display change's `style`) takes `--now-scale` and `--now-margin`, the now-playing panel's size and its
  distance from the window's edge, so a large screen can show the panel at a size that suits it. Any other `--now-*`
  name is still refused.

## [0.48.2] - 2026-11-27

### Changed

- `just test` runs through `~/.shell/scripts/test-progress` when it is installed: results
  stream with a live view, and each run is kept in `~/.local/state/test-progress`
  (`TEST_PROGRESS_MODE=pane` or `events just test` picks the view). Without it the recipe
  runs npm test as before.

## [0.48.1] - 2026-11-22

### Added

- For development: a test that loads the page in headless Chrome against a real sleeved (the lyrics, the whole cover,
  the shaders and the CSS swirl), failing on any script error, blocked request or shader that does not compile; it
  skips itself without Chrome. And CI on GitHub: the tests and the typecheck on every push, on Node 24 and the latest.

## [0.48.0] - 2026-11-22

### Added

- `--art-fit: contain`: the whole cover, sharp and uncropped, over whatever background is set (the still cover, the
  flow or the swirl). It stands in the larger free side beside the lyrics area, or the middle of the window when
  neither side is a fifth of it, as large as the space takes. `--art-fit-position` (`auto`, `left`, `center`,
  `right`), `--art-fit-margin`, `--art-fit-radius` and `--art-fit-shadow` adjust it, in the stylesheet or by `style`.

## [0.47.1] - 2026-11-22

### Fixed

- sleeved serves a cover only as the JPEG, PNG, GIF or WebP its bytes show, whatever the player, the tag or the file
  claims, and tells the browser to treat it as nothing but an image. An SVG cover could otherwise run script on
  sleeved's own address when its URL was opened.
- A cover download over 8 MB is refused by its stated length, or cut off as soon as it passes that, instead of being
  read whole first.

### Changed

- Dependencies updated: music-metadata 12.8.0 (clearing a low-severity advisory in the XML parser it uses),
  commander 15.1.0, and in the shell Electron 45.4.1 and x11 4.4.0. Run `just shell-install` to fetch the new Electron.

## [0.47.0] - 2026-11-22

### Changed

- An edit to `--art-size` or `--art-blur` in `~/.config/sleeve/style.css` shows within a second, the cover drawn again,
  instead of with the next track.

### Fixed

- A word wider than the lyrics area (a URL, a long compound) breaks onto the next line instead of being cut off at the
  area's edge, the word-by-word fill included.
- When the cover's shader cannot run, the page's console says why instead of the cover just staying still.

## [0.46.1] - 2026-11-22

### Fixed

- Lyrics from NetEase wrap again in a narrow area, such as backdrop's left-third presets: their words came joined by
  no-break spaces, so a long line ran past the edge and was cut off. Every kind of space becomes a plain one, in answers
  stored before too.

## [0.46.0] - 2026-11-22

### Added

- Stylesheet variables per page: `sleeve shell --style NAME=VALUE` and `sleeve ctl display --style NAME=VALUE` (once for
  each, an empty value dropping one), `?style=NAME:VALUE;NAME:VALUE` in the URL, and `style` in the `display` command.
  They set the cover's, its animation's and the scrim's variables (`--art-*`, `--flow-*`, `--swirl-*`,
  `--lyrics-scrim*`) for that page over `~/.config/sleeve/style.css`, so backdrop's presets can pick a sharp cover or
  the swirl (its 3.1.0). Changing `--art-size` or `--art-blur` this way draws the cover again at once.

## [0.45.0] - 2026-11-22

### Added

- The lyrics stay readable over a sharp cover. sleeve measures how busy the cover is when it draws it; over a busy one a
  soft scrim in the shadow's color lies behind the lyrics area, and the text's shadow and the other lines' opacity rise
  as they do over low contrast. Over the blurred default cover nothing changes. `--lyrics-scrim` (auto, or 0 to 1) sets
  its strength, `--lyrics-scrim-blur` frosts the cover behind it, and `--lyrics-scrim-edge` sets how softly it fades out.

## [0.44.0] - 2026-11-22

### Added

- `--art-animation: sleeve-art-swirl`: Sunamu's moving background, two copies of the cover turning opposite ways and
  blended so their colors keep mixing, drawn by WebGL at about the cost of `sleeve-art-flow`. `--swirl-period`,
  `--swirl-delay`, `--swirl-size`, `--swirl-brightness` and `--swirl-timing` tune it live; the defaults are Sunamu's.
- `--art-animation: sleeve-art-swirl-css`: the same look drawn as Sunamu drew it, with CSS filters (`--swirl-blur`),
  to compare against the shader. It costs far more GPU.
- `--art-size`: the size the cover is drawn at (16 to 1024 pixels, 64 by default). With a high size and
  `--art-blur: 0`, `background: cover` shows the cover itself instead of a wash of its colors.

## [0.43.1] - 2026-11-21

### Fixed

- `just shell-install` downloads Electron's binary too. Electron fetches it only on its first run, so
  `just shell-sandbox` and `just install-shell-service` stopped with "Run just shell-install first" right after one.

## [0.43.0] - 2026-11-14

### Added

- `just install`: dependencies (`npm ci`), `~/.local/bin/sleeve` (or `$XDG_BIN_HOME`) linked to
  `src/cli/index.ts`, the `sleeved` unit written by `install-service`, then enabled and restarted
  (`install-enable`). It refuses to replace a file that is not a link. `just install-check` exits 1
  when the link, `node_modules`, or the enabled unit for this checkout is missing. The Electron
  shell stays separate, since it needs sudo once for AppArmor. `~/.shell`'s `deploy --with repos`
  runs them on each host.

## [0.42.0] - 2026-11-05

### Added

- `sleeve review <paths>` goes through doubtful files, closest match first, to accept, preview, try another candidate, skip or mark each one. `--list` only lists them.

## [0.41.0] - 2026-11-05

### Added

- Color, aligned tables and gradient bars in a terminal. `sleeve tag` has colored statuses, shortened paths, a live progress bar and a summary with each count's share; candidates in `sleeve lyrics --all` and `sleeve ctl candidates` line up with a bar for their score; `sleeve now --once` has a position bar, `sleeve cache` a found share, and `--help`, errors and warnings have color.
- `NO_COLOR` keeps the layout without color, and `FORCE_COLOR` turns it all on down a pipe. Otherwise piped output is exactly what it was, and `--json`, `sleeve line` and `--version` never change.

## [0.40.0] - 2026-11-05

### Changed

- `sleeve tag` with no network no longer defers files, which pushed them back by up to a day and counted toward taking a later provider's lyrics. A file reports `offline` with nothing recorded, three of those within a minute stop the run, and the exit status is 1.

### Fixed

- `sleeve tag` forgets deferred files that are gone from disk or in a hidden directory, which no run would ever clear.

## [0.39.3] - 2026-11-05

### Changed

- Notes on running under backdrop: since backdrop 2.50.7 it no longer resizes a `--managed` window, now that sleeve sizes it exactly (`docs/backdrop.md`).

## [0.39.2] - 2026-11-05

### Fixed

- An overlay or `--managed` window the size of a monitor is exactly that size, not 1 px short each way, which left a line of wallpaper at the right and bottom under an opaque or veiled background.

## [0.39.1] - 2026-11-05

### Changed

- Notes on running under backdrop: since backdrop 2.50.1 it resizes a `--managed` window after finding it, and its `background: auto` changes the background on most new wallpapers (`docs/backdrop.md`).

## [0.39.0] - 2026-11-04

### Added

- Say the lyrics shown are wrong or mistimed: the `x` and `t` keys, the pick panel's buttons, `sleeve ctl wrong` and
  `sleeve ctl mistimed`, and the `report` command. Wrong lyrics are never shown for that track again and the next best
  shows, or nothing when none is left, without marking the track. For mistimed lyrics other timing is tried, else the
  words stay up without times. The same lyrics are caught from any provider, including the copy in the file.
- `sleeve reports` lists what you reported. Picking those lyrics, `sleeve ctl unreport` or `sleeve reports --reset` takes
  it back.
- `sleeve tag --fix-reported` replaces reported lyrics in the files that hold them, when something else fits. A usual
  `sleeve tag` run leaves a file's lyrics alone, reported or not, and never writes reported ones.

## [0.38.0] - 2026-11-04

### Added

- `--lyrics-fade-top` and `--lyrics-fade-bottom` in `~/.config/sleeve/style.css` set how quickly the lyrics fade out from the center
  toward the top and bottom, and `--lyrics-clear-top` and `--lyrics-clear-bottom` the empty strips past that. The defaults are the
  fade as it was.

## [0.37.0] - 2026-11-04

### Added

- `just bench-gpu` measures what each background costs the GPU in the real shell, with its own placeholder track, so it needs no
  music. Results stay in `benchmarks/gpu.jsonl`, with the first measurements in it, and it shows the average of every run.

## [0.36.0] - 2026-11-04

### Added

- `sleeve shell --managed --map-below` maps the window at the bottom of the stack, so a program placing a whole-monitor window
  does not have it cover everything first.

## [0.35.0] - 2026-11-04

### Added

- `--background` sets what fills the window: `transparent`, `#rrggbb`, `#rrggbbaa`, `cover` or `cover@0.6`, on `sleeve shell`,
  `sleeve ctl display`, `?background=` and in `~/.config/sleeve/style.css`. The alpha is the background's alone, so text stays
  solid, and text colors follow what it stands on. `cover` is the same blurred cover a window shows, moving background included.

### Changed

- `sleeve ctl display --hide` hides the lyrics and the panel but keeps the background, which goes on moving.

## [0.34.0] - 2026-11-04

### Added

- `--lyrics-area` and `--now-area` (`WxH+X+Y`, in pixels or percent of the window) put the lyrics and the now-playing panel
  in part of the window, on `sleeve shell`, `sleeve ctl display` and in `~/.config/sleeve/style.css`. Text wraps and sizes
  to its area, so sleeve can cover a monitor with the lyrics in its left third.

## [0.33.0] - 2026-11-04

### Added

- `sleeve shell` opens the Electron window from anywhere, with `--now`, `--now-position` and `--lyrics-align` for its look.
- `sleeve shell --managed` opens it for a program that places it: at the geometry and with the title given, and it stacks and
  marks nothing. It takes wallpaper colors on stdin. This is sleeve's side of running as a backdrop visualizer engine; the
  contract is in backdrop's `docs/specs/sleeve.md`.
- `sleeve ctl display` changes how a page looks without a reload (`--preset`, `--position`, `--align`, `--hide`, `--show`,
  `--reset`), for one `--instance` or every page, through a new `display` protocol command (an addition; the protocol
  version stays 1).

## [0.32.0] - 2026-11-04

### Added

- Now-playing presets: `lyrics` (nothing else), `minimal` (a line with artist and title) and `full` (cover, title, artist,
  album, a clickable seek bar and the times), from `--now-preset` in `~/.config/sleeve/style.css` or `?now=` in the URL.
  The overlay still shows only lyrics and a window one line unless you choose otherwise.
- `--now-position` puts the panel at any of eight places, and the lyrics keep clear of it. `--lyrics-align` sets the
  lyrics left, center or right; `--now-scale` and `--now-margin` set the panel's size and distance from the edge.

### Fixed

- The title stays readable over a bright cover, using the text colors already worked out for it.

## [0.31.0] - 2026-11-04

### Added

- `sleeve line --between <text>` prints that text instead of an empty line while the track has synced lyrics but no
  line is playing, so a status bar can tell a gap from having no lyrics.

## [0.30.1] - 2026-11-04

### Fixed

- With `sleeve-art-flow`, a track with a cover coming after one without no longer fades in from the older cover.

## [0.30.0] - 2026-11-04

### Added

- `--art-animation: sleeve-art-flow`: the cover behind the lyrics warps slowly, drawn by WebGL at a quarter of the
  window's size. `--flow-speed`, `--flow-amount`, `--flow-detail`, `--flow-zoom`, `--flow-resolution` and `--flow-fps`
  set it from `~/.config/sleeve/style.css`, and it glides to new values rather than restarting.

### Changed

- Edits to `~/.config/sleeve/style.css` now apply to an open page within a few seconds, without a reload.

## [0.29.2] - 2026-11-04

### Changed

- sleeve is now licensed under MPL-2.0 (see `LICENSE`).
- `src/cli/index.ts` is executable, so it can be linked onto your PATH as `sleeve`.

## [0.29.1] - 2026-11-04

### Fixed

- A client subscribed to lines, such as `sleeve line`, could miss a line that came due at the moment sleeved was
  sending the one before it, and a track's last line until the next change in playback.

## [0.29.0] - 2026-11-03

### Added

- sleeve sends LRCLIB an application id when `~/.config/sleeve/lrclib-app-id` holds one, for the higher rate limit of
  a registered client-side application. Without the file nothing changes.

## [0.28.0] - 2026-11-03

### Added

- A click on a line in the window plays from that line, with the track's offset applied, in MPD or Spotify. A new
  `seek` protocol command does the same for any client (an addition; the protocol version stays 1).

## [0.27.0] - 2026-11-03

### Added

- `sleeve line` prints the line playing each time it changes, for status bars such as polybar and i3blocks, so they
  no longer need socat and jq. An empty line stands for no line. It waits for sleeved and comes back to it when it
  restarts.

## [0.26.0] - 2026-11-03

### Added

- `sleeve tag --recheck-fallbacks` asks LRCLIB again about the files written from NetEase after LRCLIB failed for a
  day, and with `--write` replaces their lyrics when LRCLIB's fit the file. Lyrics changed since, and tracks picked
  or marked since, are left alone. Files written that way are recorded from this version on.

## [0.25.0] - 2026-11-03

### Added

- Mark a track as having no correct lyrics, or as instrumental, so nothing shows for it instead of the ranking's
  wrong choice: `sleeve pick --none` or `--instrumental`, `sleeve ctl mark none` or `instrumental`, or `n` and `i` in
  the renderer's pick panel. No provider is asked, the file's own lyrics included. `sleeve tag` never writes a marked
  track, and says so when its file still has lyrics, which stay there. A pick replaces a mark; `sleeve pick --reset`
  and `sleeve ctl unpick` forget it.

## [0.24.0] - 2026-11-03

### Added

- Spotify's next track is looked up ahead, as MPD's is, so its lyrics are ready when it starts. sleeve asks
  musicman for Spotify's queue (`musicman spotify queue --format json`, which needs musicman's Spotify login)
  once per track; without it nothing changes.

## [0.23.0] - 2026-11-03

### Added

- The track's cover lies behind the lyrics in a browser and in window mode, blurred and dimmed, with the text
  colored for it. It comes from the player (Spotify's cover), the file's own picture, or a cover image beside it.
- `~/.config/sleeve/style.css` is loaded after sleeve's own stylesheet: every setting of the cover is a CSS
  variable there, including an optional slow animation (`--art-animation: sleeve-art-drift`) and its duration,
  timing, delay, iteration and direction. `?background=none` turns the cover off for one page.

## [0.22.0] - 2026-11-03

### Added

- `just install-shell-service` starts the overlay with every graphical session, as the systemd user unit
  `sleeve-shell`, after sleeved.
- `just shell --wait-backdrop SECONDS` waits that long for backdrop to come up before stacking the overlay itself;
  the unit waits 20 seconds, since i3 may start backdrop after it.

## [0.21.0] - 2026-11-03

### Added

- In a browser or window mode, the wheel scrolls back through the lyrics, which return to the current line a few
  seconds after the last turn, and a click picks a candidate in the pick panel.

## [0.20.0] - 2026-11-03

### Added

- `sleeve now` fills the current line word by word in a terminal, the words still to come dim, for lyrics with
  word times; `--estimate-words` times every line by word length. Piped output and `NO_COLOR` are unchanged.

## [0.19.1] - 2026-11-03

### Changed

- `just install-service` writes a unit that finds `node` at each start (`/usr/bin/env node`), so upgrading Node
  or switching Node managers no longer breaks sleeved; run it again once to get the new unit.
- `just shell-sandbox` installs a profile for any sleeve checkout's Electron under your home, so moving the
  checkout or reinstalling Electron no longer needs it again; run it once more to replace the old profile.
- `just shell` says how to fix a blocked sandbox instead of Electron aborting with a `chrome-sandbox` trace.

## [0.19.0] - 2026-11-03

### Changed

- Lyrics are shown and written in Latin script only. Lines in another alphabet are dropped (NetEase's uploader
  credits, album notes and translated titles in Chinese), look-alike Cyrillic and Greek letters inside Latin
  words are made Latin, and lyrics mostly in another alphabet, or a track named in one, are left out as not
  found. This applies to stored answers and picks too.
- A lookup without a duration (`sleeve lyrics -a ARTIST -t TITLE`) ranks first the lyrics for the length most
  candidates share, so the album version comes before live ones; other lengths are still offered.

## [0.18.0] - 2026-11-03

### Added

- The overlay works without backdrop: when a compositor runs, sleeve stacks it itself at the bottom, just above
  the wallpaper, or with `--position above` over every window (click-through, menus and notifications still on
  top). Before, it opened as a window whenever backdrop was not running.
- `just shell --stack auto|backdrop|self` chooses who stacks the overlay.

### Changed

- Window mode is borderless, and every sleeve window has the class `sleeve` for window manager rules.

## [0.17.0] - 2026-11-03

### Changed

- `sleeve tag` no longer waits forever for a provider that keeps failing. A file whose lyrics (or instrumental)
  a later provider has, held while an earlier one fails, takes the later provider's answer once it was first
  deferred a day ago and has been tried three times; the report says "lrclib failing since ...". Before, a file
  LRCLIB kept refusing stayed deferred however long NetEase had its lyrics.
- sleeve.db is upgraded to schema 5 (when each file was first deferred). Files deferred before the upgrade count
  from the upgrade.

## [0.16.2] - 2026-11-03

### Fixed

- A lookup made while LRCLIB's `Retry-After` holds requests back waits for the hold to end when that is at most
  5 seconds away, instead of failing at once. LRCLIB's 503s ask for a second, and in a library run every file
  looked up during that second was deferred for an hour without LRCLIB being asked: two thirds of the deferrals.
  Longer holds (a 429's) still fail at once and are asked again later.

## [0.16.1] - 2026-11-02

### Fixed

- `sleeve tag` keeps to LRCLIB's rate limit (about 90 requests a minute from one IP): its requests go one at a
  time, at least 700 ms apart, whatever `--delay` and `--jobs` say. Before, a library run sent up to 200 a minute
  and LRCLIB turned every lookup away ("429 Too many requests") until it slowed down.
- sleeve honors LRCLIB's `Retry-After`: after a 429 or 503 that says how long to wait, nothing is sent to LRCLIB
  until it has run out (with up to 30% jitter), by sleeved and `sleeve tag` alike, and a retry waits at least that
  long. Before, sleeve retried after a second whatever LRCLIB asked, which its docs say may get a client banned.

## [0.16.0] - 2026-11-02

### Changed

- Another version of a song no longer matches: titles must agree on what their suffix calls them (remix, live,
  acoustic, stripped, edit, demo and the like), so a remix does not get the original's lyrics. This applies
  everywhere lyrics are found, the overlay included.
- `sleeve tag` writes only lyrics that fit the file: within about 4 seconds of its length, the last line between
  15% and 105% of the way through. Others are reported `doubtful` and left out, and the next candidate that
  fits is taken. Your picks are written as they are.
- `sleeve tag` waits for providers in order: while LRCLIB fails for a file, NetEase's lyrics for it are held and
  the file is deferred, so an overloaded LRCLIB does not leave the library with NetEase's lyrics.

### Fixed

- NetEase's stand-in for instrumentals ("纯音乐，请欣赏", pure music, please enjoy) counts as an instrumental, not
  as one line of lyrics: `sleeve tag` leaves those files alone, and the overlay shows nothing for them.
- `sleeve tag` on a directory leaves hidden directories out, among them musicman's trash and downloads under
  the library's `.musicman`.

## [0.15.0] - 2026-11-02

### Changed

- `sleeve tag` is about three times faster: two files are looked up at once (`-j, --jobs`), `--delay` is now the
  least time between two requests to one service (300 ms) instead of a pause after every file, and LRCLIB is not
  asked a second time within a lookup when it is overloaded (it stays so for minutes; the file is deferred to a
  later run instead). Lyrics shown by `sleeve now` and sleeved still retry as before.

## [0.14.0] - 2026-11-02

### Added

- `sleeve tag PATH...` writes synced lyrics into mp3 files' `USLT` frame as LRC text, with your offset applied:
  it only says what it would write until `--write`. Synced lyrics replace the plain lyrics beets writes and fill
  empty frames; LRC a file has already stays unless `--force`, `--unsynced` writes plain lyrics where nothing is.
  Only that frame changes (every other one stays byte for byte, as musicman's contract asks), through a temporary
  file, and never over a file that changed meanwhile. Files a provider failed for are asked about again on later
  runs, after 10 minutes, then 1, 6 and 24 hours; `--delay`, `--limit`, `--retry-now` and `-v` tune a run.
  The database is upgraded in place (schema 4).

## [0.13.0] - 2026-11-02

### Added

- When LRCLIB (or another online provider) fails, as it often does under load, sleeved asks it again while the
  track plays: after 20 seconds, then 1, 3 and 10 minutes. Better lyrics that turn up replace the ones shown in
  the first fifth of the track, or at any time when nothing synced is shown; later they wait for the next play,
  already stored.

### Changed

- The lyrics show as soon as one provider has them, instead of waiting on the slowest: an overloaded LRCLIB no
  longer holds NetEase's lyrics back for several seconds.
- LRCLIB is retried once within a lookup, after a second, instead of twice over four and a half seconds.

## [0.12.0] - 2026-11-02

### Added

- Word-by-word highlighting: in lyrics with word times, each word of the current line fills as it is sung, in the
  browser and in the overlay. `?words=estimate` on the page (`just shell --estimate-words`) fills lines without
  word times too, timed by the length of each word over the line.

### Fixed

- Enhanced LRC timed by syllable ("<00:10.00>Hel<00:10.20>lo") reads as "Hello", not "Hel lo", and text before a
  line's first word time is no longer dropped.

## [0.11.0] - 2026-11-02

### Added

- The overlay's lyrics follow the wallpaper behind them: light or dark text by contrast against the colors
  backdrop samples there, with a stronger shadow and less faded lines when no color reads well over all of
  it. A new wallpaper or a dim change restyles the text in place.

## [0.10.0] - 2026-11-02

### Added

- The lyrics overlay: `just shell-install` once, then `just shell` puts the renderer on the desktop, transparent
  and click-through, just above backdrop's wallpaper and under its visualizer (`--position above` for over
  it), in a band from 15% of the monitor down to the visualizer (`--geometry`, `--monitor` to change it).
  backdrop stacks it again whenever its daemon restarts. Without backdrop running it opens as a window.
  `just shell --window` opens a plain window that remembers where it was.
- `sleeve ctl nudge|offset|pick|unpick|refresh|candidates`: one command to the running sleeved, for i3
  bindings (`bindsym $mod+equal exec sleeve ctl nudge +100`) and scripts.
- The renderer shows a short note whenever the offset changes, from any client.
- `just shell-sandbox` installs the AppArmor profile Electron's sandbox needs on Ubuntu (sudo).

## [0.9.0] - 2026-11-02

### Changed

- Stored answers, picks and offsets belong to a recording by its ISRC or Spotify id when the track has one,
  before its names and length. A pick or offset made while MPD plays a file applies when Spotify plays the
  same recording under another name, and recordings that share a name but not an ISRC are kept apart.
  What was stored before picks up the IDs of the first track that matches it by name. The database is
  upgraded in place (schema 3).

### Added

- The MusicBrainz recording id is read from a file's tags into the query (`sleeve lyrics --json` shows it),
  for providers that will look tracks up by it.

## [0.8.0] - 2026-11-02

### Added

- Lyrics for the song MPD plays next are looked up while the current one plays, so they show the moment it
  starts, LRCLIB's "server busy" retries included. It follows queue edits and random mode, and works with
  `--no-cache` too. `--no-prefetch` turns it off. Spotify has no queue to read over MPRIS, so its tracks are
  still looked up as they start.

## [0.7.0] - 2026-11-02

### Added

- The renderer: open `http://127.0.0.1:6620/` while sleeved runs for the lyrics of what plays, scrolling as
  each line comes due. Keys: `+`/`-` move the lyrics 100 ms (saved for the track), `0` removes the offset,
  `p` lists every provider's candidates to pick from (`1`-`9`, `u` back to the ranking), `r` looks the track
  up again online, `?` lists the keys. It reconnects by itself when sleeved restarts.
- sleeved serves the renderer from the sources, with no build step: TypeScript is turned into JavaScript on
  request.

## [0.6.0] - 2026-11-02

### Added

- `sleeved` (also `sleeve daemon`, `just daemon`): follows MPD and Spotify and serves what plays, with its
  lyrics, to any number of displays over a WebSocket (`ws://127.0.0.1:6620/ws`) and a Unix socket
  (`$XDG_RUNTIME_DIR/sleeve/sleeved.sock`, one JSON message per line). Displays get the lyrics once per change
  and the playback clock as it changes, and can nudge, set the offset, list candidates, pick, unpick and
  refresh. Scripts and status bars can subscribe to the current line instead. The messages are in
  `docs/protocol.md`.
- `sleeve now` shows sleeved's session when it runs, so a nudge in the terminal moves the lyrics in every
  display; `--no-daemon` (or any player, provider or store option) runs its own, `--daemon` insists on
  sleeved.
- `just install-service` writes a systemd user unit for sleeved; `just logs` follows its log.

### Changed

- `sleeve now --help` gives the defaults of `--mpris` (spotify) and `--timeout` (10 s) in the descriptions.

## [0.5.0] - 2026-11-02

### Added

- `sleeve now` follows MPD and Spotify and prints the lyrics of what plays, line by line as they come due;
  `+` and `-` move them 100 ms and save it for the track, `q` quits. `--once` prints the track, where it is
  and the current line (`--json` for scripts and status bars).
- MPD is read directly (exact position, changes as they happen, reconnecting when MPD restarts), at the
  address `--mpd`, `MPD_HOST`/`MPD_PORT` or musicman gives; the file it plays supplies its own lyrics and
  length. Spotify and other MPRIS players (`--mpris`) are read over D-Bus.
- With musicman 1.55.0 or later, a Spotify track that is in the library uses the library file's lyrics and
  tags when the lengths agree.
- A `justfile`: `just check`, `just test-file`, `just now`, `just tag` and more.

### Fixed

- Running one test file (now `just test-file FILE`) no longer runs every test file as well.

## [0.4.0] - 2026-11-02

### Added

- `sleeve pick [file] <candidate>` shows the lyrics you choose for a track from then on, by number from
  `sleeve lyrics --all` or by `provider:id`, even ones scored under the threshold; `--reset` hands the choice
  back to the ranking. A pick needs no lookups, keeps working after the provider drops the lyrics, and
  rereads local `.lrc` files so edits show.
- `sleeve offset [file] [ms]` shifts a track's lyrics later (positive) or sooner (negative) and remembers it
  for those lyrics; without a value it shows the offset, `0` or `--reset` removes it.
- `sleeve lyrics --all` numbers candidates and shows each one's `provider:id`; stderr and `--json` say when
  lyrics are pinned or offset; `--no-prefs` ignores picks and offsets.

### Changed

- `sleeve.db` moves to schema 2 (a table for picks and offsets) the first time this version opens it;
  stored answers are kept. Older versions of sleeve refuse the upgraded database.

## [0.3.0] - 2026-11-02

### Added

- NetEase Cloud Music as a lyrics source after LRCLIB (`-p netease`), covering many of LRCLIB's misses and
  "server busy" answers. Its search results are scored before lyrics are fetched, so live versions and covers
  are skipped, and credit lines at the top of its lyrics are dropped.

## [0.2.0] - 2026-11-02

### Added

- Answers from online providers, with or without lyrics, are stored in `$XDG_DATA_HOME/sleeve/sleeve.db` and
  reused instead of asking again (180 days for lyrics, 7 days for none); `--no-cache` and `--refresh` on
  `sleeve lyrics` skip or renew them, and the stderr line says when lyrics came from the store.
- `sleeve cache` shows what is stored by provider (also `--json`); `sleeve cache clear` forgets answers, for
  one provider (`-p`) or only those without lyrics (`--not-found`).

## [0.1.0] - 2026-11-02

### Added

- `sleeve lyrics [file]`: the best lyrics for a local file (from its tags) or for `--artist` and `--title`,
  printed as LRC or plain text, with `--all` to list every candidate and its score, `--json` for scripts,
  `--providers` to pick sources and `--timeout` per provider.
- Lyrics from an `.lrc` next to the file, from the file's own `SYLT`/`USLT` tags, and from LRCLIB, each a
  fallback for the others; local synced lyrics are used without going online.
- Matching that compares normalized titles and artists, the album and the duration, and rejects wrong
  versions; synced lyrics are preferred among good matches.
- Reads the audio's measured duration, ISRC and musicman's Spotify fields (`TXXX:sp_*`) from mp3 tags.
- Project outline, roadmap (TODO.md), README and agent guidance.
