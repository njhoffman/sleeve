import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// A desktop notification when sleeved starts listening, its version in the title: "sleeved 0.90.0 started", or
// "sleeved 0.90.0 restarted" when one stopped a little before (a systemd restart, an upgrade), saying the version it
// went from, or "restarted after a crash" when the last one never stopped. sleeved writes when and as which version it
// started, then stopped, to a file beside its socket in the runtime directory (gone after a reboot), one per socket and
// port, so a second sleeved (a dev one on another port) does not speak for it. Sent through notifyd's own command when it is there, else notify-send
// (notifyd takes its flags); never fatal, and nothing waits for it.

// A stop this recent makes the next start a restart
export const RESTART_WINDOW_MS = 60_000;

export interface LastStop {
  version: string;
  at: number;
  // Written as it starts and replaced as it stops: still there at the next start, it never stopped
  running?: boolean;
}

export interface Notice {
  summary: string;
  body: string;
}

// One per sleeved: by its socket and its port
export function lastStopFile(runtimeDir: string, socketPath: string | null, port: number | null): string {
  const key = [socketPath ? path.basename(socketPath) : null, port !== null ? String(port) : null].filter(Boolean).join('-') || 'none';
  return path.join(runtimeDir, `sleeved-${key.replace(/[^\w.-]/g, '_')}.state`);
}

export function readLastStop(file: string): LastStop | null {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<LastStop>;
    return typeof value.version === 'string' && typeof value.at === 'number'
      ? { version: value.version, at: value.at, ...(value.running === true ? { running: true } : {}) }
      : null;
  } catch {
    return null;
  }
}

export function writeLastStop(file: string, stop: LastStop): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${JSON.stringify(stop)}\n`, { mode: 0o600 });
  } catch {
    // Only the next start's wording depends on it
  }
}

// where: what it listens on, e.g. "127.0.0.1:6620"
export function startNotice(version: string, last: LastStop | null, now: number, where: string): Notice {
  if (last?.running) {
    const from = last.version === version ? '' : ` of ${last.version}`;
    return { summary: `sleeved ${version} restarted`, body: `after a crash${from}, on ${where}` };
  }
  const restarted = last !== null && now - last.at >= 0 && now - last.at <= RESTART_WINDOW_MS;
  if (!restarted) return { summary: `sleeved ${version} started`, body: `on ${where}` };
  const from = last.version === version ? `down ${Math.max(1, Math.round((now - last.at) / 1000))} s` : `from ${last.version}`;
  return { summary: `sleeved ${version} restarted`, body: `${from}, on ${where}` };
}

export type Notify = (notice: Notice) => void;

// Low urgency, replacing an earlier one of sleeved's on servers that stack by tag (notifyd, dunst)
export function notifyArgs({ summary, body }: Notice): string[] {
  return ['--app-name=sleeve', '--urgency=low', '--icon=audio-x-generic', '--hint=string:x-dunst-stack-tag:sleeved', summary, body];
}

// notifyd, else notify-send: when notifyd is not there, or exits with an error (its server not running)
export function desktopNotify(env: NodeJS.ProcessEnv = process.env, run: typeof spawn = spawn): Notify {
  return notice => {
    const send = (file: string, args: string[], fallback?: () => void) => {
      let fellBack = false;
      const fall = () => {
        if (fellBack) return;
        fellBack = true;
        fallback?.();
      };
      try {
        const child = run(file, args, { stdio: 'ignore', detached: true, env });
        child.once('error', fall);
        child.once('exit', code => { if (code !== 0) fall(); });
        child.unref();
      } catch {
        fall();
      }
    };
    send('notifyd', ['send', ...notifyArgs(notice)], () => send('notify-send', notifyArgs(notice)));
  };
}
