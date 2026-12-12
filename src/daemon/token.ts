import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// The WebSocket's token: sleeved takes commands on it (seek, display, offsets, picks), and its port on 127.0.0.1 is
// open to every user of the machine, and to every user of another machine that forwards it (backdrop's audio relay).
// A client gives the token to connect; sleeved keeps it in a file only the user can read, beside the Unix socket, and
// says it in hello over that socket, so whoever can reach the socket can open the page, and nobody else.

export const TOKEN_FILE = 'token';
const TOKEN_BYTES = 24;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

// The token kept in dir, made the first time. It lasts as long as the file (the runtime directory: until logout or a
// reboot), so a sleeved restarted, or upgraded, takes the pages still open as they reconnect.
export function readOrCreateToken(dir: string): string {
  const file = path.join(dir, TOKEN_FILE);
  const kept = readToken(file);
  if (kept) {
    chmodSync(file, 0o600);
    return kept;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const token = newToken();
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return token;
}

// The token in file, or null when it is missing or not one
export function readToken(file: string): string | null {
  try {
    const text = readFileSync(file, 'utf8').trim();
    return TOKEN_PATTERN.test(text) ? text : null;
  } catch {
    return null;
  }
}

// Whether given is the token, compared in constant time
export function tokenMatches(given: string | null | undefined, token: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
