# TODO

Roadmap and open issues for sleeve, a synced-lyrics fetcher and viewer that starts over from Sunamu
(`~/git/Sunamu`, the working fork) and lyricist. Items that depend on the stack wait until it is decided.

Reviewed: 2026-12-28

Categories: robustness cleanup security

## 3. Lyrics fetching

- [x] **Musixmatch metadata for musicman.** (p2) [feature] (added 2026-12-10) (done 2026-12-10 11:43) musicman wants Musixmatch's
      track, artist, album and chart metadata and track.lyrics.analysis.get, through sleeve, which holds the key and the
      daily counts. Agreed with musicman's session 2026-12-10: sleeve asks and counts, musicman matches, stores and tags.
      Done in 0.98.0: `sleeve musixmatch METHOD name=value... [--for spotify:ID|isrc:CODE | --artist --title]`, the
      body as JSON, exits 4 (no key), 5 (403), 6 (daily limit), failures as JSON on stderr; ids from stored answers
      (`LyricsCache.knownId`). The analysis is in Grow, counted as a lyrics call.

- [x] **Provider interface and lyrics model.** (p1) [feature] (done 2026-11-02 15:41) One model for lines, optional word timings
      (enhanced LRC), translations, provider, and a match score; providers return candidates, not one result.
      Done in 0.1.0: `src/core/types.ts`, `Provider` in `src/core/providers/provider.ts`.
- [x] **LRCLIB provider.** (p1) [feature] (done 2026-11-02 15:41) lrclib.net is free, open, keyless and returns synced LRC with
      duration matching; Sunamu lacks it. Make it the first provider.
      Done in 0.1.0: `/api/get` with the duration, `/api/search` as fallback, retries on 503/429.
- [x] **Candidate matching by duration and fuzzy title/artist.** (p1) [feature] (done 2026-11-02 15:41) Sunamu takes the first synced
      result from the provider order, which picks wrong songs. Score candidates (duration within ~2 s,
      normalized title without "remaster"/"feat." noise) and keep the alternatives.
      Done in 0.1.0: `src/core/match.ts` (bigram similarity, duration window, vetoes, threshold 0.6).
- [x] **Local sources: sidecar LRC and embedded tags.** (p1) [feature] (done 2026-11-02 15:41) Read `.lrc` next to the file and USLT/SYLT
      from ID3; needs the real file path, which MPD gives and MPRIS often does not.
      Done in 0.1.0: `sidecar` and `embedded` providers, through the `TagReader` adapter.
- [x] **Fallback chain across all providers.** (p1) [feature] (done 2026-11-02 15:41) Decided 2026-11-02: use every available source,
      each a fallback for the others. Query in parallel with a per-provider timeout, rank candidates
      by score (synced beats unsynced), and isolate failures so one dead provider never blocks the rest.
      Done in 0.1.0 for sidecar, embedded and LRCLIB: `src/core/fetchLyrics.ts`; more providers plug in.
- [x] **LRCLIB is overloaded for uncached lookups.** (p2) [bug] (done 2026-11-02 19:04) In a 10-file sample of the library on 2026-11-02,
      2 lookups failed with 503 "ServerOverloaded" after both retries; cached ones answer at once. Misses are
      what other providers and the cache are for: port Musixmatch/NetEase next, cache found and not-found
      results, and in batch tagging back off and retry later instead of failing the file.
      Mitigated in 0.2.0 (cache) and 0.3.0 (NetEase covers the misses); batch tagging defers files (0.14.0).
      Sampled again 2026-11-02: 8 of 12 uncached `/api/get` answered 503; some recover within seconds, some
      stay 503 for minutes on `/api/search` too (1 of 3 back after two minutes). Done in 0.13.0 for playback:
      the lookup shows the first provider's answer (`onPartial`), retries LRCLIB once, and sleeved asks failed
      providers again after 20 s, 1, 3 and 10 min (`takeLater` in `src/now/session.ts` decides whether the
      answer replaces what is shown). Batch tagging (0.14.0) defers such files in `tag_retries` (path,
      attempts, next attempt) and spaces online lookups with `--delay`, so a run skips and comes back.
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
- [x] **Word timing from LRCLIB's lyricsfile.** (p3) [feature] (done 2026-12-04 21:46) LRCLIB records now carry `hasWordSync` and a
      `lyricsfile` (YAML: lines with `start_ms`/`end_ms`, words when word-synced). Parse it when
      `hasWordSync` is true for karaoke timing; needs a YAML parser and a recorded word-synced fixture.
      Sampled 2026-11-02: no word-synced record among 160, and 2026-11-03: none among 100 for five popular tracks
      (all have a `lyricsfile`), and 2026-11-04: none among 400 for 20 tracks, popular and recent, with no `words:` in any
      `lyricsfile`, and none in the 12265 answers cached. Wait until some exist to record a fixture.
      2026-11-05, from the 13106 synced LRCLIB records cached for this library: 2 flagged among up to 340, both in the newest 100 and the same song (identical lines and times); none in 100 at random or 140 older. The flag can be trusted: `words: []` on unflagged records is empty.
      Shape: `version: '1.0'`, `metadata`, then `lines` of `text`, `start_ms`, `end_ms`, `words`, each word `text` (trailing space kept), `start_ms`, `end_ms`, in ms from the start of the song. Too rare to show yet; a fixture can now be recorded, its text replaced with placeholders. Sample again in a few months.
      2026-12-04: no longer rare: 8 word-synced among the first ~50 of this library's tracks searched (The Scientist,
      DLZ, Eulogy, Open Fire...), and on many records of each popular song. Words carry only `start_ms`.
      Done in 0.59.0: `wordSyncedLines` (the yaml package), blank LRC lines kept after a line's last word; schema 9
      forgets LRCLIB's stored answers so they come again with words. Fixture `get-word-synced.json` (placeholder words).
- [x] **Queries without a duration cannot tell versions apart.** (p3) [feature] (done 2026-11-03 11:03) `sleeve lyrics -a -t` without `-d`
      scores live and album versions alike (all 1.0 for "Everything In Its Right Place"). Prefer the record
      whose album matches, or the most common duration among candidates, when no duration is given.
      Done in 0.19.0: `typicalDuration` (match.ts), the length at least two passing candidates share with no
      rival as common; candidates are scored against it without the veto. The album already counts (weight 0.05).
- [x] **Port the NetEase provider.** (p1) [feature] (done 2026-11-02 16:01) Decided 2026-11-02: NetEase next, to cover LRCLIB's misses.
      Done in 0.3.0: `src/core/providers/netease.ts`; search results scored before fetching the
      best two lyrics, credit lines dropped. A 10-file library sample found synced lyrics for all 10, NetEase
      covering the 3 LRCLIB "server busy" answers.
- [ ] **Lyrics for harmonic.** (p3) [feature] (added 2026-11-04) harmonic (`~/git/harmonic`) is a visualizer driven by separated stems,
      and wants timed lyrics for its scenes. It has just started, and its real separation waits on AWS GPU quota (noted
      2026-11-04), so nothing here is decided. Ideas, to settle with it: sleeve as its source of lyrics, instead of its
      planned "import line-timed lyrics" and `lyric_tracks` fetching a second time (`sleeve lyrics FILE --json` may be
      most of it; its fields for source, timing granularity and offset match what sleeve knows, and picks, marks and
      offsets come along). Identity differs: harmonic knows a recording by checksums and a 48 kHz sample timeline, sleeve
      by artist, title and length, in milliseconds. In the other direction, aligning lyrics to its vocal stem could give
      the word timings no provider has (see "A source of word timings"); untried. A contract goes in writing first, as
      with musicman.
- [x] **Report lyrics as wrong or mistimed.** (p2) [feature] (done 2026-11-05 14:21) Tell sleeve the lyrics shown are not this song's, or are
      timed wrong, so it stops showing them and tries the next best. Only for this track, kept until taken back.
      Done in 0.39.0: `src/core/reports.ts`, schema 8; the `x` and `t` keys and the pick panel, `sleeve ctl wrong`,
      `mistimed`, `unreport`, `sleeve reports`, `sleeve tag --fix-reported`. Lyrics are caught by id and by content, since
      the file holds what LRCLIB gave. Nothing is sent to LRCLIB.
- [x] **Look into Musixmatch again.** (p3) [feature] (done 2026-12-04 22:40) Wanted for word-level richsync and lookups by ISRC and
      Spotify id. Blocked 2026-11-02: `token.get` now gives anonymous clients a placeholder token of zeros,
      so Sunamu's approach no longer works, and getting past that by imitating the desktop app is out.
      Options: (1) the user's own token from their logged-in Musixmatch account, in a sleeve config file:
      keeps richsync and ID lookups, but still the unofficial API, against its terms, and the token can be
      revoked; (2) the official API with a developer key: allowed, but the free plan has no synced lyrics
      and full lyrics need a paid plan; (3) leave it out. Revisit after NetEase and the daemon.
      Checked 2026-11-02: richsync (`track.richsync.get`) is on the commercial plans only, priced by quote;
      developer.musixmatch.com could not be fetched to confirm the plans. Next step: ask them for a quote.
      2026-12-04: the user's own key, Grow plan: matcher, richsync and subtitles answer (the free plan refused richsync and
      subtitles with 403). LRCLIB's word-synced records match Musixmatch's richsync times exactly (The Scientist), so they
      likely come from it. Done in 0.60.0: `src/core/providers/musixmatch.ts`, key from the config file or the env.
- [x] **Match by IDs from the file's tags.** (p2) [feature] (done 2026-11-02 17:45) Files carry `sp_track_id`, `sp_isrc`/`TSRC`,
      `sp_duration_ms` and MusicBrainz IDs (not every file yet). Read them via the MPD path and pass
      them to providers that accept IDs; use the duration for scoring. Exact IDs beat fuzzy text.
      Done in 0.9.0 as track identity: no provider takes IDs (LRCLIB and NetEase search by text), so the
      ISRC and Spotify id identify the track for stored answers, picks and offsets instead (schema 3), and
      the MusicBrainz recording id is read into the query. In a 60-file sample on 2026-11-02, 85% of files had
      ISRC and Spotify id, 75% a MusicBrainz recording id. Looking tracks up by ID waits on a provider that
      takes one (see Look into Musixmatch again).
- [x] **Lyrics cache in SQLite.** (p2) [feature] (done 2026-11-02 15:55) Replace Sunamu's file cache with `node:sqlite` (as backdrop does):
      track key, chosen candidate, alternatives, user offset, user-pinned flag.
      Done in 0.2.0: online answers found and not found in `$XDG_DATA_HOME/sleeve/sleeve.db`,
      `--no-cache`, `--refresh`, `sleeve cache [clear]`. The pick and offset parts moved to the next item.
- [x] **Per-track timing offset and manual pick.** (p2) [feature] (done 2026-11-02 16:11) Let the user nudge sync and choose another
      candidate, and remember both. Store them in `sleeve.db` (schema 2) next to the cached answers.
      Done in 0.4.0: `sleeve pick`, `sleeve offset`, `TrackPrefs` (`src/core/prefs.ts`); offsets belong to
      the candidate they were set for and come back as `offsetMs` for the display to apply.
- [x] **"No correct lyrics" pick.** (p3) [feature] (done 2026-11-03 19:10) A negative pick: the user marks a track as having no right
      lyrics anywhere (or as instrumental), so the display stays empty instead of showing the ranking's wrong
      choice. Left out of 0.4.0.
      Done in 0.25.0: `TrackPrefs.setMark`, `sleeve pick --none`/`--instrumental`, `sleeve ctl mark`, the pick panel.
      Lyrics already in a marked file stay there; `sleeve tag` reports them. Emptying them could be a later flag.
- [x] **Relative offset nudges for the daemon.** (p3) [feature] (done 2026-11-02 16:48) The display will nudge by steps (+/-100 ms);
      add `TrackPrefs.adjustOffset` (or a protocol message) when the daemon exists. `sleeve offset` sets
      absolute values only.
      Done in 0.5.0: `NowPlaying.nudge(deltaMs)`, bound to + and - in `sleeve now`; the daemon will expose it.
- [x] **Recorded HTTP fixtures for provider tests.** (p1) [test] (done 2026-11-02 15:41) Providers must be testable offline; record real
      responses once and replay them.
      Done in 0.1.0: `test/fixtures/lrclib/` replayed by `test/helpers/fetch.ts`.
- [x] **CLI: fetch lyrics for one track.** (p1) [feature] (done 2026-11-02 15:41) `sleeve lyrics --artist A --title T --duration S [--json]`
      as the first usable piece, before any player or UI.

      Done in 0.1.0: `sleeve lyrics [file]` with --artist/--title/--duration, --format, --all, --json, --providers.
- [x] **Lookups without a Musixmatch key are stored as "none" for a week.** (p2) [bug] (done 2026-12-04 23:23) `musixmatch.ts:143` returns `[]`
      with no key and `fetchLyrics` stores it as not found (NOT_FOUND_TTL_MS, 7 days): every track played or tagged
      before the key is added gets a Musixmatch miss, and after adding it those tracks do not ask Musixmatch for a week
      (`sleeve cache` also counts thousands of misses). sleeved also reads the key once per process (`known`), so a key
      file made after start is ignored until a restart. A provider without credentials should be skipped, not cached
      (a flag on Provider, or an "unconfigured" error neither stored nor reported); re-read the key file on mtime
      change. Reproduced on a scratch cache. From a review of 0.60.0 (a9ac945, 2026-12-04); line numbers are that commit's.
      Done in 0.62.1: `Provider.unavailable()` leaves it out of the lookup (not asked, stored or reported; `-p` names the
      reason); the key file is read again when it changes (`watchedMusixmatchKey`); migration 11 drops stored misses.
- [x] **A refused richsync or subtitle call throws away the fallbacks.** (p2) [bug] (done 2026-12-04 23:23) `musixmatch.ts:101`, `:108-129`
      `call()` throws on any status but 200 and 404, and `lyricsFor` does not catch it, so a 402/403 on
      `track.richsync.get` (the free plan refuses it, see above) never tries `track.subtitle.get` or
      `track.lyrics.get`; errors are not cached, so each lookup of such a track spends two requests and fails again. A
      `richsync_body` that does not parse does the same. The test (`musixmatch.test.ts:86-94`) asserts the throw, so this
      is a design call. Treat 402/403 there as "not in the plan", fall through, and remember it for the session; a
      `sleeve musixmatch check` (one request: key valid, which methods the plan allows, kept in sleeve.db, a warning when
      the key file is readable by others) would let lookups skip refused methods from the start. Reproduced with a fake
      fetch.
      Done in 0.62.1: 402/403 and an unparsable richsync body fall through; refused methods are remembered per process;
      with nothing else found the refusal is thrown (not stored). `sleeve musixmatch check` is left for later.
- [x] **Musixmatch plain lyrics keep the API's trailer.** (p2) [bug] (done 2026-12-04 23:42) `musixmatch.ts:125-127`
      `lyrics_body` from the official API can end with "...", "******* This Lyrics is NOT for Commercial use *******"
      and a numeric tracking line, and on restricted plans is about 30% of the text: shown, cached as found for 180
      days, and written to tags as unsynced lyrics. Strip the trailer, distrust a cut body, and record a
      `track.lyrics.get` fixture (none exists). Suspected from the API's documented behavior; not checked against a
      Grow-plan answer.
      Done in 0.63.1: a body with the commercial-use notice is an excerpt (`plainLines` gives null); a Grow-plan body was
      checked live (whole, no trailer); trailing blank lines dropped.
