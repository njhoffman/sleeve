import type { RateLimit } from './providers/provider.ts';

// A fetch that spaces the requests to each service (a URL's host) at least gapMs apart by when they start. Every
// lookup that goes through the same one shares the spacing, so files looked up at once ask a service no faster
// than one lookup at a time would, and a lookup the cache answers waits for nothing. A service's own rate limit
// (a provider's rateLimit) raises the gap for its host, never lowers it, and a serial one also has its requests
// sent one at a time: each waits for the one before it to be answered. A request whose signal ends while it
// waits is not sent. The wait does not count against a timeout made by heldTimeout (the lookup's, per provider):
// files looked up at once queue behind each other's calls, and a lookup's time runs only while its own are out.

// A timeout that stands still while a request of its own waits its turn here: its signal ends ms after it was made,
// less the time spent waiting. The reason is a TimeoutError, as AbortSignal.timeout's.
const holds = new WeakMap<AbortSignal, () => () => void>();

export interface HeldTimeout {
  signal: AbortSignal;
  // Holds this timeout while a request sent with signal (one made from it) waits its turn
  hold: (signal: AbortSignal) => void;
  // Milliseconds left before it fires, the waits not counted
  left: () => number;
}

export function heldTimeout(ms: number, now: () => number = Date.now): HeldTimeout {
  const controller = new AbortController();
  let left = ms;
  let since = now();
  let waiting = 0;
  const fire = () => controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  // Unreferenced, as AbortSignal.timeout's: a lookup done long before it keeps no process waiting
  const start = (ms: number) => {
    const timer = setTimeout(fire, ms);
    timer.unref();
    return timer;
  };
  let timer: ReturnType<typeof setTimeout> | undefined = start(left);
  const pause = () => {
    if (waiting++ === 0 && timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      left -= now() - since;
    }
    let resumed = false;
    return () => {
      if (resumed) return;
      resumed = true;
      if (--waiting > 0 || controller.signal.aborted) return;
      since = now();
      timer = start(Math.max(0, left));
    };
  };
  controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  holds.set(controller.signal, pause);
  // The signal requests are sent with, when the timeout is combined with another (AbortSignal.any): its waits hold it too
  return {
    signal: controller.signal,
    hold: signal => holds.set(signal, pause),
    left: () => Math.max(0, timer === undefined ? left : left - (now() - since))
  };
}

// A signal made from some of heldTimeout's (AbortSignal.any of the lookup's and a shorter one, say) holds each of them
// while its request waits its turn
export function holdsLike(signal: AbortSignal, ...from: AbortSignal[]): void {
  const pauses = from.map(each => holds.get(each)).filter(pause => pause !== undefined);
  if (!pauses.length) return;
  holds.set(signal, () => {
    const resumes = pauses.map(pause => pause());
    return () => resumes.forEach(resume => resume());
  });
}

export interface ThrottleOptions {
  gapMs: number;
  limits?: RateLimit[];
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const timer = setTimeout(() => {
    signal?.removeEventListener('abort', abort);
    resolve();
  }, ms);
  const abort = () => {
    clearTimeout(timer);
    reject(signal!.reason);
  };
  signal?.addEventListener('abort', abort, { once: true });
});

function hostOf(input: Parameters<typeof fetch>[0]): string {
  const url = input instanceof Request ? input.url : String(input);
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// Resolves when done does, or rejects when the signal ends first
function until(done: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return done;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<void>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    done.then(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    });
  });
}

export function throttledFetch(fetch: typeof globalThis.fetch, { gapMs, limits = [], now = Date.now, sleep = wait }: ThrottleOptions): typeof globalThis.fetch {
  const byHost = new Map(limits.map(limit => [limit.host, limit]));
  // When the next request to each host may start
  const next = new Map<string, number>();
  // For serial hosts: settles once every request sent or queued so far has been answered
  const queues = new Map<string, Promise<void>>();

  // Holds the request's timeout, if it is one of heldTimeout's, until it is sent
  const held = (init: RequestInit | undefined) => (init?.signal ? holds.get(init.signal)?.() : undefined) ?? (() => {});

  const send = async (host: string, gap: number, input: Parameters<typeof fetch>[0], init: RequestInit | undefined, resume: () => void) => {
    const at = Math.max(now(), next.get(host) ?? -Infinity);
    next.set(host, at + gap);
    const ms = at - now();
    try {
      if (ms > 0) await sleep(ms, init?.signal ?? undefined);
      else if (init?.signal?.aborted) throw init.signal.reason;
    } finally {
      resume();
    }
    return fetch(input, init);
  };

  return async (input, init) => {
    const host = hostOf(input);
    const limit = byHost.get(host);
    const gap = Math.max(gapMs, limit?.gapMs ?? 0);
    const resume = held(init);
    if (!limit?.serial) return send(host, gap, input, init, resume);
    const before = queues.get(host) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>(resolve => { release = resolve; });
    // The next request waits for this one and for every one before it, even if this one gives up early
    queues.set(host, before.then(() => mine));
    try {
      try {
        await until(before, init?.signal ?? undefined);
      } catch (error) {
        resume();
        throw error;
      }
      return await send(host, gap, input, init, resume);
    } finally {
      release();
    }
  };
}
