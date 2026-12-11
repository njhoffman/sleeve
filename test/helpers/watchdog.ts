import { Worker } from 'node:worker_threads';

// Kills the test run when it blocks. Mocha's own timeout only fires between turns of the event loop, so a test that
// never gives it back (a loop, or a system call that does not return) runs until someone notices, and a signal handled
// in JavaScript, as `timeout` sends, waits just as long. A worker thread keeps running meanwhile: when this thread has
// not beaten for `seconds`, it says which test was running and ends the process with SIGKILL.
//
// The worker counts its own ticks rather than reading a clock, so a run suspended with Ctrl-Z, or with the machine,
// is not taken for a blocked one as it resumes. It is plain JavaScript: an eval'd worker's types are not stripped.

const TICK_MS = 500;

const SOURCE = `
  const { parentPort, workerData } = require('node:worker_threads');
  const { writeSync } = require('node:fs');
  const beats = new Int32Array(workerData.beats);
  let running = 'before the first test', last = -1, quiet = 0;
  parentPort.on('message', title => { running = title; });
  setInterval(() => {
    const beat = Atomics.load(beats, 0);
    quiet = beat === last ? quiet + 1 : 0;
    last = beat;
    if (quiet * workerData.tick < workerData.seconds * 1000) return;
    try {
      writeSync(2, '\\nTests blocked for ' + workerData.seconds + ' s, killed. Running: ' + running + '\\n');
    } catch {}
    process.kill(process.pid, 'SIGKILL');
  }, workerData.tick);
`;

export interface Watchdog {
  // The test now running, to be named if it blocks
  running(title: string): void;
  stop(): Promise<unknown>;
}

export function startWatchdog(seconds: number): Watchdog {
  const beats = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(SOURCE, { eval: true, workerData: { beats: beats.buffer, tick: TICK_MS, seconds } });
  const beat = setInterval(() => Atomics.add(beats, 0, 1), TICK_MS / 2);
  // Neither keeps a finished run going
  beat.unref();
  worker.unref();
  return {
    running: title => worker.postMessage(title),
    stop: () => {
      clearInterval(beat);
      return worker.terminate();
    }
  };
}