- [x] **A malformed richsync body breaks the lyrics or the lookup.** (p3) [bug] (done 2026-12-05 00:17) `musixmatch.ts:69-87`
      A last line without `te` adds a blank line timed NaN (null after the cache's JSON), which `lineAt` reads as
      current for the rest of the song; a piece without `c`, or a line without `x` and words, throws a TypeError and
      fails the provider with no fallback to subtitles. Validate as `lrclib.ts` does (`isMs`) and drop to subtitles on
      bad data. Reproduced with `richsyncLines` on crafted input.
      Done in 0.67.1: `richsyncLine` validates each line; a line without `ts` makes the body none (subtitles next); a bad
      piece keeps the line's text; no `te`, no end or break; migration 13 drops stored answers with a null-timed line.
- [x] **Musixmatch gives one candidate.** (p3) [bug] (done 2026-12-05 00:23) `musixmatch.ts:145-150`
      `matcher.track.get` returns a single track; another edition (live, remaster, single edit) 10 s or more off is
      vetoed by `scoreCandidate` and Musixmatch adds nothing, cached as found but rejected. An ISRC match without lyrics
      also stops there. Fall back to artist and title when the ISRC match has none, or ask `track.search` for a few
      candidates to score. An ISRC match could also count as `exact`, like the Spotify id.
      Done in 0.67.2: an ISRC match is `exact`, and one without lyrics falls back to artist and title. Not done: `track.search`
      for several candidates (a call per lookup against the daily quota).
- [x] **Two processes migrating sleeve.db at once.** (p3) [bug] (done 2026-12-05 00:17) `db.ts:201-205`, `:210`
      `user_version` is read outside the transaction and `BEGIN` is deferred: sleeved restarting after `just install`
      while `sleeve tag` starts, both see the old version, and the second runs the migration again after busy_timeout.
      Migration 9 (a DELETE) is idempotent, but the next ALTER TABLE fails with "duplicate column name" and that process
      cannot open the db. `BEGIN IMMEDIATE`, then read `user_version` again inside it. Reproduced by simulating the
      interleave.
      Done in 0.67.1: each step under `BEGIN IMMEDIATE`, the version read again inside; tested with four processes.
- [x] **Offsets per player.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 04:34) The same song plays from another
      master in MPD than in Spotify, so one offset per track does not fit both. Keep an offset per player beside a shared
      one, set it from the command line and from a rofi menu. Stored in sleeve.db only: it covers Spotify, survives a new
      lookup, and needs nothing from musicman's tag contract.
      Done in 0.75.0: schema 14 (`player_offsets`); the player's own wins, else the shared one; `ctl nudge`/`offset`
      save the playing player's (`--shared` for the other), `ctl offset reset`, `ctl offsets [--json]`, `sleeve offset
      --player`, seconds (`2.5s`); the rofi applet `lyrics` in the dotfiles.

- [x] **Cached answers matched by Spotify id or ISRC at any length.** (p2) [bug] (added 2026-12-05) (done 2026-12-08 16:01) `trackMatch`
      (`src/core/db.ts:61`) ORs in `spotify_id = ?` and `isrc = ?` with no duration window, but an answer depends on
      the length it was asked with (LRCLIB `/get` sends it, NetEase keeps the songs scored against it). A file tagged
      at 245 s hands its record to Spotify playing the same id at 239 s, undoing `queryForPlayback`'s 2 s rule; the
      other way, a Spotify answer reaches `sleeve tag` and `doubts()` calls it N s longer without the right length
      being asked, which may explain some of the doubtful files 5 to 10 s off. The two lookups also keep replacing
      each other's row. Match ID rows within `DURATION_WINDOW_MS` for `answers` (picks and offsets in `track_prefs`
      keep matching by ID alone), with a test past the window.
      Done in 0.84.0: `trackMatch(key, { sameLength: true })` for answers; picks and offsets match by ID at any
      length still. This undoes the sharing identity.test.ts asserted across 4.8 s (a Spotify edit and a file).
- [x] **`shiftLyrics` leaves the lines' end where it was.** (p2) [bug] (added 2026-12-05) (done 2026-12-08 15:58) `src/core/timing.ts:8`
      shifts each line's time and words but not `end`, so `sleeve lyrics` with an offset prints the closing `<mm:ss>`
      unshifted: `[00:10.00]<00:10.00>One <00:11.00>two<00:12.00>` at +3 s gives `...<00:14.00>two<00:12.00>`, an end
      before its last word that parsing drops. The page is right only because `src/now/lines.ts` adds the offset
      itself. Shift `end` too, clamped, with a case in `test/core/timing.test.ts`. Done in 0.84.0.
- [x] **`parseLrc` takes a bracketed time in the text for a timestamp.** (p3) [bug] (added 2026-12-05) (done 2026-12-08 15:59)
      `src/core/lrc.ts:61` uses every `[m:ss]` match on a line, the text being what follows the last: `[00:12.00]Meet
      me at [10:30] tonight` becomes two lines of "tonight", one at 10:30. Take only the run of timestamps at the
      start of the line; a test. Done in 0.84.0.
- [x] **Exact online candidates skip every check.** (p3) [robustness] (added 2026-12-05) (done 2026-12-08 16:00) `match.ts:106` scores exact
      at 1 with no veto and `doubts()` (`tagger.ts:221`) passes it, so Musixmatch's match by ISRC (exact) is written
      to tags with no length or span check, though its catalog can map an ISRC to another edition. Keep the skip for
      sidecar and embedded lyrics only. Done in 0.84.0.
- [x] **`transaction()` begins deferred.** (p3) [robustness] (added 2026-12-05) (done 2026-12-08 15:59) `src/core/db.ts:259` runs `BEGIN`, so
      read-then-write transactions (`quota.take`, prefs' lookup then insert) can fail at once with
      SQLITE_BUSY_SNAPSHOT when another process commits in between, which `busy_timeout` does not retry: sleeved and
      `sleeve tag` both taking Musixmatch quota could defer a file. Unconfirmed, reasoned from SQLite's locking.
      `BEGIN IMMEDIATE`, as `migrate()` does. Done in 0.84.0, confirmed first by a test ("database is locked" with `BEGIN`).
- [x] **Expired answers never pruned.** (p3) [perf] (added 2026-12-05) (done 2026-12-08 16:02) `answers` rows past their TTL are ignored but
      never deleted (`cache.ts:72`): the live db is 9.2 MB with a 4 MB WAL, about 1,770 answers, 53 of them expired
      NetEase misses. Delete expired rows at sleeved's start or with `sleeve cache clear --expired`, then checkpoint. Done in 0.84.0: sleeved prunes them as it starts, and `sleeve cache clear --expired`.
- [x] **NetEase scores in its provider.** (p3) [cleanup] (added 2026-12-05) (done 2026-12-08 16:03) `netease.ts:71` calls `scoreCandidate` and
      `THRESHOLD` to keep its two best songs, against AGENTS.md's rule that providers return unscored candidates, and
      it is why NetEase's answer depends on the query's length. Move the pre-filter into `match.ts` as a helper, or
      name the exception in AGENTS.md. Done in 0.84.0: `likeliestTracks` in match.ts, named in AGENTS.md; the answer's
      dependence on the length asked is the cache's to keep apart (above).
- [x] **`sleeve musixmatch --for` can use the id of a song sleeve rejected.** (p2) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      `knownId` (`src/core/cache.ts`) returns `candidates[0].id` of any found row, unscored, reported-wrong ones
      too, so musicman can store another song's metadata and analysis (36 of 276 stored Musixmatch answers score
      under THRESHOLD). The matcher's best guess for `--artist/--title` is taken unscored as well. Score the
      candidates against the row's artist, title and duration, with reports applied, and return none under
      THRESHOLD; tell musicman to check what it fetched by `--for spotify:` since 0.98.0.
- [x] **One Musixmatch limit blocks all its calls.** (p2) [robustness] (added 2026-12-10) (done 2026-12-10 14:59)
      `Quota.take` blocks the provider until 00:00 UTC when only the 2,000 `lyrics` calls are used up, refusing some
      18,000 catalogue calls left; and analysis counts as lyrics, so a musicman run over 2,000 tracks takes
      Musixmatch's word times off the screen for the day. Block by provider and kind, with a lower lyrics ceiling
      for `sleeve musixmatch` than for lookups. The pace is also per process, and any 429 blocks the day.
- [x] **Answers with nothing usable are kept 180 days.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      `found` (`src/core/cache.ts`) is set by there being candidates at all, so one where every candidate is the
      wrong song, length or script waits half a year rather than 7 days before it is asked again (52 of 850 stored).
      Use NOT_FOUND_TTL when none scores at THRESHOLD after `latinCandidates`, in `prune` and `stats` too.
- [x] **`sleeve musixmatch --for isrc:` fails on an ISRC Musixmatch refuses.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      The provider takes the matcher's 400 for a well-formed ISRC as no match; the CLI (`src/cli/musixmatch.ts`)
      exits 1, which a library run retries for ever. Share the handling (null, exit 0), and take `--artist/--title`
      beside `--for` as the fallback.
- [x] **Use musicman's ISRC for Spotify tracks.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 15:01)
      musicman's spotify queue gives `isrc` for the playing and queued tracks, which `spotifyNext` drops, so
      streamed songs match on Musixmatch by name only, where its wrong matches come from. Carry it through
      `PlayingTrack` into the query: an exact match, and stored answers, picks and offsets shared with the library
      file.

## 4. Tag writing
- [x] **Batch-write lyrics into ID3 tags.** (p2) [feature] (done 2026-11-02 19:04) `sleeve tag DIR [--missing-only] [--dry-run]` over the
      library (7338 mp3 files in `~/Music`). Decide USLT with LRC text (widely read) versus SYLT (proper
      but poorly supported), rate-limit provider calls, and never overwrite user lyrics without a flag.
      Must preserve musicman's custom ID3 fields; see the musicman integration item in Planning.
      Rules from musicman's contract (docs/09-contract.md, "Lyrics in the library's tags"): change `USLT` and
      `SYLT` only, byte for byte nothing else and not the tag version (so a frame-level writer of our own, not
      node-id3); exactly one `USLT`, replaced in place; a `USLT` with text only with `--force`; write through a
      temporary file renamed over the original, only if mtime and size are unchanged since the read; leave the
      new mtime. The library on 2026-11-02 (musicman's db, 7107 songs): 3957 have a `USLT`, 3878 of them empty
      (language `XXX`), 79 plain lyrics from beets' lyrics plugin, none LRC. `beet write`/`beet modify` would
      write beets' own lyrics back over ours; musicman never runs them.
      Done in 0.14.0: `sleeve tag PATH... [--write] [--force] [--unsynced]` (src/core/tagger.ts, the frame writer
      in src/core/tags/id3.ts and lyricsTag.ts, deferred files in `tag_retries`, schema 4). Changed on the user's
      word (contract updated, musicman 1.56.1): synced lyrics replace beets' plain ones without `--force`; LRC
      already there stays. Checked against musicman's node-id3 on a copy of a library file: it reads the lyrics,
      keeps them through an update, and the audio and the other frames are unchanged. A preview of one album with
      beets lyrics: 9 of 9 would get synced lyrics. Written 2026-11-02 (La Roux, Trouble In Paradise): 9 of 9 in
      23 s, audio and every other frame identical to a backup, node-id3 reads the LRC, a second run passes them by.
- [x] **Faster library runs.** (p2) [perf] (done 2026-11-02 19:27) `sleeve tag` took 73 s for 9 uncached files. Measured 2026-11-02:
      answers are fast (LRCLIB 180 ms, NetEase 650 ms for search and two lyrics); the cost was the 1 s pause
      per file and LRCLIB's retry, and LRCLIB's 503 for lookups it has not cached (half of a random sample)
      lasts minutes, so the retry a second later almost never helped. Done in 0.15.0: `--jobs` (2) files at once,
      requests to each host 300 ms apart across them (src/core/throttle.ts, `--delay`), reports in file order,
      `--limit` never overshot, LRCLIB without its retry in batch runs. 24 random files, no cache: 70-91 s before,
      22-33 s after; `-j 3` gave 19 s but 7 deferred instead of 3-4, so 2 stays the default.
- [x] **Library dry run, 2026-11-02.** (p1) [chore] (done 2026-11-05 19:01) 7551 files (188 of them in `.musicman`, now left out): 5512
      would write, 1762 deferred (all LRCLIB), 118 not found, 101 has lyrics, 58 instrumental; 410 NetEase answers
      were "纯音乐" stand-ins (provider fixed, cache rows deleted). An audit of the first 833 written from the
      cache: LRCLIB 203, none under 0.85; NetEase 630, about 50 under 0.85, 133 more than 2 s off, 36 ending early
      or late (remixes given the original's lyrics, a Korean song under Gorillaz' "Intro"). Fixed in
      0.16.0: version markers in match.ts, `doubtful` in the tagger, providers waited for in order.
      A second dry run (`--retry-now`) was stopped at 1809 files: 1317 deferred, LRCLIB answering 429 "Too many
      requests from this IP" (its limit is about 90 a minute; 0.15.0 sent up to 200, two at a time). Fixed in
      0.16.1 (provider `rateLimit`, serial hosts in the throttle).
      Fourth dry run, 2026-11-03 (0.16.2, 7363 files, 1 h 54 min): 2884 would write (1689 LRCLIB, 1195 NetEase;
      1881 replacing unsynced lyrics), 3838 deferred (about 3650 LRCLIB 503s, 180 429s, 5 502s; 1910 with NetEase
      lyrics held, 157 with a NetEase instrumental), 225 instrumental, 180 not found, 172 has lyrics, 64 doubtful.
      `--write` run the same night. 0.17.0 takes the later provider's answer after a day and three tries.
      Written 2026-11-03: 3456 overnight, 586 more at 10:03. 110 of the 4042 held non-Latin letters (NetEase
      credits and notes in Chinese, Cyrillic look-alikes, 4 songs wrong outright); after 0.19.0 104 were
      rewritten and 6 had their USLT emptied (no lyrics in Latin script; Talking Heads' "Animals" and Cypress
      Hill's "Bitter" have unsynced English ones on LRCLIB).
      Repeat runs for the deferred files followed. 2026-11-04 (7348 files): 900 written, 248 deferred, 23 waiting, 168 of the written from NetEase after LRCLIB kept failing.
      Done 2026-11-05 with `--retry-now`: 69 written (all LRCLIB, 39 replacing unsynced lyrics), 5694 has lyrics (355 of them unsynced), 528 instrumental, 859 not found, 198 doubtful, none deferred. About 5408 files have synced lyrics.
- [x] **Honor LRCLIB's `Retry-After`.** (p1) (done 2026-11-02 23:13) [fix] Its docs say clients must: on a 429 (and a 503, usually 1 s)
      wait at least that many seconds, with up to 30% jitter, or risk a temporary ban. sleeve ignores it: the
      daemon's retry waits a fixed second, and `sleeve tag` goes on with the next file. The throttle could hold
      the host until it runs out; lrclib.ts's retry could wait for it.
      Done in 0.16.1, in the provider rather than the throttle, so sleeved and `sleeve tag` share it: a hold
      until Retry-After plus up to 30% jitter, during which requests fail at once (`LrclibHeldError`) unsent.
      0.16.2: a hold ending within 5 s is waited out; the third dry run showed 1 s holds after 503s deferring
      416 of the first 1000 files unasked.
- [x] **Review the doubtful files.** (p2) [feature] (done 2026-11-05 20:04) 198 files after the 2026-11-05 run have synced lyrics held back as not fitting: 148 are 5 to 10 s off the file's length, 36 run past its end, 14 stop early.
      Done in 0.42.0: `sleeve review <paths>`, closest match first: accept, preview, another candidate, skip, or mark. `--list` prints them without asking.
- [ ] **Register sleeve with LRCLIB.** (p2) [chore] (added 2026-11-02) An app in https://lrclib.net/developers gets an `Lrclib-App-Id`
      (public, safe to ship) and about 180 requests a minute instead of 90, and a way for them to reach us.
      sleeve would send the header when one is configured. LRCLIB still answered 429 about 180 times in the
      fourth dry run at about 85 requests a minute, below the 90 its docs give; the registered allowance would
      cover that. 0.29.0 sends the header when `~/.config/sleeve/lrclib-app-id` holds an id; registering is left.
- [x] **Waited-out fallbacks.** (p3) [feature] (done 2026-11-03 19:11) Files written from NetEase after LRCLIB failed for a day (0.17.0) keep
      those lyrics even once LRCLIB answers. Could record them (their report says "failing since") and offer a
      run that asks LRCLIB again for just those, replacing the lyrics when LRCLIB's fit.
      Done in 0.26.0: `TagFallbacks` (schema 7), `sleeve tag --recheck-fallbacks`.
- [x] **A library run with the network down defers everything.** (p2) [bug] (done 2026-11-05 19:08) On 2026-11-05 a run with Wi-Fi off gave 277 `lrclib: fetch failed`, each counted as a provider failure: 265 files moved to the longest wait, and such
      failures also count toward taking a later provider's answer after a day and three tries. A run that finds the network down should stop rather than defer, without counting those attempts.
      Done in 0.40.0: no name resolved or no route means `offline`, with nothing recorded, and three within a minute stop the run. A connection that hangs still counts as the provider timing out, so it is deferred.
- [x] **Stale rows in `tag_retries`.** (p3) (done 2026-11-05 19:08) [cleanup] 42 rows no run will ever clear: 28 for files in a dot-directory, which runs leave out, and 14 for files no longer on disk.
      Done in 0.40.0: `pruneRetries` forgets them at the start of a run over their directory.
- [x] **LRCLIB's refusals in library runs.** (p3) [perf] (done 2026-11-05 19:08) About half the less-known tracks get a 503 from LRCLIB on
      first ask and are deferred when NetEase has nothing synced; with the 10 min / 1 h / 6 h / 24 h backoff a
      library run needs several passes. Watch how many stay deferred after a full run before tuning the backoff
      or adding a `--until-done` that loops over deferred files.
      Watched, and no change needed: 1611 deferred or waiting, then 271, then none on 2026-11-05 with `--retry-now`. The backoff does its job, and `--retry-now` is the loop.

- [x] **A mis-sized ID3 frame drops every frame after it.** (p2) [robustness] (added 2026-12-05) (done 2026-12-08 16:06) `parseId3`
      (`src/core/tags/id3.ts:62`) stops at the first 0 byte, taking it for padding, without checking that only zeros
      follow; `withUslt` then rebuilds the tag from the frames it read. A v2.4 tag with plain 32-bit frame sizes (a
      known tagger bug) parsed as `['APIC:182']` and lost its `TXXX:sp_track_id` on write: musicman's contract broken.
      Throw `Id3Error` unless every byte to the tag's end is 0; tests for a cut-short frame list and for bytes past
      the last frame.
      Done in 0.84.1. Not measured on the library: this machine holds no audio files. Files with junk after their
      frames are now reported as errors rather than written; the next `sleeve tag` run shows how many.
- [x] **Retries and fallbacks keyed by different path forms.** (p3) [bug] (added 2026-12-05) (done 2026-12-08 16:07) Retries store the real
      path (`tagger.ts:410`) but `pruneRetries` compares them with `path.resolve(root)`, so under a symlinked library
      root nothing is pruned; fallbacks store `path.resolve(file)` (`tagger.ts:480`), so `--recheck-fallbacks` through
      another path to the file finds none. Use real paths for both stores and the roots; a test with a symlinked root.
      Done in 0.84.1; fallbacks stored under the old form are still read.

## 9. Timed words

Ideas of 2026-12-04, once LRCLIB's lyricsfile (0.59.0) and Musixmatch's richsync (0.60.0) made word times common (about
a quarter of the library). Sources stay under A source of word timings (section 3); these are about getting the most
out of the words once they are there.

### Getting and keeping them

- [x] **Synced lyrics in the file keep word times away.** (p1) [bug] (done 2026-12-04 23:09) A file whose tags hold synced lyrics (`sleeve tag`
      wrote thousands) is answered locally and nothing goes online (`haveSynced`, `fetchLyrics.ts`), so it never gets
      LRCLIB's or Musixmatch's word times, though they have them for its lines. When the local lyrics have no words, ask
      the online providers anyway (or only those with word times, cached as usual) and lay their words over the
      file's lines where the text matches; keep the file's lines and timing when it does not.
      Done in 0.61.0: the providers with word times (`Provider.words`: LRCLIB, Musixmatch) are asked when the lyrics shown
      have none; they only lend their words (not ranked). Live: The Scientist from its tags took Musixmatch's words on
      all 26 lines.
- [x] **Words over another source's lines.** (p2) [feature] (done 2026-12-04 23:09) The general case of the above: the lines shown come from one
      source (the user's pick, an offset tuned to them) and the words from another. Match lines by normalized text,
      shift the words by the difference in line start, and leave lines that do not match untimed. Say which source
      gave the words (`wordsFrom` on the result).
      Done in 0.61.0: `src/core/words.ts`, matched word by word (Dice 0.6 a line; "-in'" is "-ing", one letter apart in
      words of 4+), unmatched words spread between their neighbours; for picks and NetEase too; `wordsFrom`.
- [x] **Tags drop the word times.** (p2) [feature] (done 2026-12-04 23:56) `sleeve tag` writes `formatLrc(..., { words: false })`, so word times
      fetched once are lost for the file. Keep plain LRC in `USLT` for players, and put the words where sleeve reads
      them back: a `SYLT` frame, a `TXXX:LYRICS_WORDS` field, or only sleeve.db. Any new frame goes into musicman's
      contract first (its `docs/09-contract.md`).
      Decided 2026-12-04: only sleeve.db. Its answers keep the words, and 0.61.0 lays them over a file's own lines, so no
      new frame and no change to musicman's contract.
- [x] **Line ends.** (p2) [feature] (done 2026-12-04 23:16) A word ends where the next begins, and a line's last word where the next line
      starts, so a held last note fills too slowly and a line before a break fills across the whole silence. Richsync
      (`te`) and the lyricsfile (`end_ms`) both give each line's end: carry it as `end` on `LyricLine` (protocol and
      `docs/protocol.md` with it) and end the last word there; use it for when a line goes dim, too.
      Done in 0.62.0: `LyricLine.end` from richsync `te`, the lyricsfile's `end_ms` and enhanced LRC's closing time (written
      back by `formatLrc`), carried by the overlay; `wordTimings` ends the last word (or an estimate) there. Not done: a
      line going dim at its end; the blank lines at breaks (richsync, LRC) already cover the long gaps.
- [x] **Words a little wrong, lines right.** (p3) [feature] (added 2026-12-04) (done 2026-12-05 01:47) Reporting `mistimed` (`t`) drops the whole lyrics' timing.
      A third kind, `words`, would keep the lines and their times and drop only the word times (back to whole lines
      or `?words=estimate`), for sources whose words drift.
      Done in 0.71.0: report kind `words` (matched like `mistimed`, by id or line times; `withoutWords` and `keepsOut` in
      reports.ts), `w` and a pick-panel button, `sleeve ctl words`; `sleeve tag --fix-reported` ignores it.
- [x] **Word times out of order.** (p3) [bug] (done 2026-12-05 00:23) `wordTimings` keeps each start at or after the one before, but a word past
      the next line's start, or a line whose words begin long after the line, is kept as given. Check the data from
      both providers (the scan's 1,800-odd songs) for such cases and clamp or drop them in the provider, with a test.
      Checked 2026-12-05 on 500 LRCLIB records (23,778 word-timed lines): none run past the next line, 2 start more than
      1 s after their line (the fill waits for them, as it should). Richsync offsets are relative to the line. No clamp
      needed; closed without code.
- [x] **Rank word times closer to the score.** (p3) [feature] (added 2026-12-04) (done 2026-12-05 01:44) `rankCandidates` puts score before words, so a line-only
      answer at 0.98 beats a word-timed one at 0.95 for the same song. Treat scores within a small margin (0.05?) as
      equal before preferring words; check with the cache which picks would change.
      Measured 2026-12-05, no change made: of the 2,596 library tracks with word-timed LRCLIB records (charon's scan),
      2,582 already show word times, 10 have no word-timed candidate passing at all, and a 0.05 margin would change 2
      (Death Cab for Cutie "Title and Registration" NetEase 1.00 to LRCLIB 0.987; Pink Floyd "Speak to Me"). The exact
      LRCLIB match is the word-timed record almost always; the margin gains one track.
- [x] **Musixmatch's quota.** (p2) [chore] (done 2026-12-04 23:56) The Grow plan's daily or monthly limit is not known here. Count requests per
      day in sleeve.db, show them in `sleeve cache`, and back off for the day on the quota's status (402, or 429)
      instead of failing every lookup; `sleeve tag` over the library should stop early with a clear message.
      Done in 0.65.0: `ProviderQuota` (src/core/quota.ts, schema 12) counts calls per UTC day and kind; Grow's limits
      (20,000 calls, 2,000 lyrics calls; config.json for others); at a limit, 402 or 429 the provider is left out until
      00:00 UTC (`sleeve tag` goes on without it rather than stopping). 402 no longer means "not in the plan".
- [x] **A lyricsfile word without a time drops out of the line's text.** (p2) [bug] (done 2026-12-04 23:42) `src/core/providers/lrclib.ts:84`
      Words without a valid `start_ms` are filtered and the line text is rebuilt from the rest, ignoring the
      lyricsfile's own `text`: "I love you" with "love " untimed shows (and `sleeve tag` writes) "I you". A line whose
      words are all empty becomes a blank line. When the joined words differ from the line text, keep the text and drop
      the words; one shared check in both providers (missing or unordered times, a word far outside its line, an empty
      word, text mismatch), counted in the debug log or `sleeve cache`, would make bad source data visible. Reproduced
      with `wordSyncedLines`. From a review of 0.60.0 (a9ac945, 2026-12-04); line numbers are that commit's.
      Done in 0.63.1: `wordsFit` (src/core/words.ts) in both providers: times present and in order, the first at most 1 s
      early, the words joined equal to the line text; otherwise the line keeps its text without words. Not done: counting
      them in a log or `sleeve cache`.
- [x] **A word-timed candidate that overtakes the shown one drops the tuned offset.** (p2) [bug] (done 2026-12-04 23:42) `src/core/match.ts:151`, `src/core/fetchLyrics.ts:142`
      Ranking prefers words among equal scores, and the offset applies only to the candidate it was set on: a track
      tuned +400 ms on LRCLIB record 1 shows a Musixmatch richsync or a word-timed LRCLIB sibling at offset 0, with no
      notice; schema 9 made every LRCLIB track ask again. Keep the offset's candidate first, or carry the offset to one
      whose line times match within ~150 ms (`sameTimes`), or at least report it. Reproduced at 0.60.0 with fake
      providers; check it against 0.61.0's words laid over other lines, which may cover part of it.
      Done in 0.63.1: the candidate the offset was set on goes first while it passes; others' words are laid over it.
- [x] **Picks made before 0.59.0 never get word times.** (p3) [bug] (done 2026-12-05 00:23) `src/core/db.ts:180-184`, `fetchLyrics.ts:203`
      Migration 9 deletes only `answers`, and an online pick is its stored snapshot, so a picked LRCLIB record whose
      lyricsfile has words keeps the wordless copy unless `--all`. Refresh a pick's snapshot when its provider answers
      with the same id, keeping the pick.
      Done in 0.67.2: the picked provider's same record with words is shown and saved as the pick's snapshot.
- [x] **Lines from the lyricsfile and richsync are not sorted.** (p3) [bug] (done 2026-12-05 00:17) `lrclib.ts:97`, `musixmatch.ts:69`
      `parseLrc` sorts; these do not, while `lineAt` stops at the first later line and blank insertion uses
      `findIndex`: times [5000, 4000, 6000] at 4500 show nothing current. Sort stably in both. Mechanics reproduced;
      whether either source sends them out of order is unknown.
      Done in 0.67.1: both sorted stably by start.
- [x] **Richsync punctuation becomes separately timed words.** (p3) [bug] (done 2026-12-04 23:16) `musixmatch.ts:66-75`
      The comment says a piece without letters joins the word before, but only whitespace does: "don", "'", "t", ","
      give four words where one was sung, which throws off word counts for the count-in, `pop`/`word` styles and
      harmonic. Join pieces without `\p{L}\p{N}` to the previous word (or the next, for a leading "(" or quote). Also
      document `words` in docs/protocol.md:98: `{ time, text }`, ms from the track start, `offsetMs` applies to them,
      and joined they equal the line text, which clients rely on.
      Done in 0.62.0: a piece without letters joins the word before (a leading one the next), and a piece right after
      another without a space joins it; `words` and `end` documented in docs/protocol.md.
- [x] **The extra LRCLIB search is wasted in `sleeve tag`.** (p3) [perf] (done 2026-12-05 00:17) `lrclib.ts:236-246`
      Every get hit without word times now makes a second, serial /search (about 85 a minute), doubling a library-wide
      tag run's LRCLIB time, while the tagger writes `words: false`. Also :236 skips the search whenever
      `hasWordSync`, even when `wordSyncedLines` returned null. A `words: false` hint for tag runs (until "Tags drop the
      word times"), and test the parsed lines rather than the flag.
      Done in 0.67.1: `ProviderContext.words`/`partial()`; a partial answer is not stored. Parsed words, not the flag, skip
      the search.
- [x] **Keep enhanced LRC's end tag.** (p3) [feature] (done 2026-12-04 23:16) `parseWords` (`src/core/lrc.ts`) drops a trailing `<mm:ss.xx>`
      with no text, which enhanced (A2) LRC uses for the last word's end, and `formatLrc` never writes one: reading it
      into the planned `end` (Line ends, above) and writing it lets sidecar files carry line ends without a new format.
      Done in 0.62.0 with Line ends.
- [x] **Stored answers outlive the service.** (p2) [feature] (added 2026-12-29) (done 2026-12-29 21:24) 314 library files have word times from
      Musixmatch alone (250 its words over the file's lines, 64 its lyrics), at $200 a month for about one new such file
      a week. Without the key (or at its daily limit) Musixmatch is left out of the lookup, stored answers included, so
      they would vanish the day the plan ends; and sleeved deletes answers past their 180 days when it starts. Decided
      2026-12-29: keep them in sleeve.db. A service that cannot be asked reads its stored answers only (a found one at
      any age), and pruning keeps found answers past their time; asking the service again still replaces them.
      Done in 0.109.0: `notAsked` in `fetchLyrics.ts` reads a keyless or limited provider's stored answers
      (`LyricsCache.get`'s `anyAge`), words lent over a file's lines included; `prune` and `--expired` drop only
      "none" answers. Live, without the key: 310 and 400 words on two of the 314 files, where 0.108.2 showed none.

### Display

- [x] **Word highlight styles.** (p2) [feature] (done 2026-12-05 00:04) One style today: the sung part of each word filled in the current
      color. Add `--lyrics-words: fill | word | pop | underline | none`: `fill` as now; `word` lights each word whole
      when it starts (no sweep, easier to read at a glance); `pop` lifts and brightens the word being sung for a moment;
      `underline` sweeps a bar under the line instead of recoloring it; `none` shows whole lines even with word times.
      A case for each in `page.browser.test.ts`.
      Done in 0.67.0: `WORD_STYLES` through the protocol (`display.words`), URL, stylesheet, shell and ctl; `styledFill` and
      `singingWord` in view.ts; a browser case for each style and a live change from none.
- [x] **A color for the words sung.** (p3) [feature] (done 2026-12-05 00:27) The sung part takes `--lyrics-color`, the line's own color. A
      `--lyrics-sung-color` (default: the same) and `--lyrics-sung-glow` would let the fill stand out from the rest of
      the current line, with the same contrast check as the other colors (`textTheme`).
      Done in 0.68.0: `--lyrics-sung-color` and `--lyrics-sung-glow` (the glow on the fill's copy; the underline bar takes
      the color only).
- [x] **Ease the fill.** (p3) [feature] (done 2026-12-05 00:46) The fill moves at a steady rate through each word. Options: linear (now), a
      quick start and slow finish per word, or a step per letter group. Needs the line ends above to look right on the
      last word.
      Done in 0.69.0: `--lyrics-word-ease` (`linear`, `ease-out`, `ease-in-out`, `steps`; `easedFill` in view.ts), as
      `wordEase` in `display`.
- [x] **A count-in after a break.** (p3) [feature] (added 2026-12-04) (done 2026-12-05 01:15) After a gap of several seconds (the blank lines at breaks), show
      three dots that fill in turn over the last seconds before the next line, as karaoke does. `--lyrics-count-in:
      3s | off`.
      Done in 0.70.0: `countIn` (view.ts), dots over the next line, `--lyrics-count-in` (3s default, or off); after 5 s
      without singing, counted from the line before's end or a blank line; the song's first line too. Page only.
- [x] **Backing vocals.** (p3) [feature] (added 2026-12-04) (done 2026-12-05 02:33) Lines often carry backing vocals in parentheses ("(Come up to meet you)"),
      sung over or after the lead. Draw them smaller and dimmer, and check whether richsync or the lyricsfile marks
      them, or the singer of a duet part, more precisely than the parentheses.
      Done in 0.72.0: neither source marks them (lyricsfile keys: text, start_ms, end_ms, words; richsync: ts, te, l, x),
      so balanced parentheses it is (`backingParts`, `backingWords` in view.ts). In 500 LRCLIB records 4.6% of lines have
      them: 737 at the end, 259 whole lines, 72 at the start (some of those credits, "(Hit-Boy)", dimmed alike).
- [x] **Where the timing came from.** (p3) [feature] (added 2026-12-04) (done 2026-12-05 01:45) Nothing shows whether the words are timed by the source,
      estimated, or not at all. A small mark in the pick panel and `sleeve now` (`words: musixmatch`, `estimated`), and
      `wordsFrom` in `sleeve lyrics --json`.
      Done in 0.71.0: `wordSource` (lines.ts) in the page's source line, the pick panel, `sleeve lyrics` and `sleeve now`;
      `wordsFrom` was already in `--json`.
- [x] **Words in the terminal and status bars.** (p3) [feature] (done 2026-12-05 00:30) `sleeve line` prints the current line; `--word` could
      print the word being sung (or the line with the sung part marked), on each change, for a status bar or tmux.
      Done in 0.68.0: `sleeve line --word` (`wordAt` in lines.ts, every 50 ms; the line worked out locally too). Not done:
      the line with the sung part marked, and estimated words.
- [x] **Click a word to seek.** (p3) [feature] (done 2026-12-05 00:28) A click on a line seeks to the line (0.28.0); with word times, a click
      on a word could seek to that word instead, through the same `seek` command.
      Done in 0.68.0: `clickStart` (view.ts), from the word's start as the fill has it; estimated words play from the line.

### Measuring

- [x] **Tune `?words=estimate` on real word times.** (p2) [feature] (done 2026-12-04 23:39) The trial put the estimate's median error at
      1.8 s on one song. With 1,800-odd word-timed songs, measure it properly (like `align_trial.py`, in Node over the
      stored answers: no audio needed) and try better guesses: syllables instead of letters, a pause at commas, the
      line's end where known, the last word held longer. Keep the best as the default and the measure as a script.
      Done in 0.63.0: `src/bench/words.ts` (`just bench-words --grid`) over 500 records in ~/.cache/sleeve/word-truth;
      letters at 120 ms, pause 2 after punctuation, last word x1.5: median 248 -> 202 ms, p90 1221 -> 946, <=500 ms 71% -> 78%.
      Syllables (vowel groups) no better. Not tried: the line's end (estimated lines have none).
- [x] **A playlist of word-timed songs.** (p3) [chore] (added 2026-12-04) (done 2026-12-05 02:30) From the scan (`~/.local/state/sleeve/wordsync-scan.jsonl` on
      charon) and Musixmatch, write an MPD playlist of songs with word times (`sleeve review --words`, or a just
      recipe), for trying the display on real songs.
      Done in 0.72.0 as `just words-playlist` over the scan (2,476 songs on charon, musicman's `.musicman/`
      working directories left out: MPD indexes them too, but they are not the library).
      Musixmatch is left out: knowing which songs it has richsync for costs a call per song.
- [x] **Gradient lyric colors.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 04:47) backdrop's lyrics menu wants gradient
      choices for `--lyrics-color`, `--lyrics-sung-color` and `--lyrics-color-coming` (asked from backdrop's session).
      Done in 0.76.0: 2 to 4 stops and an optional angle, across each row of a line (`box-decoration-break: clone`),
      the sung copies aligned to their row (`alignGradients`); drop-shadows stand in for text-shadow, which paints over
      a clipped background.
- [x] **Word and line looks, and word effects.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 05:16) Glow, color and
      other styling for the current line and the word being sung apart, and effects for the word being sung paced by
      the lyrics (a pulse to the word color, and others).
      Done in 0.77.0: `--lyrics-current-color`, `--lyrics-word-{color,glow,scale,lift}`, and `--lyrics-word-effects`
      (pulse, ripple, wave, swell, spotlight, bounce, rise, trail) driven each frame from view.ts `wordLooks` and
      `bounceAt`. With gradients each word paints its own part of the line's gradient, so moved words keep it.
- [x] **Horizontal scrolling mode.** (p3) [feature] (added 2026-12-05) (done 2026-12-10 11:19) A mode where the lyrics run across the screen
      in one row, right to left, the word being sung kept at a fixed point (a third in, or the middle), with the same
      word looks and effects (`--lyrics-word-*`, `--lyrics-word-effects`) as the lines. Questions: one row of the
      whole song or line by line with a gap; how it sits with `--lyrics-area` (a strip) and the now panel's strip;
      whether lines with no word times scroll at a steady rate through the line; and what backdrop's overlay wants.
      Done in 0.97.0 as decided 2026-12-10: one row of the whole song with `--lyrics-row-gap` between lines, the fixed
      point from `--lyrics-align` (a third in, the middle, two thirds in), lines without word times at an even rate, and a
      display setting (`direction`) so backdrop can switch to it live; `view.ts` `rowPosition`, demo presets `ticker*`.
- [x] **What word fill costs.** (p3) [perf] (added 2026-12-04) (done 2026-12-05 05:31) Each word of the current line is drawn twice (a clipped full-color copy);
      add a word-timed scene to `bench-gpu` (a long line, `?words=estimate` on a fixed song) to see what it costs on
      the overlay against whole lines.
      Scenes added in 0.72.0 (`words`: `?words=estimate`; `long`: twelve-word lines); waiting on a run:
      `just bench-gpu --scene transparent` (the baseline and three of them, about 2 minutes).
      Run 2026-12-05 (one round, 2560x1440 overlay, transparent; CPU summed over sleeve's processes): whole lines 14.6%
      CPU (long lines 14.3%); word fill 45.5% on four-word lines and 86.9% on twelve-word ones; with spotlight 101.8%
      (582 MB); with every word effect 151.7% and 1110 MB (429 MB without). The GPU stays under 2% throughout: the
      cost is CPU, painting, and grows with the words on a line. Follow-ups below.
- [x] **Make word fill cheap.** (p2) [perf] (added 2026-12-05) (done 2026-12-05 06:10) Word fill costs 3 to 6 times whole lines in CPU (above),
      with the GPU idle, so the time is likely raster: each frame's new `--fill` repaints the current line, its
      blurred text-shadows included. Profile one frame first (a Chrome trace of the bench's long-lines-words scene)
      to see paint against style and script. Then try: the sung copies in a layer of their own (`will-change`), so a
      fill change repaints a word and not the shadowed line; fewer fill steps for short words; skipping frames where
      no word's fill moved by a visible amount. Measure each with the bench.
      Profiled 2026-12-05 (headless Chrome traces, 2560x1440): the bench's song of 900 twelve-word lines inflates it.
      Each changed --fill repaints the whole #lines layer, a cost that grows with the song (paint 27% of the main
      thread at 900 lines, 2% at 60). On the overlay with 60 lines: whole lines 11.2% CPU, word fill 50.9%, every
      effect 116.7%. Neither text-shadow nor a layer of its own for the copies, words or line changed the paint. What
      is left at 60 lines is the per-frame --fill and its restyle (main thread 31% against 11%). Options: drive the sweeps
      on the compositor (Web Animations on transforms, set at each word's start and on seek, pause and offset) rather
      than from script each frame; or fewer updates. The bench should use a song of realistic length.
      Done in 0.77.3: fill and underline are Web Animations on transforms (the copy slides in, its text slides back),
      checked against the playback each frame and moved when they drift 40 ms, pause or change rate; a gradient
      underline is uncovered by clip-path, which would squeeze its colors as a transform. Overlay, 60 lines, two
      rounds each: script 44.5/43.6%, clip-path animation 39.2/47.6% (no gain), transforms 21.8/22.7%. The bench now
      plays 60 lines from the start of each scene. Left per frame: the word effects' variables (next item).
- [x] **What the word effects cost in memory.** (p2) [perf] (added 2026-12-05) (done 2026-12-05 06:40) Every effect at once takes the overlay
      from 429 MB to 1110 MB and adds 65% CPU; spotlight alone adds 150 MB and 15%. Find which: wave's letter spans
      (on every line, not only the current one), the transitions on transforms (each a layer while it runs), ripple's
      echo, or spotlight's blur on every other line. Build letters only on the current line if wave is the cause.
      Found 2026-12-05: most of the memory was the bench's 900-line song (60 lines: 543 MB against 421 for word fill
      alone). For CPU, each effect set all five variables on every word whatever was on; fixed in 0.77.2. Each still
      adds main-thread time over fill alone (60 lines): wave 17%, trail 9%, pulse 8%, ripple 4%, swell 4%.
      Done in 0.77.4: the moving effects are Web Animations, made per word near the playback; every effect at once
      127% to 112% CPU and 543 to 464 MB (word fill alone 38%, spotlight alone 59%). Left: see the two items below.
- [x] **Spotlight's blur.** (p3) [perf] (added 2026-12-05) (done 2026-12-05 08:21) spotlight alone adds about 20% CPU over word fill on the
      overlay, though nothing of it changes per frame: every other line's blur filter is drawn again each frame the
      word fill moves. Try the blur on one layer holding the other lines, or dimming without a blur as an option.
      Done in 0.83.1: the blur cost nothing measurable (the other lines as a text shadow instead: the same); the cost
      was dimming the current line's other words by opacity, each with its sweep running. They dim by their glyphs'
      color now: spotlight alone 58% to 42% CPU on the overlay (word fill alone 34 to 36%).
- [x] **Wave's letters.** (p3) [perf] (added 2026-12-05) (done 2026-12-05 08:41) wave is still the dearest effect (about 10% main-thread
      time over fill in headless Chrome): an animation per letter in each of a word's four copies. Try animating the
      copies' letters from one animation per letter (the copies following by inheritance), or fewer copies when pulse
      and trail are off. A layer per letter (will-change) made no difference.
      Measured 2026-12-05 on the overlay (bench scene "words, wave"): wave alone 57% CPU, word fill alone 34 to 36%;
      the letters split but not animated 44%, so about 8 points are the split letters and 14 their animations. Ruled
      out: making the animations 150 ms ahead rather than 1 s (55%, noise); one animation per word of a registered
      --wave that each letter turns into its lift with calc() (122%: a main-thread restyle every frame). The flash and
      afterglow copies exist only with pulse and trail already. Left to try: letters split on the current line only.
      Done in 0.83.2: the current line's words alone are split into letters, as it becomes current (wave's words are
      unkerned, split or whole, so nothing moves): wave alone 57% to 50% CPU. The rest is the letters' animations,
      which every way tried so far only made dearer.
- [ ] **Word times for harmonic.** (p3) [feature] (added 2026-12-04) harmonic will want words with start and end for its effects. Check
      that `sleeve lyrics --json` gives them in a form it can use (the line ends above, `wordsFrom`) before changing its
      shape; note what it needs in harmonic's docs first.
- [x] **`sleeve lyrics --words`.** (p3) [feature] (done 2026-12-05 00:32) One TSV or JSON row per word (start, end, line, text, offset applied)
      from `wordTimings`, for checking timing against the audio, for tuning `?words=estimate`, and as harmonic's input,
      without changing `--json`'s shape.
      Done in 0.68.0: `wordRows` (lines.ts) and `sleeve lyrics --words` (TSV, or a JSON array with `--json`).

### The clock under the words

A word is 200-400 ms, so position errors that never showed per line now do. Found by the same review of 0.60.0.

- [x] **MPRIS pause, resume and rate changes jump the clock.** (p1) [bug] (done 2026-12-04 23:23) `src/players/mpris.ts:198-207`, `:236-244`
      On a PlaybackStatus or Rate change the new state is emitted with the last sampled position (up to `resyncMs`, 5 s,
      old) until the async resync answers: on pause the lyrics snap back up to 5 s, on resume `positionAt` adds the whole
      pause (after 2 minutes paused, 2 minutes ahead), and a rate change applies to all the time since the last sample;
      if `position()` throws it stays wrong until the next resync. Freeze `this.position` to `positionAt(previous, now)`
      before emitting, then resync. Reproduced with a fake bus that answers late (true 14000 ms: 10000 on pause, 134000
      on resume, 268000 after Rate=2); the existing fake answers at once.
      Done in 0.62.1: `changed()` sets the position to `positionAt(previous, now)` before emitting; tested with a fake bus
      that answers late or fails (the test fails without the fix: 10000 for 14000).
- [x] **Positions are stamped after the round trips.** (p2) [bug] (done 2026-12-04 23:47) `src/players/mpd.ts:229-247`, `mpris.ts:215-226`
      MPD's `refresh` reads status, currentsong and playlistid, then stamps the elapsed from the first reply: with a
      remote MPD the lyrics run 2-3 round trips late. MPRIS stamps the reply time with no half round trip and snaps the
      clock at every 5 s resync, so fills can stutter by the D-Bus latency. Stamp right after status (the request's
      midpoint for MPRIS) and ignore or slew towards differences under ~30 ms. MPD part by reading; the MPRIS jitter is
      suspected.
      Done in 0.64.1: MPD stamps right after status; an MPRIS resync is stamped at the request's midpoint and ignored
      within 30 ms (SNAP_MS) of the running clock. No slewing: a larger difference still snaps.
- [x] **Two players playing: the first listed wins.** (p3) [bug] (done 2026-12-05 00:17) `src/players/hub.ts:16`
      `playing[0]` keeps the lyrics on the player first in the configuration though the user just started the other
      (MPD and a `--mpris vlc`). Prefer the latest `changedAt` among playing players, keeping the Spotify rule if
      musicman needs it.
      Done in 0.67.1: Spotify first, else the latest `changedAt` (a track change counts as starting).
- [x] **`MPD_HOST=@name` never connects.** (p3) [bug] (done 2026-12-05 00:17) `src/players/settings.ts:24`
      An abstract socket needs a leading NUL (`'\0name'`) for Node; `@name` is passed as a path and fails with ENOENT.
      Reproduced. No test parses `@`.
      Done in 0.67.1: `socketPath` turns `@name` into `\0name`; `password@@name` parsed.
- [x] **A fixed output latency.** (p2) [feature] (done 2026-12-05 00:00) Offsets are per track, but Bluetooth (150-250 ms), MPD's httpd or
      snapcast and backdrop's relay (parec into pacat) delay every track alike, which word fills make visible:
      `--latency MS` per player or overall, or read the sink's latency from PulseAudio or PipeWire.
      Done in 0.66.0: per player in config.json, `PlayerHub` moves the active position back by it, `sleeve ctl latency`
      (protocol `latency`) tunes and saves it. Not done: reading the sink's latency from PulseAudio or PipeWire.
- [x] **Tap to sync.** (p3) [feature] (done 2026-12-05 00:35) A key in the window and `sleeve ctl tap`, pressed when the current line or word
      starts, sets the track's offset from the difference: quicker than 100 ms nudges, and precise with word times.
      Done in 0.68.0: the `tap` command (`at`: the press on sleeved's clock), `tapOffset` (nearest start within 10 s),
      Space in the window, `sleeve ctl tap` (from Node's time origin). The nearest start can be the wrong one when the
      lyrics are off by more than half the gap between lines; a nudge or a second tap fixes that.
- [x] **Wildcard MPRIS names.** (p3) [feature] (done 2026-12-05 00:44) `--mpris firefox*` or `chromium*` for instance-suffixed bus names
      (`org.mpris.MediaPlayer2.firefox.instance_1_88`) that change every run; goes with the newest-playing choice.
      Done in 0.69.0: one player per pattern, following the newest matching name (`watchNames` on the bus), named
      without its wildcards. Not done: preferring a playing instance over the newest when several run.
- [x] **A sync readout.** (p3) [feature] (added 2026-12-04) (done 2026-12-05 02:29) Each player's last resync error (sampled against interpolated position) and
      round trip in `sleeve now --once`, `ctl` JSON and the page's status, so late words can be diagnosed.
      Done in 0.72.0 as a probe on demand, not the last resync (MPD never resyncs while playing): `Player.probe`,
      `PlayerHub.probe`, protocol `sync`, `sleeve ctl sync`, `now --once`, the page's `s`.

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

### 1. Planning (completed 2026-11-04)

- [x] **Decide the stack.** (p1) [chore] (done 2026-11-02 15:41) Decided 2026-11-02: TypeScript run directly by Node 24 (no backend build
      step), a headless daemon (`sleeved`) with one WebSocket protocol, a web renderer, Electron only as a
      thin shell for window and overlay modes, a CLI over the core library, mocha + chai + sinon.
- [x] **Decide the backdrop integration boundary.** (p1) [chore] (done 2026-11-02 15:41) Decided 2026-11-02: backdrop places the overlay
      when it runs; without backdrop, sleeve stacks its own overlay; in window mode backdrop is not involved.
- [x] **Decide which Sunamu features to drop.** (p2) [chore] (done 2026-11-02 15:41) Decided 2026-11-02: drop Discord RPC, Last.fm play
      counts, Spotify links, track logging, i18n and Windows support.
- [x] **Salvage the uncommitted fork work.** (p2) [chore] (done 2026-11-02 15:41) `~/git/Sunamu` (origin njhoffman/lyricist) has 24 modified files
      (leveled logger, MPRIS fixes, provider logging) that are not committed or pushed; `~/git/lyricist`
      is a stale clone with only lockfile changes. Commit or stash them before they are lost, so they
      can be read for reference.
- [x] **Decide the musicman integration.** (p2) [chore] (done 2026-11-02 16:48) `~/git/musicman` (v1.51.0, plain JS, pnpm workspace)
      already detects the active player across MPD and Spotify (`musicman status --format json`,
      `common/mpd/`), keeps a SQLite library and writes ID3 tags, including custom fields synced
      with Spotify playlists. Overlaps sleeve's player layer and tag writing. Decide whether sleeve
      reads now-playing from musicman (or shares `common/mpd`) and writes lyrics through musicman's tag
      writer, so two programs never rewrite the same files' ID3 tags independently.
      Decided 2026-11-02 for players (0.5.0): sleeve reads MPD and MPRIS itself, since lyrics need exact,
      immediate position and musicman's adapters are one-shot reads; musicman shares a contract
      (its docs/09-contract.md, 1.55.0): `paths.json` (MPD and the database) and the `spotify_track_files` view,
      so Spotify tracks get their library file. Tag writing is still open (see Batch-write lyrics).
      Tag writing settled 2026-11-02 in the contract's "Lyrics in the library's tags" (musicman 1.55.1):
      sleeve writes `USLT`/`SYLT` itself, not through musicman, and musicman's node-id3 rewrites carry both over.
- [x] **Check license obligations.** (p3) [docs] (done 2026-11-04 01:18) Sunamu is MPL-2.0: any file copied or closely ported from it
      (LRC parser, Musixmatch client) stays MPL-2.0 with its notice. Pick sleeve's license with that in mind.
      Done 2026-11-04 in 0.29.2: MPL-2.0 for the whole project. Comparing every file with Sunamu's found at most
      2% of lines shared, all incidental, so no file needed its own notice.

### 5. Players (completed 2026-11-04)

- [x] **Headless daemon over the session.** (p1) [feature] (done 2026-11-02 17:10) `sleeved`: `NowPlaying` (`src/now/session.ts`)
      behind the WebSocket protocol the renderer and Electron shell will use (state, current line, nudge,
      pick). Decide the protocol messages and how the daemon is started (systemd user unit like musicman's).
      Done in 0.6.0: `src/daemon/` (own RFC 6455 server on `node:http`, NDJSON Unix socket), protocol in
      `src/protocol/` and `docs/protocol.md`, `just install-service`; `sleeve now` is a client when it runs.
- [x] **Unit's node path goes stale.** (p3) [chore] (done 2026-11-03 11:15) `just install-service` writes the absolute path of the
      `node` on PATH (pnpm's) into the unit, as musicman's does; a node upgrade or a moved checkout breaks
      the service until it is run again. A wrapper that finds node at start would avoid it.
      Done in 0.19.1: `ExecStart=/usr/bin/env node ...`, node from the user manager's PATH (imported at login,
      pnpm's included). Without that import the default PATH has no pnpm; add a wrapper if that ever happens.
      A moved checkout still needs `just install-service` again.
- [x] **`sleeve line` for status bars.** (p3) [feature] (done 2026-11-04 00:04) Print the current line each time it changes, from a
      `subscribe` on the daemon's socket, so polybar/i3blocks need no socat and jq (docs/protocol.md showed
      that pipeline).
      Done in 0.27.0; it waits for sleeved and survives its restarts.
- [x] **Prefetch the next track's lyrics.** (p3) [perf] (done 2026-11-02 17:38) MPD's queue (`playlistinfo`) and Spotify's (no MPRIS
      queue; Web API only) could warm the cache, so lyrics are ready when a track starts. Lookups that wait
      on LRCLIB's "server busy" retries take several seconds today.
      Done in 0.8.0 for MPD: `nextsongid` and `playlistid` give the song queued next (random included), the
      session looks it up once the current track is settled and adopts the lookup when the track starts.
- [x] **Prefetch for Spotify.** (p3) [perf] (done 2026-11-03 16:34) MPRIS has no queue. Spotify's Web API does (`/me/player/queue`),
      which needs an OAuth token; musicman manages Spotify and may have one. Any such data would have to be
      added to musicman's contract (`docs/09-contract.md`) first, not read from its tables.
      Done in 0.24.0 with musicman's `spotify queue --format json` (its contract, version 1; musicman keeps the
      token): `spotifyNext` in src/players/musicman.ts, asked once per Spotify track by MprisPlayer's `next`
      option and given as `playback.next`, so the session prefetches it as it does MPD's. Needs the musicman
      release that has the command.
- [x] **Native MPD client.** (p1) [feature] (done 2026-11-02 16:48) Use MPD's protocol directly (idle events, precise elapsed time, file
      path for local lyrics and cover art) instead of going through an MPRIS bridge.
      Done in 0.5.0: `src/players/mpd.ts` (`node:net`, `idle player`, reconnects with backoff, MPD_HOST forms).
- [x] **MPRIS client for Spotify and others.** (p2) [feature] (done 2026-11-02 16:48) Port Sunamu's `mpris2.ts`, with the fork's fixes;
      interpolate position between polls.
      Done in 0.5.0: `src/players/mpris.ts` on `@jellybrick/dbus-next` (Seeked, PropertiesChanged, a position
      read every 5 s while playing), written anew rather than ported.

### 6. Display (completed 2026-11-22)

- [x] **Readable, colored command output.** (p2) [feature] (done 2026-11-05 19:23) Asked for 2026-11-05: color, alignment and gradient progress bars across the commands, with what scripts read left as it was.
      Done in 0.41.0: `src/cli/style.ts`. In a terminal only: status colors and a live progress bar in `sleeve tag`, aligned tables with score bars for candidates, a position bar in `sleeve now --once`, colored help. Piped output is byte for byte what it was.
- [x] **Renderer as a web client of the daemon.** (p1) [refactor] (done 2026-11-02 17:25) One WebSocket protocol for both the browser and
      the Electron shell, dropping Sunamu's separate electron-npapi and browser-npapi paths.
      Done in 0.7.0: `src/renderer/` served by sleeved at `/`, types stripped on request (no build step);
      plain DOM, the line worked out per frame from the mirrored clock, scroll on a time-constant follow;
      keys for nudge, offset reset, pick, unpick and refresh.
- [x] **Electron shell over the renderer.** (p1) [feature] (done 2026-11-02 17:58) A thin window loading `http://127.0.0.1:6620/`:
      transparent, click-through and marked `_BACKDROP_OVERLAY` for overlay mode, plain for window mode (see
      Three window modes). No IPC: everything goes over the page's WebSocket, as in a browser. (Since 0.11.0
      one exception, one way: the wallpaper colors behind the overlay, which only the shell knows.)
      Done in 0.10.0: `shell/` (its own package, Electron 45, main process in TypeScript); the overlay is made
      override-redirect before it maps (`shell/x11.ts`), so i3 never manages it, and backdrop restacks it on
      map and on every daemon restart (watching `state.json`). `sleeve ctl` gives i3 bindings the keys.
