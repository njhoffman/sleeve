# TODO

Roadmap and open issues for sleeve, a synced-lyrics fetcher and viewer that starts over from Sunamu
(`~/git/Sunamu`, the working fork) and lyricist. Items that depend on the stack wait until it is decided.

Reviewed: 2027-01-01

Categories: robustness cleanup security contract

## 3. Lyrics fetching

- [x] **`sleeve check` ignores a player's own offset.** (p1) [bug] (added 2027-01-01) (done 2027-01-01 11:40) The display's keys save an
      offset for the player playing, while the check compares with the shared one only, and the `sleeve offset FILE
      MS` it proposes sets the shared one, which the player's own still beats: nothing changes on screen (reproduced,
      mpd at +4000). Fix: `--player` on `check`, by default the player with an offset for the track, named in the
      answer and in the commands (src/cli/check.ts).
      Done in 0.124.0: as described (`playerOf`); with offsets of several players, MPD's.
- [x] **Ranking is slow when NetEase answers beside many LRCLIB records.** (p2) [perf] (added 2027-01-01) (done 2027-01-01 11:40)
      `contradicted` (src/core/match.ts) makes the 8-letter runs of every candidate again for each NetEase one, and
      again for every partial answer: 205 ms of CPU for 20 records and 2 from NetEase, 32 ms without NetEase;
      sleeved's line timers wait meanwhile. Fix: keep the runs by lyrics object (`WeakMap`).
      Done in 0.124.0: as described (`letterRuns`); 20 records and 2 from NetEase take 9 ms a ranking, 38
      before.
- [~] **`sleeve check` may call lyrics early in songs with long pauses.** (p2) [bug] (added 2027-01-01) A line's first
      word starts at the middle of the silence before it (`placed`, src/listen/align.ts), so short lines 4 s apart
      came out 1.65 s early, over the 1 s limit, on made-up sound; real songs stayed under it. Fix: a line starts at
      its first letter. The limits then have to be proved again on new songs (AGENTS.md).
- [x] **`sleeve check` over many files.** (p3) [feature] (added 2027-01-01) (done 2027-01-01 12:25) Doubtful and reported files one after the
      other, resumable, the verdict shown by `sleeve review`. Costs about half a song's length and 2.5 GB of memory
      each.
      Done in 0.125.0: `sleeve check PATH ...`, over the doubtful and reported files (`--all`, `--again`,
      `--limit`), its answers in `song_checks`; `sleeve review` says them and offers the lyrics that are sung
      first. It starts only when asked to.
- [x] **A source of word timings.** (p2) [feature] (added 2026-11-02) (done 2026-12-31 20:00) Word-by-word highlight (0.12.0) needs `words`, and almost no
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
      2026-12-31: of 7466 library files 4581 have word times, 1340 only line times (4215 and 1609 in the fill of
      2026-12-08). Trial on 30 s excerpts of 45 songs by different artists (1787 words, each line's first left out;
      stored LRCLIB word times as truth; kit, `excerpts-20261231/`): estimate median 246 ms, p90 1078, 51% within 250 ms;
      CTC on the mix 160 ms, p90 1068, 62%; better by over 50 ms in 29 songs, worse in 9. Aligned only above a line score
      (cutoff from half the songs, tested on the other half): 174 ms, p90 966, against 240 and 1039. Moving each song to
      its line times does not help (207 ms). So the median wins and the big misses stay, for about 60 h of CPU at the
      earlier 158 s a song. Decided with the user: not
      worth building; LRCLIB, Musixmatch and NetEase are the sources, and `sleeve cache fill` picks up new word times.
