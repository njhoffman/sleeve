import { connect, type Socket } from 'node:net';
import path from 'node:path';
import { readToken, TOKEN_FILE } from '../daemon/token.ts';

// The token the shell's page gives sleeved's WebSocket (src/daemon/token.ts): asked of sleeved over its Unix socket,
// where hello says it, so a page served through a forward (backdrop's audio relay, with its forwarded socket) gets
// the token of the sleeved on the other end; the token file beside the socket when nothing answers there.

export interface TokenAnswer {
  // Whether sleeved answered, or its file was found: false while it is not up yet
  known: boolean;
  // null when sleeved wants none (or is not known)
  token: string | null;
}

const MAX_HELLO_BYTES = 1 << 20;

export function askToken(socketPath: string, { timeoutMs = 2000, connectTo = (file: string) => connect(file) as Socket }: { timeoutMs?: number; connectTo?: (file: string) => Socket } = {}): Promise<TokenAnswer> {
  const fromFile = (): TokenAnswer => {
    const token = readToken(path.join(path.dirname(socketPath), TOKEN_FILE));
    return token ? { known: true, token } : { known: false, token: null };
  };
  return new Promise(resolve => {
    let pending = '';
    let settled = false;
    const socket = connectTo(socketPath);
    const done = (answer: TokenAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(answer);
    };
    const timer = setTimeout(() => done(fromFile()), timeoutMs);
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      pending += chunk;
      const newline = pending.indexOf('\n');
      if (newline < 0) {
        if (pending.length > MAX_HELLO_BYTES) done(fromFile());
        return;
      }
      try {
        const hello = JSON.parse(pending.slice(0, newline)) as { type?: unknown; token?: unknown };
        if (hello.type !== 'hello') return done(fromFile());
        done({ known: true, token: typeof hello.token === 'string' && hello.token ? hello.token : null });
      } catch {
        done(fromFile());
      }
    });
    socket.on('error', () => done(fromFile()));
    socket.on('close', () => done(fromFile()));
  });
}
