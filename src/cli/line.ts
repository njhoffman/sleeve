import { DaemonClient } from '../daemon/client.ts';
import { defaultSocketPath } from '../daemon/paths.ts';
import { lineAt, lyricsTiming, splitAt, wordAt } from '../now/lines.ts';
import type { LyricsResult } from '../core/types.ts';
import { positionAt } from '../players/clock.ts';
import type { Io } from './lyrics.ts';
import { UsageError } from './usage.ts';

// `sleeve line`: the line playing, printed each time it changes, for status bars. An empty line stands for no line
// (between tracks, an instrumental break, no lyrics); --between gives other text for the track having synced lyrics
// with no line playing yet or right now, so a bar can tell that from having no lyrics at all. A bar starts before sleeved as easily as after it, and sleeved
// restarts, so it waits for sleeved and comes back to it rather than exiting; only a signal ends it. With --word, the
// word being sung instead, for lines with word times of their own (the whole line for the rest), worked out here from
// the playback every WORD_TICK_MS, the line too (so the two never disagree): sleeved sends lines, not words.
//
// --split is for a bar that draws the line itself (polybar's sleeve-line.sh): KIND<TAB>SUNG<TAB>REST on every change,
// KIND how the lyrics are timed (words or lines; unsynced lyrics have no line playing, so an empty line as ever), SUNG the words already started and
// REST the rest, by the line's own word times only (all of it in REST without them), worked out every WORD_TICK_MS.
// Tabs in lyrics become spaces. With no line: --between's text as REST while the lyrics are synced, else an empty line.

export const RECONNECT_MS = 2000;
export const WORD_TICK_MS = 50;

export interface LineOptions {
  socket?: string;
  between?: string;
  word?: boolean;
  split?: boolean;
}

export interface LineDeps {
  // Ends the command; the default is SIGINT or SIGTERM
  signal?: AbortSignal;
  reconnectMs?: number;
  // Hears each message from sleeved (its type) and each wait to connect again ('retry'), for tests to wait on
  seen?: (event: string) => void;
}

function signals(): AbortSignal {
  const controller = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => controller.abort());
  return controller.signal;
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const done = () => {
    clearTimeout(timer);
    signal.removeEventListener('abort', done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal.addEventListener('abort', done, { once: true });
});

const untabbed = (text: string) => text.replace(/\t/g, ' ');

// The --split line for the state now: KIND, SUNG and REST; '' for nothing to show
function splitLine(result: LyricsResult | null, positionMs: number | null, between: string): string {
  const timing = lyricsTiming(result?.best);
  if (!timing) return '';
  const split = positionMs === null ? null : splitAt(result, positionMs);
  if (split) return [timing, untabbed(split.sung), untabbed(split.rest)].join('\t');
  return result?.best?.lyrics.synced && between ? [timing, '', untabbed(between)].join('\t') : '';
}

export async function lineCommand(options: LineOptions, io: Io, { signal: given, reconnectMs = RECONNECT_MS, seen }: LineDeps = {}): Promise<number> {
  if (options.split && options.word) throw new UsageError('--split and --word do not go together');
  // Only once the command runs: a handler left behind by a usage error would swallow the first signal
  const signal = given ?? signals();
  const socketPath = options.socket ?? defaultSocketPath();
  let last: string | null = null;
  let told = false;
  const between = options.between ?? '';
  const print = (text: string) => {
    if (text === last) return;
    last = text;
    io.out(text);
  };
  while (!signal.aborted) {
    // Late or gone alike: wait and try again
    const client = await DaemonClient.connect(socketPath).catch(() => null);
    if (client) {
      told = false;
      let line = '';
      // The word being sung, when the line has word times; else the line
      const show = () => {
        const state = client.mirror.current();
        let text = line;
        if (options.split) return print(splitLine(state.result, state.playback ? positionAt(state.playback) : null, between));
        if (options.word) {
          const position = state.playback ? positionAt(state.playback) : 0;
          const own = state.playback ? lineAt(state.result, position).line?.text ?? '' : '';
          text = (state.playback ? wordAt(state.result, position) : null) || (own.trim() ? own : '');
        }
        print(text || (state.result?.best?.lyrics.synced ? between : ''));
      };
      const ticks = options.word || options.split ? setInterval(show, WORD_TICK_MS) : null;
      // Removed once the connection ends, so a long run through many sleeved restarts keeps none behind
      let stopped = () => {};
      await new Promise<void>(resolve => {
        stopped = () => resolve();
        client.onMessage(message => {
          if (message.type === 'line') line = message.line.text?.trim() ? message.line.text : '';
          // Lyrics arriving change nothing about the line before the first one, but do what is shown for it
          if (message.type === 'line' || message.type === 'lyrics') show();
          seen?.(message.type);
        });
        client.onClose(resolve);
        signal.addEventListener('abort', stopped, { once: true });
        // Only the lyrics shown are read here: the others' candidates are left out (an older sleeved ignores lyrics)
        void client.send({ type: 'subscribe', lines: true, lyrics: 'best' });
      });
      signal.removeEventListener('abort', stopped);
      if (ticks) clearInterval(ticks);
      client.close();
      // The line on the bar is no longer known to be playing
      if (last) print('');
    } else if (!told) {
      told = true;
      io.err(`Waiting for sleeved at ${socketPath}`);
    }
    if (!signal.aborted) {
      seen?.('retry');
      await pause(reconnectMs, signal);
    }
  }
  return 0;
}
