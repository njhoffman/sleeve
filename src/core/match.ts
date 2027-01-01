import type { Candidate, Lyrics, MatchedTrack, ScoreDetail, ScoredCandidate, TrackQuery } from './types.ts';
import { wordTimed } from './words.ts';

// Scoring a provider's candidate against the track asked for. Titles and artists are compared after
// normalizing away what differs between catalogs for the same recording ("Remastered 2011", "feat. X",
// punctuation, accents); durations are compared because a wrong version (live, radio edit) has the same name
// but different timing, which makes synced lyrics useless.

// Version markers that name the same recording, dropped from titles before comparing
const SAME_RECORDING = /\b(remaster(ed)?|\d{4} remaster(ed)?|remaster(ed)? \d{4}|mono|stereo|single version|album version|explicit|clean|bonus track|deluxe( edition)?)\b/;

// Removes accents, case, punctuation and bracketed or dashed suffixes that do not change the recording
export function normalizeTitle(title: string): string {
  // U+02BB and U+02BC are letters to Unicode, but apostrophes here ("Donʼt")
  let text = title.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[\u02bb\u02bc]/g, '\'').toLowerCase();
  // "(feat. X)", "[feat. X]", "feat. X" at the end
  text = text.replace(/[([]\s*(feat|ft|featuring|with)\.?\s[^)\]]*[)\]]/g, ' ').replace(/\s(feat|ft|featuring)\.?\s.*$/, ' ');
  // "(Remastered 2011)" and "- 2011 Remaster" style suffixes
  text = text.replace(/[([]([^)\]]*)[)\]]/g, (whole, inner: string) => (SAME_RECORDING.test(inner) ? ' ' : ` ${inner} `));
  text = text.replace(/\s[-–—]\s(.*)$/, (whole, tail: string) => (SAME_RECORDING.test(tail) ? ' ' : ` ${tail} `));
  return text.replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

// The title as written, less the suffixes normalizeTitle drops, for asking a service that matches names literally:
// "Dirty Laundry - 2024 Remaster" to "Dirty Laundry"
export function plainTitle(title: string): string {
  const sameRecording = (suffix: string) => SAME_RECORDING.test(suffix.toLowerCase());
  return title
    .replace(/[([]\s*(feat|ft|featuring|with)\.?\s[^)\]]*[)\]]/gi, ' ').replace(/\s(feat|ft|featuring)\.?\s.*$/i, ' ')
    .replace(/[([]([^)\]]*)[)\]]/g, (whole, inner: string) => (sameRecording(inner) ? ' ' : whole))
    .replace(/\s[-–—]\s(.*)$/, (whole, tail: string) => (sameRecording(tail) ? ' ' : whole))
    .replace(/\s+/g, ' ').trim();
}

// Artists: the same, and also only the first credited artist ("A & B", "A, B", "A feat. B" count as A)
export function normalizeArtist(artist: string): string {
  const first = artist.split(/\s*(?:,|;|\/|\s&\s|\sx\s|\sfeat\.?\s|\sft\.?\s|\sfeaturing\s|\swith\s)\s*/i)[0];
  return normalizeTitle(first).replace(/^the /, '');
}

// The whole credit, "&" and "+" read as "and": "Simon & Garfunkel" and "Simon and Garfunkel" alike
const wholeCredit = (artist: string): string => normalizeTitle(artist.replace(/\s\+\s/g, ' & ')).replace(/^the /, '');
const JOINED = /\s[&+]\s/;
const AND = /\sand\s/i;

// How alike two artists are: by the first one credited, and, when one is joined by "&" and the other by "and" (a band's
// name, which normalizeArtist cuts at "&" only), by the whole credit too. normalizeArtist itself stays as it is: it makes
// the artist_key of every stored answer, pick and offset.
export function artistSimilarity(a: string, b: string): number {
  const first = similarity(normalizeArtist(a), normalizeArtist(b));
  const mixed = (JOINED.test(a) && AND.test(b)) || (AND.test(a) && JOINED.test(b));
  return mixed ? Math.max(first, similarity(wholeCredit(a), wholeCredit(b))) : first;
}