- [x] **Wrong NetEase lyrics saved in files.** (p2) [bug] (added 2026-12-31) (done 2027-01-01 06:26) Embedded lyrics win over every online answer,
      and some are another song's: Sublime's "Boss D.J." holds Kay One's "Boss", 311's "Prisoner" one by Needtobreathe.
      Of 5370 files with synced embedded lyrics, 145 have online sources that split; in about 9 of the 36 of those read,
      the file matches NetEase alone while LRCLIB (and mostly Musixmatch) has other words. Probably `sleeve tag` wrote
      them from NetEase (not checked). 6 more differ from two or more online sources that agree. Ideas: do not tag from
      NetEase when another source with other words passes; list such files for `sleeve review`; rewrite none unasked.
      Listed 2026-12-31: 36 files (29 as NetEase alone, 4 as no source, 3 without spaces), in `wrong-lyrics.json` in the
      trial kit (`~/.cache/sleeve-align-trial/excerpts-20261231/`). Heard against 30 s of audio (item below), 27 of them:
      LRCLIB's or Musixmatch's text is the sung one for 11 (311 Hey You, Prisoner, Sweet, Whiskey & Wine; Cypress Hill
      It Ain't Easy; Phish Ghost, Talk; Sublime Boss D.J., Burritos, Get Ready; Smashing Pumpkins Geek U.S.A.), the
      file's for Cypress Hill's Psycobetabuckdown and for the three by 2Pac (damaged text), 12 unclear. 9 not heard (no
      synced online lyrics, Ray LaMontagne's Crazy among them, a Gnarls Barkley cover). No file changed.
      The 11 were replaced on 2026-12-31. Heard whole (item below), the other 20 with lyrics to compare: the online text is
      the sung one for 2 more (Kero One's Princess Diamond, Sublime's Don't Push), the file's for 2
      (311's Do You Right, Radio Citizen's The Hop), 16 without a verdict. Those 2 files were replaced too, 2026-12-31.
      `sleeve check` on the 17 left, 2027-01-01 (`suspects-20270101/` in the kit, with the files as they were): LRCLIB's text is the
      sung one for 4 (Cypress Hill (Rap) Superstar, GZA Beneath The Surface, Nelly "5000", Sublime Steady B Loop Dub), replaced the
      same day; the file's for 2 (Ray LaMontagne Crazy, Tep No Promises); 11 it cannot tell, left as they are.
      Done in 0.120.0: `sleeve tag` holds NetEase's words against the other sources' (`contradicted`, src/core/match.ts), by the runs of
      8 letters they share: under 15% is another song's. Over the stored answers, different songs share 6% at most (20,000
      pairs) and one song's two texts 29% at least, but for 2% of NetEase's, near 0.
- [x] **Wrong NetEase lyrics on screen.** (p2) [bug] (added 2027-01-01) (done 2027-01-01 07:11) The same lyrics as in the item above came first
      on screen for 34 of 6,880 stored songs, since they have word times.
      Done in 0.121.0: `rankCandidates` puts contradicted ones last. NetEase can be the one that is right (Tep No's Promises, by
      `sleeve check`); a pick settles those.
- [x] **Check lyrics against the audio.** (p3) [feature] (added 2026-12-31) (done 2027-01-01 05:00) The user's idea: score lyrics by the audio, and
      find their offset. Trial on 30 s excerpts (CTC aligner, the whole excerpt's text at once; `an2.py`, `an3.py` in the
      kit). Right or wrong: for 13 songs with trusted lyrics the right text scored above another song's of the same
      length 156 of 156 times; without matching the length 149, so scores compare only against text of equal length, not
      across songs. Offset (the median of each line's heard start less its written one): an offset of 0.5 to 5 s added on
      purpose was found within 250 ms in 61 of 78 tries, over 1 s wrong in 5; of the 45 whose lines agreed within 150 ms,
      40 and 3, so a repeated chorus can still mislead it. Whole songs should do better than excerpts (untried). About 34
      s of CPU per 30 s of audio, a 1.2 GB model, and Python, which sleeve does not need today. To decide: an on-demand
      command that proposes (an offset, or which answer is sung) and never applies unasked.
      Whole songs, 2026-12-31 (26 songs, `whole-20261231/` in the kit): aligned in one go they do worse than excerpts, as
      text drifts over the gaps (`an.py`). In windows of 30 s with 3 s to spare (`an2.py`), a sure answer is one where the
      text beats every other song's and at least 35% of its lines agree on the offset within 400 ms: 8 of the 36 texts.
      For those 8, times moved by 1.5 s either way were found again within 190 ms, 16 of 16; for the rest it was often
      over 1 s off. That line was drawn after seeing the results, so it needs songs of its own to prove it. About half
      the song's length to listen (5 threads), then 1 s. Agreed 2026-12-31, after the presets: a command for one song, which says
      "cannot tell" unless sure, proposes an offset or the other answer, and applies nothing.
      New songs, 2027-01-01: on 20 (`fresh-20270101/`) that line held for right or wrong, but one of its 9 sure offsets was 0.7 s out
      (R.E.M., Drive), so the rule became: heard from seven starting points whose sure answers agree, and nothing under 1 s
      said. Then, its pass mark set beforehand, 18 more songs (`final-20270101/`, `exam.ts`): another song's text accepted 0 of
      90 times; right texts known for 13 of 18, none called off; moved by 2.2 or 5 s, every offset given within 1 s (worst
      0.92 s, for BENEE, Soaked, a file that does run late against the lyrics online; its own saved ones are in time). Another version of the same song as the wrong
      text is untried.
      Done in 0.119.0: `sleeve check` (src/listen/, src/cli/check.ts), in Node with ONNX Runtime in listen/; no Python.
- [x] **Question marks in a diamond in NetEase lyrics.** (p2) [bug] (added 2027-01-01) (done 2027-01-01 04:26) NetEase sends U+FFFD where
      it lost a character: about ten of the stored songs, some lines nothing else (Naughty By Nature, O.P.P).
      Done in 0.118.1: taken out as lyrics are read (`mended`, src/core/script.ts), stored ones too; a contraction gets its
      apostrophe back, and a line of nothing else is a pause.
- [x] **Embedded lyrics without spaces.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 20:50) Some files hold lines such as
      "Sailingonmyeverystep" (Pearl Jam, Dead Man; several by 2Pac), which also keeps word times from being laid over
      them. Find where the spaces went (NetEase's text, or sleeve's tagging), and prefer an online answer with the same
      letters and its spaces.
      Done in 0.111.3: NetEase joins words with no-break spaces, which something dropped before they were saved (sleeve makes them
      plain ones now). `gluedLyrics` (src/core/match.ts) tells such lyrics; the online sources are asked despite them and
      rank above them. The files keep their text.
- [x] **Lyrics for harmonic.** (p3) [feature] (added 2026-11-04) (done 2027-01-01 00:07) harmonic (`~/git/harmonic`) is a visualizer driven by separated stems,
      and wants timed lyrics for its scenes. It has just started, and its real separation waits on AWS GPU quota (noted
      2026-11-04), so nothing here is decided. Ideas, to settle with it: sleeve as its source of lyrics, instead of its
      planned "import line-timed lyrics" and `lyric_tracks` fetching a second time (`sleeve lyrics FILE --json` may be
      most of it; its fields for source, timing granularity and offset match what sleeve knows, and picks, marks and
      offsets come along). Identity differs: harmonic knows a recording by checksums and a 48 kHz sample timeline, sleeve
      by artist, title and length, in milliseconds. In the other direction, aligning lyrics to its vocal stem could give
      the word timings no provider has (see "A source of word timings"); untried. A contract goes in writing first, as
      with musicman.
      Done in 0.115.3: the contract is agreed, sleeve's half in `docs/harmonic.md` (held by test/cli/harmonic.test.ts) and
      harmonic's in its `docs/sleeve.md`, with its own item to build `harmonic lyrics fetch --from sleeve`.
- [ ] **Word times from harmonic's vocal stem.** (p3) [feature] (added 2027-01-01) Words aligned to the separated voice could be
      timed better than any source's. Measure it first against a song with good word times from Musixmatch; it would come back
      as a sidecar LRC with word times, which sleeve reads. Waits for harmonic's full-song separation.
- [x] **Lookups by ISRC or Spotify id read a provider's whole table.** (p1) [perf] (added 2026-12-31) (done 2026-12-31 18:12) `trackMatch`
      with `sameLength` (src/core/db.ts, since 0.84.0) nests its ORs, so SQLite uses only `provider = ?` of an index.
      Measured on the real sleeve.db (22,932 answers): 184 ms by ISRC, 36 ms by Spotify id, under 0.1 ms by names;
      `node:sqlite` is synchronous, so sleeved stands still for it once per online provider on every lookup and
      prefetch, and a library fill pays it per file. Fix: a flat OR with `provider = ?` and the length test inside
      each arm, which gives MULTI-INDEX OR over the present indexes (0.4 ms on a synthetic database, no migration).
      Test the plan with EXPLAIN QUERY PLAN.
      Done in 0.110.3: `trackMatch(key, { provider })` names the provider in every arm (`eitherArm`, src/core/db.ts),
      `knownId` too, which had the same flaw; a test reads the query plans.
- [x] **"X & Y" and "X and Y" are taken for different artists.** (p1) [bug] (added 2026-12-31) (done 2026-12-31 18:12) `normalizeArtist`
      (src/core/match.ts) splits at `&` but not at "and", so "simon" is compared with "simon and garfunkel" and the
      artist veto caps the score at 0.59 (threshold 0.6) with title and length perfect. Reproduced for Simon &
      Garfunkel, Echo & the Bunnymen and Kool & the Gang; any such band is hit, in NetEase's `likeliestTracks` too.
      Fix in the scoring only: the higher of today's similarity and one over the full credit with `&` and `+` read as
      "and". Leave `normalizeArtist` alone: it makes the stored `artist_key`, and changing it would orphan picks,
      offsets and answers. Stored answers need reassessing (a version bump does it) and "none" ones asking again.
      Done in 0.110.3: `artistSimilarity` (src/core/match.ts) compares whole credits when one has "&" or "+" and the other
      "and"; `artistAsKeyed` does it against stored keys, where reassessing would have dropped the answers again. Stored
      "none" answers that hold such a candidate show at once (`get` gives candidates whatever `found` says); the rest are
      asked again within their week.
- [x] **LRCLIB's synced lyrics are dropped when /get has an unsynced record.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:23) After a
      `/get` hit without words, `/search` runs but only its word-synced records are kept
      (src/core/providers/lrclib.ts, `worded`), so plain or instrumental `/get` lyrics win over a synced record of the
      same length, and are stored as found for 180 days. `sleeve tag` (`words: false`) does not search at all then,
      and reports "not found" or "instrumental". Reproduced with fake responses; how often LRCLIB answers so is not
      measured. Fix: when `/get`'s record is not synced, search whatever `words` says and keep the synced records; ask
      again about stored LRCLIB answers without `"synced":true`.
      Done in 0.110.4: as the fix says; schema 20 ages the stored answers without synced lyrics past their time (992 of
      6857 here), so they are asked for again and still stand in when that fails.
- [x] **Old stored answers are not used when their provider fails.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:23) 0.109.0 keeps found
      answers past 180 days for a service that cannot be asked, but `storedOnly` (src/core/fetchLyrics.ts, `ask`) runs
      only without a key or under a block already in force. With a 181-day-old Musixmatch answer: no key shows it; a
      refused key (401), a 500, or a 402 during the lookup shows nothing (reproduced). A plan that ends with the key
      file still there is that case; by reading, so are being offline and a failed `--refresh`. Fix: on any failure or
      `QuotaExhausted`, fall back to `storedOnly`, still reporting the error so sleeved retries.
      Done in 0.110.4: `ask` falls back to `storedOnly` on any failure and on `QuotaExhausted`; the error is still reported,
      and `onAnswer` still says the provider failed.
- [x] **An offset or pick on the file's own lyrics carries over to what replaces them.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:28)
      Local candidates are named by path (`path#USLT`, the sidecar's path; src/core/providers/local.ts) and
      `sameCandidate` (src/core/prefs.ts) compares only that. Reproduced: -500 ms and a pick on embedded lyrics, then
      `sleeve tag --force --write`, and the new text shows with `offsetMs -500 pinned true`. An edited `.lrc` does the
      same, and a file musicman moves loses both (read). Fix: keep a hash of the words and times with a local offset
      or pick, apply it only while it matches, and compare local ids by provider and frame, not path.
      Done in 0.110.5, as decided: the offset keeps the line times it was set against (`offsetApplies`, schema 21) and stands
      only while they match within 150 ms; the pick follows whatever the file holds (`samePick`). Both follow a moved
      file. Offsets from before have no times and apply by path, as they did.
- [x] **NetEase loses good lyrics when another song's request fails.** (p2) [robustness] (added 2026-12-31) (done 2026-12-31 18:23)
      `Promise.all` over the picked songs (src/core/providers/netease.ts, `search`): one 502 throws away the synced
      lyrics the other gave (reproduced). Fix: `Promise.allSettled`, returning what came with
      `context.partial(error)`, and throwing only when nothing did.
      Done in 0.110.4: as the fix says.
- [x] **Ask LRCLIB again with a cleaned title.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:33) Queries send the title as it is, so
      Spotify's "Song - 2011 Remaster" may miss a record named "Song". When `/get` and `/search` both find nothing,
      ask once more without the suffixes `normalizeTitle` drops. Measure the gain first on a sample of the stored
      "none" answers.
      Done in 0.111.0 (`plainTitle`, src/core/match.ts). Measured over the library: of 7461 files 155 have such a suffix,
      LRCLIB had nothing for 18 of them, and the plain title finds synced lyrics for 4. Spotify-only songs not measured.
- [x] **The word-synced search times out while waiting its turn.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 20:50)
      `AbortSignal.timeout(left)` (src/core/providers/lrclib.ts) keeps running while the request queues behind the
      throttle, though the lookup's own timeout is held. Reproduced with 12 jobs and a 4 s timeout: 11 of 12 files
      timed out; the defaults (2 jobs, 10 s) should not reach it. Fix: a `heldTimeout(left)`, held with the lookup's.
      Done in 0.111.3: the search has a `heldTimeout` of its own, held with the lookup's (`holdsLike` takes several).
