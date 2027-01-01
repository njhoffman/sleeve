# AGENTS.md

Guidance for coding agents working in this repository.

## Project

sleeve: synced lyrics for what MPD or Spotify plays, from several sources, shown in a window or as a desktop
overlay. A restart of Sunamu (`~/git/Sunamu` holds the old fork, for reference only). What is where:

- `src/core/`: the lyrics core: providers (`providers/`: sidecar LRC, embedded tags, LRCLIB, Musixmatch, NetEase), the
  lookup (`fetchLyrics.ts`), matching and ranking (`match.ts`), word times (`words.ts`), Latin script only
  (`script.ts`), the stored answers (`cache.ts`), picks and offsets (`prefs.ts`), reports (`reports.ts`), the daily
  limits (`quota.ts`) and request pacing (`throttle.ts`), all in `sleeve.db` (`db.ts`); reading and writing tags
  (`tags/`, `tagger.ts`); `sleeve cache fill` and its history (`fill.ts`, `fillHistory.ts`).
- `src/listen/`: `sleeve check`, which listens to a song for its lyrics: the sound and the model (`ear.ts`, which alone loads
  ONNX Runtime, from `listen/`, a package of its own, and the model `just listen-install` fetches), what the model hears
  (`letters.ts`), where words are sung (`align.ts`) and when that is sure (`judge.ts`). The limits in `judge.ts` and
  `IN_TIME_MS` were proved on songs they were not drawn from: changing one takes new songs again (`TODO.md`, "Check lyrics
  against the audio"). The answers are kept by file in
  `src/core/songChecks.ts`; a change to the rules bumps `RULES` in `src/cli/check.ts`. Tests sing with `test/helpers/heard.ts`; none needs the model.
- `src/players/`: MPD, MPRIS and the hub that picks the active one; `src/now/`: the session that follows them with lyrics.
- `src/daemon/`: sleeved, serving the session over a WebSocket and a Unix socket (`src/protocol/`, `docs/protocol.md`;
  the WebSocket wants the token in `token.ts`, which `hello` says over the socket only and `src/shell/pageToken.ts` asks for),
  the renderer's files and the cover over HTTP, and the desktop notification as it starts (`notice.ts`). `remoteSession.ts` is
  its session followed from another process: the demo, the gallery and the preset page use it while sleeved runs. `keptLook.ts`
  keeps the look applied to every page over a restart; a managed page (backdrop's) leaves it out, as backdrop's contract has it.
- `src/renderer/`: the page that shows the lyrics, in a browser or in the Electron shell (`shell/`, a package of its
  own; its decisions in `src/shell/`).
- `src/cli/`: the commands: `lyrics`, `now`, `daemon`, `ctl`, `shell`, `line`, `pick`, `offset`, `check`, `reports`, `review`,
  `tag`, `cache` (with `clear`, `fill` and `history`), `demo`, `presets` (the gallery, `gallery.ts`; with `list`, `show`, `apply`, `save`, `delete`, `save-shown`, `save-style`, `delete-style`, `styles` and `web`), `musixmatch` (catalogue calls for musicman), `completion` and `manpage`,
  defined in `program.ts` (`index.ts` is the entry: cached help first, then the program). The help (help-format v1, `helpFormat.ts`),
  manpage, completions and README usage are all made from that program plus `helpSpec.ts` (usage forms, argument rows, examples, the
  pages of ctl's actions) and `helpValues.ts` (the values switches take, each described) in
  `docs.ts`; `helpCache.ts` keeps rendered help in `~/.cache/sleeve/help/` for fzf-tab's previews.
- `src/presets/`: the looks the page can take: the kinds of style and which kind each setting is (`kinds.ts`), the styles
  (`styles.ts`), and the presets made of them with the variants (`catalogue.ts`; `docs/specs/presets.md`);
  the user's own (`own.ts`) and their styles (`ownStyles.ts`), the pictures of the presets (`pictures.ts`), the colors hard to read on a background (`readable.ts`), their ratings (`ratings.ts`), what each costs (`costs.ts`), and the gallery's state, which knows of no fzf or window (`gallery.ts`).
- `src/web/`: the preset page (`sleeve presets web`), in a browser: its state (`state.ts`, free of the DOM), what it and its server say
  to each other (`api.ts`), and the DOM (`main.ts`). The server's side is `src/presets/web.ts`, which makes every look the page shows.
- `src/demo/`: `sleeve demo`: its song with word times, the cover it draws and the tour through the presets (`stage.ts` is its server, the gallery's
  and the preset page's too; it shows what the players play instead while that has synced lyrics, `follow.ts`),
  served by a `SleeveDaemon` of its own (the `demo` message and command, `docs/protocol.md`).
- `src/bench/`: measures (`just bench-words`: the word estimate against real word times; `just bench-gpu`: the backgrounds;
  `just bench-presets`: what every preset and style costs, in `benchmarks/presets.jsonl`), and the looks tried in Chrome
  (`looks.ts`, for `just test-presets` and the suite) and recorded (`videos.ts`, for `just preset-videos`).

What is still to do, and the open design questions, are in `TODO.md`; `OUTLINE.md` is the original brief.

Related projects (keep them in mind before designing player, tagging or window features):

- **backdrop** (`~/git/backdrop`) places sleeve's overlay when it runs: the window is marked
  `_BACKDROP_OVERLAY` (`below`/`above`), which backdrop 3.33.0+ finds by itself (sleeve runs `backdrop restack` only
  for an older one); backdrop writes the wallpaper colors behind the overlay into its `state.json`. Contract: Overlays in `docs/specs/visualizer.md` there.
  Without backdrop, sleeve stacks the overlay itself (`stackSelf` in `shell/x11.ts`) and leaves it unmarked.
  backdrop will also run sleeve as a visualizer engine, like GLava: `sleeve shell --managed` and `sleeve ctl display`, as
  promised in its `docs/specs/sleeve.md`. A change to either goes there first.
- **musicman** (`~/git/musicman`) manages the library, MPD and Spotify, and writes ID3 tags, including
  custom `TXXX:sp_*` fields. sleeve must never clobber them when it writes lyrics. sleeve reads only what
  musicman's `docs/09-contract.md` promises (`paths.json`, the `spotify_track_files` and `artist_picture_files` views read-only, `musicman artists pictures`, and
  `musicman spotify queue --format json`); never its other tables. A change sleeve needs from musicman goes
  into that contract first.
- **harmonic** (`~/git/harmonic`) is a music visualizer in its early days, driven by stems separated offline, and meant
  to take lyrics too. `docs/harmonic.md` is the contract: the fields of `sleeve lyrics --json`, with and
  without `--words`, that it reads (held by `test/cli/harmonic.test.ts`). A change to those goes there first.

## Commands

```bash
just check               # npm run test:brief and npm run typecheck; agents run this before committing
just test-file test/core/match.test.ts   # only these files (plain `npx mocha FILE` runs every file too)
npm test                 # mocha over test/**/*.test.ts (spec reporter)
npm run typecheck        # tsc --noEmit (TypeScript 7)
just now --once          # node src/cli/index.ts now --once (through sleeved when it runs)
just daemon              # sleeved in the foreground
just install-service     # the systemd user unit for sleeved
just man                 # docs/sleeve.1 from the program, after a change to a command or option (a test checks it)
just readme              # README.md's usage block from every command's examples (a test checks it)
just install-docs        # the manpage and the zsh and bash completions, into ~/.local/share
```

## Conventions

- Node 24 runs the `.ts` sources directly (type stripping): only erasable TypeScript (no enums, namespaces or
  parameter properties; `erasableSyntaxOnly` enforces it), relative imports with the `.ts` extension, and
  `import type` for types (`verbatimModuleSyntax`). There is no build step.
- Plain ESM, `node:` imports for built-ins, built-in `fetch` for HTTP, commander for the CLI.
- Providers implement `Provider` (`src/core/providers/provider.ts`): return unscored candidates, `[]` when
  they have nothing, throw on failures. Scoring and ranking live in `src/core/match.ts` only; a provider that
  fetches lyrics song by song picks which with its `likeliestTracks` (NetEase), and scores nothing itself.
- `sleeve.db` is opened and migrated only by `src/core/db.ts` (`SleeveDatabase`); `LyricsCache` (answers) and
  `TrackPrefs` (picks, offsets) share it. A schema change is a new entry in `MIGRATIONS` and a bump of
  `SCHEMA_VERSION`. sleeved prunes the cache after listening (`LyricsCache.prunePaced`), reassessing the
  answers against the scoring only when the sleeve version differs from `cache_state.assessed_by`.
- Local file tags go through the `TagReader` interface (`src/core/tags/reader.ts`); only
  `src/core/tags/musicMetadata.ts` imports music-metadata. Lyrics are written only by `src/core/tags/lyricsTag.ts`
  (the `USLT` frame, through `src/core/tags/id3.ts`, every other byte of the tag kept), as musicman's contract
  (its `docs/09-contract.md`, "Lyrics in the library's tags") allows; a change to what sleeve writes goes there first.
- Players implement `Player` (`src/players/types.ts`) and push a `Playback` on every change; position runs on
  between changes (`positionAt`). Only `src/players/mprisDbus.ts` imports the D-Bus library; tests use a fake
  `MprisBus` and the fake MPD server in `test/helpers/fakeMpd.ts`.
- The renderer runs in the browser from the sources: sleeved serves `src/renderer/` and the files listed in
  `SERVED` (`src/daemon/static.ts`), stripping types on request. Everything it imports (`src/protocol/`,
  `src/now/lines.ts`, `src/now/state.ts`, `src/players/clock.ts`, `src/players/types.ts`) stays free of Node;
  `src/renderer/tsconfig.json` (DOM lib, no Node types, run by `npm run typecheck`) enforces it. A new file the
  renderer imports goes into `SERVED`. DOM code stays in `main.ts` (WebGL in `flow.ts`); logic goes in `view.ts`, tested in Node. A protocol change is a change to
  `src/protocol/messages.ts` and `docs/protocol.md` together; a breaking one bumps `PROTOCOL_VERSION`.
- The WebSocket server is our own (`src/daemon/websocket.ts`, on `node:http`); do not add ws. Playback goes on
  the wire stamped with the wall clock (`Date.now()`), never `performance.now()`, which differs per process.
- The shell (`shell/`) is a separate package so the root install stays light: Electron and x11 are its
  dependencies only. Its decisions (options, backdrop's state, who stacks the overlay, monitors, geometry) live in `src/shell/layout.ts`, Electron
  free and tested with the rest; `shell/main.ts` is the Electron glue and `shell/x11.ts` the only X11 code.
  The page gets nothing from the shell but the wallpaper colors behind the overlay (`shell/preload.cjs`, one
  way); everything else goes over sleeved's WebSocket, so the page works the same in a browser.
  `just check` typechecks the shell when `shell/node_modules` exists.
- A new command or switch needs its line-1 `.summary()` (at most 70 characters, no final period), its examples in
  `helpSpec.ts`, and `just man` and `just readme`; a switch's allowed values are a kind of value in `helpValues.ts`
  (each value with a one-line summary; where the kind is used in VALUE_USES), named for the switch in `docs.ts`
  (OPTION_VALUES, COMMAND_OPTION_VALUES or SHELL_KINDS): the help lists them, the completions offer them described, and
  `sleeve help KIND` and `sleeve help VALUE` explain them. A new `sleeve ctl` action or Musixmatch method needs its page in
  `helpSpec.ts` (CTL_ACTION_PAGES, MUSIXMATCH_METHOD_PAGES). `test/cli/completionData.test.ts` holds them to it.
- A new stylesheet variable needs a kind of style in `src/presets/kinds.ts`, and a label, a line of help and a control in
  `src/presets/properties.ts` (`test/presets/properties.test.ts`), and the version it comes in in `src/presets/since.ts`. A style sets what is of its kind only, and a
  preset's name keeps its look (`test/presets/catalogue.test.ts` holds both).
- A new background or color style is measured against the others with `just test-presets --pairs`, and what it prints goes in
  `src/presets/readable.ts`.
- A new preset or style is tried by the suite in Chrome (`test/renderer/presets.browser.test.ts`) and measured with
  `just bench-presets --look NAME`; look at its picture with `just test-presets --look NAME`.
- `program.ts` imports no command's module at the top: each action imports its own, so `sleeve ctl` from a key starts
  fast. What commands share to read and print is in `output.ts`, the defaults the help names in `src/core/defaults.ts`,
  refs in `src/core/refs.ts`; none of them, nor `ctl.ts` and `line.ts`, may import the lookup or the database
  (`test/cli/startup.test.ts`).
- Command output goes through `Io` (`src/cli/output.ts`); how it looks in a terminal is `src/cli/style.ts`. Keep the plain form exactly as it was when a stream is not a terminal, since scripts read it, and leave `--json`, `sleeve line` and `--version` unstyled.
- Tests stay offline: inject `fetch` (`test/helpers/fetch.ts`) and replay recorded responses from
  `test/fixtures/<provider>/`; build tagged mp3s with `test/helpers/id3.ts`.
- The page itself (`main.ts`, `flow.ts`) is tested in headless Chrome by `test/renderer/page.browser.test.ts`
  (playwright-core, on the GPU or else SwiftShader; skipped without Chrome): a new look or setting the page draws gets a
  case there. Functions run in the page are typed by hand (`PageRoot`), never passed as strings, which its CSP refuses.
- A test that blocks Node (a loop, a call that never returns) is killed after 60 s and named (`test/helpers/watchdog.ts`;
  `SLEEVE_TEST_BLOCKED_S`). When limiting a run yourself, use `timeout -k 10 SECONDS`, so one that ignores the signal
  ends too, over ssh above all: nothing else stops it there.
- CI (`.github/workflows/test.yml`) runs the tests and `npm run typecheck` on every push, Node 24 and latest.

## Workflow

- Run `just check` (`npm run test:brief` and `npm run typecheck`) before every commit.
- Semantic versioning in `package.json`, an annotated `vX.Y.Z` tag per release; one bump per finished change.
- Keep `CHANGELOG.md` (Keep a Changelog) current under `## [Unreleased]`, written for users.
- Keep `TODO.md` current: `- [ ] **Title.** (pN) [category] summary` under the right project; tick items off.
