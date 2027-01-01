import { BLANK, CLASSES, FRAME_MS, type Heard, numberOf, wordsOf } from '../../src/listen/letters.ts';

// A song as the model would hear it, sung clearly: each line's letters 40 ms apart from its time, silence between
export function sing(lines: Array<{ time: number | null; text: string }>, durationMs: number): Heard {
  const frames = Math.ceil(durationMs / FRAME_MS), scores = new Float32Array(frames * CLASSES).fill(-8);
  const said = new Uint8Array(frames).fill(BLANK);
  for (const { time, text } of lines) {
    wordsOf(text).join('').split('').forEach((letter, index) => {
      const frame = Math.round(time! / FRAME_MS) + 2 * index;
      if (frame < frames) said[frame] = numberOf(letter);
    });
  }
  said.forEach((label, frame) => { scores[frame * CLASSES + label] = -0.01; });
  return { frames, scores };
}

// Lines of made-up words, different for each seed, every 4 s
export function madeUp(seed: number, count: number, from = 4000): Array<{ time: number; text: string }> {
  let state = seed * 7919 + 13;
  const next = (below: number) => (state = (state * 48271) % 2147483647) % below;
  const word = () => Array.from({ length: 2 + next(4) }, () => 'abcdefghijklmnopqrstuvwxyz'[next(26)]).join('');
  return Array.from({ length: count }, (_, index) => ({ time: from + index * 4000, text: Array.from({ length: 5 }, word).join(' ') }));
}