- [x] **A clock set back stops Musixmatch until the time catches up.** (p3) [robustness] (added 2026-12-31) (done 2026-12-31 20:50)
      `ProviderQuota.pace` (src/core/quota.ts) keeps `next_at` in wall time: after an hour's step back it asks for a
      3,600 s wait (reproduced), so every lookup times out, each having counted a call. Fix: take a `next_at` more
      than a minute ahead as stale, and count the call after the wait.
      Done in 0.111.3: a turn over a minute ahead is taken as none, and the call is counted once its turn comes.
- [x] **Apostrophe letters and the micro sign count as foreign script.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 20:50) `isLatin`
      (src/core/script.ts) fails on letters whose script is Common: U+02BC, U+02BB and U+00B5, so "Donʼt Stop",
      "Hawaiʻi" and "µ-Ziq" are refused (reproduced); a line with one is dropped, and a track named with one loses
      every candidate. Fix: read the first two as an apostrophe and let Common-script letters pass.
      Done in 0.111.3: the two read as an apostrophe, in titles to match by too, and letters of every script pass.
- [x] **Sidecar .lrc files that are not UTF-8 show garbage.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 20:50) `sidecar`
      (src/core/providers/local.ts) reads as UTF-8 only: UTF-16 comes out as unsynced lines full of NULs, Latin-1 with
      replacement characters (reproduced). Fix: honor the byte order mark, then strict UTF-8, then windows-1252.
      Done in 0.111.3: `decodeText` (src/core/providers/local.ts), in that order.
- [x] **A pick can be hidden by another row once the file gets an ISRC.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 20:50)
      `TrackPrefs.row` (src/core/prefs.ts) uses only the best-ranked row. A file's pick stored without an ISRC
      vanishes once the file is tagged with the ISRC of a row that has only an offset (reproduced); it is still
      stored. Fix: take each missing field from the next matching row, or merge the rows.
      Done in 0.111.3: each field comes from the best row that has it; a change to one is made in the best row and taken out
      of the others, so a cleared pick stays cleared.
- [x] **Twenty small fills erase what --missing goes by.** (p3) [robustness] (added 2026-12-31) (done 2026-12-31 20:50) `KEEP_RUNS`
      (src/core/fillHistory.ts) counts runs of any size, so 20 single-album runs drop the library run's results and
      `sleeve cache fill --missing` picks every file again (reproduced). Fix: also keep the newest whole run per set
      of paths, or each file's latest status in a table of its own.
      Done in 0.111.3: the newest run per set of paths, and the newest whole one, stay besides the last 20.
