import { SessionMirror, type MirrorClocks } from '../protocol/mirror.ts';
import type { ClientCommand, ReplyMessage, ServerMessage } from '../protocol/messages.ts';
import { Listeners } from '../players/types.ts';
import { reconnectDelay } from './view.ts';

// The renderer's link to sleeved: a WebSocket that reconnects until closed, with the session mirrored and
// commands answered by their replies. Uses only the standard WebSocket, so it runs in a browser and in Node.

type Unsent<T> = T extends unknown ? Omit<T, 'id'> : never;

// How the page knows the connection still works: a browser answers sleeved's pings itself without telling the page, so a
// connection half gone (sleeved's machine asleep, a network dropped) would never close. The page pings every pingMs,
// and a ping that nothing at all has followed for silentMs gives the connection up, and another is opened. Any message
// counts as an answer, and so does any reply: an older sleeved refusing ping as unknown still answers. Measured from the
// ping, not from the last message: a background tab's timers run once a minute (Chrome's throttling), and a quiet
// sleeved (nothing playing changes) would otherwise look gone at every tick. On the page's own clock (performance.now),
// which a wall-clock step does not move.
export interface Liveness {
  pingMs?: number;
  silentMs?: number;
}

export class Connection {
  readonly mirror: SessionMirror;
  private url: string;
  private socket: WebSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private nextId = 1;
  private waiting = new Map<number, (reply: ReplyMessage) => void>();
  private connectedListeners = new Listeners<boolean>();
  private upgradeListeners = new Listeners<string>();
  private pingMs: number;
  private silentMs: number;
  // When the oldest ping still unanswered was sent; null when everything sent was answered
  private pingedAt: number | null = null;
  private pinger: ReturnType<typeof setInterval> | null = null;
  connected = false;

  constructor(url: string, clocks: MirrorClocks = {}, { pingMs = 10_000, silentMs = 25_000 }: Liveness = {}) {
    this.url = url;
    this.mirror = new SessionMirror(clocks);
    this.pingMs = pingMs;
    this.silentMs = silentMs;
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  onConnected(listener: (connected: boolean) => void): () => void {
    return this.connectedListeners.add(listener);
  }

  // Hears a reconnect's greeting from another sleeved than the one before (another version or protocol): the page's own
  // code may be out of date then, so it reloads
  onUpgrade(listener: (version: string) => void): () => void {
    return this.upgradeListeners.add(listener);
  }

  private open(): void {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      this.pingedAt = null;
      this.pinger = setInterval(() => this.check(socket), this.pingMs);
    });
    socket.addEventListener('message', event => {
      if (this.socket !== socket) return;
      this.pingedAt = null;
      this.receive(String(event.data));
    });
    socket.addEventListener('close', () => this.lost(socket));
  }

  private check(socket: WebSocket): void {
    if (this.socket !== socket) return;
    const now = performance.now();
    if (this.pingedAt !== null && now - this.pingedAt > this.silentMs) {
      // Given up at once: a close handshake with a peer that is gone waits on it
      this.lost(socket);
      socket.close();
      return;
    }
    if (this.pingedAt !== null) return;
    this.pingedAt = now;
    void this.send({ type: 'ping' });
  }

  private lost(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
    for (const answer of this.waiting.values()) answer({ type: 'reply', ok: false, error: 'sleeved went away' });
    this.waiting.clear();
    if (this.connected) {
      this.connected = false;
      this.connectedListeners.emit(false);
    }
    if (this.stopped) return;
    this.timer = setTimeout(() => this.open(), reconnectDelay(this.attempt++));
  }

  private receive(text: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(text) as ServerMessage;
    } catch {
      return;
    }
    const before = { version: this.mirror.version, protocol: this.mirror.protocol };
    this.mirror.apply(message);
    if (message.type === 'hello' && before.version !== null && (message.version !== before.version || message.protocol !== before.protocol)) {
      this.upgradeListeners.emit(message.version);
    }
    // players ends the greeting: from here on the mirror holds the daemon's whole state
    if (message.type === 'players' && !this.connected) {
      this.connected = true;
      this.attempt = 0;
      this.connectedListeners.emit(true);
    }
    if (message.type === 'reply' && typeof message.id === 'number') {
      this.waiting.get(message.id)?.(message);
      this.waiting.delete(message.id);
    }
  }

  send(command: Unsent<ClientCommand>): Promise<ReplyMessage> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.resolve({ type: 'reply', ok: false, error: 'Not connected to sleeved' });
    const id = this.nextId++;
    return new Promise(resolve => {
      this.waiting.set(id, resolve);
      socket.send(JSON.stringify({ ...command, id }));
    });
  }

  close(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
    this.socket?.close();
  }
}
