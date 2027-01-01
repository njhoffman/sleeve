# sleeved protocol

sleeved (`sleeve daemon`) follows MPD and Spotify, looks up lyrics for what plays, and serves both to any
number of clients. This is protocol version 1. The types live in `src/protocol/messages.ts`; a client in
TypeScript (browser or Node) can rebuild the session from the messages with `SessionMirror`
(`src/protocol/mirror.ts`).

## Transports

The same JSON messages go over two transports:

| Transport  | Where                                                            | Framing                        | For                          |
| ---------- | ---------------------------------------------------------------- | ------------------------------ | ---------------------------- |
| WebSocket  | `ws://127.0.0.1:6620/ws` (`--host`, `--port`; `--no-websocket`) | one message per text frame     | the renderer, Electron       |
| Unix socket| `$XDG_RUNTIME_DIR/sleeve/sleeved.sock` (`--socket`; `--no-socket`)| one JSON object per line (NDJSON) | `sleeve now`, scripts, bars |

The WebSocket accepts browser pages only from `localhost`, `127.0.0.1`, `[::1]` and `file://`, the origin of the
request's own `Host` (a page sleeved served, reached by an address on the LAN; since 0.86.0), plus the origins given to
`--allow-origin` (`*` for any); clients that send no `Origin` (non-browsers) are let in. Other pages
get `403`. Since 0.105.0 every WebSocket client also gives sleeved's token as `?token=` (`ws://127.0.0.1:6620/ws?token=...`),
or gets `401`: the token is kept in `token` beside the Unix socket (mode 0600, made at the first start and kept until the
file goes), and `hello` over the Unix socket says it. The page takes it from its address's fragment (`#token=`, never
sent to sleeved), as `sleeve ctl page` and the shell give it, and keeps it for its origin. Since 0.108.0 `/art/current`
and `/art/colors` want it too, as `&token=` (or `401`), since they tell what plays; backdrop 3.116.0 sends the one its
hello said. `sleeved --no-token` wants none. The Unix socket's directory is created `0700`; a line over 1 MiB on it is answered with a `reply` of
`ok: false` and `Line too long`, and the connection closed.

From the shell:

```sh
# Everything, as it happens
socat - UNIX-CONNECT:$XDG_RUNTIME_DIR/sleeve/sleeved.sock
# Only the lines
echo '{"type":"subscribe","lines":true}' | socat -t 86400 - UNIX-CONNECT:$XDG_RUNTIME_DIR/sleeve/sleeved.sock
```

For a status bar, `sleeve line` prints the current line's text each time it changes, and survives sleeved restarting.

After a `display` command, every client gets `{ "type": "display", "displays": { "*": { ... }, "<instance>": { ... } } }`, each
entry holding `preset`, `position`, `align`, `direction` (since 0.97.0), `words` (since 0.67.0), `wordEase` (since 0.69.0), `wordEffects` (since 0.77.0; `flicker`, `jitter`, `type` and `focus` since 0.101.0, refused before), `lyricsArea`, `nowArea`, `background`, `lyricsBackground`, `style` and `visible` as changed; a client that connects later gets it too, before
`players`, when there are any. An instance's entry wins over `*`. They last until sleeved restarts.

A look applied to every page with `keep: true` (since 0.125.0: `sleeve presets apply`, the gallery and the preset page) is the one
exception: a restarted sleeved sends it as `kept` beside `displays`, under every change there (a `*` change with `replace` stands
instead of it), until a `reset` without an instance. A page with `?managed` in its URL, one that `sleeve shell --managed` opened for
a program such as backdrop, leaves `kept` out: it has its start options and what that program sends, as before.

`preset` is `lyrics`, `minimal`, `full`, and since 0.53.0 `card` and `strip`; `position` is `top-left`, `top-center`,
`top-right`, `center-left`, `center-right`, `bottom-left`, `bottom-center`, `bottom-right`, and since 0.53.0 `center`. A
sleeved older than 0.53.0 refuses the new values, as it refuses any it does not know. `lyricsArea` is also `none` since
0.54.0: the page shows no lyrics at all, nor their messages ("No lyrics found"), only what else it shows; `nowArea` is
never `none`.