- [x] **Sandbox without a profile.** (p3) [chore] (done 2026-11-03 11:15) On Ubuntu 25.10 AppArmor blocks the user namespaces Chromium's
      sandbox needs, so the shell runs only after `just shell-sandbox` (a profile, sudo) or with
      `--no-sandbox`. The profile names the binary's path, so it breaks when the checkout moves; Ubuntu's
      own Electron apps ship one per app. Revisit if Electron or Ubuntu change this.
      Done in 0.19.1: the profile globs `@{HOME}/**/shell/node_modules/electron/dist/electron`, as Ubuntu's
      code profile globs its path, so moves and reinstalls keep it; `just shell` explains instead of letting
      Electron abort when namespaces are restricted and neither the profile nor a root SUID chrome-sandbox exists.
      The profile still takes one sudo; defaulting to --no-sandbox was turned down.
- [x] **Start the overlay with the session.** (p3) [feature] (done 2026-11-03 11:32) Today it is `exec just -f .../justfile shell` in the i3
      config. A systemd user unit bound to graphical-session.target would restart it and order it after
      sleeved and backdrop.
      Done in 0.22.0: `just install-shell-service` (sleeve-shell.service: PartOf and WantedBy
      graphical-session.target, after and wanting sleeved, Restart=on-failure). backdrop is started by i3, not
      systemd, so the unit cannot be ordered after it: the shell's `--wait-backdrop 20` waits for backdrop's
      state.json to name a live pid before stacking the overlay itself. A backdrop unit would be cleaner.
