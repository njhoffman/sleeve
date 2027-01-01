# Lyrics for harmonic: the contract

Status: **agreed** (2027-01-01), version 1. sleeve keeps its half from 0.115.2; harmonic's half is not built yet.

harmonic (`~/git/harmonic`) draws scenes from a recording it has analyzed, and keeps its lyrics in files of its own,
`harmonic.lyrics.v1`, one per recording. It can take them from sleeve, word times included. This file is what sleeve promises
to print. What harmonic makes of it is in harmonic's `docs/sleeve.md`. Either side changes its own file first, and tells the
other.

## The two commands

`FILE` is the recording itself, so there is no matching of songs between the two. Both commands find the same lyrics: the
user's pick when there is one, else the best of every source. Neither changes the recording, a pick or an offset; sleeve
only keeps the answers it was given.

```
sleeve lyrics FILE --json           the lyrics, and where they are from
sleeve lyrics FILE --words --json   every word of them, with its times
```

- `-a ARTIST -t TITLE` are needed for a file without those tags (sleeve does not read names from file names), and win over them.
- `-p sidecar,embedded` keeps to the file's own lyrics, with nothing asked over the network. Most have no word times.

| Exit code | Standard output with `--json` | Means |
|---|---|---|
| 0 | the JSON | lyrics found, timed or not |
| 1 | JSON with `best: null` | no lyrics, or the user marked the song as having none; `errors` names the sources that failed |
| 1 | nothing | it failed (no such file, no names); the reason is on standard error |
| 2 | nothing | a wrong option |

With `--words --json` the output is the JSON and 0, or nothing and 1: also for lyrics without times, and instrumentals. So ask
for the lyrics first, and for the words only when `best.lyrics.synced` is true.

## What harmonic reads

Of `sleeve lyrics FILE --json`:

| Field | Is |
|---|---|
| `best.provider`, `best.id` | the source (`lrclib`, `musixmatch`, `netease`, `embedded`, `sidecar`) and its id there, text |
| `best.wordsFrom` | `{ provider, id }` of the source that lent the word times; absent when they are the lyrics' own, or none |
| `best.track.artist`, `.title`, `.album`, `.durationMs` | the song as the source has it; the last two can be absent |
| `best.lyrics.synced`, `.instrumental` | whether the lines have times; whether the song is known to have no words |
| `best.lyrics.lines[].time`, `.text` | ms into the song, `offsetMs` **not** applied. An empty text ends the line before it. `time` is null for a line without one. Times are whole ms and never go back from one line to the next |
| `offsetMs` | the user's offset for these lyrics, in whole ms: **plus shows them later**. Add it to `time`. (An LRC `[offset:]` is the other way round.) |

Of `sleeve lyrics FILE --words --json`, a list in the order of the lines:

| Field | Is |
|---|---|
| `start`, `end` | whole ms into the song, `offsetMs` **already applied** |
| `line` | an index into `best.lyrics.lines` |
| `timing` | `source` for a source's own times, `estimate` where sleeve spread the words over the line |
| `text` | the word, trimmed; a line's words joined by spaces are its text |

Other fields can come and go. A change to one of these, or to what it means, is a new version of this contract.

## What to expect of the times

Over 82 songs of the library on 2026-12-31, each made into a harmonic file:

- Within a line, words never run backwards or overlap.
- A word can have no length, `end` equal to `start` (72 words in 11 of 29 songs): two words given one time, or the case below.
- No word ends after the next line starts, since sleeve shows one line at a time. Where singers overlap, the last words of a
  line can still start up to a second after the next line does (38 lines in 10 songs), and then have no length.
- A line's first word can start a little off the line's own time (8 lines in 3 songs).
- Times can be past the end of the file. Seen only for an empty text that ends the last line (1 song).

## Later: the other way

harmonic separates the voice from the rest, which sleeve cannot. Words aligned to that stem could be timed better than any
source's, and could come back as a sidecar LRC with word times (`<mm:ss.xx>`), which sleeve reads today. Not part of this
version, and untried.
