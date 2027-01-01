# Presets and styles

Status: **agreed** (2026-12-31): D1 A, five kinds of style; D2 A, the demo's server; D3 A, near-copies folded, old names kept.
Steps 1 to 4 of the order of work are built (0.113.0 to 0.115.0), and the web page of step 5 (0.117.0), with 58 presets, 103 styles and 20 variants.

What was asked for: new presets for the features none shows, presets whose styles (coloring, font and so on) can be
swapped so that near-copies fold together, an fzf gallery to run and manage them as `glava-gallery` does, a web page to
browse them, adjust them live and save new ones, a test over every preset and style, and a benchmark of each.

## What there is now

118 presets hold sleeve looks: 67 in `sleeve demo` (`src/demo/presets.ts`), 42 built into backdrop and 9 of the user's
own in backdrop's config on minerva. Split into parts (layout, background, and so on), they repeat each other:

| Part | Presets that set it | Different values |
|---|---|---|
| layout | 97 | 55 |
| background | 78 | 53 |
| words | 31 | 25 |
| lettering | 28 | 27 |
| backing (what the lyrics and the panel stand on) | 25 | 23 |
| colors | 14 | 12 |

- 12 presets are one layout, the full panel on the left with the lyrics on the right, over different backgrounds; 9 more
  are the strip along the bottom, again over different backgrounds.
- The user's own are recombinations too: sharp turning covers tinted blue or by the cover, a blue gradient on the words
  sung, `pop`, a 6px glow; with the panel on the left, as a strip or as a card.
- Few presets set colors, fonts or words, so those are where styles add the most.
- No demo preset shows: the artist's pictures (`--now-art`, `background: artist`), the panel's own colors, glow, halo and
  text and cover sizes, the whole cover's place and frame (`--art-fit-*`), the flow's shape (`--flow-amount`, `-detail`,
  `-zoom`), backing vocals and the count-in, or frosted glass around the panel.

## The model

- A **style** is a named piece of a look, of one kind. It sets properties of its kind only.
- A **preset** is a name, a description, one style of each kind it cares about, and any properties of its own on top.
- A look is put together in this order: the stylesheet's defaults, the preset's styles, the preset's own properties. Choosing
  another style of a kind takes the place of everything the preset has of that kind.

```json
{
  "description": "Sharp copies of the cover turning, the song on the left and the lyrics on the right, in blue",
  "styles": { "layout": "panel-left", "background": "turning-blue", "colors": "blue", "words": "pop" },
  "display": { "style": { "--lyrics-scale": "1.2" } }
}
```

`display` is the protocol's own `display` message, so a look is applied as any display change is and needs nothing new on
the page.

Every property belongs to exactly one kind (`src/presets/kinds.ts`; a test fails when the stylesheet has a variable without
one). The web page's controls will need each property's type, range and a line of help too: that table comes with step 5.

## D1. The kinds of style

| Option | For | Against |
|---|---|---|
| **A. Five kinds: layout, background, colors, lettering, words** (recommended) | Fits how the presets repeat. Each can be changed while the others stay. "Backing" joins background. | Five things to step through instead of one. |
| B. One list, as GLava has | One key steps through it. | A style would set colors, font and background at once, so the near-copies stay. |
| C. Two: layout, and everything else | Simple. | The blue and tinted, sharp and blurred families multiply as they do now. |

## D2. Where the web page lives

| Option | For | Against |
|---|---|---|
| **A. The server `sleeve demo` starts, which the gallery then shares** (recommended) | It already has a song with word times, can switch to what really plays, and uses the token. It may write preset files without giving that power to sleeved, which always runs. The gallery, its window and the web page show the same thing. | Runs only while in use; its address changes unless a port is given. |
| B. sleeved | Always there, at a fixed address. | The always-on daemon gains a way to write files; the demo song needs a second session in it. |
| C. backdrop's Visualizer page | One page for wallpapers, GLava and lyrics. | Of no use without backdrop, and sleeve's options would be kept in two projects. |

The page shows the real renderer in a frame, so what is adjusted is what will show.

## D3. What happens to the old presets

| Option | For | Against |
|---|---|---|
| **A. Fold near-copies, and keep every old name working** (recommended) | About 40 presets and 50 styles in place of 67. `sleeve demo --start sharp-tinted` still shows the same look. | The old names to keep, as variants: a preset and its styles. |
| B. Fold them and drop the old names | Nothing to keep. | Breaks what anyone has typed or saved. |
| C. Keep all 67 and add styles beside them | No look moves. | A longer list, with the repeats still in it. |

## The rest, as it follows

**Files.** The shipped presets and styles are in the repo. The user's own are `~/.config/sleeve/presets/NAME.json` and
`~/.config/sleeve/styles/KIND/NAME.json`. A preset of the user's wins by name; a style never takes one of sleeve's names, which keep their look (backdrop picks them by name). JSON, because it is the protocol's form and needs no new dependency.
Ratings go in `sleeve.db`.