`lyricsBackground`, since 0.57.0, lies behind the lyrics area alone, over the window's `background`: `none`, or what
`background` takes (`transparent` is `none`), the cover's look from the page's `--lyrics-art-*` over its `--art-*`. sleeved
older than 0.57.0 refuses a `display` holding it.

`style` is stylesheet variables over the page's stylesheet, as `{ "--art-animation": "sleeve-art-swirl", "--art-size": "512" }`:
names starting `--art-`, `--flow-`, `--swirl-` or `--lyrics-scrim` (but not `--art-layer-opacity`, `--lyrics-scrim-alpha`, `--lyrics-veil` (since 0.57.0) or `--swirl-tint-color`, which the
page works out itself), since 0.49.0 `--now-scale` and `--now-margin`, since 0.78.0 `--now-opacity`, `--now-cover-opacity`,
`--now-text-opacity` and `--background-opacity`, since 0.80.0 the panel's look `--now-text-scale`, `--now-cover-scale`, `--now-color`,
`--now-color-dim`, `--now-glow`, `--now-weight`, `--now-title-weight`, `--now-background`, `--now-background-padding`,
`--now-background-radius`, `--now-background-edge` and `--now-background-shape`, since 0.81.0 `--song-fade`, since 0.112.0 `--motion`, since 0.82.0 `--now-halo` and `--now-halo-size`, since 0.100.0 `--now-background-` with `opacity`, `mask`, `falloff`, `gradient`, `shadow`,
`inner-shadow`, `border`, `blur`, `saturate` and `brightness`, `--now-` with `title`, `artist`, `album`, `source`, `seek`, `track`, `times`, `badge` and
`shadow` before `-opacity`, `--now-font`, `--now-letter-spacing`, `--now-cover-radius`, `--now-cover-shadow` and `--now-cover-spin`, and since 0.56.0 any name starting `--lyrics-` (the lyric
text: `--lyrics-scale`, `--lyrics-color`, `--lyrics-color-coming`, `--lyrics-weight`, `--lyrics-current-weight`,
`--lyrics-current-glow`, since 0.68.0 `--lyrics-sung-color` and `--lyrics-sung-glow`, since 0.77.0 `--lyrics-current-color`,
`--lyrics-word-color`, `--lyrics-word-glow`, `--lyrics-word-scale`, `--lyrics-word-lift`, `--lyrics-pulse-glow` and `--lyrics-swell-size`, since 0.78.0 the
opacities `--lyrics-opacity`, `--lyrics-current-opacity`, `--lyrics-coming-opacity`, `--lyrics-past-opacity`, `--lyrics-glow-opacity` and
`--lyrics-background-opacity`, since 0.79.0 the soft backings `--lyrics-background-shape`, `--lyrics-background-blur`, `--lyrics-halo` and
`--lyrics-halo-size`, and the edge fades `--lyrics-fade-top`, `--lyrics-fade-bottom`, `--lyrics-clear-top`, `--lyrics-clear-bottom`, since 0.97.0 the
horizontal row's `--lyrics-row-gap` and `--lyrics-fade-side`, since 0.100.0 the containers, lettering and further opacities `src/renderer/style.css` lists, since 0.101.0 `--lyrics-background-blend`, since 0.116.0 the soft focus `--art-soft`, `--art-soft-second`, `--art-soft-to`, `--art-soft-period`, `--art-soft-phase`, `--art-soft-repeat`, `--art-soft-shape` and `--art-soft-edge`, and `--swirl-blend`; `sleeve styles --json` (since 0.102.0) lists every name with its default. An unknown name is refused whatever its prefix, but a sleeve before a name's version may take a `--lyrics-*`, `--art-*`, `--flow-*` or `--swirl-*` name it does not draw, and ignore it, where it refuses a `--now-*` one: send each only to the version that draws it;
but since 0.57.2 not `--lyrics-area`, `--lyrics-align`, `--lyrics-background`, `--lyrics-words`, `--lyrics-word-ease`, (since 0.77.0) `--lyrics-word-effects` or (since 0.97.0) `--lyrics-direction`, the page's own options, given as `lyricsArea`,
`align`, `lyricsBackground`, `words`, `wordEase`, `wordEffects` and `direction`); values of letters, digits, spaces and `. , % ( ) # + -` only, with no `url(`, up to 100 characters. A
`display` with `style` merges it into the entry's name by name, and an empty value removes a name; an instance's style merges
over `*`'s the same way. A page takes the same from its URL as `?style=NAME:VALUE;NAME:VALUE`, under any change.