- [x] **A scoring mistake can delete paid answers for good.** (p3) [robustness] (added 2026-12-31) (done 2026-12-31 22:36) A new version's
      `reassess` turns a found answer its scoring refuses into "none", and `removeExpired` deletes it in the same
      start when it is over 7 days old (src/core/cache.ts; reproduced on an altered row). Musixmatch-only answers
      would be lost with no way to ask again once the plan ends. Fix: keep the row and pass it over instead.
      Done in 0.114.0: only answers with no candidate expire; the rest are passed over, and found again when a later scoring
      takes them.

## 4. Tag writing
- [ ] **Register sleeve with LRCLIB.** (p2) [chore] (added 2026-11-02) An app in https://lrclib.net/developers gets an `Lrclib-App-Id`
      (public, safe to ship) and about 180 requests a minute instead of 90, and a way for them to reach us.
      sleeve would send the header when one is configured. LRCLIB still answered 429 about 180 times in the
      fourth dry run at about 85 requests a minute, below the 90 its docs give; the registered allowance would
      cover that. 0.29.0 sends the header when `~/.config/sleeve/lrclib-app-id` holds an id; registering is left.
- [x] **--recheck-fallbacks writes lyrics without your offset.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) `recheckFile`
      (src/core/tagger.ts) formats `chosen.lyrics` as they are: with +500 ms set it wrote `[00:01.00]` where `tag
      --force` writes `[00:01.50]` (reproduced). Fix: `shiftLyrics` by the result's offset when `chosen` is its best,
      as the other two paths do.
      Done in 0.112.1: as described.
- [x] **--recheck-fallbacks finds nothing through a symlinked folder.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) src/cli/tag.ts
      looks fallbacks up by `path.resolve(file)`, but they are stored under the real path (`storedPath` in
      src/core/tagger.ts): "no fallbacks recorded here" through a link, "1 would write" without it (reproduced). Fix:
      export `storedPath` and try both forms, as `recheckFile` does.
      Done in 0.112.1: as described.
- [x] **Forget the fallbacks of files that are gone.** (p3) [cleanup] (added 2026-12-31) (done 2026-12-31 21:30) `pruneRetries`
      (src/core/tagger.ts) clears only `tag_retries`; `tag_fallbacks` rows of moved or deleted files stay forever.
      None are stored today.
      Done in 0.112.1: `pruneFallbacks`, run with `pruneRetries`.

## 5. Players

- [x] **A blocked event loop at a song's start makes the whole MPD song late.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:33)
      `MpdPlayer.refresh` (src/players/mpd.ts) stamps `elapsed` when the status reply is handled, and MPD is not asked
      again while it plays. Reproduced under load with `prunePaced` running: a 1.7 s stall left sleeve 1.7 s behind
      for the song. Since 0.110.2 the first start of a version reassesses 200 answers a batch while serving
      (`PRUNE_BATCH`, src/core/cache.ts). Fix: time the status round trip, stamp its middle, ask again when it took
      over some 50 ms; and limit prune batches by time (10 to 20 ms).
      Done in 0.111.0: `timedStatus` stamps the middle and asks up to three times, the quickest counting; `nextBatch` sizes
      prune batches for 15 ms. On a copy of the real database the longest stall went from 731 to 197 ms (one turn's
      median from 103 to 14), in the same 14 s.
- [x] **Spotify's next track is asked for once, so an early answer means no prefetch.** (p3) [robustness] (added 2026-12-31) (done 2026-12-31 21:19)
      `askNext` (src/players/mpris.ts) never retries: `spotifyNext` gives null while Spotify's API still
      names the previous track, and any failure or a queue changed mid-song leaves the next song unknown, without its
      ISRC too (reproduced with a fake bus). The journal has no prefetch for 24 of 167 tracks shown over a minute (why
      is not known; a queue's end counts too). Fix: ask again after about 10 s on null or failure, and once near the
      track's end.
      Done in 0.112.0: asked again after 10 s when the first answer gave nothing or failed, and once more 30 s before
      the end.
- [x] **Skipping through tracks starts a musicman process for each.** (p3) [perf] (added 2026-12-31) (done 2026-12-31 21:19) Each skip runs
      `musicman spotify queue` (`askNext`) and, for a new artist, `musicman artists pictures` (src/daemon/artist.ts),
      full Node starts that are not cancelled: ten quick skips gave ten at once of each (reproduced with fakes). Fix:
      wait about 1 s on a track before asking for the queue, and run one artist lookup at a time, dropping those for
      tracks gone.
      Done in 0.112.0: the queue is asked for once a track has played 1 s; artist lookups run one at a time, and those
      for tracks gone are dropped.
- [x] **A length that arrives after the title is ignored.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:19) `NowPlaying.follow`
      (src/now/session.ts) looks up on a new key only, so an MPRIS player giving `mpris:length` later leaves the
      lookup without a duration and versions cannot be told apart (reproduced with a fake player; no real player seen
      doing it). Fix: look up again when a duration first appears.
      Done in 0.112.0: looked up again when the length first comes.

## 6. Display

- [x] **style.css edits are only partly applied to an open page.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:39) `readDisplay`
      (src/renderer/main.ts) returns early when no display setting changed, so what it reads after that waits for a
      reload: `--lyrics-halo`, `--lyrics-background-shape`, `-blur`, `-gradient` and `-opacity`,
      `--background-opacity`, `--now-art`. Reproduced with the halo and the backdrop blur. Fix: `checkUserCss` forces
      the next `readDisplay` through.
      Done in 0.111.1: as the fix says (`displayStale`).
- [x] **A bolder current line that wraps to another row sits off the anchor.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:39) With
      `--lyrics-current-weight` over `--lyrics-weight` (demo preset big-and-bold) one line gains a row as another
      loses one, `#lines` keeps its height, the ResizeObserver does not fire and `centers` is stale: 27 px off on
      every line change (reproduced). Fix: `measure()` after `mark()` when the weights differ.
      Done in 0.111.1: as the fix says (`reweighted`).
- [x] **Messages are unreadable on a light background.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:39) `#message`
      (src/renderer/style.css) always uses `--dim`, with no rule for the art, solid and themed modes: "No lyrics
      found" is 38% near-white on #f5f5f5 (reproduced). Fix: `--overlay-text` and the theme's shadow there, as `.line`
      and `#status` have.
      Done in 0.111.1: as the fix says, at 65% of `--overlay-text`.
- [x] **Text keeps its color after a live --art-dim or --art-opacity change.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:39)
      `applyTint` (src/renderer/main.ts) works the colors out again only when the tint changes: a white cover at dim
      0, opacity 1 keeps light text where a fresh page has dark (reproduced); `cover` to `cover@0.6` should do it too.
      Fix: opacity, dim and base in the `tintShown` key.
      Done in 0.111.1: as the fix says (`lookShown`).
- [x] **sleeve shell --window never remembers its place on Linux.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:39) shell/main.ts saves
      on `moved` and `resized`, which Electron emits on macOS and Windows only; window.json is never written
      (reproduced on Xvfb, and there is none in ~/.local/state/sleeve), though the README promises it. Fix: `move` and
      `resize` (`save` is debounced already), the saved bounds checked against the present displays, and write errors
      caught.
      Done in 0.111.1: as the fix says (`boundsOnScreen`); a place not yet saved is written as the window closes.
      test/shell/window.test.ts moves the real window under Xvfb.
