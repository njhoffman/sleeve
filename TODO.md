# TODO

Roadmap and open issues for sleeve, a synced-lyrics fetcher and viewer that starts over from Sunamu
(`~/git/Sunamu`, the working fork) and lyricist. Items that depend on the stack wait until it is decided.

Reviewed: 2026-12-28

Categories: robustness cleanup security

## 3. Lyrics fetching

- [ ] **A source of word timings.** (p2) [feature] (added 2026-11-02) Word-by-word highlight (0.12.0) needs `words`, and almost no
      lyrics have them: on 2026-11-02 none of the 27 cached answers did, nor any of 160 LRCLIB synced records for
      8 popular tracks (no enhanced LRC tags, `hasWordSync` false on all). Today only a word-timed `.lrc`
      sidecar gives them; the rest falls back to `?words=estimate`. Candidates, best first:
      (1) LRCLIB's `lyricsfile` (below): free and allowed, but the data is rare for now; re-sample later.
      (2) Musixmatch's official API, `track.richsync.get`: word timing by ISRC or Spotify id, the best data, but
      richsync and full synced lyrics are commercial plans only, priced on request (no public price; the free
      plan returns about 30% of a lyric, by third-party accounts, unverified). Ask Musixmatch for a quote for
      personal, non-commercial use before anything else (see Look into Musixmatch again).
      (3) NetEase `yrc` (word-by-word, `[start,dur](wordStart,wordDur,0)word`, centiseconds): the public
      `/api/song/lyric` and `/v1` return `lrc`, `tlyric` and an empty `klyric`, no `yrc`; community
      clients get it from the encrypted eapi/weapi endpoints, imitating the app, which is out as for Musixmatch.
      NetEase has an official open platform (developer.music.163.com: app id and private key, lyrics among its
      APIs), but whether it returns `yrc`, costs anything, or takes developers outside mainland China is
      unknown; its docs and sign-up are in Chinese and want a registered developer. Worth one look.
      (4) Alignment: time the words ourselves from the audio (forced alignment of known lyrics, e.g. a
      Whisper-based aligner, after vocal separation) for local files, stored as a sidecar. Heavy, offline only,
      but works for the whole library; fits the planned batch tagging.
      2026-12-04: LRCLIB's lyricsfile is now a real source (0.59.0, above); keep this open for songs it lacks.
      2026-12-04: Musixmatch's official API with the user's Grow key is now a provider (0.60.0, item below). Alignment
      trialled on charon (CPU, ctc-forced-aligner's ONNX MMS model, within each LRC line's window; trial kit in
      `~/.cache/sleeve-align-trial` there): on one song (138 words) the median word-start error was 480 ms on the mix and
      465 ms on Demucs vocals against 1845 ms for `?words=estimate`, but p90 5.8-8.5 s, and 230 s a song (487 s with
      Demucs) on CPU: days for the library. Parked as the fallback for songs neither LRCLIB nor Musixmatch times; run
      the 20-song trial (`align_trial.py`) before building it.
      2026-12-08: NetEase's yrc needs no eapi: the public `/api/song/lyric` returns it with `yv=-1`, in ms (not
      centiseconds), for 16 of 40 of this library's NetEase answers. Against LRCLIB's word times (25 songs): words a
      median 100 ms off, lines 100 ms (p90 520) against its LRC's 271 ms (p90 1200). Done in 0.88.0: the NetEase
      provider builds its lyrics from yrc when it has words; schema 15 forgets its found answers. Words now come for
      ~51% of tracks from LRCLIB or Musixmatch where both were asked; NetEase's share adds to that. The 20-song alignment
      trial is running on charon (`trial-20.log` in the kit) for the rest.
      2026-12-08: the 20-song trial (6108 words, LRCLIB's word times as truth): estimate median 446 ms (p90 1900), CTC
      on the mix 200 ms (p90 1730, 158 s a song), on Demucs vocals 200 ms (p90 1690, 431 s a song with Demucs): vocals
      add nothing. But its estimate was the pre-0.63.0 copy (90 ms a letter); the tuned one measured 202 ms (p90 946) on
      the bench's 500 songs, so the aligner may not beat it. Next: the trial again, mix only (about 55 min on charon,
      when it is free): `align_trial.py` now runs sleeve's own estimate (`estimate.mts`), counts words as sleeve does
      (pieces up to a space), scores every method on the same words with each line's first word apart, strips the
      aligner's words to letters (a hyphen broke two lines: "c != -"), and writes each word's times and aligner score
      to a JSONL file; `--vocals` brings Demucs back. Then: drop alignment if it does not clearly beat the estimate,
      try aligned times only above some score if its median wins but its misses stay, build it if it wins clearly.
      Some 1561 of charon's files have lines but no words (the fill of 2026-12-08): about 68 h of CPU at 158 s each.
      Done in 0.89.0: word-timed lyrics rank above a higher score, and `sleeve cache fill` stores the library's answers
      ahead of playback (run on charon's 8349 files, 2026-12-08).
- [ ] **Lyrics for harmonic.** (p3) [feature] (added 2026-11-04) harmonic (`~/git/harmonic`) is a visualizer driven by separated stems,
      and wants timed lyrics for its scenes. It has just started, and its real separation waits on AWS GPU quota (noted
      2026-11-04), so nothing here is decided. Ideas, to settle with it: sleeve as its source of lyrics, instead of its
      planned "import line-timed lyrics" and `lyric_tracks` fetching a second time (`sleeve lyrics FILE --json` may be
      most of it; its fields for source, timing granularity and offset match what sleeve knows, and picks, marks and
      offsets come along). Identity differs: harmonic knows a recording by checksums and a 48 kHz sample timeline, sleeve
      by artist, title and length, in milliseconds. In the other direction, aligning lyrics to its vocal stem could give
      the word timings no provider has (see "A source of word timings"); untried. A contract goes in writing first, as
      with musicman.

## 4. Tag writing
- [ ] **Register sleeve with LRCLIB.** (p2) [chore] (added 2026-11-02) An app in https://lrclib.net/developers gets an `Lrclib-App-Id`
      (public, safe to ship) and about 180 requests a minute instead of 90, and a way for them to reach us.
      sleeve would send the header when one is configured. LRCLIB still answered 429 about 180 times in the
      fourth dry run at about 85 requests a minute, below the 90 its docs give; the registered allowance would
      cover that. 0.29.0 sends the header when `~/.config/sleeve/lrclib-app-id` holds an id; registering is left.

## 9. Timed words

Ideas of 2026-12-04, once LRCLIB's lyricsfile (0.59.0) and Musixmatch's richsync (0.60.0) made word times common (about
a quarter of the library). Sources stay under A source of word timings (section 3); these are about getting the most
out of the words once they are there.

### Getting and keeping them

- [x] **Stored answers outlive the service.** (p2) [feature] (added 2026-12-29) (done 2026-12-29 21:24) 314 library files have word times from
      Musixmatch alone (250 its words over the file's lines, 64 its lyrics), at $200 a month for about one new such file
      a week. Without the key (or at its daily limit) Musixmatch is left out of the lookup, stored answers included, so
      they would vanish the day the plan ends; and sleeved deletes answers past their 180 days when it starts. Decided
      2026-12-29: keep them in sleeve.db. A service that cannot be asked reads its stored answers only (a found one at
      any age), and pruning keeps found answers past their time; asking the service again still replaces them.
      Done in 0.109.0: `notAsked` in `fetchLyrics.ts` reads a keyless or limited provider's stored answers
      (`LyricsCache.get`'s `anyAge`), words lent over a file's lines included; `prune` and `--expired` drop only
      "none" answers. Live, without the key: 310 and 400 words on two of the 314 files, where 0.108.2 showed none.

### Measuring

- [ ] **Word times for harmonic.** (p3) [feature] (added 2026-12-04) harmonic will want words with start and end for its effects. Check
      that `sleeve lyrics --json` gives them in a form it can use (the line ends above, `wordsFrom`) before changing its
      shape; note what it needs in harmonic's docs first.

### The clock under the words

A word is 200-400 ms, so position errors that never showed per line now do. Found by the same review of 0.60.0.

## 18. Review of 2026-12-19

- [x] **The cover is served without the token.** (p3) [security] (added 2026-12-19) (done 2026-12-28 20:54) Since 0.105.0 the WebSocket
      wants the token, but `GET /art/current?key=` and `GET /art/colors?key=` (src/daemon/server.ts) do not: any
      user of the machine, or of one forwarding the port, who guesses or sees a track key gets the cover and its
      colors, which tells what is playing. Read-only and the key must match the playing track, so low risk. Fix:
      take `?token=` (or a cookie set with the page) on those routes too, and have the page add it to the cover URL.
      Done in 0.108.0: `/art/*` answers 401 without `&token=` (`refusedArt`, src/daemon/server.ts), the page's
      `coverUrl` adds it; backdrop 3.116.0 sends the token its hello says (its docs/specs/sleeve.md first).
- [x] **Fill only the songs a run left short.** (p3) [feature] (added 2026-12-19) (done 2026-12-19 21:36) `sleeve cache fill ~/Music/Sorted`
      goes through every file again, about 40 a minute while Musixmatch is asked (its matcher calls are paced), so
      the 8363 files take hours, though most answers are stored. Musixmatch's 2000 lyrics calls a day also mean a
      run gets word times from it for only part of the library. A `--missing` (or `--status=lines,unsynced,none`)
      switch that picks the files whose last fill result fell short (`fill_results`) would make the follow-up runs
      short, one a day until Musixmatch has been asked about every song.
      Done in 0.106.0: `sleeve cache fill --missing` (`-m`), by each file's newest result in `fill_results`.
- [x] **Dependency updates.** (p3) [chore] (added 2026-12-28) (done 2026-12-28 20:42) Behind within their ranges: music-metadata 13.2.2 ->
      13.10.0, typescript 7.0.2 -> 7.1.2, playwright-core 1.66.0 -> 1.66.1, @types/node 24.19.4 -> 24.19.5; in
      `shell/`, electron 45.6.1 -> 45.8.2 and x11 4.4.0 -> 4.4.1 (`npm outdated` in both). `npm audit` finds
      nothing. music-metadata is the one to watch: eight minors of tag parsing, behind the `TagReader` interface
      (`src/core/tags/musicMetadata.ts`), so `just check` and a `sleeve cache fill -m` over the library should show
      any change in what the files' tags give.
      Done in 0.107.1, ranges raised to match. `musicMetadataReader.read` over all 7461 library files gives
      byte-identical results under 13.2.2 and 13.10.0, embedded lyrics included.
- [x] **mocha's glob and minimatch advisories.** (p3) [chore] (added 2026-12-28) (done 2026-12-29 20:07) `npm audit` reports 3 moderate
      advisories, dev-only: minimatch 10.2.6 (GHSA globparts amplification, escape()) and glob 13.0.7 (ignore patterns
      without braceExpandMax), both pinned by mocha 12.0.3 (`glob ^13`, `minimatch ^10.2.2`), the latest mocha.
      `npm audit fix` cannot move them; `--force` would downgrade mocha to 11.4.0. No real exposure: mocha globs only
      this repo's own spec patterns. Update mocha once a release takes glob 14.0.6+ and minimatch 11.0.8+.
      Done in 0.108.2: `overrides` in package.json give mocha glob ^14.0.9 and minimatch ^11.0.31 (`npm audit`: 0).
      mocha calls only `glob.hasMagic`, `glob.sync` and `minimatch()`, unchanged across those majors; the suite, a
      single file and `--ignore` pick the same files. Drop the overrides once a mocha release takes them itself.
- [x] **Spotify ids in the MusicBrainz UFID.** (p3) [bug] (added 2026-12-28) (done 2026-12-28 20:54) 306 library files hold a Spotify track id
      (22 base62 characters) in their `UFID` frame for `http://musicbrainz.org`, where a MusicBrainz recording id
      (a UUID) belongs, so `FileTags.musicbrainzId` equals `spotifyId` for them (e.g. Michael Hedges, Breakfast In
      The Field, 01 - Layover). No provider uses `musicbrainzId` today, so nothing breaks; it would when one asks by
      it. Tell musicman, which writes the tags (its `docs/09-contract.md` first); in sleeve, take `mbRecordingId`
      only when it is a UUID (`src/core/tags/musicMetadata.ts`, `fromMetadata`).
      Done in 0.108.0: `musicbrainzRecording` takes a UUID only (309 files left out: the 306 and 3 others);
      musicman has the item for the writer and the repair (its TODO, section 8).
- [x] **The word effects browser test is timing-bound.** (p3) [test] (added 2026-12-28) (done 2026-12-28 21:27) "runs every word effect at
      once as animations" (test/renderer/page.browser.test.ts, near line 1072) counts the animations running at a
      moment and failed once with 12 for at least 13 while another project's suite ran beside it; alone it passes.
      Count at a fixed point of the page's clock (or wait for the count) rather than at a wall-clock moment.
      Done in 0.108.1. Two races, reproduced under full load (2 failures in 16 runs): getAnimations leaves out finished
      effects, so the count fell as the read slid later into the word (now it waits for a frame with the full set);
      and the 12-line song from 5 s could end before the next line became current (the test sings 28 lines now).
      15 runs out of 15 pass with all 8 cores busy.
- [ ] **The current-line style browser test is timing-bound too.** (p3) [test] (added 2026-12-29) "styles the current line
      and the word being sung with --lyrics-current-* and --lyrics-word-*" (test/renderer/page.browser.test.ts) failed
      twice with other projects' suites loading the machine (load 20-47 on 8 CPUs): a 15 s waitForFunction timeout, then
      getComputedStyle on a word that was gone by the time it was read. Alone it passes (3 of 3, on 0.108.2 and 0.109.0).
      Wait for the word and read its style in one step, as 0.108.1 did for the word effects. The shell's xvfb tests
      (test/shell/layout.test.ts) timed out in the same run.
- [ ] **package-lock.json was left at 0.110.1.** (p3) [chore] (added 2026-12-30) The 0.110.2 bump (ef7dc57) changed
      package.json only, so the next `npm install` leaves the tree dirty. Bump with
      `npm version --no-git-tag-version X.Y.Z`, which writes both files, and add a test that their versions agree.
- [x] **History reads a --missing run fairly.** (p3) [feature] (added 2026-12-28) (done 2026-12-28 20:34) `sleeve cache history` sets a
      run that left files out (`--missing`, `--limit`) against the whole run before, so 2026-12-28's 2633 files read
      `words 4421 -> 157`. Compare such a run with the run before over its own files only, and add a `now` column:
      each file's newest result over the runs on the same paths, against the last whole run.
      Done in 0.107.0: `FillHistory.counts(run, { over })` and `latestCounts`, the columns in `historyColumns` (src/cli/cache.ts).
- [x] **sleeved takes 35 s to listen on charon.** (p2) [bug] (added 2026-12-30) (done 2026-12-30 00:48) Restarted on 2026-12-30, sleeved
      used 75 to 85% of a core and 570 MB for 35 s between the players' first try and `listening` (port and socket),
      so pages and backdrop's watcher could not connect; the run before it used 38 s of CPU in 3.5 minutes. Profile
      the start (`--cpu-prof`): likely the cache's prune or a full read of `sleeve.db`. Listen first and do the
      rest after.

## Completed

### 11. Review of 2026-12-08 (completed 2026-12-08)

Three reviews of the code (core and players; daemon, page, CLI and shell; backdrop's use of sleeve) after 0.89.2.

### 12. Review of 2026-12-08, evening (completed 2026-12-08)

Found in a second scan after 0.92.0. Fixed at once and not listed here: `sleeve shell` closing its own window
(0.91.0's wrapper check), `cache history --json`, the fill's network-down stop with a provider left out, history paths
as typed, the MPRIS retry, `sleeve line`'s subscription, the negative-offset rewrite, `--changes [run]` in the docs.

### 2. Plan gaps (address later) (completed 2026-12-10)

Design questions raised in the stack review of 2026-11-02. Each is a decision to settle before the
build items that depend on it, listed in the later projects.

### 8. Renderer and backdrop integration (completed 2026-12-10)

Found 2026-12-04 by a review of sleeve 0.57.0 and of backdrop's sleeve engine (its 3.30 and phase 6 work).

### 10. Players, daemon and CLI upkeep (completed 2026-12-10)

From the review of 2026-12-05: sleeved, the players it follows and the commands that talk to it.

### 17. Artist pictures (completed 2026-12-30)

- [x] **Serve the playing artist's pictures.** (p2) [feature] (added 2026-12-12) (done 2026-12-30 00:13) musicman 1.155.0 keeps several
      pictures per artist (`musicman artists`), each a portrait or a background (width at least 1.5 times the height),
      with its size. Read them from musicman's `artist_picture_files` view (read-only; banned ones are left out),
      matched on the track's Spotify artist id, then its MusicBrainz artist id, then the name; or ask
      `musicman artists pictures ARTIST --format=json`, which looks up an artist it has not seen (about 2 s, so
      a Spotify-only artist gets pictures too). Contract: musicman's `docs/09-contract.md` (artist_picture_files).
      Serve one at random as `/art/artist?key=&kind=portrait|background`, the same one for the whole track, 404
      when there is none so a page falls back to the cover. The files live on charon only until musicman's host
      sync carries them (minerva has no audio files yet either).
- [x] **Page looks with the artist's pictures.** (p2) [feature] (added 2026-12-12) (done 2026-12-30 00:13) A portrait in the cover's place,
      and a background behind the lyrics (blurred and dimmed like the cover, with the scrim), as `style` names
      backdrop's presets can pick. Needs the item above; contract in backdrop's `docs/specs/sleeve.md`.