## Timing

The daemon does not push lines on a clock of its own by default: it sends the lyrics once per change and the
playback whenever it changes (play, pause, seek, track, a resync from the player), and each client works out the
current line itself. That keeps line changes exact to the frame in the renderer, whatever the socket's delay.

A playback carries `positionMs` at `at`, a **wall-clock** time in epoch milliseconds (`Date.now()`), and `rate`.
`positionMs` is below 0 at a song's start while the player's latency runs out (since 0.111.0; 0 before): run on from it
as from any other, and take a position below 0 as 0.

On the daemon's machine clients share its wall clock, so the position now is

```
positionMs + (Date.now() - at) * rate      while state is "playing"
positionMs                                  otherwise
```

A client on another machine (a page reached over SSH or the network) corrects for its clock: `hello`'s `now` is the
daemon's `Date.now()` as it greeted, so `skew = now - Date.now()` on receipt (off by the one-way latency) and
`Date.now() + skew` stands in for `Date.now()` above. `SessionMirror` does this.

The position is kept within `track.durationMs`. A client that times animations on `performance.now()` converts once on receipt
(`fromWire` in `mirror.ts`). The line playing is the last synced line whose `time + offsetMs` is at or before
the position (`lineAt` in `src/now/lines.ts`).

Clients that cannot do that (shell scripts) send `subscribe` with `lines: true` and get a `line` message each
time the current line changes; the daemon sets a timer for the next line's start rather than polling.

## Daemon to client

On connecting, a client is sent `hello`, then `playback`, `lyrics`, `display` and `cover` when there are any, and
`players` (in that order: `players` ends the greeting), then each change as it happens.

| type       | Fields                                                                                    | Sent                                   |
| ---------- | ----------------------------------------------------------------------------------------- | -------------------------------------- |
| `hello`    | `protocol` (1), `version` (sleeve's), `now` (its wall clock, epoch ms; since 0.64.0); over the Unix socket only, `token` and `page` (the page's address with it; since 0.105.0) | first                                  |
| `playback` | `playback`: `{ player, state, track, positionMs, at, rate }` or `null`                    | on every playback change               |
| `lyrics`   | `key`, `trackKey`, `query`, `loading`, `error`, `result`                                  | track change, lookup start and end, pick, refresh, a provider answering late |
| `offset`   | `offsetMs`, `offsetScope`? (`player` or `shared`, since 0.75.0)                          | after a nudge or offset: the rest of the last `lyrics` stands |
| `players`  | `problems`: `[{ player, problem }]`, players that cannot be reached                       | when that list changes                 |
| `line`     | `key`, `trackKey`, `line`: `{ index, text, timeMs }` (`index` -1 before the first line)   | to subscribers, as the line changes    |
| `display`  | `displays`: every display change in force, by instance; `kept`? (since 0.125.0)             | when one is made                       |
| `cover`    | `key` (`playback.track.key`), `colors`: `{ background, main, darkVibrant }` (since 0.58.0) | once a page has sampled the cover of the track playing |
| `demo`     | `index`, `count`, `name`, `description`, `options`, `intervalMs`, `paused` (since 0.94.0), `song` (since 0.96.0), `card`? (since 0.115.0) | only from the servers of `sleeve demo` and `sleeve presets`: after `display` on connecting, and at each step of its tour |
| `reply`    | `id` (the command's), `ok`, `error` or `data`                                             | once per command                       |

`key` names the track as `player:track key` (`null` when nothing plays), and `trackKey` (since 0.59.1) is the track
key alone, `playback.track.key`: read that rather than cutting `key` at a colon, since a player's name may hold one
(an MPRIS bus name). `track` is
`{ key, artist, title, album?, durationMs?, file?, spotifyId?, isrc?, artUrl? }`, `isrc` (since 0.99.0) the recording's ISRC
when the player's queue gave it (Spotify, through musicman), `artUrl` (since 0.23.0) the cover the player
names (MPRIS `mpris:artUrl`); pages fetch the cover from sleeved's `/art/current` rather than from it. `result` is the lookup's `LyricsResult`
(`src/core/types.ts`): `best` (the candidate shown, with `lyrics.lines[]` of `{ time, text, words? }`),
`candidates`, `rejected`, `errors`, `pinned` and `offsetMs`, with `offsetScope` (since 0.75.0) when an offset is stored
for `best`: `player` for the playing player's own, `shared` for the one every player without its own uses. Times are ms from the start of the track, before
`offsetMs`. A line's `words` are `{ time, text }`, each word's text up to the next word (its space included), so joined
they are the line's `text`; `end` (since 0.62.0) is when the line's singing ends, when the source says, and the last
word ends there. A candidate whose word times came from another (laid over
its lines, since 0.61.0) names it in `wordsFrom: { provider, id? }`. Lyrics are as the provider gave them; apply
`offsetMs` (positive: later) when showing them. While a pick or refresh reloads, `lyrics` comes with
`loading: true` and the old `result`, so a display keeps what it shows. A lookup sends what the first providers
found while the others are still out (`loading: true` with a `result`), and sleeved asks a provider that failed
again while the track plays (after 20 s, 1, 3 and 10 minutes): each answer that changes the result comes as
another `lyrics`. Synced lyrics shown are replaced only in the first fifth of the track; the same lyrics with word times
laid over them come at any time, a pick's too.

`cover` carries the colors of the playing track's cover as a page sampled them (`coverColors` below), the cover as it
is, before any tint, dim or opacity of the page's: `background` its average, `main` its commonest coarse colors (at most
six, 4 bits a channel, averaged within each) as `{ color, share }` with shares of the whole cover, most common first,
and `darkVibrant` its dark vibrant color (scored as node-vibrant scores its DarkVibrant swatch; `null` for none), all `#rrggbb`. sleeved keeps the first
page's for the track, so a client gets one `cover` per track at most, and none for a track with no cover or while no
page is open: keep a way of your own for those. It is dropped on the next track; a `playback` for a new track means
the colors are not known yet.

