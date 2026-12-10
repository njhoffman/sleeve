import type { LyricLine, LyricsResult, ScoredCandidate } from '../core/types.ts';
import type { PlayingTrack } from '../players/types.ts';

// sleeve demo's song: words written for it, with a time for every word, so the demo shows every word style and effect
// without a player, a lookup or a network. Its rhythm is uneven on purpose: lines sung fast and slow, words held, gaps
// long enough for the count-in, and backing vocals in parentheses.

export const DEMO_PROVIDER = 'demo';
export const DEMO_DURATION_MS = 78_000;

export const DEMO_TRACK: PlayingTrack = {
  key: 'sleeve-demo',
  artist: 'The Sleeve Demo Band',
  title: 'Needle and Groove',
  album: 'Every Look There Is',
  durationMs: DEMO_DURATION_MS
};

// A word is its text, or text~weight: the share of the line's time it takes is its letters times the weight
const SPEC = /^(.*?)(?:~(\d+(?:\.\d+)?))?$/;

// A line sung from startS to endS (seconds), its time shared among its words by their letters and weights. Each word's
// text keeps the space after it, so the words joined are the line's text, as providers give them.
export function timedLine(startS: number, endS: number, spec: string): LyricLine {
  const parts = spec.split(' ').map(part => {
    const [, text, weight] = SPEC.exec(part)!;
    return { text, weight: Math.max(2, text.replace(/[^\p{L}]/gu, '').length) * Number(weight ?? 1) };
  });
  const total = parts.reduce((sum, part) => sum + part.weight, 0);
  const start = Math.round(startS * 1000), span = Math.round((endS - startS) * 1000);
  let used = 0;
  const words = parts.map((part, index) => {
    const time = start + Math.round(span * used / total);
    used += part.weight;
    return { time, text: index < parts.length - 1 ? `${part.text} ` : part.text };
  });
  return { time: start, text: words.map(word => word.text).join(''), words, end: start + span };
}

export const DEMO_LINES: LyricLine[] = [
  timedLine(6.0, 9.6, 'Turn the record over, let the needle find the groove'),
  timedLine(10.0, 13.4, 'Every word arrives the moment it is meant to move'),
  timedLine(14.0, 18.0, 'Colors from the cover spill across the evening wall (across the wall)'),
  timedLine(18.4, 21.8, 'I can hear the chorus coming, waiting for the call'),
  timedLine(29.0, 31.0, 'Sing~2 it~2 slow~4'),
  timedLine(31.3, 33.2, 'sing it fast and let the syllables collide'),
  timedLine(33.8, 39.6, 'Hold the note and hold it, hold it, let it ride~6'),
  timedLine(40.0, 43.6, 'Every line a little light that rises and then fades'),
  timedLine(44.0, 47.6, 'Every word a step along the way the music made'),
  timedLine(55.0, 58.6, 'Turn the record over (over and over)'),
  timedLine(59.0, 62.2, 'Let it play the way it played before'),
  timedLine(62.6, 66.2, 'Every cover tells a story, every sleeve a door'),
  timedLine(66.8, 72.0, 'And the last word lingers~8')
];

export const DEMO_CANDIDATE: ScoredCandidate = {
  provider: DEMO_PROVIDER,
  id: 'needle-and-groove',
  track: { artist: DEMO_TRACK.artist, title: DEMO_TRACK.title, album: DEMO_TRACK.album, durationMs: DEMO_DURATION_MS },
  lyrics: { synced: true, instrumental: false, lines: DEMO_LINES },
  exact: true,
  score: 1,
  detail: { title: 1, artist: 1, album: 1, duration: 1 }
};

export function demoResult(): LyricsResult {
  return { best: DEMO_CANDIDATE, candidates: [DEMO_CANDIDATE], rejected: [], errors: [], pinned: false, offsetMs: 0 };
}