- [x] **The overlay keeps its first geometry when monitors change.** (p2) [robustness] (added 2026-12-31) (done 2026-12-31 18:39)
      shell/main.ts works the bounds out once: no `screen` display event is heard, and `followBackdrop` passes colors
      on but not changed monitors or a taller visualizer, so a hotplug or new resolution leaves the overlay misplaced
      until restarted (read, not reproduced; `--managed` and `--geometry` are not concerned). Fix: `overlayGeometry`
      again on both, applied to the window.
      Done in 0.111.1: `keepPlaced` (shell/main.ts), on backdrop's state and on `screen` events. Tested under Xvfb through
      backdrop's state; the `screen` events of a real hotplug are not tested.
- [x] **A new artist shows the last track's picture for 6 s.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:19) With `background: artist`
      the layer waits for the artist request before showing anything (`updateArt` in src/renderer/main.ts), so
      the previous artist stays until sleeved's 6 s wait ends (reproduced: 6.9 s). Fix: the cover when the artist has
      not answered within about 1 s.
      Done in 0.112.0: the cover after 1 s, the artist's picture when it comes.
- [x] **A word's sweep can blink empty near its end.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:19) `keepInStep`
      (src/renderer/main.ts) calls `play()` on a finished animation after a correction back of under 40 ms, which
      rewinds it to 0 for a frame (4 of 24 tries at -32 ms). Rare: MPRIS ignores corrections under 30 ms. Fix: set
      `currentTime` after `play()` when it had finished.
      Done in 0.112.0: as described; `keepInStep` is in view.ts now, tested with a fake animation.
- [x] **Every line change restyles every word of the song.** (p3) [perf] (added 2026-12-31) (done 2026-12-31 21:19) `mark()`
      (src/renderer/main.ts) sets the inherited `--away` on every line, though only the focus effect reads it: 10 to
      32 ms a line change with it, 3 to 12 ms without, on 90 lines of words (noisy machine). Fix: set it only with
      focus on, or register it with `inherits: false`.
      Done in 0.112.0: `--away` is registered as not inherited; the time per line change was not measured again.
- [x] **Unsynced lyrics are half faded over a cover and on the overlay.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:19) `html.art
      .line` and its siblings (src/renderer/style.css) win over `.unsynced .line`, so the text gets the coming color,
      alpha 0.5 (reproduced). Fix: an `.unsynced` rule for those modes with `--overlay-text`.
      Done in 0.112.0: as described.
- [x] **Backing vocals are marked one letter off after an emoji.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:19) `backingMask`
      (src/renderer/view.ts) is sized and read by code point but filled by UTF-16 index: a line with one emoji before
      "(ooh)" marks "ooh) " (reproduced). Fix: UTF-16 indexes throughout, in `backingWords` too.
      Done in 0.112.0: as described.
- [x] **Honor prefers-reduced-motion.** (p3) [feature] (added 2026-12-31) (done 2026-12-31 21:19) Nothing in the page reads it. Still the
      cover animations, spin, jitter, flicker and bounce, and cut instead of gliding, unless a look was set on
      purpose.
      Done in 0.112.0: `--motion: auto` follows the system, and `full` is how to move on purpose: every look that
      moves is set by someone, so that alone could not tell. `pulse` and `trail` only fade, so they stay.
- [x] **Ctrl+wheel and sideways swipes over the lyrics.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:19) The wheel handler
      (src/renderer/main.ts) prevents every wheel event, so Ctrl+wheel and pinch cannot zoom the page, and it ignores
      `deltaX`, so a sideways swipe does nothing in the horizontal row (read). Fix: leave Ctrl+wheel alone, and use
      `deltaX` in the row.
      Done in 0.112.0: as described.

## Presets, gallery and styles

- [x] **Saving over a preset of yours keeps the old one's rating.** (p3) [bug] (added 2027-01-01) (done 2027-01-01 11:45) A hidden one (rated
      0) stays out of the list after a new look is saved under its name. The gallery, the page and `sleeve presets
      save` each do it their own way. Fix: one function that forgets the name's ratings and carries over the source's.
      Done in 0.124.0: `PresetRatings.saved`, in all three.
- [x] **The preset page drops the newest change after an error.** (p3) [bug] (added 2027-01-01) (done 2027-01-01 11:45) `show()`
      (src/web/main.ts) leaves its loop when a request fails while a newer change waits, and that one is never sent.
      Fix: catch inside the loop.
      Done in 0.124.0: as described.
- [x] **Reloading the preset page loses unsaved settings and leaves a look behind.** (p3) [bug] (added 2027-01-01) (done 2027-01-01 11:45)
      Only the preset and styles are in the address, and the page's instance name is new each time, so the server
      sends every old look with each display message. Fix: both in `sessionStorage`.
      Done in 0.124.0: as described, for a reload only, since a tab duplicated has the same storage.
- [x] **Your own styles from the command line.** (p3) [feature] (added 2027-01-01) (done 2027-01-01 11:55) Only the page saves and deletes
      them; `saveStyle` and `deleteStyle` are there.
      Done in 0.124.0: `sleeve presets save-style` and `delete-style`, with `--set` for single settings.
- [x] **Save what is on screen as a preset.** (p3) [feature] (added 2027-01-01) (done 2027-01-01 12:20) What `sleeve ctl display` changed
      cannot be kept. The protocol returns the displays and `savePreset` checks them; a look laid over the shell's
      start options needs a rule.
      Done in 0.125.0: `sleeve presets save-shown`. Each page says how it looks, its start options included
      (`look` and `looks`).
Design: `docs/specs/presets.md` (agreed 2026-12-31).

- [x] **Presets made of styles.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 21:46) Layout, background, colors, lettering and words as
      named styles a preset picks from, and the near-copies among `sleeve demo`'s 67 presets folded onto them.
      Done in 0.113.0: `src/presets/`, 47 presets and 84 styles; the other 20 names are variants with exactly the look they had.
- [x] **A test over every preset and style.** (p2) [test] (added 2026-12-31) (done 2026-12-31 23:10) As data in the suite, and every
      combination in Chrome on demand, with pictures.
      Done in 0.114.0: every preset and style once in Chrome in the suite (`test/renderer/presets.browser.test.ts`), with
      pictures and contrast by `just test-presets`, and with `--all` every preset with every style.
- [x] **A benchmark of every preset and style.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 23:10) GPU, CPU and memory in the real shell,
      shown in the gallery.
      Done in 0.114.0: `just bench-presets`, kept in `benchmarks/presets.jsonl`; the gallery item shows it.
- [x] **New presets for what none shows.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 23:10) The artist's pictures, the panel's own look, the
      whole cover's frame, the flow's shape, and the looks saved in backdrop's config on minerva.
      Done in 0.114.0: 11 presets and 19 styles, and pictures of the demo's band.