`demo` comes only from the servers `sleeve demo` and the gallery (`sleeve presets`) run, never from sleeved: the look showing now (`index` of
`count`, from 0), its `name` and `description`, `options` (the look's settings that differ from a window's defaults,
as `sleeve shell` options, e.g. `--lyrics-words pop` or `--style --lyrics-sung-glow=8px`), how long each look shows
(`intervalMs`), whether the tour is `paused`, and the `song` the looks show over: `demo`, its own, or `playing`, what
the system's players play. The server switches it by itself as they start and stop, until a `demo` command names one. `card` false keeps the card naming the look away until the page's `i` key asks for it (the
gallery, but for its tour). The look itself comes as a `display` change for every page, sent
before it.

## Client to daemon

Each command is one JSON object with a `type`, and an optional `id` (string or number) that its `reply` carries
back. Replies may come after the broadcasts the command caused.

| type         | Fields              | Does                                                                                         | `data`                 |
| ------------ | ------------------- | -------------------------------------------------------------------------------------------- | ---------------------- |
| `nudge`      | `ms` (integer), `scope`? | moves the lyrics shown by `ms` (positive: later) from the offset applied, saved for the track like `sleeve offset`: for the playing player alone (`scope` `player`, the default since 0.75.0), or shared by every player without its own (`shared`) | `{ offsetMs, scope, player }` |
| `offset`     | `ms` (integer), `scope`? | sets the offset, as `nudge` saves it; `0` removes a shared one, and a player's own unless a shared one applies, which it then stands against | `{ offsetMs, scope, player }` |
| `unoffset`   | `scope`?            | forgets the playing player's own offset, which falls back to the shared one, or (`shared`) the shared one. Since 0.75.0 | `{ offsetMs, scope, player }` |
| `offsets`    |                     | every offset stored for the track playing: `shared` and each player's own, as `{ ms, ref, applies }`, `applies` when set against the lyrics shown (a file's own: with the times they have now). Since 0.75.0 | `{ offsetMs, scope, player, track, shared, players }` (`track`: `{ artist, title }`) |
| `candidates` |                     | asks every provider for the track (the cache still answers for online ones)                  | a `LyricsResult`       |
| `pick`       | `ref` (`provider:id`)| shows that candidate for the track from now on, like `sleeve pick`, and reloads              | `{ ref }`              |
| `mark`       | `mark` (`none`, `instrumental`) | shows nothing for the track from now on, like `sleeve pick --none`, and reloads  | `{ mark }`             |
| `report`     | `kind` (`wrong`, `mistimed`, `words`) | the lyrics shown are not this song's, or are timed wrong: kept for the track, and the next best shown (the words without times if only those are left). `words` (since 0.71.0): the lines are right and their word times are not: the same lyrics shown without word times. Files are untouched | `{ kind, ref, next, untimed }` |
| `unreport`   |                     | forgets what was reported about the track and reloads                                        | `{ removed }`          |
| `seek`       | `ms`                | plays from `ms` into the track, kept within it, in the player playing it                     | `{ positionMs }`       |
| `sync`       | | the active player's position read now (MPD on a connection of its own, MPRIS `Position`) and set against where sleeved runs it on; refused when nothing plays. `errorMs` is positive when the player is ahead, so lyrics show late by that much; `latencyMs` is the latency set for the player. Since 0.72.0 | `{ player, errorMs, roundTripMs, latencyMs }` |
| `tap`        | `at`? (sleeved's wall clock, ms) | tap to sync: the line or word start shown nearest the position at `at` (on arrival without it; refused when over 10 s old) is taken as starting then, and the offset set and saved to put it there; nothing within 10 s is refused. Since 0.68.0 | `{ offsetMs, line, word? }` |
| `latency`    | `player`?, `ms`? or `nudge`? | a player's output latency (the active player's without `player`): given, set to `ms`, or moved by `nudge`; saved in config.json. Playback positions are sent moved back by it. Since 0.66.0 | `{ player, latencyMs }` |
| `display`    | any of `instance`, `preset`, `position`, `align`, `direction` (`vertical`, `horizontal`: the whole song in one row, the word sung held where `align` says; since 0.97.0), `words` (`fill`, `word`, `pop`, `underline`, `none`), `wordEase` (`linear`, `ease-out`, `ease-in-out`, `steps`), `wordEffects` (`none`, or any of `pulse`, `ripple`, `wave`, `swell`, `spotlight`, `bounce`, `rise`, `trail`, spaces or commas between), `lyricsArea`, `nowArea`, `background`, `lyricsBackground`, `style`, `visible`, `reset`, `replace`, `keep` (since 0.125.0, with `replace` and no instance: kept over a restart) | changes how a page looks without a reload: the one that named this instance (`?instance=`), or all without one; `reset` forgets the changes. A change stands over the look the page's URL gave it; with `replace: true` (since 0.94.0) it stands instead of it, so what it leaves out comes from the stylesheet and the defaults: it drops the instance's earlier change first, is kept with `replace` in `displays`, later changes merge over it and it stays replaced, and `reset` brings the URL's look back. `replace` alone is a change | `{ displays }` |
| `unpick`     |                     | forgets the pick or mark and reloads                                                         | `{ removed }`          |
| `refresh`    |                     | looks the track up again, asking online providers instead of their stored answers            |                        |
| `look`       | `instance`?, `mode` (`window`, `overlay`), `managed`?, `look` | a page says how it looks, all told, as a `display` change that would give another the same; sent on connecting and at each change. Since 0.125.0 | |
| `looks`      |                     | the looks of the pages open now. Since 0.125.0                                                 | a list of `look`'s fields |
| `state`      |                     | sends `playback`, `lyrics`, `display` and `cover` (when there are any) and `players` again, and `line` to a subscriber, as on connecting |                        |
| `subscribe`  | `lines` (boolean), `lyrics` (`all` or `best`), at least one | `lines` starts or stops `line` messages for this client; `lyrics: "best"` (since 0.91.0) sends it `lyrics` messages with `result.candidates` and `result.rejected` empty, for a client that needs only what shows, and `"all"` whole again. What is not given is left as it was. The greeting's `lyrics` comes before any `subscribe`, so it is whole: send `state` after subscribing to have it again light. A sleeved before 0.91.0 refuses a `subscribe` without `lines` and ignores `lyrics`, so a client that may meet one sends both (`lines: false` when it wants no lines) | |
| `ping`       |                     | nothing: answered at once, so a client can tell a connection that still works from one half gone (a browser does not show its page the WebSocket's own pings). The page pings every 10 s and, when a ping has had no message at all after it for 25 s, gives the connection up and opens another; any message counts as the answer, an older sleeved's `Unknown command: ping` too. Timed from the ping, so a background tab whose timers run once a minute keeps a quiet connection. Since 0.85.0 | |
| `demo`       | `step`? (integer, at most 1000 either way), `paused`?, `song`? (`demo` or `playing`), `quit`? | moves `sleeve demo`'s tour by `step` looks (negative: back, wrapping around) and stops or restarts its timer; `song` shows the looks over the demo's song or what the system plays, from then on (refused when no player can be reached), and `quit` ends the demo after the reply; sleeved, which runs no tour, refuses it. Since 0.94.0; `song` and `quit` since 0.96.0 | the `demo` message now in force, without `type` |
| `coverColors`| `key`, `colors`     | a page's sample of the cover of the track playing (`key` its `playback.track.key`); the first for the track is kept and sent as `cover`, later ones change nothing (until its `artUrl` changes, since 0.99.0). Since 0.58.0 | |

A command that cannot be done is answered `ok: false` with `error`, e.g. `No lyrics to move`, `Nothing playing`,
`Picks are off (--no-prefs)`, `Not the track playing`, `Unknown command: …`.

## HTTP

The WebSocket's HTTP server also serves the renderer: `GET /` is `src/renderer/index.html`, `/src/...` the
browser-safe sources it imports, TypeScript turned into JavaScript on request, and `/user.css` the user's
`~/.config/sleeve/style.css` (empty when there is none).

`GET /art/current?key=<key>` is the cover of the track playing, `key` being its `playback.track.key`: the cover the
player names (an https URL fetched by sleeved, or a `file://` image), else the picture embedded in the file, else a
`cover`, `folder` or `front` image beside it. It is sent only as the JPEG, PNG, GIF or WebP its bytes show, with
`Cache-Control: private, max-age=3600`, `X-Content-Type-Options: nosniff` and a CSP that runs nothing. A key that is not
the track playing now, or a track with no cover, is `404`. Since 0.99.0 a cover is looked for again when the track's
`artUrl` comes or changes (a player may name it after the title), so a `404` is not the track's for good; a page adds
`&art=<token>` (any token naming the `artUrl`) so a browser does not keep one cover for another, and its `coverColors`
are taken again for the new cover, and `&token=` (since 0.108.0, as the WebSocket). backdrop's cover palette
(`palette.source: cover`) reads it.

`GET /art/artist?key=<key>&kind=portrait|background` (since 0.110.0) is a picture of the playing track's artist, from
musicman (its `artist_picture_files` view, read-only; an artist it never looked up is looked up once through
`musicman artists pictures NAME --format=json`, which a request waits for up to 6 s; it goes on past that, and a page asks once more 10 s after a `404`). The artist is looked for by the track's
artist as it is, then the first of several (`A, B`, `A & B`, `A feat. B`). One picture of the kind, picked at random,
stays the track's while it plays. It is sent as `/art/current` sends a cover, with `&token=`; `404` for another key and
when there is none, `400` for another kind. Pages show it for `background: artist` (`artist@0.6`), the same for
`lyricsBackground`, and `--now-art: artist` (the portrait in the panel's cover place), each falling back to the cover.

`GET /art/colors?key=<key>` (since 0.58.0) is the last `cover` message's `colors` as JSON, with
`Cache-Control: no-store`: `404` with `not the track playing` for another key, and with `no colors yet` before a page
has sampled the cover (or when it has none).

Anything else is `404`. A request whose `Host` is not localhost or an IP address is refused with `421` (sleeved answers to
no name a DNS rebinding could point at it, so a LAN page is reached by IP address), and a target it cannot read with
`400`. `/art/*` answers carry `Cross-Origin-Resource-Policy: same-origin`, so pages of other sites cannot embed them.

## WebSocket details

sleeved implements the server side of RFC 6455 itself (`src/daemon/websocket.ts`): text messages only (binary
closes with 1003), fragmented messages reassembled, at most 1 MiB a message (1009), a malformed frame or close
code closing with 1002 and text that is not UTF-8 with 1007 (since 0.86.0), no extensions or
subprotocols. It pings every 30 s and drops a client that has not answered the previous ping, and drops a client
that leaves more than 8 MiB unread. TCP_NODELAY is set.