- [x] **Word-by-word highlight.** (p2) [feature] (done 2026-11-02 18:21) Lines carry `words` (enhanced LRC, later LRCLIB's lyricsfile and
      Musixmatch richsync); the renderer shows whole lines only. Fill each word as it comes due, from the same
      per-frame position.
      Done in 0.12.0: `wordTimings` in `src/now/lines.ts`; each word of the current line is drawn twice, a
      full-color copy clipped to how much is sung, so the overlay's shadow stays whole. `?words=estimate`
      (`--estimate-words`) times lines without words by word length, capped at 250 ms a letter. Few lyrics
      have word times yet (see A source of word timings).
- [x] **Word highlight in the terminal.** (p3) [feature] (done 2026-11-03 11:32) `sleeve now` shows whole lines; it could color the sung
      part of the current line with the same `wordTimings`.
      Done in 0.20.0: in a terminal (not NO_COLOR) the current line is redrawn in place, word by word as each
      starts, the rest dim (`LivePrinter`); `--estimate-words` for lines without word times; every other message
      ends the line first.
- [x] **Mouse in the renderer.** (p3) [feature] (done 2026-11-03 11:32) Click a candidate in the pick panel, scroll back through the
      lyrics by wheel (returning to the current line after a few seconds), click a line to seek (needs a seek
      command and player support).
      Done in 0.21.0 without the seek (see Click a line to seek): candidates take a click, and the wheel shifts
      the scroll target (`wheel`, `scrollBackOffset` in view.ts), kept between first and last line, until 4 s
      after the last turn. Window mode and browsers only; the overlay stays click-through.
- [x] **Click a line to seek.** (p3) [feature] (done 2026-11-04 00:04) A `seek` protocol message (messages.ts and docs/protocol.md; an
      addition, so PROTOCOL_VERSION stays), sent to the active player: MPD `seekcur`, MPRIS `SetPosition`
      (Spotify supports it). Then a click on a line in the renderer seeks to its time, offset applied.
      Done in 0.28.0; tried in the renderer with a fake player and against the fake MPD, and on real Spotify
      and MPD on 2026-11-04 (both work).
