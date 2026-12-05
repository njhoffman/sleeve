import { DaemonClient } from '../daemon/client.ts';
import { defaultSocketPath } from '../daemon/paths.ts';
import { lineAt, wordAt } from '../now/lines.ts';
import { positionAt } from '../players/clock.ts';
import type { Io } from './lyrics.ts';

// `sleeve line`: the line playing, printed each time it changes, for status bars. An empty line stands for no line
// (between tracks, an instrumental break, no lyrics); --between gives other text for the track having synced lyrics
// with no line playing yet or right now, so a bar can tell that from having no lyrics at all. A bar starts before sleeved as easily as after it, and sleeved
// restarts, so it waits for sleeved and comes back to it rather than exiting; only a signal ends it. With --word, the
// word being sung instead, for lines with word times of their own (the whole line for the rest), worked out here from
// the playback every WORD_TICK_MS, the line too (so the two never disagree): sleeved sends lines, not words.

export const RECONNECT_MS = 2000;
export const WORD_TICK_MS = 50;

export interface LineOptions {
  socket?: string;
  between?: string;
  word?: boolean;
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

export async function lineCommand(options: LineOptions, io: Io, { signal = signals(), reconnectMs = RECONNECT_MS, seen }: LineDeps = {}): Promise<number> {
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
    const client = await DaemonClient.connect(socketPath);
    if (client) {
      told = false;
      let line = '';
      // The word being sung, when the line has word times; else the line
      const show = () => {
        const state = client.mirror.current();
        let text = line;
        if (options.word) {
          const position = state.playback ? positionAt(state.playback) : 0;
          const own = state.playback ? lineAt(state.result, position).line?.text ?? '' : '';
          text = (state.playback ? wordAt(state.result, position) : null) || (own.trim() ? own : '');
        }
        print(text || (state.result?.best?.lyrics.synced ? between : ''));
      };
      const ticks = options.word ? setInterval(show, WORD_TICK_MS) : null;
      await new Promise<void>(resolve => {
        client.onMessage(message => {
          if (message.type === 'line') line = message.line.text?.trim() ? message.line.text : '';
          // Lyrics arriving change nothing about the line before the first one, but do what is shown for it
          if (message.type === 'line' || message.type === 'lyrics') show();
          seen?.(message.type);
        });
        client.onClose(resolve);
        signal.addEventListener('abort', () => resolve(), { once: true });
        void client.send({ type: 'subscribe', lines: true });
      });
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