- [x] **Lyrics in a gradient cost two to four times the rest.** (p2) [performance] (added 2026-12-31) (done 2026-12-31 23:39) In the real shell on
      charon (`benchmarks/presets.jsonl`): `blue-show` 130% of a core, every line in a gradient 117%, words sung in a
      glowing one 68 to 101%, against about 31% for the defaults and 29 to 50% for most backgrounds. Each such line casts its
      shadows by CSS filters, drawn again every frame the fill moves. Ideas: filters on the line sung only, its words in
      layers of their own, or the shadow as a blurred copy.
      Done in 0.115.1: a still copy behind each line casts its shadow and the sung words' glow (`shadeLines`), and a word
      has a glow filter only while it glows. Not for looks whose words hide, dim or are outlined (`shadeable`).
- [x] **A glow is cut off at each word's edges where the rest of the line dims.** (p3) [bug] (added 2026-12-31) (done 2027-01-01 00:20) With a gradient, a glow on
      the words sung and `spotlight` (karaoke with `--colors mint`), dark seams stand between the words: the sung copy's
      clip (`.word .fill`, src/renderer/style.css) cuts its own glow.
      Done in 0.115.3: the clip opens as far as the glow reaches once a word starts. One color had it too, a box around every
      word sung (`neon`): a word sung no longer hides what is past its box, and the one being sung glows by a filter.
- [x] **Run every preset with every style once to the end.** (p3) [test] (added 2026-12-31) (done 2027-01-01 02:30) `just test-presets --all` (3900 looks or
      so, half an hour) was stopped after 500, when it had found two bugs; look at what the rest says.
      Done in 0.118.0: some 6500 looks, no drawing bug; what it found was colors that clash, now marked. It measured the word sung only, which hid
      dark ink on dark backgrounds: `--pairs` measures by color.
- [x] **An fzf gallery.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 23:28) `sleeve presets`, after `glava-gallery`: run one, step through its
      styles, rate, save and delete.
      Done in 0.115.0: `sleeve presets` in a terminal (`src/cli/gallery.ts`), and `sleeve presets save` and `delete`.
- [x] **A web page for presets.** (p2) [feature] (added 2026-12-31) (done 2027-01-01 01:48) Browse, adjust live and save, over the demo's server.
      Done in 0.117.0: `sleeve presets web` and `Alt-e` in the gallery (`src/web/`, `src/presets/web.ts`).
- [x] **Pictures on the preset page, and styles of your own.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 02:30) The rest of step 5 of `docs/specs/presets.md`: a
      picture on each preset of the list, made by the test script and kept in `~/.cache/sleeve`, and `styles/KIND/NAME.json`, saved from
      the page.
      Done in 0.118.0: `just preset-pictures` (`src/presets/pictures.ts`), and `Save as a colors style` on the page (`src/presets/ownStyles.ts`).
- [x] **Say where a style is hard to read on a preset.** (p3) [feature] (added 2027-01-01) (done 2027-01-01 02:30) Dark ink on a dark background, pale blue on paper: a mark
      beside such a pair in the gallery and on the page, from what `just test-presets --all` finds.
      Done in 0.118.0: `src/presets/readable.ts`, on the page, in the gallery and in `sleeve presets styles --json`.
- [x] **Lyric presets for backdrop, with styles picked apart from them.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 09:00) Done in backdrop 3.139.0 (layouts) and 3.140.0 (styles). 26 of its 49 presets
      with lyrics are three layouts in other styles. Presets there keep the layout, GLava and the wallpaper; sleeve's styles
      are picked over them, a kind at a time; the layouts it lacks are added. Agreed 2027-01-01
      (`docs/specs/presets.md`, backdrop); its contract first. After the web page. Narrowed the same day to colors,
      lettering and words; handed to the backdrop session, which builds it from Styles in its `docs/specs/sleeve.md`.
- [x] **Looks over what plays, the demo's song only without it.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 08:16) `sleeve demo`, the gallery
      and the preset page start over the song MPD or Spotify plays when it has synced lyrics and follow the players from
      then on; the demo's song stands in when nothing plays (5 s after it stops) or the song has no synced lyrics. `s` still
      switches by hand, for good. In `src/demo/follow.ts` and `src/demo/stage.ts`.
      Done in 0.122.0: as described.
- [x] **A video clip of each preset.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 08:23) `just preset-videos`: 12 silent seconds of the demo's song
      (0:28 to 0:40) per preset, the user's too, 1280x720 at 30 fps, recorded live in headless Chrome two at a time into
      `~/Videos/sleeve/NAME.mp4`; `--look NAME` for some of them. Agreed 2027-01-01.
      Done in 0.123.0: as described (`src/bench/videos.ts`).

## 7. Daemon, display and upkeep

- [x] **Changes made outside sleeved are not seen, then overwritten.** (p1) [bug] (added 2027-01-01) (done 2027-01-01 11:40) A pick, offset or
      report from the demo, the gallery or the command line goes to `sleeve.db`, while sleeved shows its old state; a
      nudge there starts from the old offset and replaces the new one (reproduced with two sessions on one database).
      Fix: watch `PRAGMA data_version`, look the track up again when what is stored for it changed, and read the store
      before a nudge (src/now/session.ts).
      Done in 0.124.0: looked at once a second and before each nudge, tap and offset (`checkStored`).
- [x] **Each open demo, gallery and preset page looks every song up again.** (p2) [perf] (added 2027-01-01) (done 2027-01-01 11:47) Since
      0.122.0 each runs a session over the real players beside sleeved: three ask the providers at once (reproduced),
      Musixmatch's daily limit and `musicman spotify queue` included. Fix: follow sleeved over its socket
      (`DaemonClient`, `SessionMirror`) when it runs (src/demo/stage.ts).
      Done in 0.124.0: `RemoteSession` (src/daemon/remoteSession.ts); without sleeved, a session of its own as
      before.
- [x] **The demo and gallery windows move the real window's remembered place.** (p3) [bug] (added 2027-01-01) (done 2027-01-01 11:45) Every
      `--window` shares `window.json`, and `--title` counts for managed overlays only (shell/main.ts). Fix: a place
      per title, and the title kept.
      Done in 0.124.0: `placeFile`.
- [x] **No test has two processes sharing `sleeve.db`.** (p3) [test] (added 2027-01-01) (done 2027-01-01 11:40) sleeved, the command line and
      the demo's sessions all write it. Two sessions on one file with a counting provider would have caught two of the
      bugs above.
      Done in 0.124.0: `test/now/session.test.ts`, "on a database others write to".
- [x] **Keep an applied look when sleeved restarts.** (p3) [feature] (added 2027-01-01) (done 2027-01-01 12:20) `sleeve presets apply` lasts
      until then. To decide first: how it ranks against the shell's start options and what backdrop sends.
      Done in 0.125.0: under every live change, until a reset; never on the windows backdrop places, whose start
      options its contract promises survive.
