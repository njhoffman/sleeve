# Lyrics for harmonic

Status: **proposed** (2026-12-31), not agreed with harmonic yet. harmonic (`~/git/harmonic`) draws scenes from a recording
it has analyzed, and keeps line-timed lyrics in files of its own, `harmonic.lyrics.v1`, one per recording. Today it makes
them from LRC files only, and drops word times. This is how it could take them from sleeve, words included.

## What sleeve gives

Two commands, which change neither the file nor anything sleeve keeps but its stored answers:

- `sleeve lyrics FILE --words --json`: every word in order, as `{ start, end, line, timing, text }`. `start` and `end` are
  milliseconds into the song with the user's offset applied. `line` counts the lyrics' lines from 0. `timing` is `source`, or
  `estimate` where the lyrics have line times only and sleeve spread the words over the line.
- `sleeve lyrics FILE --json`: the same lyrics whole. `best.provider` and `best.id` say where they are from, and
  `best.wordsFrom` who lent the word times when that was another source. `best.lyrics.lines[line].text` is the line.
  `offsetMs` is the user's offset, **not** applied to the times here. `query.durationMs` is the file's length by its tags.

Both exit with 1 when there are no lyrics, and the first also when the lyrics have no times. Both use the user's picks, so
what is shown in sleeve is what harmonic gets. Asking sources over the network can be ruled out with
`-p sidecar,embedded`, which leaves the file's own lyrics, most of them without word times.

## What the word times are like

Checked on 2026-12-31 over two random samples of the library: 53 songs by their own lyrics, and 29 by every source, 23 of
those with word times of a source. Each was made into a `harmonic.lyrics.v1` document and given to harmonic's own
`validate()`. Words never ran backwards or overlapped within a line, and always made up the line's text. But:

- A word can end as it starts (72 words in 11 songs): the source gives two words one time, or the word starts after the
  next line has (below). A reader that wants `start < end` has to give such a word a sample.
- No word ends after the next line starts, since sleeve shows one line at a time. Where singers overlap, the last words of a
  line can still start up to a second after the next line does (38 lines in 10 songs), and then have no length.
- A line's first word may start a little before or after the line (8 lines in 3 songs).
- Lyrics can go on past the end of the file, being timed to a longer version (1 song). harmonic refuses the whole file for
  that now; a line past the end is better left out, with a warning.

## What harmonic would do

- A third way in beside its LRC import, `harmonic lyrics import RECORDING --from sleeve`, run on the recording's source file,
  so the two agree on the recording by the file itself and need no matching by name.
- Milliseconds times 48 for its samples, held within the recording's `sample_count`.
- `words` in each line, `{ start_sample, end_sample, timing, text }`, left out when there are none. Its two readers ignore
  fields they do not know, so files with words stay readable by a harmonic from before.
- `source` with `format: "sleeve"`, the provider and id, `wordsFrom`, and the offset that was applied, so its own correction
  starts from 0 and says only what the user changed there.

It would take the place of its planned import from LRCLIB, which sleeve asks already.

## The other way

harmonic separates the voice from the rest, which sleeve cannot. Word times aligned to that stem could be better than any
source's, and could come back to sleeve as a sidecar LRC with word times (`<mm:ss.xx>`), which it reads today. Untried; a
song with good word times from Musixmatch is the one to measure it against.

## What sleeve promises once this is agreed

The fields above keep their names and meaning. A change to any of them goes here first.