- [x] **Three window modes.** (p2) [feature] (done 2026-11-03 10:49) `overlay` under backdrop: backdrop places and stacks the window like a
      GLava instance. `overlay` without backdrop: sleeve stacks its own transparent, click-through,
      desktop-type window above the root. `window`: borderless, focusable, resizable, remembers its
      geometry; backdrop ignores it. Needs a way to detect backdrop (its daemon socket or `status --json`).
      0.10.0 has overlay under backdrop and window (detected by the live pid in backdrop's `state.json`).
      Without backdrop the overlay falls back to a window: i3 has no desktop layer, and an unmanaged window
      would need something to keep it at the bottom as backdrop does (a small restack of our own on map and
      on every new top-level window).
      Done in 0.18.0: without backdrop, and with a compositor (`_NET_WM_CM_S0` owned), the override-redirect
      overlay is lowered to the bottom once it maps (`shell/x11.ts`); later windows map over it, so nothing more is
      needed. `--position above` raises it over every window, again on each MapNotify or ConfigureNotify of a
      managed window; override-redirect windows (menus, notifications) stay over it. `--stack auto|backdrop|self`;
      monitors from `xrandr --listactivemonitors`. Window mode is borderless, class `sleeve`. Not handled: a
      wallpaper window (xwinwrap, GLava without backdrop) that does not lower itself covers the overlay.
- [x] **Album-art background without the GPU cost.** (p2) [perf] (done 2026-11-03 12:05) Sunamu rotates two 200vmax pseudo-elements with
      `blur(180px)` all the time (`Background.css`). Draw a downscaled cover in WebGL or canvas instead,
      where blur is nearly free. Take the cover's palette from the same canvas, in the renderer: no sharp or
      node-vibrant (Sunamu's needed a rebuild hack), and nothing to install.
      Done in 0.23.0: sleeved serves `/art/current?key=` for the track playing only (src/daemon/art.ts: MPRIS
      artUrl, the file's APIC through `TagReader.picture`, cover/folder/front beside it). The renderer draws it
      blurred into a 64 px canvas, stretched and cross-faded, an optional animation on transform only; text
      colors from `coverColors` (view.ts) through contrast.ts, as over the wallpaper. Every setting is a CSS
      variable, overridable in ~/.config/sleeve/style.css (served at /user.css).
- [x] **Live, seamless animation parameters.** (p2) [feature] (done 2026-11-04 01:34) Changing CSS keyframes restarts the animation.
      Drive the animation from a clock with parameters pushed over the socket and interpolated, so edits
      from the config or a dev panel apply without a jump. The renderer's scroll already works this way
      (`follow` in `src/renderer/view.ts`); the line highlight is still a CSS transition.
      Done in 0.30.0 for `sleeve-art-flow`: `style.css` is watched by the page and values glide. CSS keyframes still
      restart when edited, and the line highlight is still a CSS transition; no dev panel.
- [x] **Control how quickly the lyrics fade toward the edges.** (p3) [feature] (done 2026-11-04 04:34) Asked for 2026-11-04: `--lyrics-fade-top`, `--lyrics-fade-bottom`,
      `--lyrics-clear-top` and `--lyrics-clear-bottom` in `style.css`, applied live. Done in 0.38.0.
- [x] **Lyric colors by contrast against what is actually behind them.** (p2) [feature] (done 2026-11-03 12:05) Sunamu picks from the cover
      palette; in overlay mode the background is the wallpaper. Choose text color by APCA/WCAG contrast
      against the wallpaper region (from backdrop) or the cover, with a shadow as fallback.
      The overlay half is done in 0.11.0 (`src/renderer/contrast.ts`); the cover half in 0.23.0, from the cover
      as it shows (faded and dimmed, `coverColors` in view.ts).
- [x] **Areas inside the window, for running as backdrop's wallpaper layer.** (p2) [feature] (done 2026-11-04 03:46) Asked for 2026-11-04: backdrop wants to give sleeve a whole
      monitor and have the lyrics only in part of it (the left third, say), leaving the rest for GLava and whatever else. Spec in backdrop's `docs/specs/sleeve.md`:
      `--lyrics-area` and `--now-area` (`WxH+X+Y`, pixels or percent of the window) on `sleeve shell` and `sleeve ctl display`, text sized to its area.
      Done in 0.34.0.
- [x] **A background for the window.** (p2) [feature] (done 2026-11-04 03:47) `--background transparent|#rrggbb|#rrggbbaa|cover|cover@0.6`, on the shell and over `ctl`, so sleeve can be the
      wallpaper with no mpv behind it, or a see-through layer over mpv with GLava above it. The alpha is the background's alone, text stays solid. `--hide` hides the content and keeps the
      background. Text colors follow it, blended over the stdin line when see-through. In backdrop's `docs/specs/sleeve.md`.
      Done in 0.35.0.
- [x] **`--map-below`.** (p2) [feature] (done 2026-11-04 03:47) A full-monitor opaque window mapped on top covers every other window for the 2 s until backdrop places it. Map it at
      the bottom of the stack once, as GLava does for itself, and still never restack after. In backdrop's `docs/specs/sleeve.md`, Stacking.
      Done in 0.36.0.
- [x] **Measure a full-monitor transparent window.** (p3) [perf] (done 2026-11-04 03:47) It runs all day under the compositor. Measure on Iris Xe, repaint only the areas if it matters, and
      put the figures in the contract in `~/git/backdrop/docs/specs/sleeve.md`.
      Measured 2026-11-04: figures in backdrop's `docs/specs/sleeve.md`, Cost; `just bench-gpu` measures them again. Electron's share is small;
      picom's could not be told from its noise.
- [x] **A window the size of the screen comes out 1 px short.** (p3) [bug] (done 2026-11-05 16:21) Found from backdrop 2026-11-04 under Xvfb at 1280x720: `sleeve shell --managed --geometry 1280x720+0+0` gives a
      1279x719 window (xwininfo), while 858x720+422+0 beside it is exact. Nothing in `shell/main.ts` shrinks it, so it may be Electron treating it as fullscreen. An opaque window as the wallpaper would
      leave a 1 px seam on the right and bottom. Confirmed on the real desktop on 2026-11-05 (1919x1079 on a 1920x1080 monitor, 2559x1439 on 2560x1440); backdrop 2.50.1 works around it by sizing the window after it maps. When this is fixed, tell backdrop so it can drop the workaround (`resizes` in its `SleeveVisualizer.js`; its contract, `docs/specs/sleeve.md`, says so too).
      Done in 0.39.2: Chromium asks for 1 px less than any monitor-sized or larger window, for window managers that would make it fullscreen, and `setBounds` and `setContentSize` go the same way, so `overlayWindow` sets the size over X before it maps. 1920x1080 exact on the real desktop; `test/shell/exactSize.test.ts` runs the real window under Xvfb. backdrop told in its 2.50.6 contract, with its own item to drop the workaround.

- [x] **A recognizable cover for `background: cover`.** (p2) [feature] (done 2026-11-22 03:50) Found 2026-11-22 with backdrop's `lyrics-stage`: the "cover as the whole
      background" is a grey or colored smear. `showArt` (`src/renderer/main.ts`) always draws the cover onto a 64 px canvas (`ART_SIZE`), which the
      CSS layer stretches to 1.6x the viewport and `sleeve-art-flow` samples as its texture, so even `--art-blur: 0`, `--art-dim: 0` and no animation
      show only a wash. A square cover filling a 16:9 window also loses about 44% of its height. Decide: a sharp mode (full-resolution source, whole
      or cropped, still or lightly moving), how it is asked for (a stylesheet variable, or a new `background` value that backdrop's presets and
      settings validation learn too), and how the text keeps its contrast over a detailed image.
      Done in 0.44.0: `--art-size` (16 to 1024 px) for the still layer and the shader's texture, colors still read from a 64 px
      copy; a stylesheet variable, so backdrop needs nothing. Checked on Muse's Resistance at 512 px with `--art-blur: 0`.
- [x] **Sunamu's moving background.** (p2) [feature] (done 2026-11-22 03:50) Asked for 2026-11-22: Sunamu's two counter-turning, `blur(180px)`,
      exclusion-blended covers. Done in 0.44.0: `sleeve-art-swirl` in the WebGL shader (angles from `swirlLayers` and
      `timingFunction` in `view.ts`, gliding like the flow), and `sleeve-art-swirl-css` as Sunamu drew it, to compare.
      Defaults are Sunamu's: 60 s turns, 10 s apart, layers 2 vmax, brightness 0.5, ease-in-out.
- [x] **Lyrics readable over a sharp cover.** (p2) [feature] (done 2026-11-22 03:57) With `--art-size: 512` and `--art-blur: 0` the lines are hard to
      read over a detailed cover: the text's colors come from the cover's average and the dim is one flat layer. Options: a
      gradient or stronger dim under the lyrics area only, a text shadow or backing sized to the detail behind each line, or
      colors from the part of the cover under the lyrics area rather than the whole of it (`coverColors`, `src/renderer/view.ts`).
      Done in 0.45.0: `coverDetail` (neighboring pixels' brightness on a 128 px copy) drives a scrim behind the lyrics area
      (`--lyrics-scrim`, `--lyrics-scrim-blur`, `--lyrics-scrim-edge`) and counts as weak contrast in `textTheme`. Colors from
      the part under the lyrics left out: under flow and swirl that part keeps moving.
- [x] **The cover's look per page, for backdrop's presets.** (p2) [feature] (done 2026-11-22 04:10) Asked for 2026-11-22: backdrop's presets
      could not pick the swirl or a sharp cover, which lived in the user's `style.css` alone. Done in 0.46.0: `style`
      (`--style NAME=VALUE`, `?style=`), limited to `--art-*`, `--flow-*`, `--swirl-*` and `--lyrics-scrim*` with values
      that cannot leave a declaration; contract in backdrop's `docs/specs/sleeve.md` (Style), used by its 3.1.0 presets.
- [x] **NetEase lyrics cannot wrap.** (p1) [bug] (done 2026-11-22 04:19) Found 2026-11-22: NetEase's lines join their words with U+00A0 (59 of 61 lines
      of Muse's Resistance), so a line wider than the lyrics area runs past its edge and is clipped instead of wrapping, which
      shows most in a narrow area such as backdrop's `lyrics-stage` (the left third). `parseWords` in `src/core/lrc.ts`
      collapses `\s` (U+00A0 included) only for lines with word times; a line without them returns `text.trim()`, and plain
      lines are taken as they are. Collapse there for every line, and in the renderer too, since cached answers hold them.
      Done in 0.46.1: `normalizeLatin` (`src/core/script.ts`), which every candidate goes through before it is scored, stored
      answers and picks included, turns every Unicode space into a plain one. Muse's Resistance: 59 lines down to none, and
      every line wraps in a 305 px area.
- [x] **AGENTS.md describes an older sleeve.** (p2) [docs] (done 2026-11-22 04:19) Its Project paragraph lists the daemon, the web renderer, the
      Electron shell and writing lyrics into tags as planned, all built, and names 5 of the 12 commands (not `daemon`,
      `ctl`, `shell`, `line`, `reports`, `review`, `tag`). Every agent starts from it. Rewrite it from `src/cli/index.ts`.
      Done in 0.46.1: what is where, by directory, every command named, and what is left pointed at TODO.md.
- [x] **A word wider than the lyrics area is clipped.** (p3) [bug] (done 2026-11-22 04:31) `.line` wraps only at spaces, so a long URL or compound
      in a narrow area (backdrop's left-third presets) runs past `#lyrics-area`'s `overflow: hidden`. `overflow-wrap: anywhere`
      on `.line` breaks it instead; check the word-by-word fill (`.word .fill`, `white-space: nowrap`) still lines up.
      Done in 0.47.0: `overflow-wrap: anywhere` on `.line`, `max-width: 100%` on `.word`, and the fill copy spans the word's box
      and wraps with it (checked: a 63-letter URL in a 305 px area, the fill exactly over the word). On a broken word the sweep
      covers its lines together rather than one after the other.
- [x] **The shader fails silently.** (p3) [chore] (done 2026-11-22 04:31) `CoverFlow.setUp` (`src/renderer/flow.ts`) checks only the link status and
      logs nothing, so a GLSL mistake in a new look (as `sleeve-art-swirl` added) shows as the still cover with no clue why.
      Log the compile and link info once to the console when either fails.
      Done in 0.47.0: a compile or link failure logs the GL info log with `console.warn` (checked with a deliberate error:
      "'not_glsl_at_all' : undeclared identifier", and the still cover).
- [x] **`--art-size` and `--art-blur` edits wait for the next track.** (p3) [feature] (done 2026-11-22 04:31) The stylesheet's other settings apply
      within a second, and the same two sent by `style` draw the cover again at once, but an edit to `~/.config/sleeve/style.css`
      shows only when the cover changes. Read them with the flow's settings (`readFlow`) and draw the cover again on a change.
      Done in 0.47.0: the settings read compares both with what the cover was drawn at and draws it again on a change; this
      replaces the display style's own check from 0.46.0.

### 7. Daemon, display and upkeep (completed 2026-12-04)

- [x] **The cover is served as whatever type it claims.** (p2) [bug] (done 2026-11-22 04:46) `CoverArt.serve` (`src/daemon/art.ts`) answers
      `/art/current` with the type the cover came with: any `image/*` from the URL the player names (a CDN, or for
      another MPRIS player any https URL, browsers passing on a page's Media Session artwork) or from a tag's picture,
      `image/svg+xml` included, with no `X-Content-Type-Options` or CSP. An `<img>` runs no script, but the URL opened
      directly would run an SVG's script on sleeved's own origin, which may open the control WebSocket. Serve only
      JPEG, PNG, WebP and GIF (checked by their first bytes), with `nosniff` and `Content-Security-Policy: sandbox`.
      Done in 0.47.1: `rasterFormat` takes the format from the first bytes (JPEG, PNG, GIF, WebP) for every source, and
      the cover goes out with `nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`. SVG refused from a URL, a
      tag and a file beside the track (tests); the live Spotify cover still served.
- [x] **A cover download is read whole before its size is checked.** (p3) [perf] (done 2026-11-22 04:46) `download` in `src/daemon/art.ts` calls
      `arrayBuffer()` and only then compares with `MAX_BYTES` (8 MB), so a huge or endless response is buffered first.
      Refuse on `Content-Length` over the cap, and read the body in chunks, stopping past it.
      Done in 0.47.1: refused by a `Content-Length` over 8 MB without reading the body, otherwise read in chunks and
      cancelled once past it (tested with an endless stream: stopped between 8 and 10 MB).
- [x] **Dependencies behind.** (p3) [chore] (done 2026-11-22 04:46) Found 2026-11-22 (`npm outdated`, `npm audit`): music-metadata 12.3.4 (12.8.0
      out), whose fast-xml-parser has a low advisory (quadratic CPU on unterminated stop-node tags; `npm audit fix` has
      it); commander 15.0.0 (15.1.0); in `shell/`, electron 45.2.1 (45.4.1) and x11 4.3.3 (4.4.0). Update, `just check`,
      and run the shell once (`just shell-install`).
      Done in 0.47.1: music-metadata 12.8.0 (its fast-xml-parser advisory gone), commander 15.1.0, electron 45.4.1 and
      x11 4.4.0, floors raised in both package.json files. Left: mocha 12.0.3, the latest, pulls glob and minimatch with
      two moderate advisories that npm would fix only by going back to mocha 11; dev-only, globbing our own test paths.
- [x] **No CI.** (p3) [chore] (done 2026-11-22 05:02) `just check` runs only by hand before a commit; backdrop has `.github/workflows/test.yml`.
      A workflow on push: Node 24, `npm ci`, `npm run test:brief`, `npm run typecheck` (the shell's typecheck skips itself
      without `shell/node_modules`). The tests are offline already.
      Done in 0.48.1: `.github/workflows/test.yml`, Node 24 and latest, `npm ci`, `npm run test:brief`, `npm run typecheck`;
      the browser test uses the runner's Chrome. The suite passes with an empty HOME and no display (432 tests).
- [x] **The page itself is never loaded by a test.** (p3) [test] (done 2026-11-22 05:02) `src/renderer/main.ts` and `flow.ts` (DOM and WebGL)
      are checked by hand: in 0.44.0 to 0.47.0 the swirl, the scrim, `style`, long words and the shader warning were all
      looked at in Chrome. A headless-Chrome smoke test like backdrop's `test/web/pages.browser.test.js` (playwright-core,
      skipped without Chrome): sleeved on a fake session, `/` with and without `?style=`, failing on a script error, a
      CSP violation or a failed request.
      Done in 0.48.1: `test/renderer/page.browser.test.ts` (playwright-core, headless Chrome with SwiftShader, so the
      shaders compile): sleeved on a fake player with synced lyrics and a real PNG; the lyrics, the whole cover's place, the
      flow and swirl shaders and the CSS swirl, failing on a page error, a console error (CSP), a `sleeve:` warning or a
      failed request. Checked against a deliberate GLSL error: it fails naming it.
- [x] **The whole cover, not a crop of it.** (p3) [feature] (done 2026-11-22 04:54) A sharp cover fills the window as a square `--art-scale`
      vmax wide, so a 16:9 window cuts about 44% of its height, often where its title is (backdrop's `lyrics-stage` and
      `lyrics-cover`). An `--art-fit: contain` would place it whole, beside the lyrics, over a blurred copy filling the
      rest, as players' now-playing screens do; backdrop's presets could then pick it through `style`.

      Done in 0.48.0: `--art-fit: contain` with `--art-fit-position` (auto, left, center, right), `--art-fit-margin`,
      `--art-fit-radius` and `--art-fit-shadow`; placed by `wholeCoverRect` (`view.ts`), over the background as set.
      backdrop's `lyrics-cover` uses it (its 3.2.0).
- [x] **The shell test runs Electron in the real profile.** (p3) [test] (done 2026-12-04 20:09) `test/shell/exactSize.test.ts` starts the real
      shell under Xvfb, and `shell/main.ts` puts Electron's data in `appData/sleeve-shell`, so a test run writes into
      `~/.config/sleeve-shell`, the profile the overlay itself uses (seen 2026-11-22 running the suite with an empty HOME).
      Electron's `appData` follows `XDG_CONFIG_HOME` on Linux: start the test's Electron with it set to a temporary folder.
      Done in 0.55.1: `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` in a temporary folder, removed after.
- [x] **Leave the lyrics out.** (p2) [feature] (done 2026-11-28 06:34) Asked for by backdrop on 2026-11-28: its `cover-radials` preset is the
      cover with a `card` and two visualizer rings, for songs without lyrics, but a song with lyrics draws them across
      the rings. There is no way to drop them: `--lyrics-area` needs a size above zero, and every `--now` keeps them. A
      `--lyrics-area none` (and `display --lyrics-area none`) or `--no-lyrics` would let a preset show only the panel.

      Done in 0.54.0: `--lyrics-area none` (`isLyricsArea` in `messages.ts`, `lyricsShown` in `view.ts`), live through
      `display` too; `nowArea` never takes it.
- [x] **More now-playing layouts.** (p3) [feature] (done 2026-11-28 04:41) The panel has two forms besides none: `minimal` (one line) and `full`
      (a row: small cover beside title, artist and album, then the seek bar). backdrop's lyrics presets would use more:
      a card with a large cover and the text beneath it (the panel as the centrepiece, where backdrop's lyrics-now puts
      it), and a strip across the window's bottom edge (title, artist and seek bar on one line, for a preset whose
      lyrics fill the rest). Add them as `--now` values beside `minimal` and `full`, scaling with `--now-scale` as these do,
      and tell backdrop's `SLEEVE_NOW` (backdrop asked on 2026-11-28 while laying out its presets with 0.49.0's
      `--now-scale`).

      Done in 0.53.0: `card` and `strip` (`panelPosition`, `nowShowsProgress`, `nowShowsCover` in `view.ts`), and a
      `center` position, which reserves nothing from the lyrics. backdrop's `docs/specs/sleeve.md` lists them.
- [x] **The seek bar does not grow with --now-scale.** (p3) [bug] (done 2026-12-04 20:09) `#seek` draws its track and fill 3px high at a fixed
      offset (`style.css`), so at backdrop's scale 2 to 3 on 1440p the card's text and cover grow and the bar stays a hairline.
      Size both with `calc(3px * var(--now-scale))`, and the hit area with them in a window.
      Done in 0.55.1: track, fill and padding scale; a browser case checks them at scale 2.
- [x] **--swirl-tint in the shader swirl.** (p3) [feature] (done 2026-11-28 02:28) 0.50.0 tints only `sleeve-art-swirl-css`; the shader's
      `sleeve-art-swirl` (backdrop's swirl look) has no multiply. Pass the tint color as a uniform and multiply each layer's
      sample before brightness, as the CSS does with background-blend-mode, so both looks can match Sunamu.
      Done in 0.51.0: a `tint` uniform (white for none) multiplies each layer's sample before brightness and saturation;
      `applyTint` hands the color to the flow as well as `--swirl-tint-color`.

- [x] **A background for the lyrics area alone.** (p3) [feature] (done 2026-12-04 20:27) Asked for 2026-12-04 by backdrop's visualizer menu
      (phase 6, its lyrics submenu): the window's `--background` (a color, `auto`, `cover`, `cover@0.6`) covers the whole
      page, and the scrim (0.45.0) is only what `coverDetail` asks for. A page should be able to put a background behind
      the lyrics area only, over whatever the window shows: the cover (blurred, sharp, flow or swirl, as the window's
      `--art-*`/`--flow-*`/`--swirl-*` give it), a color veil (`#rrggbbaa`), or none; with its own opacity, the edge
      (hard, or faded like `--lyrics-scrim-edge`) and the corner radius. Settable on `sleeve shell`, live through
      `sleeve ctl display` and `?`-parameters, such as `--lyrics-background cover@0.5`, and added to the contract in
      backdrop's `docs/specs/sleeve.md`. backdrop then offers it under the lyrics slot beside the window's veil.
      Done in 0.57.0: `--lyrics-background` (`parseLyricsBackground`), a `CoverLayer` per place in `main.ts` (`#art`,
      `#lyrics-art`), the lyrics layer's look from `--lyrics-art-*`/`--lyrics-flow-*`/`--lyrics-swirl-*` over the window's,
      `--lyrics-background-edge` and `-radius`; the lyrics' text theme on `#lyrics-area`.
- [x] **Lyric text options a page can set.** (p3) [feature] (done 2026-12-04 20:19) Asked for 2026-12-04, with the item above: `--style` takes
      only `--art-*`, `--flow-*`, `--swirl-*` and `--lyrics-scrim*`, so a preset cannot change the text. Allow, through
      `--style` and live: the text size (a `--lyrics-scale` like `--now-scale`), the color of the sung and the coming
      lines (fixed `#rrggbb`, or `auto` for today's `textTheme`), the active line's emphasis (weight, glow), and the
      edge fades that are only in `style.css` today (`--lyrics-fade-top`/`-bottom`, `--lyrics-clear-top`/`-bottom`,
      0.38.0). Keep the value check that stops a value leaving its declaration; a fixed color still goes through the
      contrast check (shadow as contrast falls).
      Done in 0.56.0: `--lyrics-scale`, `--lyrics-color`, `--lyrics-color-coming`, `--lyrics-weight`,
      `--lyrics-current-weight`, `--lyrics-current-glow`; `--style` takes any `--lyrics-*` (`textTheme`'s `FixedText`).

### 11. Review of 2026-12-08 (completed 2026-12-08)

Three reviews of the code (core and players; daemon, page, CLI and shell; backdrop's use of sleeve) after 0.89.2.

- [x] **A failed LRCLIB search keeps a record without word times for half a year.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 19:53) When /get finds a record without words, lrclib.ts:249-257 searches for word-timed ones; if that search fails (503, 429, its hold) it returns the record alone as a full answer, stored for 180 days (fetchLyrics.ts only offers `partial()` when words are not wanted). Worst in `cache fill`, where LRCLIB runs without retries. Always offer `partial()`, call it on that path; test a /search failure after a /get hit.
- [x] **A serial host's queue counts against each lookup's timeout.** (p2) [robustness] (added 2026-12-08) (done 2026-12-08 19:54) `AbortSignal.timeout` starts with the provider's turn (fetchLyrics.ts:185) while throttle.ts:74-80 queues Musixmatch's calls one at a time across jobs, so with `--jobs 2` a lookup can time out waiting for the other's 3-5 calls (reproduced: 800 ms of own requests timing out at 1.6 s). Likely the 12+ Musixmatch timeouts of the first library fill. The quota is also taken before the wait (musixmatch.ts:166). Time requests from when they are sent.
- [x] **`sleeve cache fill` hides provider failures and exits 0.** (p2) [feature] (added 2026-12-08) (done 2026-12-08 19:55) A file whose Musixmatch timed out or LRCLIB 503'd is still counted `lines` or `words` (fill.ts classify), printed only with -v, and the run exits 0; nothing says a rerun would add more. Count files with a provider failure in the progress line and summary (a `partial` status or a separate count), print them, and test it. Found by two reviews.
- [x] **Lyrics built from NetEase's yrc have no breaks.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 19:56) netease.ts builds yrc lyrics with no blank lines, unlike its LRC and richsync (musixmatch.ts BREAK_MS): through a long instrumental break the last line stays current, on screen and in tags. Add a blank line at a line's end when the gap to the next is at least BREAK_MS; test it.
- [x] **Musixmatch's ISRC matches skip the length check on screen.** (p2) [robustness] (added 2026-12-08) (done 2026-12-08 19:57) match.ts:106 scores any `exact` candidate 1, and Musixmatch's ISRC match is exact (only tagger.doubts was fixed). With 0.89.0's word-first ranking and firstIsrc picking the first of "remaster;original", another edition's richsync (30 s longer) wins over LRCLIB's exact-length word-timed record. Keep exact for sidecar and embedded; score online ISRC matches normally or apply the duration veto.
- [x] **Negative offsets in seconds are taken for options.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 19:49) `sleeve ctl nudge -1.5s`, `ctl offset -1.5s` and `sleeve offset ... -1.5s` fail with "unknown option '-1.5s'" (exit 2); negative ms (`-100`) and `-- -1.5s` work. The help and README advertise the seconds form. Treat `^[+-]\d+(\.\d+)?s$` as an argument; test it.
- [x] **Any unexpected error exits 2, the usage error.** (p2) [robustness] (added 2026-12-08) (done 2026-12-08 19:51) index.ts:289 maps every thrown error but SleevedNotRunning to 2: a missing data directory, "sleeved is already running", a port in use. The manpage, README and backdrop's contract read 2 as usage (no use retrying). A UsageError for 2, 1 for the rest. Found by two reviews.
- [x] **A slow sleeved is reported as not running.** (p2) [robustness] (added 2026-12-08) (done 2026-12-08 19:52) DaemonClient.connect (client.ts:74-91) returns null both when nothing listens and when the greeting (lyrics with every candidate, now with word times) takes over 1 s, so ctl exits 3 for a busy sleeved (SQLite's busy wait during a fill, the relay's SSH tunnel) and backdrop drops a --hide as "not running". Exit 1 for a greeting timeout; let commands that need no mirror (display, ping) send right after hello. Found by two reviews.
- [x] **A few worded lines make lyrics rank as word-timed.** (p3) [robustness] (added 2026-12-08) (done 2026-12-08 20:03) rankCandidates (and the fill's `words`) counts lyrics with any worded line: yrc or a lyricsfile where 2 of 40 lines kept words beats a better match without. Require words on most sung lines.
- [x] **A malformed TSRC hides musicman's sp_isrc.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 20:01) musicMetadata.ts: firstIsrc keeps a value with no well-formed code ("N/A"), and `??` only falls back to `TXXX:sp_isrc` when TSRC is missing: such files send `track_isrc=N/A` (a 400 and an extra call each lookup) and never share answers by the valid ISRC. Return undefined when no code is valid, then try sp_isrc.
- [x] **Musixmatch asks the same track's lyrics twice.** (p3) [perf] (added 2026-12-08) (done 2026-12-08 20:01) musixmatch.ts:279-285: when the ISRC match finds a track without usable lyrics, the name match often finds the same track_id and its 1-3 lyrics calls run again, against the 2000-a-day lyrics limit. Skip lyricsFor for a track_id already asked.
- [x] **An MPRIS player with a plain name is not attached again.** (p3) [robustness] (added 2026-12-08) (done 2026-12-08 20:11) mpris.ts:276-281 retries a stale or failed attach only for wildcard names: Spotify losing and regaining its bus name while properties() is out, or properties() failing once, leaves "spotify is not running" while it plays, until its owner changes again. Retry while the name is owned; fake-bus test.
- [x] **One unreachable host stops fill and tag runs.** (p3) [robustness] (added 2026-12-08) (done 2026-12-08 20:02) fill.ts:128 and tagger.ts (311, 387, 462) make a file `offline` when any provider failed with no network, and three in a minute stop the run: music.163.com blocked by DNS stops every run after 3 files. Offline only when every online provider asked failed offline.
- [x] **The fill's Ctrl-C message says lookups finish; they are cut short.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 20:02) fill.ts passes the run's signal to fetchLyrics, so lookups under way are aborted and not reported, while cache.ts prints "Stopping once the files under way are done" and fill.ts:38 says the same. Let them finish (no signal to the lookup) or reword.
- [x] **yrc text outside word tags is dropped.** (p3) [robustness] (added 2026-12-08) (done 2026-12-08 19:56) yrcLyrics builds a line only from its word pieces: a line with no `(t,d,0)` tags, or text before the first, is lost. Unverified whether NetEase sends such lines; fall back to the line's text without words.
- [x] **A throttled background tab reconnects every minute.** (p3) [robustness] (added 2026-12-08) (done 2026-12-08 20:12) connection.ts:75-84 gives up after silentMs since the last message; Chrome wakes a tab hidden over 5 minutes once a minute, so a paused page reconnects (a full snapshot, a journal line) each minute. Give up only on a ping unanswered for silentMs, on performance.now(). The shell is unaffected (no background throttling).
- [x] **zsh completion descriptions are mangled.** (p3) [docs] (added 2026-12-08) (done 2026-12-08 20:09) docs.ts:207-209 `brief` strips every colon and cuts at " (": --mpd shows "hostport, password@hostport", --mode "[overlay]", --no-mpris "[leave MPRIS players]". Colons are fine inside an _arguments description (only ] needs escaping); strip them only for _describe.
- [x] **docs/protocol.md drift.** (p3) [docs] (added 2026-12-08) (done 2026-12-08 20:09) A broken sentence at :81-82 ("kept within `track.durationMs`." split off by the 0.64.0 skew paragraph); HTTP says "Anything else is 404" but other Hosts get 421 and bad targets 400, and /art's Cross-Origin-Resource-Policy is not named; the WebSocket's close-frame checks (1002, 1007, 0.86.0) and the Unix socket's 1 MiB line limit are missing.
- [x] **LAN pages work only by IP address.** (p3) [docs] (added 2026-12-08) (done 2026-12-08 20:09) server.ts checks hostAllowed before originAllowed, so with `--host 0.0.0.0` a page at http://box.lan:6620 or box.local gets 421 on every route, and --allow-origin cannot widen it. Say "by IP address" in the README (:434-436), or add an --allow-host (or take hosts from --allow-origin).
- [x] **A style value's whitespace passes the checks.** (p3) [robustness] (added 2026-12-08) (done 2026-12-08 20:08) parseCommand (messages.ts:438-451) checks a trimmed copy of `style` but returns the raw values: "   " is kept rather than dropping the name, and the 100-character limit is on the trimmed text, so a value padded to the 1 MiB message is stored and sent to every page. Return the parsed style.
- [x] **Stale comments say 2 is sleeved not running.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 19:51) src/cli/ctl.ts:183 and test/cli/daemon.test.ts:224; it is 3 since 0.87.0.
- [x] **Tests for the newest CLI paths.** (p3) [test] (added 2026-12-08) (done 2026-12-08 20:17) Nothing goes through main() for exit 3; cacheFillCommand has only an offline and a bad-number test (no summary, -v, Ctrl-C, exit on failed). The fill's --delay and --jobs defaults are written as '300' and '2' in index.ts rather than DEFAULT_FILL_DELAY_MS and DEFAULT_FILL_JOBS.
- [x] **A killed `sleeve shell` wrapper leaves its Electron window.** (p3) [robustness] (added 2026-12-08) (done 2026-12-08 20:17) shell.ts spawns Electron with stdio inherited; if the wrapper is SIGKILLed while backdrop lives, Electron gets no signal and its stdin does not end (backdrop still holds the pipe), so a new instance makes two overlays. Watch process.ppid in Electron, or document killing the process group.
- [x] **Every display change reloads the panel's cover.** (p3) [perf] (added 2026-12-08) (done 2026-12-08 20:16) readDisplay (main.ts:638) resets thumbnailKey, so every --style change or backdrop preset switch hides #now-art for a frame, sets its src again and restarts its retries. Reset it only when the panel's cover comes or goes.
- [x] **`sleeve ctl ping` or `ctl version`.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 20:10) The protocol has ping, the CLI does not: a command printing sleeved's hello version ([--json]) and exiting 3 when it is down would let backdrop's doctor see a sleeved not restarted after an upgrade, or missing. Asked by backdrop's review.
- [x] **A lighter lyrics message for clients that need only the best.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 20:19) backdrop follows sleeved over up to three connections, each parsing every `lyrics` message with all candidates and rejected ones, word times included, sent again on partial answers and overlays (and over the relay's tunnel). A subscribe option dropping candidates and rejected would spare them.

### 12. Review of 2026-12-08, evening (completed 2026-12-08)

Found in a second scan after 0.92.0. Fixed at once and not listed here: `sleeve shell` closing its own window
(0.91.0's wrapper check), `cache history --json`, the fill's network-down stop with a provider left out, history paths
as typed, the MPRIS retry, `sleeve line`'s subscription, the negative-offset rewrite, `--changes [run]` in the docs.

- [x] **An LRCLIB /search that times out loses the /get record.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 21:56) The provider's
      timeout covers /get and the /search for word-synced copies together, and `if (context.signal.aborted) throw
      error` (`lrclib.ts`) drops the record /get already gave. With LRCLIB slow (fill runs, `retries: 0`), a song
      whose /get answered in 2 s ends as `none` or as a weaker source's lines. Give /search its own share of the time
      and, past it, `partial(error)` with the /get candidate.
- [x] **NetEase yrc: text before a line's first word tag is dropped.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 21:56) `own` in
      `netease.ts` takes `parts[0]` only when a line has no tags: `[1000,3000]Oh (1200,300,0)yeah` reads "yeah". Lead it
      as an untimed word, or keep the line without words.
- [x] **The fill history grows without end.** (p3) [perf] (added 2026-12-08) (done 2026-12-08 21:57) Nothing prunes `fill_runs` or
      `fill_results` (a few MB a library run); `record` prepares its statement and commits once per file; `fromRow`
      parses every result to count them, and `--changes` loads both runs twice. Keep the last N runs, prepare once and
      batch, count in SQL.
- [x] **`--changes` compares with the run before whatever it covered.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 21:57) After a
      run over one album, the next library run's `--changes` covers only that album. Default to the last earlier run
      over the same paths; keep `--changes RUN` for any other.
- [x] **The history's provider answers ignore reports and the typical length.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 21:58)
      `onAnswer` gets candidates scored by `scoreCandidate` alone, not `flagged` (reports) or `byTypicalDuration`: a
      reported record still counts as "lrclib had words". Score them as ranking does, or say so in the README.
- [x] **A wildcard MPRIS name never tries the other players present.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 21:58) When the newest
      match never answers, the retries (five, now bounded) stay on it; an older match that works is not tried.
- [x] **The start notification falls back to notify-send only when notifyd cannot start.** (p3) [robustness]
      (added 2026-12-08) (done 2026-12-08 21:59) `notice.ts` falls back on `error` only: a notifyd that exits non-zero (its server down) shows
      nothing. Fall back on a non-zero exit too.
- [x] **"restarted" can be wrong.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 22:00) The stop file is shared by every sleeved with one
      runtime directory: a dev `just daemon --port 6621` stopping makes the main one's next start say "restarted";
      and a crash (no clean stop written) restarted by systemd says "started". Key the file by socket or port; say
      "restarted after a crash" when the last start has no stop.