- [ ] **Looks that follow the song's mood and tempo.** (p2) [feature] (added 2027-01-01) musicman has tempo, key and
      mood scores for every song of the library. A style or preset by mood, the pulse by tempo. Waits for musicman's
      `song_features` view (its TODO, in its contract first).
- [ ] **An artist's picture chosen for the text over it.** (p2) [feature] (added 2027-01-01) sleeved takes one at
      random. musicman has measured brightness, color and detail: leave out busy and bright ones behind lyrics. Waits
      for musicman's `picture_looks` view (its TODO, in its contract first).
- [ ] **Picks, offsets, reports and ratings on both computers.** (p2) [feature] (added 2027-01-01) Each has its own
      `sleeve.db`. Export and import as JSON, the newest winning (rows have `updated_at`); deletions need a rule.
- [ ] **Say what each look costs, and share the ratings of styles, for backdrop.** (p3) [contract] (added 2027-01-01)
      backdrop keeps its own ratings of sleeve's styles, and cannot read `benchmarks/presets.jsonl`, with which its
      random picks could leave out heavy looks under load. Goes into backdrop's `docs/specs/sleeve.md` first.
- [x] **An artist's portrait and background asked for together: one is lost.** (p1) [bug] (added 2026-12-31) (done 2026-12-31 18:12) For an
      artist musicman has not looked up, `ArtistArt.find` (src/daemon/artist.ts) marks the name looked up as it
      starts, so the other kind's request, arriving during the lookup, gets nothing at once and `picked` keeps that
      null for the track; a failed lookup is kept too. In the page the panel then goes to the cover for good, only the
      background asking again (`nowArt`'s error handler, `loadArtist` in src/renderer/main.ts). Happens with
      `background: artist` plus `--now-art: artist`; reproduced in sleeved and in the page, by two reviews. Fix both:
      share the lookup under way per name, keep no null in `picked`, and give the panel the same retry.
      Done in 0.110.3: `ArtistArt.lookUp` shares the lookup under way, no null is kept in `picked`, and the panel asks for
      the portrait once more after 10 s (`retryPortrait`), the cover staying until it is in.
- [x] **A player's latency is lost on the wire at a song's start.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 18:33) The hub moves the
      position back by the latency, below 0 at a song's start, and `wirePlayback` (src/daemon/server.ts) sends it
      clamped to 0, so pages, `sleeve now` and `sleeve line --word` run ahead by up to the latency until the next
      playback message, for MPD the whole song. Reproduced with 2000 ms: daemon at 1005, client at 3004. Only with
      `sleeve ctl latency` set (none is here). Fix: send the position unclamped (`positionAt` clamps at the client),
      say so in docs/protocol.md, and test the mirror with a latency.
      Done in 0.111.0: as the fix says (`unheardPositionAt`, src/players/clock.ts).
- [x] **Stopping sleeved hangs on a silent TCP connection.** (p2) [robustness] (added 2026-12-31) (done 2026-12-31 18:33) `close()`
      (src/daemon/server.ts) cuts off upgraded and Unix sockets only; a plain HTTP connection that sent nothing holds
      `server.close()` for good (reproduced: still waiting after 70 s), so systemd kills sleeved after 90 s and the
      next start calls it a crash. Fix: `http.closeAllConnections()` in the 200 ms cut-off.
      Done in 0.111.0: as the fix says.
- [x] **Refused and closed WebSockets leak when the client keeps its side open.** (p3) [security] (added 2026-12-31) (done 2026-12-31 21:30)
      `refuseUpgrade` and `answerClose` (src/daemon/websocket.ts) only `end()` the socket, and half-open ones are
      never ended: 20 refused clients left 20 connections (reproduced), no token needed, and they hold up the stop.
      Fix: destroy the socket about 1 s after `end()`, and track sockets from the start of the upgrade.
      Done in 0.112.1: as described.
- [x] **A slow-stopping sleeved deletes its successor's socket.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) `close()`
      (src/daemon/server.ts) runs `rmSync(this.socketPath)` after every connection has ended; a sleeved started by
      hand in between loses its socket file (reproduced). Fix: drop it, Node unlinks the path as the server closes.
      Done in 0.112.1: as described.
- [x] **Bands with a comma get their first name's pictures.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) `find`
      (src/daemon/artist.ts) tries every form of the name in the view before looking any up, so "Earth, Wind & Fire"
      gets Earth's pictures when Earth is known (reproduced); a test pins the order for Daft Punk. Fix: skip the whole
      name's lookup only at `feat.`-like separators. Also pass `--` before the name, so an artist like "-M-" is not
      read as a switch (read).
      Done in 0.112.1: the whole name is looked up first unless the rest is featured; "Earth, Wind & Fire feat. X"
      also tries the part before "feat.". A new pair of artists with a comma so costs one lookup an hour.
- [x] **The artist view is given up for good if missing at first use.** (p3) [robustness] (added 2026-12-31) (done 2026-12-31 21:30)
      `musicmanPictures` (src/daemon/artist.ts) remembers `db = null` for sleeved's life when paths.json, the database
      or the view is not there yet, and each artist then costs a musicman process (reproduced). Fix: try again after a
      minute.
      Done in 0.112.1: as described.
- [x] **A line time over 24.8 days makes the line timer spin.** (p3) [robustness] (added 2026-12-31) (done 2026-12-31 21:30) `setTimeout` over
      2^31 ms fires at once: an offset of 3e9 fired `scheduleLines` (src/daemon/server.ts) 518 times in a second, each
      with a warning in the journal (reproduced); an LRC `[offset:]` tag is taken unbounded too. Fix: cap the delay,
      bound offsets, and ignore absurd tags in `parseLrc`.
      Done in 0.112.1: the wait is capped, and offsets (the `[offset:]` tag too) at 10 minutes either way.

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

- [x] **Word times for harmonic.** (p3) [feature] (added 2026-12-04) (done 2026-12-31 23:48) harmonic will want words with start and end for its effects. Check
      that `sleeve lyrics --json` gives them in a form it can use (the line ends above, `wordsFrom`) before changing its
      shape; note what it needs in harmonic's docs first.
      Done in 0.115.2: `sleeve lyrics FILE --words --json` has all of it, checked against harmonic's own reader over 82 songs;
      `docs/harmonic.md` says what the times are like.

### The clock under the words

A word is 200-400 ms, so position errors that never showed per line now do. Found by the same review of 0.60.0.

### Reading them

- [x] **Word times can run backwards, or stay behind on a repeated line.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) Two cases,
      both reproduced: words laid over another source's lines go back in time when they start before the line
      (src/core/words.ts: 10000, 9650, 9650, 10500), so clamp each to the one before; and a line with two stamps
      (`[00:10.00][01:10.00]<00:10.00>One`) keeps the first one's word times at the second (src/core/lrc.ts), so shift
      them by the difference.
      Done in 0.112.1: as described; a repeated line's word times belong to the stamp nearest them.
