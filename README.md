# sleeve

Synced lyrics for the song playing in MPD or Spotify, from several sources, shown in a window or as a
desktop overlay above [backdrop](https://github.com/njhoffman/backdrop)'s wallpaper. A restart of
[Sunamu](https://github.com/NyaomiDEV/Sunamu), whose maintainer has left it.

> **Status:** in daily use: the lyrics core, `sleeve now`, the daemon (`sleeved`) with its web renderer and the
> Electron overlay (`sleeve shell`), writing lyrics into tags (`sleeve tag`), and filling the cache ahead of
> playback (`sleeve cache fill`). What is still to do is in [TODO.md](TODO.md).

## Requirements

- Node.js 24 or later (runs the TypeScript sources directly, no build step)

## Install

```bash
git clone git@github.com:njhoffman/sleeve.git
cd sleeve
npm install
npm link        # installs the `sleeve` and `sleeved` commands
just install-service && systemctl --user enable --now sleeved   # optional: run the daemon at login
just install-docs   # optional: man sleeve, and zsh and bash completions (just install does both)
```

`just install-docs` writes the manpage to `~/.local/share/man/man1`, the zsh completion to
`~/.local/share/zsh/site-functions` (in your `fpath`) and the bash one to `~/.local/share/bash-completion/completions`.
All three are made from the program itself; `sleeve completion zsh` or `bash` prints a completion script on its own.

## Usage

`sleeve --help` lists the commands and `sleeve COMMAND --help` (or `sleeve help COMMAND`) gives one's usage, switches
and examples, as `sleeve ctl nudge --help` does for each of `sleeve ctl`'s actions and `sleeve musixmatch`'s methods.
The values switches take have pages too: `sleeve help preset` lists the presets, `sleeve help card` says what one does
and which switches take it (`sleeve help` lists every kind of value; `sleeve help preset lyrics` for a value named like a
command). The zsh completion describes every command, action and value with the same words. `man sleeve` has them all.
Every command's examples:

<!-- usage: made by sleeve from its help (just readme) -->

```bash
# Lyrics for what MPD or Spotify plays, line by line
sleeve now
# The best synced lyrics for a song, as LRC
sleeve lyrics -a Radiohead -t "Everything In Its Right Place"
# Show the playing song's lyrics a quarter second later
sleeve ctl nudge +250
# The help of sleeve ctl
sleeve help ctl
# The best synced lyrics for a song by its names, as LRC
sleeve lyrics -a Radiohead -t "Everything In Its Right Place" -d 4:11
# The best lyrics for a file, from its tags
sleeve lyrics ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3"
# Every candidate, numbered, with its ref and score, rejected ones too
sleeve lyrics ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3" --all
# Only the file's own lyrics, as text without timestamps
sleeve lyrics ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3" -p sidecar,embedded -f plain
# One record per word: start, end, line and where its time comes from
sleeve lyrics ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3" --words --json
# The track, where it is, and the current line
sleeve now --once
# The same with the lyrics, for scripts and status bars
sleeve now --once --json
# MPD only, opened here, every line filled word by word
sleeve now --no-mpris --estimate-words
# Run sleeved in the foreground, as its systemd unit does
sleeve daemon
# On another port, without the desktop notification
sleeve daemon --port 6621 --no-notify
# Only the Unix socket, for sleeve ctl, now and line
sleeve daemon --no-websocket
# The candidates found for the playing song, numbered
sleeve ctl candidates
# Show candidate 2 for the playing song from now on
sleeve ctl pick 2
# Every page shows the card panel, at the bottom left
sleeve ctl display --preset card --position bottom-left
# The running sleeved's version; exits 3 when none runs
sleeve ctl version
# The overlay on the desktop, under every window
sleeve shell
# A window the window manager places, with the card panel
sleeve shell --window --now card
# The overlay over every window, each word popping as it is sung
sleeve shell --position above --lyrics-words pop
# A tour of the page's looks, in a window of its own
sleeve demo
# 4 seconds a look, from the pop preset
sleeve demo --interval 4 --start pop
# The presets and the options that make each
sleeve demo --list
# The gallery: browse, show, restyle, rate and save presets
sleeve presets
# Every open page takes a preset, with other colors
sleeve presets apply sunamu --colors blue
# Every preset, with what it looks like
sleeve presets list
# With the variants: presets with other styles under names of their own
sleeve presets list --all
# The styles karaoke is made of, and the options that give its look
sleeve presets show karaoke
# The same over flowing colors, as JSON
sleeve presets show karaoke --background flow --json
# Every open page takes the look
sleeve presets apply sharp-turning
# With the song on a strip, and the covers in blue
sleeve presets apply sharp-turning --layout strip --background turning-blue
# On the overlay, over the wallpaper itself
sleeve presets apply karaoke --background clear
# Karaoke in blue, as a preset of your own
sleeve presets save karaoke my-karaoke --colors blue
# The same in rose, in place of it
sleeve presets save karaoke my-karaoke --colors rose --force
# The look of the page that is open
sleeve presets save-shown my-overlay
# The overlay's, in place of the one saved before
sleeve presets save-shown my-overlay --page overlay --force
# Delete it, its ratings too
sleeve presets delete my-karaoke
# Delete yours of that name: sleeve's own karaoke is back
sleeve presets delete karaoke
# The colors of karaoke, for any preset
sleeve presets save-style karaoke colors my-gold
# A color style from a setting of your own
sleeve presets save-style defaults colors my-mint --set --lyrics-color=#b8f2dc
# In place of your my-letters
sleeve presets save-style pop lettering my-letters --force
# Delete it, and the ratings given with it
sleeve presets delete-style colors my-gold
# The same for a style of the lettering
sleeve presets delete-style lettering my-letters
# Every style, by kind
sleeve presets styles
# The backgrounds alone
sleeve presets styles background
# What a color style can set
sleeve presets properties colors
# Every setting, for programs such as backdrop
sleeve presets properties --json
# The page, in your browser
sleeve presets web --open
# On a port of your choice, its address printed
sleeve presets web --port 8790
# Every stylesheet variable with its default
sleeve styles
# The same as one JSON object, for programs such as backdrop
sleeve styles --json
# An artist by Musixmatch's id
sleeve musixmatch artist.get artist_id=118
# The top tracks in the US
sleeve musixmatch chart.tracks.get chart_name=top country=us
# A track by its names
sleeve musixmatch track.get --artist Radiohead --title Creep
# The line playing, printed each time it changes
sleeve line
# The same, with a space during a synced track's gaps
sleeve line --between " "
# KIND<TAB>SUNG<TAB>REST for a bar that colors the words sung
sleeve line --split
# Show candidate 2 of sleeve lyrics --all for this track from now on
sleeve pick ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3" 2
# Candidate 1 for a track named by its artist and title
sleeve pick -a Radiohead -t Creep 1
# Let the ranking decide again
sleeve pick --reset ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3"
# Show this track's lyrics 250 ms sooner
sleeve offset ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3" -250
# 2.5 seconds later, only when Spotify plays it
sleeve offset ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3" 2.5s --player spotify
# Show the offsets
sleeve offset ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3"
# Whether the lyrics shown for this song are right and in time
sleeve check ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3"
# Ten of the doubtful and reported ones here; the next run goes on from there
sleeve check --limit 10 ~/Music/Sorted/Rated/Rock
# The same, at the offset MPD shows them with
sleeve check ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3" --player mpd
# The same as JSON
sleeve check --json ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3"
# The lyrics reported as wrong, mistimed or with wrong word times
sleeve reports
# Forget what was reported about this track
sleeve reports --reset ~/Music/Sorted/Rated/Rock/Indie-Rock/Singles/"alt-J - Ms.mp3"
# The reports as JSON
sleeve reports --json
# Go through the doubtful lyrics in these files, closest match first
sleeve review ~/Music/Sorted/Rated/Rock
# Only list them
sleeve review --list ~/Music/Sorted/Rated/Rock
# What synced lyrics would go into these mp3s; nothing is written
sleeve tag ~/Music/Sorted/Rated/Rock
# Write them into the files' tags
sleeve tag --write ~/Music/Sorted/Rated/Rock
# Replace lyrics you reported, when others fit
sleeve tag --write --fix-reported ~/Music/Sorted/Rated/Rock
# How many answers are stored, by provider
sleeve cache
# The counts as JSON
sleeve cache --json
# Forget "no lyrics" answers, so those tracks are asked again
sleeve cache clear --not-found
# Forget every NetEase answer
sleeve cache clear -p netease
# The last fills side by side: by status, by source, what each provider had
sleeve cache history
# The files whose result changed since the fill before
sleeve cache history --changes
# Look up the whole library now, word times included
sleeve cache fill ~/Music/Sorted
# Again, only the songs still without word times, and new ones
sleeve cache fill --missing ~/Music/Sorted
# The first 50 files, a line for each
sleeve cache fill --limit 50 -v ~/Music/Sorted/Rated
# Install the zsh completion, as just install-docs does
sleeve completion zsh > ~/.local/share/zsh/site-functions/_sleeve
# Install the bash completion
sleeve completion bash > ~/.local/share/bash-completion/completions/sleeve
# Install the manual page, as just install-docs does
sleeve manpage > ~/.local/share/man/man1/sleeve.1
# Read it without installing it
sleeve manpage | man -l -
```

<!-- usage end -->

The lyrics go to stdout and a line naming their source to stderr, so `sleeve lyrics song.mp3 > song.lrc`
writes a clean LRC file. The exit status is 0 with lyrics and 1 without; usage errors exit 2.

In a terminal the commands use color, aligned tables and gradient bars, and `sleeve tag` shows its progress as it runs. `NO_COLOR` keeps the
layout without color, and `FORCE_COLOR` turns it all on down a pipe. Piped output is otherwise plain, for scripts, and `--json`, `sleeve line` and
`--version` never change.

## How lyrics are found

Providers, in order:

| Provider   | Source                                              | Notes                                         |
| ---------- | --------------------------------------------------- | --------------------------------------------- |
| `sidecar`  | an `.lrc` next to the file, with the same name      | exact; needs a file                           |
| `embedded` | the file's own tags: `SYLT`, or `USLT` (LRC or text) | exact; needs a file                           |
| `lrclib`   | [LRCLIB](https://lrclib.net), free and keyless      | synced LRC, word times on many records; matches on artist, title, duration |
| `musixmatch` | [Musixmatch](https://developer.musixmatch.com)'s API, with your own key | word times on its paid plans, else synced lines; by ISRC, then artist and title |
| `netease`  | NetEase Cloud Music, no account                    | synced LRC, word times on many songs (yrc); covers many LRCLIB misses |

Local providers run first. When one of them has synced lyrics, nothing goes online (`--all` asks every
provider anyway). Online providers run in parallel, each with its own timeout (`--timeout`, 10 seconds), and
one that fails is reported without stopping the others.

Each candidate is scored from 0 to 1 against the track: title and artist after normalizing (accents, case,
punctuation, "feat." credits and same-recording suffixes such as "2009 Remaster" are ignored), the album when
both sides have one, and the duration (full marks within 2 seconds, none at 10 seconds apart). A wrong
duration, title or artist keeps a candidate under the 0.6 threshold, whatever the rest says, and so does
another version of the song: titles must agree on what their bracketed or dashed suffix calls it (remix or mix,
live, acoustic, unplugged, stripped, edit, demo, instrumental, karaoke, cover, rework, bootleg, dub, VIP), so
"Hey Now (SBMRGE Remix)" does not get the original's lyrics, while "Live Forever" and "Strobe (Original Mix)"
count as no version at all. Of the candidates that pass, synced lyrics come first, then those with word times
(since 0.89.0, whatever their score: their lines are timed closer too), then the higher score. A file's own lyrics
still come before online ones, borrowing their word times. NetEase's come last of all when LRCLIB or Musixmatch has the song with
clearly other words and neither has NetEase's, since about 2% of its lyrics are another song's (since 0.121.0).
Without a duration (`sleeve lyrics` with only `-a` and `-t`), candidates are scored against the length most of
them share, so the album version comes before live ones; another length lowers a score but never vetoes it.

A file's duration is measured from its audio, since synced lyrics are timed against what plays; musicman's
`sp_duration_ms` is the fallback. The file's ISRC and Spotify id (`TSRC`, `TXXX:sp_isrc`,
`TXXX:sp_track_id`) are read for providers that look tracks up by them: Musixmatch asks by ISRC first; LRCLIB does not.

Musixmatch is asked only with an API key of your own, from <https://developer.musixmatch.com>: put it in
`~/.config/sleeve/musixmatch-api-key` (readable only by you; a running sleeved reads it at its next lookup), or set
`MUSIXMATCH_API_KEY`, which wins over the file. Without one it is never asked (nothing is stored for it), but what it
answered before still counts, lyrics at any age, so a plan that ends keeps the word times it gave; `-p musixmatch` says
it has no key. Word times (richsync) and synced lines come only with the plans that include them: what
the plan refuses is skipped for the next best (synced lines, then the words) and not asked again until sleeved
restarts (403); a track with nothing else reports `track.richsync.get is not in the plan`. A key it does not accept reports
`the API key was refused`. A lookup costs two requests: the match, then the lyrics.

Each request is counted in sleeve.db against the plan's daily limits, Grow's by default (20,000 calls, 2,000 of them
for lyrics: the lyrics, subtitle and richsync requests). At the limit of all calls, or when Musixmatch answers 402
(its usage limit), Musixmatch is left out until 00:00 UTC; at the lyrics calls' limit, only its lyrics calls are, so
`sleeve musixmatch`'s other calls go on. Either way lookups go on with the other sources and Musixmatch's stored answers
(lyrics at any age), nothing new is stored for it,
`sleeve lyrics` says so on stderr, and `sleeve cache` shows the day's calls and the block. A 429 (too fast) is asked
again once after a pause; a second leaves Musixmatch out for 15 minutes. Every process's calls (sleeved's, `sleeve
tag`'s, `sleeve musixmatch`'s) keep one pace, 300 ms apart, through sleeve.db. Another plan's limits go in
`~/.config/sleeve/config.json`:

```json
{ "musixmatch": { "dailyCalls": 5000, "dailyLyricsCalls": 500 } }
```

`sleeve musixmatch METHOD name=value...` asks Musixmatch one of its catalogue methods for another program (musicman
keeps the metadata): `track.get`, `matcher.track.get`, `track.search`, `artist.get`, `artist.search`,
`artist.albums.get`, `artist.related.get`, `album.get`, `album.tracks.get`, `chart.artists.get`, `chart.tracks.get`,
`music.genres.get`, and `track.lyrics.analysis.get` (themes, meaning, moods, an audience rating, explicit expressions
with their place in the lyrics, moderation and religious references; Grow includes it). It prints the response's body
as JSON on one line, `null` when Musixmatch has nothing, with your key, paced and counted with the lookups' calls:
`matcher.track.get` as a match, the analysis as a lyrics call (until Musixmatch says it is not one), the rest as
calls in all. Lyrics and translations are not asked here.

```
sleeve musixmatch chart.tracks.get chart_name=top country=us page_size=10
sleeve musixmatch track.get --for spotify:7ujL8Is7FyIE8uoe4O3807
sleeve musixmatch track.lyrics.analysis.get --for isrc:USIR19100900
sleeve musixmatch track.lyrics.analysis.get --artist 2Pac --title "Brenda's Got a Baby"
```

`--for spotify:ID` or `isrc:CODE`, `--artist` and `--title`, or both, name the track for `track.get` and
`track.lyrics.analysis.get`: the Musixmatch track sleeve stored when it found the lyrics, if it fits the track as a
lookup would score it and was not reported wrong or mistimed; else the one `matcher.track.get` finds, by ISRC (one it
refuses with a 400 counts as none), then by the names, taken only when it scores as a match would. The matcher takes no
Spotify id, so one with nothing stored that fits fails, unless names come with it. It exits 0 with a body
or `null`, 1 when the call failed, 2 for a usage error, 4 without a key, 5 for a method the plan does not include
(403) and 6 at a daily limit (sleeve's count, or Musixmatch's 402; the next try is after 00:00 UTC). It stops at
three quarters of each limit, leaving the rest to the lookups, so a run over a library keeps the lyrics on screen. A failure
also goes to stderr as JSON: `{"method": ..., "status": ..., "error": ..., "until": ...}`, `status` Musixmatch's (or
the HTTP one), `until` at a daily limit.

## Stored answers

What online providers answer, found or not, is stored in `$XDG_DATA_HOME/sleeve/sleeve.db` (SQLite) and
used instead of asking again: answers with lyrics for 180 days, answers without for 7 days (and, since 0.99.0,
answers whose every candidate is the wrong song, length or script, as `sleeve cache` counts them). A track is its
ISRC or Spotify id when it has one (from the file's tags, or from Spotify), else its normalized artist and
title plus the duration asked with, within 2 seconds. So a file and Spotify share what is stored for one
recording even when they name it differently, and two recordings with the same name but different ISRCs
(a live take, a re-recording) are kept apart. Entries stored by name pick up the IDs of the first track that
matches them. Candidates are stored unscored,
so scoring changes apply to stored answers too. Failures (timeouts, "server busy") are not stored, and
local providers are never cached. `--no-cache` neither reads nor stores; `--refresh` asks again and replaces
the stored answer; `sleeve cache clear [-p provider] [--not-found]` forgets answers. Answers with lyrics past their 180
days are asked for again, but kept until the provider answers: one that cannot be asked (no key, its daily limit) still
gives them. sleeved's start and `--expired` prune only answers without lyrics.

`sleeve cache fill PATHS` looks up every mp3 under the paths as playback would (the file's own lyrics first, your
picks and marks honored, word times asked for when the lyrics have none) and stores the answers, so a song shows at
once when it plays. It writes no file. Answers already stored are read rather than asked for again, so a run that
stops (Ctrl-C, the network gone) picks up where it left off, and a provider at its daily limit (Musixmatch) is
asked on a later run. Requests are paced as for `sleeve tag` (`--delay`, `--jobs`; LRCLIB one at a time, 700 ms
apart, so a large library takes hours). It prints a line for each file that failed or that a provider failed for
(all of them with `-v`) and the counts: `words`, `lines`, `unsynced`, `instrumental`, `none`, `offline`, `skipped`,
`failed`. A file a provider failed for (a timeout, a server error) is counted by what the others found, and the run
ends saying how many such files there were: what the failed provider would give is not stored, so running it again
asks only those.

Each fill is kept in `sleeve.db`, with what it found for every file: the status, the source shown, the provider whose
word times were laid over it, and what each provider asked had (`words`, `lines`, `unsynced`, `instrumental`,
`rejected` for lyrics that did not fit, `none`, `failed`, `offline`, or `limited` when its daily limit left it out; a
provider not asked, as when the file's own lyrics sufficed, has nothing). `sleeve cache history` shows the last five
runs side by side (`-n` for more), each count with its change from the run before, to follow the sources over time;
`--changes [RUN]` lists the files whose result changed from the last run before it over the same paths (for the
latest run, or RUN), with a count of each move (`lines -> words: 30`). Files new to the library or gone from it count only between two runs through the same
paths that ran to the end without `--limit`. Both take `--json`.

## What plays

`sleeve now` follows MPD and Spotify at once and shows lyrics for the active one: the one playing (Spotify
when both are, as musicman decides), else the one paused last. Each line prints as it comes due; `+` and `-`
move the lyrics 100 ms later or sooner and save it for the track (as `sleeve offset` does), `q` quits. In a
terminal, a line with word times is drawn in place as it is sung, the words still to come dim; `--estimate-words`
does that for every line, timing the words by their length. Piped output and `NO_COLOR` get plain lines.

- **MPD** is read through its own protocol: exact elapsed time, and changes (play, pause, seek, next song) the
  moment they happen. Its address comes from `--mpd`, then `MPD_HOST`/`MPD_PORT`, then musicman, then
  `localhost:6600`; the file playing is found under `--music-dir` or musicman's library directory, so its
  `.lrc`, its own tags and its measured length are used.
- **Prefetch:** while a song plays, the lyrics for the one MPD has queued next are looked up, so they are ready
  when it starts; `--no-prefetch` turns that off. MPRIS has no queue, so for Spotify sleeve asks musicman
  (`musicman spotify queue --format json`, which holds the Spotify login) once per track; without musicman, or
  without its Spotify login, Spotify's tracks are simply not prefetched.
- **Spotify**, its app or Soloist (Spotify's Connect receiver, as the MPRIS player `soloist`), or any MPRIS player
  (`--mpris spotify,vlc`), is read over D-Bus: its track, play state and
  position, read again on every change and seek and every 5 seconds while playing. `--no-mpd` and
  `--no-mpris` leave one side out. A name with `*` or `?` (`--mpris 'spotify,firefox*'`) is for players whose bus
  name changes every run (`org.mpris.MediaPlayer2.firefox.instance_1_88`): it follows the newest one running, then
  the next newest when that goes, and is called by the name without the wildcard (`firefox`, also in config.json's
  `latency`).
- **musicman**, when installed (1.55.0 or later), tells sleeve where MPD and the library are
  (`~/.local/state/musicman/paths.json`) and which library file a Spotify track is. The file's lyrics and tags
  are used if its length is within 2 seconds of Spotify's, since a different master would put them out of
  time. Without musicman, Spotify tracks are looked up online only.

## The daemon

`sleeved` (or `sleeve daemon`, `just daemon`) follows the players as `sleeve now` does, takes the same player,
provider and store options, and serves what plays to any number of displays: over a WebSocket at
`ws://127.0.0.1:6620/ws` for the browser renderer and the Electron shell, and over a Unix socket at
`$XDG_RUNTIME_DIR/sleeve/sleeved.sock`, one JSON message per line, for scripts and status bars. It sends the
lyrics once per change and the playback clock as it changes, and each display works out the current line;
nudges, picks and refreshes go the other way. [docs/protocol.md](docs/protocol.md) has the messages.

While sleeved runs, the address `sleeve ctl page` prints (`http://127.0.0.1:6620/#token=...`) shows the lyrics in a
browser, scrolling as each line comes due. The WebSocket takes commands, so it wants a token that sleeved keeps in
`$XDG_RUNTIME_DIR/sleeve/token` (readable by you alone, the same until a reboot) and says only over its Unix socket:
the shell and `sleeve demo` find it there, and a page given it once keeps it. `--no-token` lets any client in, every
user of the machine with it.
`+` and `-` move them 100 ms (saved for the track), `0` removes the offset, `p` lists every provider's
candidates to pick from (by number or a click), `r` looks the track up again online, and `?` lists the keys.
The wheel scrolls back through the lyrics; a few seconds after the last turn they return to the current line.

Behind the lyrics lies the track's cover, blurred and dimmed, with the text colored for it as over the overlay's
wallpaper. It comes from the player (Spotify's cover over MPRIS), the file's own picture, or a `cover`, `folder` or
`front` image beside the file. It is a 64-pixel canvas stretched over the window, so held still it costs next to
nothing per frame; `--art-size` draws it larger (up to 1024), and with `--art-blur: 0` the cover itself shows. Everything about it is a CSS variable you can set in `~/.config/sleeve/style.css`, which the page
loads after its own. Edits apply to an open page within a few seconds, with no reload:

```css
:root {
  --art-animation: sleeve-art-flow;   /* none (default), sleeve-art-flow (the cover warping, WebGL), sleeve-art-swirl (two covers turning, WebGL),
                                         sleeve-art-swirl-css (the same in CSS), sleeve-art-drift (slow turn), sleeve-art-breathe (slow zoom) */
  --flow-speed: 1;                    /* also --flow-amount, --flow-detail, --flow-zoom, --flow-resolution, --flow-fps */
  --swirl-period: 60;                 /* also --swirl-delay, --swirl-size, --swirl-brightness, --swirl-timing, --swirl-blur, --swirl-tint */
  --art-soft: 0;                      /* soft focus with the two WebGL looks; also --art-soft-second, -to, -period, -phase, -repeat, -shape, -edge, and --swirl-blend */
  --art-size: 64;                     /* the cover's side in pixels: higher is sharper */
  --art-fit: contain;                 /* also the whole cover, sharp, beside the lyrics; also --art-fit-position, -margin, -radius, -shadow */
  --lyrics-scrim: auto;               /* a soft layer behind the lyrics, auto by how busy the cover is; also --lyrics-scrim-blur, --lyrics-scrim-edge */
  --art-duration: 120s;               /* for drift and breathe; also --art-timing, --art-delay, --art-iteration, --art-direction */
  --art-opacity: 0.6;                 /* also --art-dim, --art-saturation, --art-scale, --art-blur, --art-fade, --art-release */
  --art-background: on;               /* off: no cover */
}
```

`sleeve-art-flow` glides to new settings from where the picture is, where changing a CSS animation restarts it. On an
Iris Xe at about 1.5 megapixels it took 5 to 6% of the GPU's render time, against about 2% for the still cover and 9%
for `sleeve-art-drift`; `--flow-resolution` is what matters most. Without WebGL 2 the cover stays still.
`sleeve-art-swirl` is Sunamu's background: two copies of the cover turning opposite ways, the second trailing by
`--swirl-delay`, blended by exclusion, so their colors keep mixing into new shapes. Its defaults are Sunamu's. The
shader draws it from the small blurred cover at about the flow's cost; `sleeve-art-swirl-css` draws it as Sunamu did,
with CSS filters on two full-size images, which costs far more and is there to compare the two. Sunamu also multiplies
each copy with its `--color-bg`, the cover's dark vibrant color; `--swirl-tint: cover` tints
both swirls with that color's hue at full strength (sleeve works the color out as node-vibrant does, then scales it so
its brightest channel is full, since a dark cover's dark vibrant can be near black), and `--swirl-tint: #rrggbb` uses a
color of your own as given.
Both WebGL looks take a soft focus, a blur made while drawing, so it can move and differ over the picture: `--art-soft: 1`
with `--art-soft-to: 0` comes into focus and melts again every `--art-soft-period` seconds (`--art-soft-repeat: once` does it
once a song), `--art-soft-second: 0` keeps the swirl's second copy sharp over a soft first one, and `--art-soft-shape: rim`
is soft in the middle, under the lyrics, and sharp around them. Give it a sharp cover to start from (`--art-blur: 0`,
`--art-size: 1024`, `--flow-resolution: 0.5`). `--swirl-blend` picks how the two copies mix.
On a GTX 960 at 2560x1440 that took at most 0.36 ms of the GPU a frame, about 1% at 30 frames a second.
`--art-fit: contain` adds the whole cover, sharp and uncropped, over whatever background is set (the still cover, the
flow or the swirl): in the larger free side beside the lyrics area, or the middle of the window when neither side is a
fifth of it, as large as the space takes less `--art-fit-margin`. `--art-fit-position` (`left`, `center`, `right`)
places it by hand.
Over a sharp cover the lyrics get a scrim: a soft layer in the shadow's color behind the lyrics area, as strong as the
cover is busy (none over the blurred default), and the shadow and the other lines grow stronger with it, as they do
over low contrast. `--lyrics-scrim` sets its strength by hand, and `--lyrics-scrim-blur` frosts the cover behind it.
What shows besides the lyrics is a preset, set the same way, with the panel at any of nine places; the lyrics keep clear
of it, except in the `center`, where `--now-area` and `--lyrics-area` keep the two apart. `lyrics` shows nothing else,
`minimal` a line with artist and title, `full` the cover, title, artist, album, a seek bar you can click, and the times,
`card` the same with a large cover and the text beneath it, and `strip` title, artist, seek bar and times on one line
across its area, along the top edge for a `top-*` position and the bottom one otherwise. Those three badge how the
lyrics are timed by the times: `words` (word times, their own or borrowed), `words est.` (`?words=estimate`), `lines`
or `unsynced`; the source line under the title says where the word times come from. All of them grow with
`--now-scale`. The overlay shows `lyrics` and a window `minimal` unless you say otherwise:

```css
:root {
  --now-preset: full;            /* lyrics, minimal, full, card or strip */
  --now-position: bottom-left;   /* top-left (default), top-center, top-right, center-left, center, center-right, bottom-left, bottom-center, bottom-right */
  --lyrics-align: center;        /* left (default), center or right */
  --lyrics-direction: vertical;  /* vertical (default, line under line) or horizontal (the whole song in one row, right to left; below) */
  --lyrics-words: pop;           /* words being sung: fill (default, a sweep), word (each lit whole), pop (lit, the one sung lifts), underline (a bar sweeps under the line) or none (whole lines) */
  --lyrics-count-in: 3s;         /* after 5 s or more without singing, three dots over the next line fill in turn over its last 3 s: or 2.5s, 800ms, off */
  --lyrics-word-ease: linear;    /* how fill and underline move through a word: linear (default, steady), ease-out (quick, then slowing), ease-in-out (slow at both ends) or steps (a jump per two letters) */
  --lyrics-word-effects: pulse trail; /* effects over the word style, any of them (below); none (default) for none */
  --now-scale: 1;                /* the panel's size; also --now-margin */
  --lyrics-fade-top: 20%;        /* how far the lyrics take to fade out toward the top, in percent of their height; lower is quicker */
  --lyrics-fade-bottom: 24%;     /* the same toward the bottom; also --lyrics-clear-top (8%) and --lyrics-clear-bottom (0%), the empty strips past them */
  --lyrics-scale: 1;             /* the lyric text's size, over what the area's width gives it */
  --lyrics-color: auto;          /* the current line and the words sung: auto (light or dark by what is behind), #rrggbb or a gradient */
  --lyrics-color-coming: auto;   /* the lines and words still to come: auto (the color above, faded), a color or a gradient, as given */
  --lyrics-sung-color: auto;     /* the current line's words as they are sung: auto (--lyrics-color), a color or a gradient, as given */
  --lyrics-sung-glow: 0px;       /* a glow around the words sung in their color, this wide */
  --lyrics-backing-size: 0.8em;  /* backing vocals, the parts of a line in parentheses: smaller (1em: as the line) */
  --lyrics-backing-opacity: 0.7; /* and dimmer (1: as the line) */
  --lyrics-weight: 700;          /* every line's weight; also --lyrics-current-weight for the current line alone */
  --lyrics-current-glow: 0px;    /* a glow around the current line in its color, this wide */
  --lyrics-current-color: auto;  /* the current line: auto (--lyrics-color), a color or a gradient; the words sung follow it */
  --lyrics-word-color: auto;     /* the word being sung, in every --lyrics-words style: auto (the sung color), a color or a gradient */
  --lyrics-word-glow: 0px;       /* a glow around the word being sung, this wide: a little on the line and a lot here stands it out */
  --lyrics-word-scale: 1;        /* the word being sung's size against the line's (it grows in place, over the spaces beside it) */
  --lyrics-word-lift: 0em;       /* and how far it rises */
  --lyrics-pulse-glow: 14px;     /* the glow pulse flashes with */
  --lyrics-swell-size: 0.2;      /* how much swell grows a word held long */
}
```

Each part has an opacity of its own, 0 to 1 (or a percentage), all 1 by default: `--lyrics-opacity` (the lyrics
whole), `--lyrics-current-opacity`, `--lyrics-coming-opacity` and `--lyrics-past-opacity` (the current line, those to
come and those sung), `--lyrics-glow-opacity` (the current line's, the sung words' and the sung word's glows),
`--lyrics-background-opacity` and `--background-opacity` (the lyrics' and the window's background: a color's alpha or
the cover's, times this; a `cover` becomes `cover@` this, over what is behind the window), and `--now-opacity`,
`--now-cover-opacity` and `--now-text-opacity` (the panel whole, its cover, its text with the seek bar and times).
`--lyrics-backing-opacity` is the backing vocals', above. Since 0.100.0 also `--lyrics-sung-opacity`, `--lyrics-word-opacity`
and `--lyrics-ahead-opacity` (the current line's words sung, the one being sung and those to come),
`--lyrics-effects-opacity` (the word effects), `--lyrics-translation-opacity`, `--lyrics-count-in-opacity`,
`--lyrics-message-opacity`, `--lyrics-shadow-opacity` (the text's shadow), `--art-fit-opacity` (the whole cover), and the
panel's parts one by one: `--now-title-opacity`, `--now-artist-opacity`, `--now-album-opacity`, `--now-source-opacity`,
`--now-seek-opacity`, `--now-track-opacity` (the bar behind what has played), `--now-times-opacity`, `--now-badge-opacity`,
`--now-shadow-opacity` and `--now-background-opacity`.

Softer backings, since 0.79.0: `--lyrics-background-shape: ellipse` makes the lyrics background (and the scrim) the
largest ellipse in the lyrics area, fading out over `--lyrics-background-edge` (`40%` is soft);
`--lyrics-background-blur: 8px` blurs what shows behind it, the window's cover, frosted (it costs the GPU every frame;
the pool's own cover is blurred by `--lyrics-art-blur`, for nothing); and `--lyrics-halo: 0.5` backs each row of every
line with a soft pill in the shadow's color, that strong, reaching `--lyrics-halo-size` (`0.35em`) past the text and
fading over twice that: a backing that hugs the words, cheap, and the only one that works on the overlay over any
wallpaper.

`sleeve styles` (since 0.102.0) prints every stylesheet variable a page takes with its default, `--json` for programs.

Since 0.100.0 the lyrics background blends into what is around it, and the panel's backing takes the same names as
`--now-background-*`:

| Name | What it does |
| --- | --- |
| `--lyrics-background-gradient` | a CSS gradient over its fill, with any stops; the text's colors count its `#rrggbb(aa)` ones; since 0.102.0 it shows with no `--lyrics-background` too |
| `--lyrics-background-mask` | its fade drawn by hand: `linear-gradient(to right, #000 45%, transparent)` |
| `--lyrics-background-falloff` | how the edge fades, `linear` or `smooth` (no visible line where the fade starts) |
| `--lyrics-background-shadow` | a drop shadow, `0 16px 48px #000000c0`, or a glow in a light color |
| `--lyrics-background-inner-shadow` | a shadow inside its edges, `0 0 80px 10px #000000a0` |
| `--lyrics-background-border` | `1px solid #ffffff30` |
| `--lyrics-background-blend` | the lyrics background alone, since 0.101.0: a CSS blend mode with the window behind it (`multiply`, `screen`, `soft-light`); no blur with it |
| `--lyrics-background-saturate`, `-brightness` | with `--lyrics-background-blur`, for what shows through: frosted glass |

The lyrics fade out with their background: behind an ellipse (or a mask by hand) they are gone by its edge, starting
`--lyrics-mask-edge` in from it (`auto`: `25%`, or the background's own edge when that is more). `--lyrics-mask: on` does the same in a rectangle,
`off` in none. `--lyrics-margin` (`8cqw`, the space at either side) keeps lines inside an ellipse, and `--lyrics-anchor` (`42%`) sets how far down the line sung stands.

The lettering, since 0.100.0: `--lyrics-font` and `--now-font` (names without quotes: `Georgia, serif`), `--lyrics-font-style`,
`--lyrics-case` (`uppercase`), `--lyrics-letter-spacing` and `--now-letter-spacing`, `--lyrics-line-gap`, `--lyrics-outline`
(`3px #000000a0`), `--lyrics-rest-scale` and `--lyrics-rest-blur` (every line but the one sung), `--lyrics-current-background` (a
plate behind the line sung: a color or a gradient), and `--lyrics-tilt` (`25deg`: the lyrics leaning back into the distance).
Also `--art-vignette` (0 to 1, the cover darker toward its corners), and for the panel's cover `--now-cover-radius`,
`--now-cover-shadow` and `--now-cover-spin` (`8s` a turn while it plays; with a radius of `50%`, a record).

The panel has a look of its own, since 0.80.0: `--now-text-scale` and `--now-cover-scale` (over `--now-scale`),
`--now-color` (title and artist) and `--now-color-dim` (album, source, seek bar and times), `#rrggbb` or `auto`,
`--now-glow` (`0px`), `--now-weight` (`400`) and `--now-title-weight` (`600`), and a backing: `--now-background`
(`none`, `#rrggbb` or `#rrggbbaa`; the text's auto colors are worked out for it), `--now-background-padding`
(`0.75em`), `--now-background-radius` (`8px`), `--now-background-edge` (`0px`, a hard edge) and
`--now-background-shape` (`rect` or `ellipse`). Since 0.82.0 the panel also takes a halo like the lyrics':
`--now-halo` (0 to 1, `0` none) behind each line of its text and the times, reaching `--now-halo-size` (`0.35em`).

`--song-fade` (`800ms`; `0` for the cut, since 0.81.0) eases a change of song: the panel dips out and back, its text
and cover swapped at the bottom of the dip, its colors ease over the same time, and the new song's lyrics fade in over
half of it. The window's cover crossfades on its own, over `--art-fade`.

`--motion` (`auto`, since 0.112.0) keeps the page still when the system asks for less motion (`prefers-reduced-motion`; on
Linux, the desktop's animations turned off): no cover animations or spin, only the word effects that fade (`pulse`,
`trail` and those that do not move), and the lyrics cut from line to line (the row of
`--lyrics-direction: horizontal` still runs on with the song). `full` moves whatever the system says, `reduced` never does.

`--lyrics-word-effects` (`?lyrics-word-effects=`, `sleeve ctl display --word-effects`) stacks effects on any word
style, spaces or commas between. Each is timed by the word's own start and length, so a slow held word moves slowly and a
quick run snaps, and each follows pausing and seeking:

- `pulse`: the word flashes to the word color with a glow as it starts, then settles to the sung color, as fast as the word goes.
- `ripple`: an echo of the word in the word color spreads out from it and fades.
- `flicker` (since 0.101.0, as the next three): the word flickers on like a neon tube.
- `jitter`: the word shakes as it starts.
- `type`: the words come in only as they are sung; with `--lyrics-word-ease: steps`, as if typed.
- `focus`: the other lines blur more the further they are from the one sung.
- `wave`: the word's letters rise and settle one after another while it is sung.
- `swell`: a word held long grows while it is held (a quick one does not).
- `spotlight`: the other lines dim and blur, and the current line's other words dim while one is being sung.
- `bounce`: a ball hops over the line, landing on each word as it starts, higher for a longer hop.
- `rise`: the words still to come sit lower and fainter, and rise into place as each starts.
- `trail`: the words just sung keep a glow that fades after them.

Each of the three also takes a gradient: 2 to 4 `#rrggbb` stops, left to right across each row of a line, with an angle
first for another direction (`--lyrics-color: #ff9a8b #ff6a88 #ff99ac`, `--lyrics-sung-color: 135deg #a18cd1 #fbc2eb`).
A sung gradient sweeps in with `fill`, lights words with `word` and `pop`, and colors `underline`'s bar, each word
showing the part of its row's gradient it sits under. Backing vocals keep their size but not their fainter color in a
gradient.

A fixed `--lyrics-color` is kept whatever is behind it; the shadow takes the one of light and dark further from it, and
grows as its contrast falls, as it does for the colors worked out. With several fixed colors, the one that reads worst
decides, every stop of a gradient counted.

`--lyrics-area` and `--now-area` (`WxH+X+Y`, in pixels or percent of the window, so `33%x100%+0+0` is the left third) put them in
part of the window, with text wrapped and sized to its area. `--lyrics-area: none` leaves the lyrics out altogether, for a page that
shows only the panel or the cover. `--background` fills the window: `transparent`, `#rrggbb`, `#rrggbbaa`,
`cover` or `cover@0.6`, where the alpha is the background's alone and text stays solid. `artist` and `artist@0.6` show a wide
picture of the artist in the cover's place, as musicman keeps them (`musicman artists`), and the cover when there is none;
`--now-art: artist` puts the artist's portrait in the panel's cover place.

`--lyrics-background` lays something behind the lyrics area alone, over whatever the window shows: `none` (the default),
a veil (`#rrggbb`, `#rrggbbaa`), or the cover (`cover`, opaque over the page's own color, or `cover@0.6` over the window).
Its edge fades in over `--lyrics-background-edge` (a hard edge at `0%`), and `--lyrics-background-radius` rounds it. Its
cover is a layer of its own, sized by the lyrics area, with the window's `--art-*`, `--flow-*` and `--swirl-*` unless a
`--lyrics-art-*`, `--lyrics-flow-*` or `--lyrics-swirl-*` of the same name says otherwise: a sharp cover behind the lyrics
over a blurred one in the window is

```css
:root {
  --lyrics-background: cover;
  --lyrics-art-size: 512;
  --lyrics-art-blur: 0;
  --lyrics-art-scale: 1;
  --lyrics-background-radius: 12px;
}
```

With `--lyrics-direction horizontal` (`direction` in a display change, `--direction` for `sleeve ctl display`) the
lyrics run as a ticker: the whole song in one row, each line on one line with `--lyrics-row-gap` (2.5em) between them,
moving right to left so the word being sung stays at one point across the lyrics' width: a third in for `left`, the
middle for `center`, two thirds in for `right` (`--lyrics-align`). Words with times (or estimated ones) pass the point as
they are sung; a line without word times passes it at an even rate until the next line, and the row glides across the
gap between lines. The row's sides fade over `--lyrics-fade-side` (10%) in place of the top and bottom fades. Word
styles and effects work as on lines; the wheel scrolls the row. A strip of the window suits it best, e.g.
`--lyrics-area 100%x30%+0+70%`.

A cover in one place costs one layer, as before; only with both does a second one draw, its own shader included when
it has one. The lyrics get colors for what they stand on, while the panel keeps the window's, and a lyrics background
stands in for the scrim.

`?now=full&now-position=bottom-left&lyrics-align=center&lyrics-direction=horizontal&lyrics-words=pop&lyrics-word-ease=ease-out&lyrics-area=...&background=...&lyrics-background=...` in the URL does the same for one page and wins over the
stylesheet, and `?style=--art-animation:sleeve-art-swirl;--art-size:512` sets the cover's, the animation's and the lyrics' variables
(`--art-*`, `--flow-*`, `--swirl-*`, `--lyrics-*`, `--now-scale`, `--now-margin`, the opacities above) over it. On the overlay the seek bar only shows, since the overlay takes no mouse.

`src/renderer/style.css` lists every variable with its default; `?background=none` in the URL turns the cover off
for one page. The overlay never shows a cover.
The page is served from
the sources (sleeved strips the TypeScript types as it sends each file), so there is nothing to build.

Lyrics with word times fill word by word as they are sung: LRCLIB's word-synced records (since 0.59.0; many
popular songs have one now), Musixmatch's (with your key, 0.60.0), NetEase's (0.88.0; about 40% of songs, and
there its lines are timed from the words, closer than its LRC) and enhanced LRC, such as a word-timed `.lrc` next
to the file. When the lyrics shown are synced without words (the file's own tags, a pick), LRCLIB, Musixmatch and
NetEase are asked for words too, and theirs are laid over the lines shown, which keep their own text and times:
lines are matched word by word, so a source that writes "Pullin' your" for "Pulling the", or adds a backing "(ooh)",
still lends its times, and a word only one side has is timed between its neighbours. The lyrics show at once and fill
word by word when the words arrive. `sleeve lyrics --json` names the lender as `wordsFrom`. For the rest,
`http://127.0.0.1:6620/?words=estimate` fills every line that way, spreading the line's time over its words by their
length, with a pause after punctuation and the last word held longer. Measured against 500 songs with real word times
(`just bench-words`), half the words start within 0.2 s of where they are sung and 78% within 0.5 s; it still runs ahead
of long held notes.

### The overlay

`just shell-install` installs Electron into `shell/` (about 100 MB, apart from the rest). `just shell` then
shows the lyrics on the desktop: a transparent, click-through window just above backdrop's wallpaper and under
its visualizer, from 15% of the monitor down to where the visualizer starts. i3 never manages it, so it is on
every workspace and under every window, as the visualizer is. backdrop stacks it again when its daemon
restarts. Options: `--position above` (over the visualizer), `--geometry 1200x500+360+200`, `--monitor
HDMI-1`, `--url`, `--estimate-words` (the page's `?words=estimate`). The text color follows the wallpaper: backdrop samples the colors behind the overlay, and the
lyrics turn light or dark by contrast against every part that covers a tenth of it, with a stronger shadow when
no color reads well over all of it (a picture half dark, half bright).

Without backdrop, sleeve stacks the overlay itself, as long as a compositor (picom or the like) runs to make it
transparent: at the bottom, just above the root window's wallpaper, from 15% to 85% of the monitor (as `xrandr
--listactivemonitors` names it). There `--position above` puts it over every window instead, raised again
whenever a window maps or is restacked over it; menus, launchers and notifications stay over it, and it never
takes a click. The text keeps its shadow, since nobody samples the wallpaper. `--stack self` stacks it this way
even when backdrop runs, and `--stack backdrop` refuses to start without backdrop. With no compositor either, it
opens as a window.

`just install-shell-service` starts the overlay with every graphical session: a systemd user unit
(`sleeve-shell`) that runs after sleeved and waits up to 20 seconds for backdrop (`--wait-backdrop`), since i3
may start backdrop after it; its extra arguments go to the shell (`just install-shell-service --position above`).
Enable it with `systemctl --user enable --now sleeve-shell`. It needs the sandbox profile first (`just
shell-sandbox`), or `--no-sandbox`.

`just shell --window` opens a borderless window that the window manager moves and sizes, and that remembers
where it was. Its class is `sleeve`, for rules such as i3's `for_window [class="sleeve"] floating enable`.

Ubuntu's AppArmor blocks the user namespaces Electron's sandbox needs, so `just shell` stops and says so.
`just shell-sandbox` installs a profile that allows them for a sleeve checkout's Electron anywhere under your
home, so it survives moving the checkout and reinstalling Electron (it asks for sudo, once); `just shell
--no-sandbox` runs without the sandbox instead.

`sleeve shell` opens the same window from anywhere once `sleeve` is on your `PATH`, with the same options, plus `--now`,
`--now-position`, `--lyrics-align`, `--lyrics-direction`, `--lyrics-words`, `--lyrics-word-ease`, `--lyrics-word-effects`, `--lyrics-area`, `--now-area`, `--background` and `--lyrics-background` for its look, and `--style NAME=VALUE` (once for each) for those variables. `sleeve shell --managed` is for a program that places the window itself:
backdrop's sleeve engine, as promised in its `docs/specs/sleeve.md`. Such a window stops when its stdin, a pipe or a
socket, ends, so it goes with the program that started it even when that is killed. `sleeve ctl display` changes a page's look
live (`--preset`, `--position`, `--align`, `--direction`, `--words`, `--word-ease`, `--word-effects`, `--lyrics-area`, `--now-area`, `--background`, `--lyrics-background`, `--style NAME=VALUE`, `--hide`, `--show`, `--reset`, `--replace`), for one `--instance` or for every page.
`--style` merges name by name with the last change, and an empty value (`--style --art-size=`) drops one. A change
stands over the options the page started with; with `--replace` it stands instead of them, so what it leaves out goes
back to the defaults rather than to the start options (it drops the change before it, later ones merge over it, and
`--reset` brings the start options back), which lets a program switch between whole looks without restarting the page.

`sleeve demo` shows what the page can look like without sleeved or a song playing: it runs a server of its own on a
free port, over what MPD or Spotify plays while that has synced lyrics, else over a song written for it (a time for every word, held notes, gaps for the count-in, backing vocals) and a
cover it draws, and opens the shell's window on it. Every 20 seconds (`--interval`) the next preset
shows: the panels and where they stand, every word style, ease and effect, the window's backgrounds and the cover's
animations, the lyrics' own background, and the stylesheet variables that change the most. A card in the corner names
the preset and gives the settings that make it, those that differ from a window's defaults, as `sleeve shell` options
to copy. Left and Right step through the presets, in the window or in the terminal it runs in, Space pauses, `s`
switches between what plays and the demo's song, and the one chosen then stays, `i` hides the card and `q` quits. `--list` prints the presets, `--start` picks the first by name or number,
`--browser` prints the page's address instead of opening the window, and `--user-css` loads your own stylesheet too.

The demo, the gallery and the preset page all follow your players, through sleeved while it runs (without it, with the same
players, stored answers, picks and offsets): music that starts is switched to as soon as its synced lyrics are in, and the demo's song comes back 5 seconds after it
stops, or at once for a song without them.

`sleeve presets` in a terminal is a gallery of those looks (it needs fzf 0.77 and curl; piped, it prints the list). Enter
shows the preset under the cursor in a window, over what plays or the demo's song, and the next one takes its place there. Tab picks a
kind of style and Shift-Left and Shift-Right step through its styles; Alt-1 to Alt-3 rate the look, Alt-0 hides it, Alt-s
saves it as a preset of your own (Alt-d deletes one), Ctrl-o puts it on the overlay and Ctrl-d starts a tour. The preview
has every key, what makes the look, and what it costs in GPU and CPU. Your presets are JSON files in
`~/.config/sleeve/presets`, which `sleeve presets save` and `delete` write and remove too; the ratings are in `sleeve.db`.
A style of your own, which any preset can take, comes from the preset page or from `sleeve presets save-style`: what a preset
has of one kind, with settings of yours over it (`--set --lyrics-color=#b8f2dc`). `delete-style` deletes it. `sleeve presets
save-shown NAME` saves what a page shows now: the options it started with and every `sleeve ctl display` change since. A look put on
the open pages with `sleeve presets apply` or from the gallery or the preset page outlasts a restart of sleeved, until
`sleeve ctl display --reset`; windows backdrop places have only what backdrop sends them.

`just preset-videos` records a clip of each preset, yours too, into `~/Videos/sleeve`: 12 silent seconds of the demo's song, all
of them in about ten minutes, or some with `--look NAME`. It needs Chrome and ffmpeg.

`sleeve presets web --open` (or `Alt-e` in the gallery) is the same on a web page, with a control for every setting a look has:
change the preset until it is yours, see it drawn as you do, then save it, put it on the overlay with Apply to open pages, or copy
it as `sleeve shell` options. Changes not saved stay with their preset while you look at others. The address it prints opens the
page once, within a minute; run it until Ctrl-C.

`sleeve presets apply` gives a look to the overlay or window you have open: `sleeve presets apply sharp-turning`, until `sleeve ctl display --reset`. Each is made of a style of five kinds, and any of them can be swapped:
`--layout` (where the lyrics and the song stand), `--background`, `--colors`, `--lettering` and `--words` (how the words
move). `sleeve presets styles` lists the styles, and `sleeve presets show NAME` what a preset is made of, with the
`sleeve shell` options that give the look. Most looks cover the wallpaper; `--background clear` lets it show.

The overlay takes no keys, since clicks and keys go to the windows under it. `sleeve ctl` sends sleeved one
command and prints the outcome, for i3 bindings. It exits 0 when done, 1 when sleeved could not do it or takes the
connection but does not answer within 10 seconds, 2 on a usage error and 3 when sleeved is not running:

```
bindsym $mod+equal exec --no-startup-id sleeve ctl nudge +100
bindsym $mod+minus exec --no-startup-id sleeve ctl nudge -100
bindsym $mod+0     exec --no-startup-id sleeve ctl offset reset
bindsym $mod+r     exec --no-startup-id sleeve ctl refresh
bindsym $mod+space exec --no-startup-id sleeve ctl tap
```

`sleeve ctl nudge`, `offset` and `tap` save the offset for the player playing (`mpd`, `spotify`) alone; `--shared`
saves the one every player without its own uses instead. `sleeve ctl offset reset` forgets the player's own, falling
back to the shared one, and `sleeve ctl offsets` lists every one stored for the track (`--json` for scripts). The rofi
applet `lyrics` (in the dotfiles' rofi config, `rofi-menu lyrics`) does all of it from a menu, along with picking other
lyrics, reporting or marking them, looking up again and the player's latency (below).

`sleeve ctl version` prints the running sleeved's version (`--json` with this sleeve's beside it), so a script can tell
one not restarted after an upgrade; it exits 3 when none runs. Every `sleeve ctl` exits 1 when sleeved takes the
connection but does not greet within 10 s, or does not reply to the command within 30 s.

`sleeve ctl tap` (and Space in the window), pressed as a line or word starts in the song, moves the lyrics so the start
shown nearest that moment lands on it, and saves the offset for the track: one press instead of many 100 ms nudges.
It counts from when the key was pressed, not from when the command reached sleeved, and finds nothing more than 10 s
away.

`sleeve ctl candidates` lists every provider's lyrics for what plays, numbered, and `sleeve ctl pick 2` (or
`pick provider:id`) shows one of them from then on. `sleeve ctl mark none` (or `instrumental`) says none of them is
right, so nothing shows from then on, and `sleeve tag` writes nothing for the track; lyrics already in its file stay.
`sleeve ctl unpick` goes back to the ranking. The rofi `lyrics` applet's Other lyrics and Report or mark views do the
same from a menu.

While sleeved runs, `sleeve now` shows its session instead of opening the players itself, so a nudge in the
terminal moves the lyrics in every display. Any player, provider or store option (`--mpd`, `-p`,
`--no-cache`, ...) or `--no-daemon` makes `sleeve now` run its own session; `--daemon` fails rather than run
one.

`just install-service` writes a systemd user unit for this checkout, which finds `node` on the systemd user
manager's PATH at each start, so a new Node needs nothing (run it again after moving the checkout); `systemctl --user enable --now sleeved` starts it, `just logs` follows its log.
Each start shows a desktop notification with the version, "sleeved 0.92.0 started", or "restarted" when one stopped
within the minute before (saying the version it came from after an upgrade), or "restarted after a crash" when the
last one never stopped; each sleeved (by socket and port) keeps its own record, so a second one on another port does not
count. notifyd sends it when installed and working, else notify-send. `--no-notify` leaves it out.
Without the token the WebSocket refuses a client (`401`), a user of the machine or one reaching its port through an
SSH forward. It refuses pages from other sites (`403`), since they could otherwise nudge and pick for you;
`--allow-origin` lets one in. sleeved's own page is always let in, also from another machine on the LAN
(`--host 0.0.0.0`, the page opened at `http://ADDRESS:6620/`, ADDRESS being an IP address: sleeved answers no host name,
such as `box.lan` or `box.local`, with `421`, so a DNS rebinding cannot reach it, and `--allow-origin` does not change that).

## Picks and offsets

When the ranking chooses the wrong lyrics, `sleeve pick` chooses for it: the candidate, by its number in
`sleeve lyrics --all` or its `provider:id`, is shown for the track from then on, even if it scores under the
threshold. Nothing else is asked while a pick stands: an online pick is kept with a copy of its lyrics, so it
outlives the stored answer, and a local one (`sidecar`, `embedded`) is read from its file again, so edits to
an `.lrc` count, and the pick follows the file when it moves. If its lyrics are gone, the ranking decides and stderr says so. `--all` still asks everyone and
lists the pick first; `-p` without the pick's provider leaves it out.

When the lyrics shown are simply wrong, say so: `x` in the window (or `sleeve ctl wrong`) never shows them for this track
again and shows the next best, or nothing when none is left. `t` (or `sleeve ctl mistimed`) is for the right words at the
wrong times: other timing is tried, else the words stay up without times. `w` (or `sleeve ctl words`) is for lines timed
right whose word times drift: the same lyrics stay up, line by line, without word times (theirs or borrowed). The same lyrics are caught whoever offers them,
so a file holding what LRCLIB gave is passed over too. `sleeve reports` lists what you reported; picking those lyrics,
`sleeve ctl unreport` (what plays) or `sleeve reports --reset` (a file, `--artist` and `--title`, or `--all`) takes it back.
Reporting does not change files: `sleeve tag <paths> --fix-reported --write` replaces reported lyrics in the files that hold
them, when something else fits, and leaves them otherwise. Nothing is sent to LRCLIB.

When lyrics run ahead of or behind the music, `sleeve offset` shifts them, in milliseconds (`250`, `-1200`) or seconds
(`2.5s`): positive shows them later, negative sooner. (LRC's own `[offset:]` tag runs the other way.) The same song
often plays from another master in MPD than in Spotify, a different length, so an offset is kept per player as well as
shared: `--player mpd` sets MPD's own, which wins over the shared one; a player without its own uses the shared one
(offsets set before 0.75.0 are shared). Offsets live in sleeve's database, not in the files' tags, so they cover
Spotify too and survive the lyrics being looked up again. An offset belongs to the
candidate it was set for, so picking other lyrics leaves it stored but unused; on a file's own lyrics it also goes unused
once their line times change (an edited `.lrc`, `sleeve tag --force --write`), and `sleeve offset` says so. `sleeve lyrics` prints the
shifted LRC and says `pinned` / `offset -250ms` on stderr; `--json` gives the lyrics unshifted with
`offsetMs` and `pinned`, for displays that shift them live. `--no-prefs` ignores both. Picks and offsets
live in the same database as the stored answers, match tracks the same way, and are kept until reset;
`sleeve cache clear` leaves them alone.

When every track runs late on one player alike (Bluetooth, 150-250 ms; MPD's httpd or snapcast; a relay), set that
player's output latency rather than offsetting each track: lines and words are shown that much later on top of the
track's offset. It is kept per player (`mpd`, or an MPRIS name such as `spotify`) in
`~/.config/sleeve/config.json`, read when sleeved starts, and tuned live:

```sh
sleeve ctl latency            # the playing player's: spotify: latency 0 ms
sleeve ctl latency +50        # 50 ms later (-50: sooner), saved in config.json
sleeve ctl latency 200 mpd    # set MPD's, playing or not
```

```json
{ "latency": { "mpd": 200, "spotify": 0 } }
```

When words come late on one player and not the other, see whether the position itself is off before setting a
latency: `sleeve ctl sync` (or `s` in the window) reads the playing player's position again and says how far it is from
the clock sleeve runs the lyrics on (`mpd: off by +12 ms, round trip 3 ms`; ahead means lyrics late). A few tens of ms
is jitter; more that stays means the player's position is drifting. `sleeve now --once` adds the same reading (stderr,
or `sync` in `--json`).

LRCLIB answers "server busy" (503) under load, mostly for lookups it has not cached, and stays busy for those
for minutes; sleeve retries once after a second and then reports it (`sleeve tag` does not retry, see below).
When LRCLIB says how long to wait (`Retry-After`, on a 503 or a 429 "Too many requests"), sleeve sends it nothing
until that has run out, plus up to 30% more, as LRCLIB's docs require of clients; a lookup in the meantime waits
when the hold ends within 5 seconds (a 503 usually asks for one), and otherwise fails at once ("asked to wait
until ...") and is asked again later,
and NetEase usually has the song. NetEase's search ranks loosely (live versions and covers come first), so its
results are scored by title, artist and length before any lyrics are fetched, and only the best two are
fetched; credit lines at the top of its lyrics ("作词 : ...") are dropped, and lyrics that only say the song is
instrumental ("纯音乐，请欣赏", pure music, please enjoy) make it an instrumental.

sleeve shows lyrics as their source wrote them and censors nothing. Some sources mask swear words with asterisks
("f**k", "b***h"; NetEase does on some songs), so lyrics with a masked word rank below synced lyrics that have none,
whatever their word times; those times can still be laid over the winner's lines.

sleeve shows and writes Latin script only, from every provider and from the file itself. Letters that only look
Latin (a Cyrillic "е" in "hеre") are made Latin; a line with any other non-Latin letter is dropped (NetEase's
lyrics often carry uploaders' credits, album notes or a translated title in Chinese); and lyrics with more than a
fifth of their lines dropped, or a track named in another alphabet, are left out, as if the provider had not
found them. Accented letters are Latin. The cache keeps what providers said, so the rule covers it too.

### Checking them against the song

`sleeve check FILE` listens to a song and says whether the lyrics shown for it are what is sung, and in time. When they are
late or early it gives the offset that puts them right, and when other lyrics found for the song are the ones sung it names
those, each with the command to run: it changes nothing itself. Otherwise it says it cannot tell, with exit status 1.

It is made to say nothing rather than something wrong, so expect "Cannot tell" for about three songs in ten whose lyrics are
fine. Times less than a second off are called in time, as it cannot hear finer than that in every song. It compares the
lyrics with those of other artists' songs in the stored answers, so a few of those have to be there first.

Given several files or a directory, it goes through the mp3s whose lyrics are in doubt (those `sleeve review` asks about) or that
you reported, one at a time (`--all`: every one; `--limit 10`: ten). Each answer is stored, so stop it when you like: the next run
goes on from there, and listens again only where the file, its lyrics or its offset changed. `sleeve review` then says what was
heard and offers the lyrics that are sung first.

It needs ffmpeg and an install of its own, which nothing else in sleeve uses:

```bash
just listen-install     # ONNX Runtime into listen/ (300 MB), the model (1.2 GB) into ~/.local/share/sleeve/listen
```

Listening takes about half the song's length on half the cores, and 2.5 GB of memory; what was heard in the last 20 songs is
kept in `~/.cache/sleeve/heard`, so asking again is quick. The model is Meta's MMS forced aligner
([as ONNX by deskpai](https://huggingface.co/deskpai/ctc_forced_aligner)), licensed CC BY-NC 4.0: not for commercial use. It is
downloaded from there and is no part of sleeve. Nothing about your music leaves the computer.

## Lyrics in the files

`sleeve tag PATH...` looks up synced lyrics for mp3 files (directories are gone through) and says what it would
write; `--write` writes them into each file's `USLT` frame as LRC text, with your offset applied and without
word times. Most players and taggers read lyrics there. Synced lyrics replace plain ones (beets' lyrics plugin
writes those on import) and fill an empty frame; lyrics a file already has in LRC stay unless `--force`, and
plain lyrics are written only with `--unsynced`, never over others. Instrumentals are left alone. Hidden
directories are not gone through (musicman keeps its trash and downloads under the library's `.musicman`)
unless named on the command line.

What goes into a file is held to more than what is shown on screen, since it stays there (a second run passes
LRC by unless `--force`):

- **It must fit the audio.** Synced lyrics whose track is more than about 4 seconds longer or shorter than the
  file, or whose last line comes before 15% of the way through or after the end, are `doubtful` and not written;
  the next candidate that fits is taken instead. These catch other versions with the same name, and lyrics a
  provider files under the wrong song. A pick you made (`sleeve pick`) is written as it is.
- **NetEase's words must not be another song's.** About 2% of its lyrics are, under the right name and length. When LRCLIB or
  Musixmatch has the song with clearly other words, and neither has NetEase's, theirs are written instead, or the file is
  `doubtful` when theirs have no times. With no other source to compare with, NetEase's are written.
- **Providers are waited for in order.** When a provider fails, lyrics (or an instrumental) from a provider after
  it in the list are held and the file is deferred until the earlier one answers. A run while LRCLIB is
  overloaded therefore does not fill the library with NetEase's lyrics, which match less well; NetEase's are
  written once LRCLIB has answered that it has none. Lyrics from LRCLIB are written whatever NetEase does.
  The wait has an end: once a file was first deferred a day ago and has been tried three times, the later
  provider's lyrics (or instrumental) are taken, and the report says "lrclib failing since ...". Lyrics written
  that way are remembered: `sleeve tag --recheck-fallbacks --write PATH...` asks LRCLIB about just those files and
  replaces their lyrics when LRCLIB's fit. Lyrics that changed since, or a track you picked or marked since, are
  left alone, and a file LRCLIB has nothing for keeps what it has; only a file LRCLIB fails for again is asked next
  time.

Only the `USLT` frame changes: every other frame stays byte for byte, the tag keeps its version, and the file is
replaced through a temporary file only if nothing else changed it meanwhile. That is what sleeve promises
[musicman](https://github.com/njhoffman/musicman) (its `docs/09-contract.md`), whose tags share the files.

A run lists only the files that need attention (`-v`: every file) and ends with counts; a second run passes by
what the first wrote, so stopping it loses nothing (Ctrl-C cuts the lookups under way short and writes none of their
files; the next run asks about them again). Files a provider failed for
(LRCLIB is often overloaded, for about a quarter of a library's first run) are deferred: a later run asks about
them again after 10 minutes, then 1, 6 and 24 hours (`--retry-now` at once), so a library takes a few runs.
LRCLIB is asked once per file, with no retry, since a second ask a moment later hardly ever gets through.
With no network nothing is deferred: such a file reports `offline`, three of those within a minute stop the run with exit
status 1, and the next run asks as if nothing had happened. A run also forgets deferred files no longer on disk or in a hidden directory.

`sleeve review <paths>` goes through the files a run called doubtful, whose synced lyrics did not seem to fit, closest match first: accept (pins them
and writes them), preview their start and end with times, try another candidate, skip, or mark the track as having no correct lyrics or as instrumental.
A file skipped comes back next time. `--list` only lists them, as it does when not at a terminal.

Two files are looked up at once (`-j`), and requests to each service are at least 300 ms apart (`--delay`). A
service's own rate limit comes first: LRCLIB allows about 90 requests a minute from one IP for a client that
names itself, as sleeve does, and asks batch clients to send them one at a time
([its docs](https://lrclib.net/docs), "Rate Limiting"), so its requests go one at a time, at least 700 ms apart
(`--delay` can only make that longer). Going over it gets "429 Too many requests" for every lookup, and the files
are deferred. Files LRCLIB has to be asked about take about a second each; those the cache answers go at once.
More jobs gain little. `--limit` stops after that many files.

To register with LRCLIB, create a client-side application at <https://lrclib.net/developers> and put its public id
in `~/.config/sleeve/lrclib-app-id`; restart sleeved to have it read. sleeve then sends it as `Lrclib-App-Id`, which
raises the limit to about 180 requests a minute. sleeve keeps its pace, so this only spares it 429s; it does nothing
for the 503s LRCLIB sends when it is overloaded. An id LRCLIB does not know gets a 401 for every lookup, reported like
any other failure.

## Development

```bash
just                 # the recipes
just check           # tests (dot reporter) and typecheck, as before every commit
just test-file test/players/mpd.test.ts   # only these files
just now --once      # the CLI from the sources
npm test             # mocha, offline, spec reporter
just bench-gpu       # what each background costs (GPU, CPU, memory), kept in benchmarks/gpu.jsonl, with the average of every run
```

Tests never reach the network, MPD or D-Bus: provider tests replay recorded responses from `test/fixtures/`,
tagged mp3s are built by `test/helpers/id3.ts`, MPD is a local fake server (`test/helpers/fakeMpd.ts`) and
MPRIS players a fake bus.

## License

Mozilla Public License 2.0; see [LICENSE](LICENSE).