- [x] **Completion for `ctl` arguments.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 22:01) `ctl mark` (none, instrumental) and
      `ctl offset reset` complete nothing, and `cache clear -p` offers sidecar and embedded, which are never stored.
- [x] **`--json` accepted where it does nothing.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 22:02) `cache clear --json` and `cache
      fill --json` take cache's own `--json` silently. Refuse it there, or give them a JSON summary.
- [x] **A `ctl` reply that never comes hangs it.** (p3) [robustness] (added 2026-12-08) (done 2026-12-08 22:03) `DaemonClient.send` has no
      reply timeout: a sleeved that greets and then stalls (busy in SQLite) holds `sleeve ctl` and backdrop's display
      queue behind it. Time a reply out (exit 1).
- [x] **sleeve still runs `backdrop restack`.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 22:04) backdrop finds marked overlays
      itself since 3.33.0 (its `docs/specs/visualizer.md`, Overlays), yet `shell/main.ts` runs `backdrop restack` on
      every map and backdrop restart, a whole Node process each time. Skip it when `state.json`'s version is 3.33.0
      or later; update `layout.ts`'s comment and AGENTS.md.

### 2. Plan gaps (address later) (completed 2026-12-10)

Design questions raised in the stack review of 2026-11-02. Each is a decision to settle before the
build items that depend on it, listed in the later projects.

- [x] **Overlay text contrast against the wallpaper.** (p2) [chore] (done 2026-11-02 18:03) In overlay mode the lyrics sit on backdrop's
      wallpaper, not the cover. Source settled: backdrop 2.41.0 writes `{ background, main }` per overlay
      into `state.json` (average shown after dim, main colors with shares), rewritten on loads and dim
      changes; it covers the whole overlay window, so ask for a sub-region later if that is too coarse.
      Still open: which contrast measure (APCA or WCAG 2) and the fallback (shadow, outline).
      Done in 0.11.0: WCAG 2 against every color covering 10% or more; the shadow (opposite color) and the
      dim lines' opacity grow as contrast falls. The shell passes the colors to its page (`preload.cjs`).
- [x] **Window stacking ownership.** (p2) [chore] (done 2026-11-02 15:41) Settled 2026-11-02 with backdrop 2.41.0: sleeve marks its overlay
      window `_BACKDROP_OVERLAY` = `below` or `above` (per overlay, changeable at runtime) and runs
      `backdrop restack` when the window maps, when the mark changes, and when backdrop's daemon pid in
      `state.json` changes. backdrop detected = a live `state.json`; otherwise sleeve stacks itself.
      Contract: Overlays in `~/git/backdrop/docs/specs/visualizer.md`.
- [x] **Seamless, cheap background animation.** (p2) [chore] (done 2026-11-04 01:34) CSS keyframes restart when edited and the
      `blur(180px)` layers cost GPU all day. Prototype a WebGL shader on a downscaled cover with
      parameters interpolated over the socket, and compare its GPU use against Sunamu's CSS.
      Measured 2026-11-04 on Iris Xe in Chrome, 1245x1205, render engine time of Chrome's GPU process from fdinfo, three
      16 s rounds each: no cover 1.2%, static cover (the default) 1.8%, `sleeve-art-drift` 9.3%, a WebGL warp of the
      64 px cover at quarter resolution and 30 fps 4.9%, the same at full resolution and frame rate 12.4%. The blur that
      prompted this item is Sunamu's; sleeve's default already costs next to nothing.
      Done in 0.30.0: `sleeve-art-flow`, the quarter-resolution warp, opt-in; the still cover stays the default.
- [x] **Weak lyrics sources and first-hit selection.** (p2) [chore] (done 2026-11-22 04:37) Musixmatch's token is unofficial, NetEase
      mismatches, LRCLIB is missing, and Sunamu takes the first synced hit.
      Settle the scoring rules and provider order before porting providers.
      Settled by other items: LRCLIB provider and Candidate matching (0.1.0: every candidate scored, threshold 0.6,
      alternatives kept), Port the NetEase provider (scored the same, credits stripped, Latin only), and the order
      sidecar, embedded, LRCLIB, NetEase (`DEFAULT_PROVIDERS`). Musixmatch is its own item (Look into Musixmatch again).
- [x] **MPD protocol versus MPRIS.** (p2) [chore] (done 2026-11-02 16:48) MPD gives idle events, exact elapsed time and the file path
      (needed for sidecar LRC, embedded lyrics, tag IDs and cover art). Confirm MPD direct as the primary
      player and MPRIS for Spotify and the rest.
      Confirmed in 0.5.0: MPD directly, MPRIS for Spotify (any other player by name); mpd's MPRIS bridge and
      playerctld are refused so MPD is not seen twice.
- [x] **ID3 lyrics frame: USLT or SYLT.** (p2) [chore] (done 2026-11-02 19:04) USLT with LRC text is read by most players but is
      officially unsynced; SYLT is synced but poorly supported. Proposed default: USLT with LRC text,
      SYLT as an option. Check what mpd, ncmpcpp and the phone player read.
      Decided 2026-11-02: USLT with LRC text (0.14.0). MPD serves no lyrics and ncmpcpp fetches its own; the phone
      (Android) plays Spotify so far, not the library. Writing SYLT was dropped 2026-12-05: no player here needs it;
      musicman's contract still allows one, should a player ever want it. Reading it stays (embedded).