// A candidate's artist normalized to compare with a stored artist_key, which keeps no "&" to tell a band by: the form of
// it that is the key ("Echo and the Bunnymen" for the key "echo", "Echo & the Bunnymen" for "echo and the bunnymen"),
// else the usual one
export function artistAsKeyed(artist: string, key: string): string {
  const forms = [normalizeArtist(artist), wholeCredit(artist), normalizeArtist(artist.replace(AND, ' & '))];
  return forms.includes(key) ? key : forms[0];
}

// Words in a title's bracketed or dashed suffix that mark another version of the song: a remix, a live take, an
// acoustic or stripped one, an edit. Synced lyrics from one do not fit the other, so titles must agree on them.
// Only suffixes count, so a song named "Live Forever" is not taken for a live version; "original mix" is the original.
const VERSION_MARKERS = ['remix', 'mix', 'rework', 'bootleg', 'vip', 'dub', 'live', 'acoustic', 'unplugged', 'stripped', 'edit', 'demo', 'instrumental', 'karaoke', 'cover'];

export function versionMarkers(title: string): Set<string> {
  const text = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Bracketed credits ("(feat. Mix Master Mike)") are not versions
  const suffixes = [...text.matchAll(/[([]([^)\]]*)[)\]]/g)].map(match => match[1]).filter(inner => !/^\s*(feat|ft|featuring|with)\b/.test(inner));
  const dashed = /\s[-–—]\s(.*)$/.exec(text.replace(/[([][^)\]]*[)\]]/g, ' '));
  if (dashed) suffixes.push(dashed[1]);
  const found = new Set<string>();
  for (const suffix of suffixes) {
    const words = suffix.replace(/\boriginal mix\b/g, ' ').split(/[^\p{L}\p{N}]+/u);
    for (const marker of VERSION_MARKERS) if (words.includes(marker)) found.add(marker === 'mix' ? 'remix' : marker);
  }
  return found;
}

function sameVersion(a: string, b: string): boolean {
  const left = versionMarkers(a);
  const right = versionMarkers(b);
  return left.size === right.size && [...left].every(marker => right.has(marker));
}