**Commands.** `sleeve presets` opens the gallery; `list`, `show`, `apply`, `save`, `delete` and `web` work without it.
`apply` sends the look to the running overlay or window through sleeved. `sleeve demo` tours the presets and the variants.

**The gallery.** An fzf list whose preview has the description, the styles, the options that make the look, and its measured cost.
One window, which takes each look in place, so switching is immediate.

| Key | Does |
|---|---|
| Enter | shows the preset in the window, or closes the window if it is showing |
| shift-left, shift-right | the previous or next style of the chosen kind |
| tab | the next kind |
| alt-1 to alt-3, alt-0 | rate it, or hide it (a rating is for the preset with its styles) |
| alt-s, alt-u | save the look under a name, or drop its changes |
| ctrl-o | apply it to the real overlay or window |
| alt-e | open it on the web page |
| ctrl-d | tour from here |

**The web page.** Presets as cards with pictures, filtered by word, kind and rating; the chosen one large; a style picker for each kind;
every property as a control (color, slider, choice, text) grouped by kind, with a mark on what differs and a
way back; save, save as, delete, and copy as `sleeve shell` options. Pictures are made by the test script below (`just preset-pictures`) and kept in
`~/.cache/sleeve`, not in the repo, named for the look they show. Colors hard to read on a background are marked, from a table
measured with `just test-presets --pairs` (`src/presets/readable.ts`).

**New presets and styles**, from the gaps above and the user's own: an artist wall and an artist card, a blue karaoke
(their `lyrics-custom`), a colored glowing panel, a framed whole cover, slow and busy flow, a duet for backing vocals,
and layouts for a side monitor and a bottom band. Colors: blue, gold, neon, mint, ember, paper, cover. Lettering: plain,
serif, mono, heavy, outlined, spaced, capitals.

**Tests.** In the normal suite: every preset with every style, one kind at a time, as data (names exist, each value is
accepted, each style stays in its kind), and every preset and every style once in headless Chrome. On demand
(`just test-presets`): every preset with every style in Chrome, checking that there are no page errors, the line sung is inside its area and
readable against what is behind it, and the panel does not cover the lyrics. It takes the pictures too.

**Benchmarks.** `just bench-presets` measures each preset and each style in the real shell, in one window switched in place,
into `benchmarks/presets.jsonl`: GPU, CPU and memory. The gallery and the page show the result for this machine as light,
medium or heavy. Measured already on full monitors: a still cover about 15% of a core, CSS drift 34%, flow 38%,
CSS swirl 50%, flow at full size 99%.

**backdrop.** Agreed 2027-01-01: a style picked stays when the preset changes, until "preset's own" is picked. Counted 2027-01-01 on backdrop 3.134.1: 49 of its built-in presets have a sleeve page, and
26 of those are three layouts (the panel on the left, a strip along the bottom, the strip with a wave under it) drawn
with other backgrounds, and in two cases other colors or words. Nearly all those backgrounds are styles here already.
So a preset there would say the layout and what else is on the screen (GLava, the wallpaper), with a style of each other
kind to start from, and the styles would be picked apart from it, as GLava's are. That leaves about 26 built-in presets.

Narrowed by the user the same day: only `colors`, `lettering` and `words` are picked apart. Nothing of position, placement or which shader runs
is a style there, so the background stays the preset's and few of the 26 fold. Random presets take random styles. Where this differs from
what follows, it goes first.

- The styles stay sleeve's: backdrop reads them from the installed sleeve, so a new one shows up there by itself.
- backdrop keeps the backgrounds only it can draw, which follow the wallpaper (`auto`, `auto@0.5`, `muted`), as styles of its own.
- Its lyrics gallery (20 looks for the text) already lies over any preset, but as one choice of colors, lettering, words and
  backing together; a picker for each kind would take its place.
- The folded names go on working, since the user's config, the rules and the random pick can name them.
- New there as presets are only the layouts it lacks: lines low on the screen as subtitles, a strip along the top, a
  card over the lyrics for a monitor on its side.

It is a change to its contract (`docs/specs/sleeve.md` there), so it goes there first and comes last.

## Order of work

Each step is a release of its own.

1. Done (0.113.0): the kinds, the shipped styles, and the presets folded onto them; `sleeve presets list`, `show` and `apply`.
2. Done (0.114.0): the tests over every preset and style, and the benchmark.
3. Done (0.114.0): new presets and styles, checked with step 2.
4. Done (0.115.0): saving, ratings and the fzf gallery. `alt-d` deletes a preset of the user's own, and `alt-h` lists the hidden.
5. The web page and `alt-e` in the gallery: done (0.117.0). The pictures on its list and the user's own
   styles (`styles/KIND/NAME.json`), which the page is the way to make: done (0.118.0).
6. backdrop's contract: written (Styles in `docs/specs/sleeve.md` there), with what it needs of sleeve in 0.118.0. backdrop's side: done (its 3.139.0 and 3.140.0).
