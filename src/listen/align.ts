import { BLANK, CLASSES, type Heard, lettersIn, numberOf, STAR } from './letters.ts';

// Where each word of a text is sung, if it is: the likeliest way through the frames that says every letter in order
// (CTC forced alignment, Viterbi), with anything before and after it.

export interface PlacedWord {
  // Frames from the start of what was heard
  start: number;
  // The mean log probability of its letters over its frames: nearer 0, the better it was heard
  score: number;
}

// The words in the frames from `from` up to `to`; null when they cannot fit in so few
export function alignWords(heard: Heard, from: number, to: number, words: string[]): PlacedWord[] | null {
  const frames = Math.min(to, heard.frames) - from;
  if (!words.length || frames < lettersIn(words) * 1.1 + 4) return null;
  const targets = [STAR, ...words.flatMap(word => Array.from(word, numberOf)), STAR];
  // States: a blank before, between and after the letters, which may be skipped except between two of the same
  const states = 2 * targets.length + 1;
  const back = new Uint8Array(frames * states);
  let previous = new Float64Array(states).fill(-Infinity), current = new Float64Array(states).fill(-Infinity);
  const labels = new Uint8Array(states);
  // Where the blank before a letter may be skipped
  const skips = new Uint8Array(states);
  targets.forEach((target, index) => {
    labels[2 * index + 1] = target;
    skips[2 * index + 1] = index > 0 && target !== targets[index - 1] ? 1 : 0;
  });
  // This frame's score of each class, and of the star, which costs nothing
  const now = new Float64Array(CLASSES + 1);
  const load = (frame: number) => {
    const at = (from + frame) * CLASSES;
    for (let each = 0; each < CLASSES; each++) now[each] = heard.scores[at + each];
  };
  load(0);
  previous[0] = now[BLANK];
  previous[1] = now[targets[0]];
  for (let frame = 1; frame < frames; frame++) {
    load(frame);
    // Only the states that can be reached by now, and from which the end still can be; one more either side is cleared, as
    // the next frame looks there
    const first = Math.max(0, states - 2 - 2 * (frames - 1 - frame)), last = Math.min(states - 1, 2 * frame + 1);
    const row = frame * states;
    for (let state = Math.max(0, first - 2); state < first; state++) current[state] = -Infinity;
    for (let state = first; state <= last; state++) {
      let best = previous[state], step = 0;
      const one = state > 0 ? previous[state - 1] : -Infinity;
      const two = skips[state] ? previous[state - 2] : -Infinity;
      if (two > one && two > best) {
        best = two;
        step = 2;
      } else if (one > best) {
        best = one;
        step = 1;
      }
      current[state] = best + now[labels[state]];
      back[row + state] = step;
    }
    for (let state = last + 1; state <= Math.min(states - 1, last + 2); state++) current[state] = -Infinity;
    const before = previous;
    previous = current;
    current = before;
  }
  let state = previous[states - 1] > previous[states - 2] ? states - 1 : states - 2;
  if (previous[state] === -Infinity) return null;
  const path = new Int32Array(frames);
  for (let frame = frames - 1; frame >= 0; frame--) {
    path[frame] = state;
    state -= back[frame * states + state];
  }
  return placed(path, words, frame => labels[path[frame]] === STAR ? 0 : heard.scores[(from + frame) * CLASSES + labels[path[frame]]]);
}

// Each word from halfway through the silence before it to halfway through the one after
function placed(path: Int32Array, words: string[], scoreAt: (frame: number) => number): PlacedWord[] {
  // The first and last frame of each state the path goes through
  const spans = new Map<number, [number, number]>();
  path.forEach((state, frame) => {
    const span = spans.get(state);
    if (span) span[1] = frame;
    else spans.set(state, [frame, frame]);
  });
  const middle = (state: number) => {
    const span = spans.get(state);
    return span ? Math.floor((span[0] + span[1]) / 2) : undefined;
  };
  // The first letter's state: after the star's
  let letter = 3;
  return words.map(word => {
    const first = letter, last = letter + 2 * (word.length - 1);
    letter = last + 2;
    const start = middle(first - 1) ?? spans.get(first)![0], end = middle(last + 1) ?? spans.get(last)![1];
    let sum = 0;
    for (let frame = start; frame < end; frame++) sum += scoreAt(frame);
    return { start, score: sum / Math.max(1, end - start) };
  });
}