function bigrams(text: string): Map<string, number> {
  const grams = new Map<string, number>();
  const padded = ` ${text} `;
  for (let index = 0; index < padded.length - 1; index++) {
    const gram = padded.slice(index, index + 2);
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

// Dice coefficient over character bigrams of the normalized strings: 1 for equal, 0 for nothing shared
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const left = bigrams(a);
  const right = bigrams(b);
  let shared = 0;
  let total = 0;
  for (const count of left.values()) total += count;
  for (const [gram, count] of right) {
    total += count;
    shared += Math.min(count, left.get(gram) ?? 0);
  }
  return (2 * shared) / total;
}

// Full marks within 2 seconds, falling to 0 at 10 seconds apart; null when either duration is unknown
export function durationScore(wanted: number | undefined, found: number | undefined): number | null {
  if (!wanted || !found) return null;
  const apart = Math.abs(wanted - found) / 1000;
  if (apart <= 2) return 1;
  if (apart >= 10) return 0;
  return 1 - (apart - 2) / 8;
}

// The providers whose lyrics are the file's own (exact: they need no matching)
export const FILE_PROVIDERS = ['sidecar', 'embedded'];

// Candidates scoring under this are not offered as a match
export const THRESHOLD = 0.6;

const WEIGHTS = { title: 0.4, artist: 0.3, album: 0.05, duration: 0.25 };

// 0 to 1. Missing album or duration leave their weight out rather than counting as a mismatch. A duration
// 10 or more seconds off, a title or artist that barely matches, or titles that disagree on the version (one a
// remix or live, the other not) cap the score under the threshold whatever the rest says. The file's own lyrics
// (FILE_PROVIDERS) score 1. An online match found by an identifier (Musixmatch by ISRC) needs no names to agree, but
// its length still counts: an ISRC can name another edition (a tag holding a remaster's and the original's), so it
// scores 1 less the duration's share of what it misses, and a length 10 or more seconds off vetoes it as any other.
//
// A query without a duration may be scored against typical, the duration most candidates share
// (typicalDuration): it ranks other lengths lower, but never vetoes them, since the user asked for no length.
export function scoreCandidate(query: TrackQuery, candidate: Candidate, typical?: number): ScoredCandidate {
  const detail: ScoreDetail = {
    title: similarity(normalizeTitle(query.title), normalizeTitle(candidate.track.title)),
    artist: artistSimilarity(query.artist, candidate.track.artist),
    album: query.album && candidate.track.album ? similarity(normalizeTitle(query.album), normalizeTitle(candidate.track.album)) : null,
    duration: durationScore(query.durationMs ?? typical, candidate.track.durationMs)
  };
  if (candidate.exact && FILE_PROVIDERS.includes(candidate.provider)) return { ...candidate, score: 1, detail };
  if (candidate.exact) {
    const fit = query.durationMs ? detail.duration : null;
    return { ...candidate, score: fit === null ? 1 : fit === 0 ? THRESHOLD - 0.01 : 1 - WEIGHTS.duration * (1 - fit), detail };
  }
  let weighted = WEIGHTS.title * detail.title + WEIGHTS.artist * detail.artist;
  let weights = WEIGHTS.title + WEIGHTS.artist;
  if (detail.album !== null) {
    weighted += WEIGHTS.album * detail.album;
    weights += WEIGHTS.album;
  }
  if (detail.duration !== null) {
    weighted += WEIGHTS.duration * detail.duration;
    weights += WEIGHTS.duration;
  }
  let score = weighted / weights;
  const vetoed = (detail.duration === 0 && Boolean(query.durationMs)) || detail.title < 0.5 || detail.artist < 0.5 || !sameVersion(query.title, candidate.track.title);
  if (vetoed) score = Math.min(score, THRESHOLD - 0.01);
  return { ...candidate, score: Math.round(score * 1000) / 1000, detail };
}

// The duration most of the passing candidates share (within 2 seconds of each other), for a query without one:
// live and other versions under the same name are usually the few. Undefined unless at least two agree and no
// other length has as many.
export function typicalDuration(candidates: ScoredCandidate[]): number | undefined {
  const durations = candidates.filter(candidate => candidate.score >= THRESHOLD && candidate.track.durationMs)
    .map(candidate => candidate.track.durationMs!).sort((a, b) => a - b);
  let best: number[] = [];
  let tied = false;
  for (const duration of durations) {
    const near = durations.filter(other => Math.abs(other - duration) <= 2000);
    if (near.length > best.length) {
      // A group overlapping the best one so far is the same length, not a rival
      tied = false;
      best = near;
    } else if (near.length === best.length && !near.some(other => best.includes(other))) {
      tied = true;
    }
  }
  return best.length >= 2 && !tied ? best[Math.floor(best.length / 2)] : undefined;
}

// A word with letters masked by asterisks, as some sources censor ("f**k", "b***h", "s*it", "mother****er"): asterisks
// between letters, or two or more after a stem of one or two letters ("f***", "sh**"). A word with an asterisk only at
// its end or around it ("laughs*", "*sigh*") is not masked.
const MASKED_WORD = /\p{L}\*+\p{L}|(?<!\p{L})\p{L}{1,2}\*{2,}(?!\p{L})/u;

export function maskedLyrics(lyrics: Lyrics): boolean {
  return lyrics.lines.some(line => MASKED_WORD.test(line.text));
}

// Lyrics whose words were run together ("Sailingonmyeverystep"), as some files hold them: NetEase joins words with
// no-break spaces, and whatever saved them left those out. Told by half the longer lines having no space in them, at least
// GLUED_LINES: a single long word ("Supersymmetry") or a held note is a line of its own in plenty of songs.
const GLUED_LETTERS = 16;
const GLUED_LINES = 4;

export function gluedLyrics(lyrics: Lyrics): boolean {
  const long = lyrics.lines.map(line => line.text.trim()).filter(text => text.replace(/[^\p{L}\p{N}]/gu, '').length >= GLUED_LETTERS);
  const glued = long.filter(text => !/[\s-]/.test(text) && !/(.)\1{4}/u.test(text));
  return glued.length >= GLUED_LINES && glued.length * 2 >= long.length;
}

// Best first among accepted candidates: another song's words by the look of it (contradicted) last of all, then synced over unsynced (the threshold already keeps out wrong songs, and
// unsynced lyrics are no use to the display), then lyrics with spaces over ones without (gluedLyrics), then unmasked over masked (since 0.95.0: a source that censors words
// with asterisks loses to one that has them whole; its word times can still be laid over the winner's lines), then
// word timing over a higher score (since 0.89.0: every candidate
// here passed the threshold, and word times are rare and closer to the singing; their sources' lines are timed better
// too), then higher score, then more lines. Candidates asked only for their words (fetchLyrics' lenders) are not ranked
// against a file's own lyrics, so those still win and borrow the words.
export function rankCandidates(candidates: ScoredCandidate[]): ScoredCandidate[] {
  const words = (candidate: ScoredCandidate) => wordTimed(candidate.lyrics);
  const against = new Set(candidates.filter(candidate => contradicted(candidate, candidates)));
  return [...candidates].sort((a, b) =>
    Number(against.has(a)) - Number(against.has(b))
    || Number(b.lyrics.synced) - Number(a.lyrics.synced)
    || Number(gluedLyrics(a.lyrics)) - Number(gluedLyrics(b.lyrics))
    || Number(maskedLyrics(a.lyrics)) - Number(maskedLyrics(b.lyrics))
    || Number(words(b)) - Number(words(a))
    || b.score - a.score
    || b.lyrics.lines.length - a.lyrics.lines.length);
}

// The runs of this many letters two texts are compared by, whatever their spaces, lines and marks; the share of the shorter
// text's that other words stay under (measured on 2027-01-01 over the stored answers: different songs share 6% at most in 20,000
// pairs, one song from two sources 29% at least, or next to nothing when one has the wrong song); and the fewest to go by
const RUN = 8;
const OTHER_WORDS = 0.15;
const FEWEST_RUNS = 50;

// Kept as long as the lyrics are: each ranking compares the same ones many times over
const runsOf = new WeakMap<Lyrics, Set<string>>();

function letterRuns(lyrics: Lyrics): Set<string> {
  const known = runsOf.get(lyrics);
  if (known) return known;
  // Credits ("Lyrics by: ...") are no words of the song
  const letters = lyrics.lines.filter(line => !/[:：]/.test(line.text)).map(line => line.text).join('').normalize('NFKD').toLowerCase().replace(/[^\p{L}]/gu, '');
  const runs = new Set(Array.from({ length: Math.max(0, letters.length - RUN + 1) }, (_, at) => letters.slice(at, at + RUN)));
  runsOf.set(lyrics, runs);
  return runs;
}

// Whether two lyrics are clearly different songs' words; false too when one has too few to say
export function otherWords(a: Lyrics, b: Lyrics): boolean {
  const [fewer, more] = [letterRuns(a), letterRuns(b)].sort((one, two) => one.size - two.size);
  if (fewer.size < FEWEST_RUNS) return false;
  let shared = 0;
  for (const run of fewer) if (more.has(run)) shared++;
  return shared / fewer.size < OTHER_WORDS;
}

// The providers that file other songs' lyrics under a track now and then, its name and length matching all the same: about
// 2% of NetEase's
const UNSURE_PROVIDERS = ['netease'];

// The lyrics of another provider that speak against these, from one of UNSURE_PROVIDERS: the first with clearly other words, when
// no other provider has the same. null when none does, or there is none to compare with. The file's own lyrics have no say:
// they may have come from the provider in question.
export function contradicted(candidate: ScoredCandidate, candidates: ScoredCandidate[]): ScoredCandidate | null {
  if (!UNSURE_PROVIDERS.includes(candidate.provider)) return null;
  const others = candidates.filter(other => ![...UNSURE_PROVIDERS, ...FILE_PROVIDERS].includes(other.provider) && letterRuns(other.lyrics).size >= FEWEST_RUNS);
  return others.length && others.every(other => otherWords(candidate.lyrics, other.lyrics)) ? others[0] : null;
}

// For a provider that fetches lyrics song by song (NetEase): of the tracks its search found, the count most likely to
// be the query's, best first, without those that could not pass whatever their lyrics. Scoring stays here; the
// provider still returns its candidates unscored.
export function likeliestTracks<T>(query: TrackQuery, items: T[], trackOf: (item: T) => MatchedTrack, count: number): T[] {
  const placeholder: Lyrics = { synced: true, instrumental: false, lines: [] };
  return items
    .map(item => ({ item, score: scoreCandidate(query, { provider: 'search', track: trackOf(item), lyrics: placeholder }).score }))
    .filter(entry => entry.score >= THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map(entry => entry.item);
}