- [x] **MPL-2.0 obligations from Sunamu.** (p3) [docs] (done 2026-11-04 01:18) Files ported closely from Sunamu stay MPL-2.0 with their
      notice. Decide sleeve's license and mark ported files.
      Done 2026-11-04 in 0.29.2, with the item above.

### 8. Renderer and backdrop integration (completed 2026-12-10)

Found 2026-12-04 by a review of sleeve 0.57.0 and of backdrop's sleeve engine (its 3.30 and phase 6 work).
- [x] **A cover that loads late is drawn on layers that no longer want it.** (p2) [bug] (done 2026-12-04 20:38) `updateArt` (`src/renderer/main.ts`)
      captures the layers to show when the load starts, and its `onload` checks only that `artKey` is still the key. A
      display change during the load resets `artKey`, the next frame starts a second load for the same key, and the first
      one's `onload` still passes and draws into the old list: say `?background=cover` then a stored `display --background
      transparent` arriving after the first playback (sleeved sends playback before displays), leaving the cover and
      `html.art` on until the next track, and running the cross-fade twice. Keep a load generation (or the pending `Image`)
      and drop any load but the newest; check `layer.wanted()` in `onload` too.
      Done in 0.57.1: `loadCover` keeps only the newest load; each layer draws what `updateArt` decides on its own.
- [x] **One layer's change redraws the other's cover.** (p2) [perf] (done 2026-12-04 20:38) Both layers share `artKey`: turning the lyrics background on or
      off, `--lyrics-area none`, or an edit to `--lyrics-art-size` reloads the cover and shows it again on the window's layer too,
      cross-fading it over itself (the `--art-fit: contain` image visibly dips to about 0.75), every time backdrop's lyrics menu
      toggles it. Mark layers stale one by one (`CoverLayer.stale`), redraw only those whose `wanted` or look changed, and keep
      the loaded image so the cover is not fetched again.
      Done in 0.57.1: `CoverLayer.key` per layer, the loaded image kept for the track (`cover`), `coverCheck` for when to look.
- [x] **Text over an opaque cover that has not loaded is colored for what is under it.** (p2) [bug] (done 2026-12-04 20:38) `pageTheme` (`contrast.ts`)
      returns the colors behind when the cover's are unknown, but `cover` without an alpha paints `--bg` at once
      (`html.cover-page`, and `#lyrics-art.opaque` since 0.57.0): over a light wallpaper, dark text on the dark `--bg` until the
      cover loads, or for good when the track has none. For an opaque cover with no colors, return `--bg`'s.
      Done in 0.57.1: `pageTheme` takes the page's base color for an opaque cover with no colors yet.
- [x] **A fixed coming color skips the contrast check.** (p3) [bug] (done 2026-12-04 20:40) `textTheme` picks the shadow and its strength from the sung
      color only: `--lyrics-color: #ffffff` with `--lyrics-color-coming: #202020` over a dark cover leaves the coming lines
      near black with a dark shadow. Take the worse contrast of the two, and the shadow for the weaker one (0.56.0 promised
      a fixed color still goes through the check).
      Done in 0.57.2: `textTheme` takes the weaker of the two colors' contrast, and the shadow furthest from it.
- [x] **`--style` takes the page's own options among `--lyrics-*`.** (p3) [bug] (done 2026-12-04 20:40) Since 0.56.0 `STYLE_NAME` takes any `--lyrics-*`,
      `--lyrics-area`, `--lyrics-align` and `--lyrics-background` among them, which `displaySettings` reads as fallbacks: a
      second way to set what their options set, past their own checks, and a second late since `readDisplay` reads before
      `applyStyle`. Refuse the three in `styleNameError` (a list of option names beside `STYLE_COMPUTED`).
      Done in 0.57.2: `STYLE_OPTIONS` in `messages.ts`, refused with a pointer to the option.
- [x] **The lyrics layer's WebGL context is never let go.** (p3) [perf] (done 2026-12-04 20:42) Once the lyrics cover ran a shader, its `CoverFlow`, textures
      and canvas live as long as the page, the CSS swirl's box too, though the lyrics background is off: a managed shell
      running all day under backdrop's preset changes keeps a second context. Add `CoverFlow.dispose()` (`WEBGL_lose_context`,
      remove the canvas) and call it from `readFlow` once a layer has been unwanted for a while.
      Done in 0.57.3: `CoverFlow.dispose()`, and `CoverLayer.release` after `--art-release` unused (the CSS swirl too).
- [x] **A display for instance `__proto__` is lost.** (p3) [bug] (done 2026-12-04 20:40) `displays[instance] = ...` (`server.ts`) on a plain object sets
      the prototype for `__proto__`: the command answers ok, and nothing is kept or sent. Refuse the name in `parseCommand`,
      or keep the displays in a `Map` (`mirror.ts` too).
      Done in 0.57.2: `parseCommand` refuses the name.
- [x] **Shell options without a value.** (p3) [bug] (done 2026-12-04 20:40) `parseShellArgs` (`src/shell/layout.ts`, `strict: false`): a bare trailing
      `--style` throws `pair.trim is not a function`, a bare `--background` or `--lyrics-background` is dropped without a word,
      and `--title --managed` takes `--managed` as the title. Refuse a string option given as a flag or followed by another option.
      Done in 0.57.2: `parseShellArgs` refuses a known string option given no value or another option (but `--style`).
- [x] **No test changes the lyrics background live.** (p3) [test] (done 2026-12-04 20:38) The page's browser cases set it only in the URL. Add one sending
      `display` changes that turn it on and off, counting the canvases in `#art` and `#lyrics-art`, to hold the two above.
      Done in 0.57.1: a browser case sends `display` changes and checks the window's canvas is the same one.
- [x] **protocol.md misses `--lyrics-veil` and `/art/current`.** (p2) [docs] (done 2026-12-04 20:40) The refused style names in `docs/protocol.md` leave
      out `--lyrics-veil` (0.57.0), and its HTTP part says anything but the page is 404, though backdrop's cover palette relies
      on `GET /art/current?key=` (the track playing only, raster types only). Document both.
      Done in 0.57.2: an HTTP part on `/art/current` and `/user.css`; `--lyrics-veil` among the refused names.
- [x] **Cover colors for backdrop.** (p3) [feature] (done 2026-12-04 20:50) backdrop's `palette.source: cover` downloads each cover again and runs ffmpeg
      and k-means on it (`palette.js`), where sleeve's page already samples the cover. A `GET /art/colors?key=` (or a `cover`
      message with a few main colors) would save the ffmpeg run per song and keep both sides' colors the same. Only if
      backdrop wants it: ask its session first.
      Done in 0.58.0: the page sends `coverColors`; sleeved keeps the first for the track, sends `cover` and serves
      `/art/colors?key=`. Only while a page is open, so backdrop keeps its ffmpeg path as the fallback.
- [x] **A track key of its own on `lyrics`.** (p3) [feature] (done 2026-12-04 22:12) backdrop cuts the track's key out of the `lyrics` message's
      `player:key` at the first colon (`NowPlaying.js`), which holds only while no player name has a colon (MPRIS bus names
      could). A `trackKey` on `lyrics`, or pointing backdrop at `playback.track.key`, makes it a promise.
      Done in 0.59.1: `trackKey` on `lyrics` and `line`, in docs/protocol.md; backdrop told.
- [x] **Electron 45.6 and the other updates.** (p2) [chore] (done 2026-12-04 20:43) The shell runs Electron 45.2.1, with 45.6.1 out (Chromium security
      fixes); x11 4.4.0, music-metadata 13 (a major: check the TagReader against its changelog), playwright-core 1.65.2 and
      @types/node also behind. `npm audit` finds nothing.
      Done in 0.57.4: Electron 45.6.1, x11 4.4.0, music-metadata 13 (`isrcs`, `mbRecordingId`), patch updates. Left: @types/node
      stays on 24 (the oldest Node supported), and `npm audit` reports mocha's glob and minimatch (dev only, fixed by a mocha major).
- [x] **`sleeve ctl display` exits 2 for values it refuses.** (p2) [bug] (done 2026-12-04 23:42) `src/cli/ctl.ts:106`, `src/cli/index.ts:243`
      backdrop's contract (its docs/specs/sleeve.md): 0 done, 1 refused, 2 not running. A bad `--style` (`novalue`,
      `--color=red`) is thrown in the CLI and every thrown error maps to 2, so backdrop reads a refused style as
      "sleeved is gone"; `--preset bogus` is refused by the server and exits 1 as it should. `--hide --show` together
      is accepted and hide wins, exit 0. Map validation errors to 1 and refuse the conflicting flags. Reproduced against
      a scratch sleeved. From a review of 0.60.0 (a9ac945, 2026-12-04); line numbers are that commit's.
      Done in 0.63.1: a refused `--style` and `--hide` with `--show` exit 1 with the reason.
- [x] **An open page never picks up a new sleeved.** (p2) [bug] (done 2026-12-04 23:45) `src/protocol/mirror.ts:51-59`, `src/renderer/main.ts`
      The mirror records `version` and `protocol` from hello but nothing acts on them: after `just install` and a
      restart of sleeved the long-running overlay reconnects with the old renderer code (new options missing, old code
      kept, an old protocol after a PROTOCOL_VERSION bump). Reload the page when a reconnect brings another version.
      Done in 0.64.0: `Connection.onUpgrade` hears a reconnect's hello with another version or protocol; main.ts reloads.
- [x] **A crashed renderer leaves the window blank.** (p2) [bug] (done 2026-12-04 23:45) `shell/main.ts:36-54`
      Only `did-fail-load` is handled; no `render-process-gone` or `unresponsive`, so a page process that dies (memory
      after days of covers and WebGL, a GPU process crash) leaves the overlay empty while the shell process lives on,
      unseen by systemd or backdrop. Reload with a backoff and log it. No handler verified; the blank window is
      Electron's default, not reproduced.
      Done in 0.64.0: `render-process-gone` reloads after `crashDelay` (2 s doubling to 60 s, reset after 5 minutes
      steady); `unresponsive` for `HUNG_MS` (10 s) ends the renderer so it reloads. Not tried on a real crash.
- [x] **Pages on another machine run on their own wall clock.** (p2) [bug] (done 2026-12-04 23:45) `src/protocol/mirror.ts:20`, `src/daemon/server.ts:141-149`
      `fromWire` takes `playback.at` as the page's own wall time; backdrop's audio relay (`audio_relay.lyrics`) points
      pages at the other machine's sleeved over SSH, so any clock offset between the two shifts lines and word fills one
      for one. Send the daemon's `Date.now()` in hello and a periodic ping, and let the mirror estimate the offset from
      round trips.
      Done in 0.64.0: hello's `now`; `SessionMirror.skew` from it, applied in `fromWire`. Measured once per connection
      (off by the one-way latency); a periodic ping was not needed for the offset alone.
