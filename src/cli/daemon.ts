import path from 'node:path';
import pkg from '../../package.json' with { type: 'json' };
import { saveLatency } from '../core/config.ts';
import { desktopNotify, lastStopFile, readLastStop, startNotice, writeLastStop, type Notify } from '../daemon/notice.ts';
import { SleeveDaemon } from '../daemon/server.ts';
import { DEFAULT_HOST, DEFAULT_PORT, defaultSocketPath } from '../daemon/paths.ts';
import { keptLookFile, readKeptLook, saveKeptLook } from '../daemon/keptLook.ts';
import { readOrCreateToken } from '../daemon/token.ts';
import { type Io, warn } from './output.ts';
import { openSession, type SessionCliOptions, type SessionDeps } from './session.ts';
import { UsageError } from './usage.ts';

// `sleeve daemon` (also installed as `sleeved`): the NowPlaying session served over a WebSocket and a Unix socket
// until SIGINT or SIGTERM. Logs go to stderr, which the systemd unit hands to the journal.

export interface DaemonCommandOptions extends SessionCliOptions {
  host?: string;
  // commander's --no-websocket and --no-socket set these false
  port?: string;
  websocket?: boolean;
  socket?: string | boolean;
  allowOrigin?: string[];
  // commander's --no-token sets this false
  token?: boolean;
  // commander's --no-notify sets this false
  notify?: boolean;
}

export interface DaemonDeps extends SessionDeps {
  // Resolves when the daemon should stop; signals by default
  stop?: Promise<void>;
  // Called once it listens, with where
  listening?: (daemon: SleeveDaemon) => void;
  // Where a latency set over the socket is kept (config.json by default)
  saveLatency?: (player: string, ms: number) => void;
  // The desktop notification once it listens (src/daemon/notice.ts); notify-send or notifyd by default
  notify?: Notify;
  now?: () => number;
}

function parsePort(text: string): number {
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > 65_535) throw new UsageError(`Invalid port: ${text}`);
  return port;
}

function signalled(): Promise<void> {
  return new Promise(resolve => {
    const stop = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

export async function daemonCommand(options: DaemonCommandOptions, io: Io, deps: DaemonDeps = {}): Promise<number> {
  const port = options.websocket === false ? null : options.port ? parsePort(options.port) : DEFAULT_PORT;
  const socketPath = options.socket === false ? null : typeof options.socket === 'string' ? options.socket : defaultSocketPath(deps.env);
  if (port === null && socketPath === null) throw new UsageError('Nothing to listen on: leave the WebSocket or the socket on');
  // Beside the socket, in the runtime directory, as the record of the last stop below
  const runtimeDir = path.dirname(socketPath ?? defaultSocketPath(deps.env));
  const token = port !== null && options.token !== false ? readOrCreateToken(runtimeDir) : null;
  if (port !== null && token === null) warn(io, 'the WebSocket takes commands from every user of this machine (--no-token)');
  const stop = deps.stop ?? signalled();
  const { session, hub, cache, close } = await openSession(options, io, deps);
  for (const { player, problem } of hub.problems()) warn(io, `${player}: ${problem}`);
  const daemon = new SleeveDaemon(session, {
    host: options.host ?? DEFAULT_HOST,
    port,
    socketPath,
    allowOrigins: options.allowOrigin ?? [],
    token,
    problems: () => hub.problems(),
    latency: hub,
    saveLatency: deps.saveLatency ?? ((player, ms) => saveLatency(player, ms)),
    keptLook: { look: readKeptLook(keptLookFile(deps.env)), save: look => saveKeptLook(look, keptLookFile(deps.env)) },
    log: text => io.err(text)
  });
  const now = deps.now ?? Date.now;
  const stopped = lastStopFile(runtimeDir, socketPath, port);
  let listening = false;
  let stopping = false;
  let pruning: Promise<void> = Promise.resolve();
  try {
    await daemon.listen();
    listening = true;
    deps.listening?.(daemon);
    // Answers past their time are never returned again: kept, sleeve.db would only grow. After listening, a little at
    // a time, since a new version reads every answer again (35 s on a large cache)
    pruning = (cache?.prunePaced(pkg.version, { stopped: () => stopping }) ?? Promise.resolve(0))
      .then(pruned => { if (pruned) io.err(`pruned ${pruned} expired answer${pruned === 1 ? '' : 's'}`); })
      .catch(error => warn(io, `pruning the cache failed: ${error instanceof Error ? error.message : String(error)}`));
    if (options.notify !== false) {
      const where = [port !== null ? `${options.host ?? DEFAULT_HOST}:${daemon.port ?? port}` : null, socketPath].filter(Boolean).join(' and ');
      (deps.notify ?? desktopNotify(deps.env))(startNotice(pkg.version, readLastStop(stopped), now(), where));
    }
    // Replaced as it stops: found at the next start, this one crashed
    writeLastStop(stopped, { version: pkg.version, at: now(), running: true });
    await stop;
    io.err('stopping');
    return 0;
  } finally {
    stopping = true;
    await pruning;
    await daemon.close();
    await close();
    // A start within a minute of this says it restarted
    if (listening) writeLastStop(stopped, { version: pkg.version, at: now() });
  }
}