- [x] **Word tags show as text for FLAC files.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) Enhanced LRC in a Vorbis `LYRICS`
      comment comes back from music-metadata with its word tags in the text (`<00:01.00>one`;
      src/core/tags/musicMetadata.ts; reproduced). Fix: pass the native comment to `parseLrc`, as for ID3. Matters
      only when MPD plays files other than mp3.
      Done in 0.112.1: as described, for APE and MP4 comments too.

## 10. Players, daemon and CLI upkeep

- [x] **Every sleeve command costs 1.4 s of CPU to start.** (p2) [perf] (added 2026-12-31) (done 2026-12-31 18:46) `program.ts` imports every
      command's module, so `sleeve --version` takes 1.4 s of CPU (1.2 to 2.6 s of wall time at load 24; bare node 0.05
      s), and each `sleeve ctl nudge` from a key binding pays it. Alone, src/daemon/client.ts loads in 0.27 s of CPU,
      src/core/fetchLyrics.ts in 0.7 s. Fix: import each command's module in its action, with the constants the help
      needs in light modules, and `module.enableCompileCache()` in src/cli/index.ts (alone it brought 1.4 s down to
      0.55 s). Then hold `ctl` to a time in a test, as the help is.
      Done in 0.111.2: each action imports its module, what the commands share to print is in src/cli/output.ts, and
      compiled code is kept; `sleeve ctl version` went from 447 to 177 ms (median of 8 each, load about 5).
      test/cli/startup.test.ts checks which modules `ctl` and `--version` load, and holds `ctl` to a time.
- [x] **A closed pipe ends a command with a stack trace.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) `sleeve manpage` into a
      reader that has gone exits 1 with an unhandled `write EPIPE` (reproduced); `sleeve lyrics ... | head` and a bar
      closing `sleeve line` can too. Fix: in src/cli/index.ts and sleeved.ts, end quietly on EPIPE from stdout.
      Done in 0.112.1: exits 0; sleeved itself exits 1, so systemd starts it again.
- [x] **install-shell-service writes a unit systemd refuses for percent areas.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) Extra
      arguments go into ExecStart as they are, and systemd reads `%` as a specifier: `--lyrics-area 50%x20%+25%+70%`
      gives "Failed to resolve unit specifiers" and the unit never starts (checked with systemd-analyze verify).
      Arguments with spaces lose their quotes too. Fix: double each `%` and quote each argument in the justfile.
      Done in 0.112.1: `src/shell/systemd.ts` quotes them; checked with systemd-analyze verify.
- [x] **sleeved fails twice at every boot before it finds node.** (p3) [robustness] (added 2026-12-31) (done 2026-12-31 21:30) The unit runs
      `/usr/bin/env node`, and the user manager starts it before the login imports PATH: on 2026-12-30 it failed twice
      with "'node': No such file or directory" and started 10 s late. Fix: `Environment=PATH=` in the unit with the
      directory of the node found at install (a stable one, such as pnpm's bin) before the default PATH.
      Done in 0.112.1: the unit's PATH has the directories of node, musicman and notifyd found at install. Needs `just
      install-service` once on each machine.
- [x] **sleeve review crashes when two digits arrive at once.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 21:30) `terminalAsk`
      (src/cli/review.ts) takes a whole read as one key and checks it with `includes`, so "12" passes for `12k` and
      picks candidate 12 of 2: undefined, then a TypeError (the read reproduced alone). Fix: go through the characters
      one at a time, as `sleeve now` does.
      Done in 0.112.1: as described; arrow keys no longer count as letters either.
- [x] **mocha's glob has new advisories.** (p3) [chore] (added 2026-12-31) (done 2026-12-31 21:30) `npm audit` reports 2 moderate ones again,
      dev-only: glob up to 15.0.13 (GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3), and the override holds ^14.0.9. mocha
      12.0.3 is still the latest. Raise the override to glob ^15.0.14 or later and check, as in 0.108.2, that the
      suite, one file and `--ignore` pick the same files.
      Done in 0.112.1: glob ^15.0.14; `npm audit` finds nothing, and mocha picks the same files all three ways.
- [x] **Dependency updates of 2026-12-31.** (p3) [chore] (added 2026-12-31) (done 2026-12-31 21:30) music-metadata 13.10.0 -> 13.12.0; in
      `shell/`, electron 45.8.2 -> 45.8.3 and x11 4.4.1 -> 4.5.0. For music-metadata compare what the library's tags
      give before and after, as in 0.107.1.
      Done in 0.112.1: all 8145 mp3s under ~/Music/Sorted read the same under 13.10.0 and 13.12.0. The shell was
      typechecked and its tests run, not watched on the desktop.
- [x] **Let the typecheck find unused code.** (p3) [chore] (added 2026-12-31) (done 2026-12-31 21:30) `tsc --noUnusedLocals
      --noUnusedParameters` finds two unused imports (`LyricLine` in src/core/words.ts, `WordTiming` in
      src/renderer/view.ts) and a few unused parameters. Turn on `noUnusedLocals` in tsconfig.json and remove them;
      there is no linter to catch these.
      Done in 0.112.1: as described; unused parameters are not checked.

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
- [x] **The current-line style browser test is timing-bound too.** (p3) [test] (added 2026-12-29) (done 2026-12-31 20:50) "styles the current line
      and the word being sung with --lyrics-current-* and --lyrics-word-*" (test/renderer/page.browser.test.ts) failed
      twice with other projects' suites loading the machine (load 20-47 on 8 CPUs): a 15 s waitForFunction timeout, then
      getComputedStyle on a word that was gone by the time it was read. Alone it passes (3 of 3, on 0.108.2 and 0.109.0).
      Wait for the word and read its style in one step, as 0.108.1 did for the word effects. The shell's xvfb tests
      (test/shell/layout.test.ts) timed out in the same run.
      2026-12-31, load 25: six failed of 1766 (0 at loads of 5 to 8), on unchanged code. This one and "dips the panel on
      a change of song" (a wall-clock 450 to 1500 ms, line 329; took 1943 and 2300) failed again run apart; "fades each
      part by its own opacity", "sweeps each word by animations" and "paints gradients across each line" passed then, and
      "migrates once when several processes open a new file together" (test/core/db.test.ts: eight Node starts within
      mocha's 2 s) passed 2 of 3. Give the last a longer timeout. The dip is measured by the page's clock since 0.110.3.
      Done in 0.111.3: the style is read in the step that finds the word, and the db test has 20 s.
- [x] **package-lock.json was left at 0.110.1.** (p3) [chore] (added 2026-12-30) (done 2026-12-31 18:12) The 0.110.2 bump (ef7dc57) changed
      package.json only, so the next `npm install` leaves the tree dirty. Bump with
      `npm version --no-git-tag-version X.Y.Z`, which writes both files, and add a test that their versions agree.
      Done in 0.110.3: both files at the same version, and test/version.test.ts holds them to it.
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