- [x] **Any website can test whether a track is playing.** (p3) (done 2026-12-05 00:17) [security] `src/daemon/art.ts:27`, `:81`; `server.ts:400`
      `<img src="http://127.0.0.1:6620/art/current?key=...">` loads only for the playing track, and Spotify ids and MPD
      paths are guessable, so a site can probe a list (Firefox allows it; Chrome's local network access may prompt).
      `Cross-Origin-Resource-Policy: same-origin` on /art/*, a Host allowlist (127.0.0.1, localhost, [::1] with the port)
      on every HTTP route against DNS rebinding of `/user.css` and the page, and perhaps a per-run token the page gets
      in hello (backdrop's `web.json` model). Headers missing by reading; exploitability depends on the browser.
      Done in 0.67.1: CORP same-origin on /art/*, `hostAllowed` (localhost, IP literals, --host) on HTTP and upgrades
      (421 otherwise). Not done: a per-run token.
- [x] **The /tmp socket directory can be taken by another user.** (p3) (done 2026-12-05 00:17) [security] `src/daemon/paths.ts`, `server.ts:442`
      Without XDG_RUNTIME_DIR (cron, ssh without pam_systemd) the socket lives in `os.tmpdir()/sleeve-<uid>`;
      `mkdirSync(..., { recursive: true, mode: 0o700 })` accepts a directory another user made first, who can then put
      their own socket there. lstat after mkdir and refuse it unless owned by this uid with mode 0700.
      Done in 0.67.1: `untrustedDirectory` checks the socket's directory and its parent (owner, writable without sticky).
- [x] **Two daemons starting together can delete each other's socket.** (p3) [bug] (done 2026-12-05 00:17) `server.ts:443-444`
      answers(), rmSync, listen is not atomic: started together (the unit and `just daemon`), B removes A's socket, then
      fails on the port and removes its own, leaving A with the WebSocket and no Unix socket (`sleeve now`, `ctl` and
      polybar see no daemon, and a new start fails on the port). The same rmSync removes a busy daemon's socket that
      does not answer within 500 ms. Take a lock first, or bind the port before touching the socket. Suspected.
      Done in 0.67.1: the port is bound before the socket is touched. With `--no-websocket` two daemons can still race.
- [x] **A failed cover download is kept as "no cover".** (p3) [bug] (done 2026-12-05 00:17) `src/daemon/art.ts:94`
      `this.find(track).catch(() => null)` goes into `kept`, so one CDN timeout or 5xx leaves the track without a cover
      and `/art/colors` for its play and replays while it stays among the last 8. Keep only definitive answers.
      Reproduced.
      Done in 0.67.1: a failure (throw, 5xx, 429) is not kept; 404 and refused images are.
- [x] **WebSocket empty fragments are not limited.** (p3) [perf] (done 2026-12-05 00:17) `src/daemon/websocket.ts:232`
      `fragmentBytes` counts payload only, so a text frame without FIN followed by endless zero-length continuations
      grows `fragments` without tripping the size check. Only allowed origins can do it. Cap the fragment count.
      Done in 0.67.1: `MAX_FRAGMENTS` (1024) frames per message; empty fragments not kept.
- [x] **Tests that only wait for nothing to happen.** (p3) [test] (done 2026-12-05 00:23) `test/cli/line.test.ts:105`, `:120`;
      `server.test.ts:127`; `mpris.test.ts:159`; `session.test.ts:452`, `:474` assert that nothing happened after a
      fixed 10-50 ms sleep: never a false failure, but vacuous on a slow machine. Wait for a positive signal first.
      Done in 0.67.2: `sleeve line`'s `seen` hook, message order, and the current answer after the late one; the session
      tests' sleeps are past their retry timers (timers run in order), commented.

- [x] **Soft lyrics backings.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 07:01) Asked from backdrop's session: backings without hard
      edges. A shape option for the lyrics background (`--lyrics-background-shape: rect | ellipse`, the ellipse a
      radial mask fading from the middle, `--lyrics-background-edge` setting how much fades) for every background; a
      halo hugging the text (a blurred dark or light backing per row, its color picked as the shadow's is); and the
      cover blurred inside the pool (`--lyrics-background-blur`). Reply with names, defaults, costs and the version.
      Done in 0.79.0: `--lyrics-background-shape`, `--lyrics-background-blur` (behind the pool, a backdrop-filter; the
      pool's own cover: `--lyrics-art-blur`), `--lyrics-halo`, `--lyrics-halo-size`. Halo and ellipse cost nothing
      measurable; the blur about doubles the compositor's time (headless, SwiftShader).
- [x] **An opacity for each part.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 06:56) Asked from backdrop's session, 0 to 1, default 1,
      as --style names: the lyrics block, the current line, the lines to come and those sung, the current line's glow,
      the lyrics background, the page's background apart from `--art-opacity`, and the now panel (with its cover and
      text). `--lyrics-backing-opacity` is backing vocals, so the lyrics background needs a name of its own.
      Done in 0.78.0: `--lyrics-opacity`, `--lyrics-current-opacity`, `--lyrics-coming-opacity`, `--lyrics-past-opacity`,
      `--lyrics-glow-opacity`, `--lyrics-background-opacity`, `--background-opacity`, `--now-opacity`,
      `--now-cover-opacity`, `--now-text-opacity`.
- [x] **Styling the now panel.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 07:07) Asked from backdrop's session: `--now-text-scale`,
      `--now-cover-scale`, `--now-color`/`--now-color-dim` (gradients if cheap), `--now-glow`, a backing like the
      lyrics' (`--now-background`, its edge and radius, the soft shapes above), `--now-opacity`, `--now-weight`.
      Done in 0.80.0 (`--now-opacity` in 0.78.0). Colors only, no gradients: the panel's lines end in an ellipsis,
      which a gradient clipped to the text does not draw. `--now-background` is a color (a cover would need a third
      cover layer); `--now-title-weight` beside `--now-weight`.
- [x] **Help, manpage and completions.** (p2) [docs] (added 2026-12-05) (done 2026-12-05 07:53) A manpage and zsh and bash
      completions, generated from buildProgram and SHELL_HELP (src/cli/docs.ts) so they cannot fall behind; `sleeve
      shell --help` without starting Electron. Done in 0.83.0.
- [x] **A halo for the now panel.** (p3) [feature] (added 2026-12-05) (done 2026-12-05 07:23)
      `--now-halo` and `--now-halo-size`, as the lyrics' halo, per line of the panel's text and the times. Done in
      0.82.0: the text in a span of its own (panelLine); where lines end in an ellipsis the span clips instead of the
      line, which cut the halo's edges.
- [x] **Crossfade on a song change.** (p3) [feature] (added 2026-12-05) (done 2026-12-05 07:11) Asked from backdrop's session: the cover
      background, the now panel's cover and text and the colors worked out from the cover change at once today. Fade
      the old cover layer out over the new and ease the colors, over `--song-fade` (ms, about 800 by default, 0 for
      the cut).
      Done in 0.81.0: the panel dips (a filter: opacity animation, over --now-opacity) and swaps at the bottom, the
      new lyrics fade in, the panel's colors transition; the window's cover already crossfaded over `--art-fade`.

- [x] **The same lyrics sent again are rebuilt and faded in.** (p2) [bug] (added 2026-12-05) (done 2026-12-08 16:17) The page tells other
      lyrics by object identity (`best !== shownLyrics`, `main.ts:815` and `:1184`), but each `lyrics` message is
      parsed afresh: a refresh (`r`, `sleeve ctl refresh`) and a lookup's partial then final answer with the same best
      each rebuild the lines, fade them in from 0, snap the scroll and restart the word effects. Compare a content key
      (provider and id, synced, word source, line count); a browser case sending the same lyrics twice.
      Done in 0.85.0: `sameLyrics` compares the lyrics in full, only when the object changes.
- [x] **Held keys repeat into taps and reports.** (p3) [bug] (added 2026-12-05) (done 2026-12-08 16:20) The keydown handler (`main.ts:1307`)
      ignores `event.repeat`: Space held past the repeat delay taps again and again, each moving the line start to
      now, and a long press of `x`, `t` or `w` under a short i3 repeat rate files the report twice. Ignore repeats but
      for `+` and `-`. Done in 0.85.0 (`ignoredRepeat`).
- [x] **A failed cover is kept for the whole track.** (p3) [bug] (added 2026-12-05) (done 2026-12-08 16:23) The page stores `{ key, image:
      null }` on a failed load (`main.ts:555`, the thumbnail's error handler at `:691`) and never asks again for that
      track, though sleeved keeps no transient failure (`art.ts:88`) so that the next request retries: the background,
      thumbnail and colors sent to backdrop stay missing until the song changes. Retry after a few seconds.
      Done in 0.85.0: after 2, 10 and 30 s (`coverRetryDelay`), the background and the thumbnail alike.
- [x] **The flow's phase loses precision over days.** (p3) [robustness] (added 2026-12-05) (done 2026-12-08 16:24) `phase` (`view.ts:322`)
      grows from page load and goes to the shader as a float32 (`flow.ts:199`): past 2^19, about 6 days at speed 1, it
      steps by 0.0625 and the flow moves in jumps. Wrap it modulo 200π, seamless as every shader frequency is a
      multiple of 0.01. Done in 0.85.0 (`FLOW_PHASE_PERIOD`).
- [x] **No liveness check on the page's WebSocket.** (p3) [robustness] (added 2026-12-05) (done 2026-12-08 16:29) A browser answers sleeved's
      pings without telling the page, so a half-open connection (another machine, a dropped network, a suspend) never
      closes and the page plays on from its last playback instead of showing "Waiting for sleeved". A heartbeat
      message from sleeved, the page reconnecting after some seconds without one.
      Done in 0.85.0 the other way round: the page sends `ping` every 10 s and gives up after 25 s of silence, so no
      other client changes, and an older sleeved's refusal of `ping` counts as an answer.
- [x] **One exception ends the frame loop.** (p3) [robustness] (added 2026-12-05) (done 2026-12-08 16:26) `render()` (`main.ts:1128`) asks for
      its next frame as its last statement, so anything that throws leaves the page frozen, and the shell's
      unresponsive watchdog never sees it. No trigger found. Schedule the next frame in a `finally` and log the error
      once. Done in 0.85.0.
- [x] **A `--managed` overlay outlives its program.** (p3) [robustness] (added 2026-12-05) (done 2026-12-08 16:54) `shell/main.ts:236` reads
      stdin with no `close` handler, so if backdrop dies (SIGKILL, a crash) the overlay stays on screen. Quit when
      stdin ends after a first line was read, so a launch with stdin at /dev/null still works.
      Done in 0.85.1, by stdin's kind rather than a first line: a pipe or socket ending stops it, /dev/null and a
      terminal never do. In backdrop's spec first (its 93956e0), with an item there to pipe stdin to every sleeve
      instance (it pipes only with `pipe` set). The Electron glue is unrun here; `stdinEndsWithProgram` is tested.
- [x] **Browser cases for the page's interaction.** (p3) [test] (added 2026-12-05) (done 2026-12-08 16:43) No case presses keys, opens the
      picker, clicks a line to seek, scrolls back with the wheel, or loses sleeved and reconnects ("Waiting for
      sleeved"); `clickStart` and `wheel` are tested in Node only.
      Done in 0.85.0: the picker by `p`, a click to seek, the wheel back and its return, losing sleeved and following it
      back (held keys were added with their fix).
- [x] **The browser tests' playback runs from 0.** (p3) [test] (added 2026-12-08) (done 2026-12-08 17:05) `page.browser.test.ts` stamps
      playback `at` with `Date.now()`, but players run on the monotonic clock (`src/players/clock.ts`), so the
      5 s the setup asks for clamps to 0 and every case plays from the song's start ("line 1"). Cases written for 5 s
      (the count-in's "Playing from 5 s") pass by other means. Stamp with `monotonic()` there and check each case still
      tests what it says; the wheel case already does. Done in 0.86.0: every stamp is `monotonic()`; the one case that
      passed only by the old timing (a throwing frame) now waits for the throw before watching the lines go on.
- [x] **A demo of every look.** (p2) [feature] (added 2026-12-09) (done 2026-12-09 18:29) `sleeve demo`: a tour of presets over a
      song of its own with word times and a cover it draws, on a server of its own, in the shell's window; each preset
      named on a card with the settings that differ from the defaults, as `sleeve shell` options; arrow keys (window
      and terminal) step, Space pauses, `--interval` sets the pace. The `demo` message and command in the protocol.
- [x] **A display change that replaces the start options.** (p2) [feature] (added 2026-12-09) (done 2026-12-09 18:29) Asked by
      backdrop 3.88.0, which keeps a page open across preset switches but had to restart it when the next look left out
      an option the page started with. `replace: true` on `display` (and `sleeve ctl display --replace`): the change
      stands instead of the URL's look, drops the instance's earlier change, stays replaced under later ones, and
      `reset` brings the start options back.

### 10. Players, daemon and CLI upkeep (completed 2026-12-10)

From the review of 2026-12-05: sleeved, the players it follows and the commands that talk to it.

- [x] **A malformed request target crashes sleeved.** (p1) [security] (added 2026-12-05) (done 2026-12-08 15:44)
      `new URL(request.url, ...)` runs unguarded in the upgrade handler (`server.ts:487`, before the Host check), `serveCoverColors` (`:453`),
      `static.ts:100` and `art.ts:70`; Node's parser accepts targets like `//[/` that `new URL` throws on. `GET //[/`
      to a scratch daemon killed it (exit 1): any local user, or the LAN with `--host`, can, and every page's display
      settings (backdrop's presets) go with the restart. Parse once per request in a try (400), and catch the async
      handler (500); tests for both. Done in 0.83.3: `requestUrl` (static.ts) parses every target, 400 for none,
      and the request and upgrade handlers catch what else they run into (500, or the connection ended), logged.
- [x] **`sleeve line` subscribers stop while a lookup runs.** (p2) [bug] (added 2026-12-05) (done 2026-12-08 15:47) `scheduleLines`
      (`server.ts:288`) sets no timer while `state.loading`, yet lyrics are shown while loading: partial answers while
      word or slower providers answer (up to 10 s, more with LRCLIB's retries), and `pick`, `refresh` and reports,
      which reload with the old result shown. `sleeve line` and polybar hold one line until the lookup ends. Drop
      `state.loading` from the condition; a test. Done in 0.83.4.
- [x] **A dropped MPD connection goes unnoticed.** (p2) [robustness] (added 2026-12-05) (done 2026-12-08 15:51) `MpdConnection.open`
      (`src/players/mpd.ts:58`) sets no keepalive and no timeout: with a remote MPD a dead link (host off, VPN or
      Wi-Fi change) leaves `idle` waiting forever and the clock running through the track; a connect to an unreachable
      host waits for the OS's SYN timeout (about 2 minutes) before sleeved opens its sockets, and `close()` awaits it,
      so a stop can outlast systemd's. `setKeepAlive(true, 10_000)`, a 5 s connect timeout, and destroy the socket on
      close; a test with a stalled fake MPD.
      Done in 0.83.5, without a TCP keepalive (when Node's would notice a dead link under Linux's probe defaults is
      uncertain): idle is ended with noidle every 30 s, any command must be answered within 10 s, and the greeting
      within 10 s, else the connection ends and is tried again; close() ends a connect still waiting.
- [x] **MPRIS players with a constant track id never change track.** (p2) [bug] (added 2026-12-05) (done 2026-12-08 15:55) The track key is
      `mpris:trackid` alone (`src/players/mpris.ts:103`), so a player sending
      `/org/mpris/MediaPlayer2/TrackList/NoTrack` or a fixed path keeps one key, and neither the lookup nor the cover
      follows the next track. Unconfirmed for real players: Firefox (the `firefox*` wildcard) is the one to check. Key
      on the id with the url, title and artist, or ignore NoTrack.
      Done in 0.83.6: NoTrack counts as no id, and a player that sends one id for another url, title or artist is
      keyed by the song from then on (each instance proving itself as it attaches); Spotify's keys are as they were.
      Still unchecked against a real browser (none was running): what Firefox and Chromium send.
- [x] **`sleeve now` says sleeved stopped when you quit.** (p2) [bug] (added 2026-12-05) (done 2026-12-08 17:00) After `q`, Ctrl-C or SIGTERM,
      `remote()`'s `finally` closes the client (`src/cli/now.ts:353`), whose `onClose` resolves `view.lost`: "--
      sleeved stopped" goes to stderr and `quit(1)` runs a second time. Set a flag in `quit()` that the lost handler
      checks; a test quitting while following. Done in 0.86.0.
- [x] **`MPD_HOST` with an IPv6 address.** (p3) [bug] (added 2026-12-05) (done 2026-12-08 15:52) `src/players/settings.ts:30` splits at the
      last colon: `::1` gives host `:` port 1, and `[::1]:6600` keeps its brackets. Take `[addr]:port`, and a bare
      address with several colons as having no port; tests. Done in 0.83.5.
- [x] **MPRIS attach racing a detach.** (p3) [robustness] (added 2026-12-05) (done 2026-12-08 17:01) If the name's owner leaves while `await
      proxy.properties()` is pending (`mpris.ts:209`), detach runs first, then attach goes on: a resync timer no
      detach clears, and the problem shown is the raw D-Bus error instead of "not running". Check `this.proxy ===
      proxy` after each await. Done in 0.86.0, and a wildcard then goes on to the next match, which it never
      did (its own attach joined the stale one).
- [x] **Every MPRIS property change goes out as playback.** (p3) [perf] (added 2026-12-05) (done 2026-12-08 17:01) A Volume or CanSeek change
      (`mpris.ts:228`) emits a new Playback, and sleeved sends an identical `playback` to every client and reschedules
      the lines. Emit only when state, track, rate or position changed. Done in 0.86.0: emitted only when the playback differs.
- [x] **The daemon bypasses its injected clocks.** (p3) [cleanup] (added 2026-12-05) (done 2026-12-08 16:09) `tap` uses `Date.now()` and the
      imported `monotonic()`, and hello's `now` uses `Date.now()` (`server.ts:347`, `:349`, `:439`), where playback
      uses `this.wall()` and `this.monotonic()`: with injected clocks the skew and tap ages mix two clocks. Use the
      injected ones throughout. Done in 0.84.2.
- [x] **WebSocket close frames unchecked.** (p3) [robustness] (added 2026-12-05) (done 2026-12-08 17:03) `answerClose`
      (`src/daemon/websocket.ts:255`) echoes any code, 1005, 1006 and 1015 included, accepts a 1-byte payload and does
      not check the reason is UTF-8; RFC 6455 fails each with 1002. Validate, with tests, and cover the 8 MiB
      `maxBufferedBytes` drop and the Unix socket's line-too-long path too. Done in 0.86.0 (an invalid reason fails with 1007, as Autobahn expects).
- [x] **A LAN page cannot open its own WebSocket.** (p3) [feature] (added 2026-12-05) (done 2026-12-08 17:03) With `--host 0.0.0.0`, a page
      loaded from `http://192.168.x.y:6620/` gets 403 from `originAllowed` (`server.ts:76`), which takes localhost
      origins and `file://` only, unless `--allow-origin` is given. Also accept an Origin whose host and port are the
      request's Host (`hostAllowed` already refuses rebound names). Done in 0.86.0.
- [x] **`sleeve line` keeps an abort listener per sleeved restart.** (p3) [cleanup] (added 2026-12-05) (done 2026-12-08 16:10)
      `src/cli/line.ts:94` adds one per connection and removes it only on abort, keeping each closed client and its
      mirror for the life of the status bar. Remove it once the connection ends. Done in 0.84.2.
- [x] **Protocol doc behind the code.** (p3) [docs] (added 2026-12-05) (done 2026-12-08 16:10) `docs/protocol.md` lists `track` without
      `artUrl` (line 108) and says `state` resends playback, lyrics and players where `snapshot()` sends `display` and
      `cover` too (line 154); the `WirePlayback` comment in `messages.ts` still says daemon and clients share one
      machine. Done in 0.84.2.
- [x] **Manpage: exit status and environment.** (p3) [docs] (added 2026-12-05) (done 2026-12-08 16:12) The generated manpage has no EXIT
      STATUS section (lyrics 0/1/2, ctl 0/1/2 with display refusals 1, `now --once` 1 when nothing plays, shell 2 on
      bad options), and ENVIRONMENT leaves out `NO_COLOR`, `FORCE_COLOR` and `XDG_STATE_HOME` (`src/cli/docs.ts:135`).
      style.css's header list of what user.css can set lacks `--lyrics-word-ease`.
      Done in 0.84.2, with `--lyrics-words` and `--lyrics-word-effects`, missing from that list too.
- [x] **Usage errors exit 1 or 2 by who finds them.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 17:16) An unknown command or option
      (commander's own errors) exits 1, a bad or missing argument sleeve finds exits 2 (`main` in `src/cli/index.ts`),
      and the README says usage errors exit 2. A test asserts the 1 (`test/cli/lyrics.test.ts`, "reports bad usage").
      Exiting 2 for both is the convention, but changes what scripts see for a mistyped option: decide, then make the
      manpage's EXIT STATUS and the README say one thing.
      Done in 0.87.0: every usage error exits 2, and sleeved not running moved from 2 to 3 (`ctl`, `now --daemon`),
      since backdrop read ctl's 2 as that; its spec and SleevePages first (backdrop 3.61.1, by sleeve's version).
- [x] **Web radio: the song changes, the lyrics do not.** (p2) [bug] (added 2026-12-10) (done 2026-12-10 15:03)
      For MPRIS with a constant trackid the key falls back to the `url` (0.83.6); when that is constant too
      (internet radio, a one-page web player) it never changes, so no lookup or cover follows. An MPD stream is
      keyed by its URL whatever its ICY title, with an empty artist, so it is never looked up. Key on url, artist
      and title when an id repeats, and on file and title for a stream, splitting "Artist - Title"; debounce over
      `settleMs` for metadata arriving in pieces. Seen with fake players only.
- [x] **A cover that arrives after the title is never shown.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 15:05)
      `cover()` (`src/daemon/art.ts`) caches by `track.key` alone and keeps "no cover", so a page asking before the
      player sends `mpris:artUrl` gets 404 on every retry, and a changed artUrl is ignored. Key on the artUrl and
      file too.
- [x] **Dependency updates of 2026-12-10.** (p3) [chore] (added 2026-12-10) (done 2026-12-10 15:08)
      electron 45.7.0 in `shell/`, music-metadata 13.2.2, playwright-core 1.66.0.

### 13. Looks: containers, opacity and the demo (completed 2026-12-11)

- [x] **Lyrics fade out with their container.** (p1) [bug] (added 2026-12-11) (done 2026-12-11 12:19) With an ellipse behind the lyrics
      (`cover-ellipse` in the demo) the text shows past its edge: the container is masked, the text is not. Mask the
      lyrics by the container's own shape (`--lyrics-mask`, `--lyrics-mask-edge`), reaching 0 at its edge; a side margin
      (`--lyrics-margin`) and the current line's height (`--lyrics-anchor`) so the text fits inside.
- [x] **Containers that blend in.** (p2) [feature] (added 2026-12-11) (done 2026-12-11 12:19) For the lyrics background and the now panel's alike: a
      gradient with stops, a mask of one's own, a smooth falloff, a drop shadow, an inner shadow, a border, and
      for what shows behind it blur, saturation and brightness (the panel has no blur yet).
- [x] **An opacity for the parts without one.** (p2) [feature] (added 2026-12-11) (done 2026-12-11 12:19) After 0.78.0's ten: the panel's title,
      artist, album, source, seek bar, track, times, badge, backing and shadow; the words sung, being sung and to come,
      the word effects, translations, count-in, messages and text shadow; the whole cover (`--art-fit`).
- [x] **backdrop's looks in the demo.** (p2) [feature] (added 2026-12-11) (done 2026-12-11 12:19) None of its Sunamu swirl family is there (sunamu,
      tinted, soft, soft-tinted, offset, vivid, slow; sharp, sharp-tinted, bright, bright-tinted, duotone), nor the sharp still
      cover, the veil, the blend, the sharp pool over a blurred window, and the cover with no lyrics.
- [x] **More looks to set.** (p2) [feature] (added 2026-12-11) (done 2026-12-11 12:19) Fonts, letter spacing, case, outline and line gap; the other
      lines' size and blur; a plate behind the current line; a tilt (a crawl into the distance); a vignette on the cover;
      the panel's cover round, shadowed and turning like a record.
- [x] **The new style names in backdrop.** (p2) [feature] (added 2026-12-11) (done 2026-12-11 12:57) backdrop refuses style names it does not know: its
      `SLEEVE_STYLE` list (`src/visualizer/settings.js`), `docs/specs/sleeve.md` and the menus need the ones above, sent only
      to the sleeve that takes them. For backdrop's session.
      Done in backdrop 3.103.0 (its session on minerva): the names gated on 0.100.0 and 0.101.0, nine lyrics-* presets, the
      menus and web page; sleeve 0.102.0 took up its notes (`sleeve styles`, `--lyrics-mask-edge: auto`, a gradient alone).
- [x] **Container blend modes.** (p3) [feature] (added 2026-12-11) (done 2026-12-11 12:30) multiply, screen or soft-light of the lyrics background with
      the window's cover. The lyrics area is a stacking context, so a mix-blend-mode inside it blends with nothing:
      the background would have to move out beside `#art`.
- [x] **More word effects.** (p3) [feature] (added 2026-12-11) (done 2026-12-11 12:30) Ideas: a neon flicker, a jitter on loud words, letters typed
      in, and other lines blurring more the further they are from the one sung.

### 14. Help format (completed 2026-12-12)

- [x] **Help in help-format v1.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 00:22) `sleeve --help` and every `sleeve SUB --help` in
      the user's help-format v1 (line 1 `NAME SUB - summary`, Usage, Description, Commands, Arguments, Switches,
      Examples, See also), so fzf-tab's previews can show a subcommand's help and cut out one switch's entry; fast
      (cached), colored on a terminal or with CLICOLOR_FORCE, and the manpage, completions and README usage from
      the same spec, with a test for each.
      Done in 0.103.0: `helpFormat.ts` lays out pages from the program and `helpSpec.ts` (`docs.ts`, `helpPage`),
      `helpCache.ts` keeps them, `just readme` writes the README's usage; `test/cli/help.test.ts`.

### 15. Completion data (completed 2026-12-12)

- [x] **Completion data, the help-format v1 addendum.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 06:18) The
  "Completion data" rule now in `~/.claude/CLAUDE.md`'s --help format (settled with the fzf-tab
  session on 2026-12-12; fzf-tab's list and preview show it):
  - Every item `sleeve`'s zsh completion offers has a description and something to preview:
    subcommands their line-1 summary and their help, switches their Switches entry, and literal
    values (fields, tags, modes, names from the tool's data) a one-line summary in the list and a
    page of their own, `sleeve help TOPIC`: help-format v1 (line 1 `sleeve TOPIC - summary`, Usage,
    Description, Examples), fast and side-effect free, an unknown topic exits non-zero.
  - The data lives in the same spec as the help, man page and completions; a test fails when an
    item lacks its summary or its page.
  - Subcommands and switches in separate completion groups (zsh tags), never one mixed group.
  - Where `sleeve` has fields: the forms exact and the same everywhere, `FIELD:VALUE` filters
    (`~FIELD:VALUE` excludes), `FIELD=VALUE`, `FIELD=+VALUE` and `FIELD=-VALUE` assign.
  - Every Examples entry a whole command starting with `sleeve`, copyable as typed (quoted values
    quoted), its explanation line under it at indent 6: fzf-tab's examples group (shell 0.232.0)
    offers them as completions filtered by the words typed, the explanation as the description.
  Done in 0.104.0: the values in `helpValues.ts` (kinds, summaries, where each is used), `sleeve help KIND`,
  `sleeve help VALUE` and `sleeve ctl ACTION --help` pages, described zsh groups per kind; no FIELD:VALUE forms in
  sleeve; `test/cli/completionData.test.ts`.

### 16. sleeved access (completed 2026-12-12)

- [x] **Anyone on the machine can command sleeved over its port.** (p2) [security] (added 2026-12-12) (done 2026-12-12 12:25) The WebSocket on 127.0.0.1:6620 takes commands (seek, display, offsets, picks, demo) from any local user, and from every user of a machine that forwards the port (backdrop's audio relay, its TODO "The forwarded sleeved port is open to every local user"). Origin checks stop other sites, not other users. Require a token on the WebSocket, kept in a 0600 file beside the socket and given in hello over the socket, so the page and shell get it from there.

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
