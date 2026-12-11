import { Listeners, type Playback, type Player, type SyncReading } from './types.ts';

// Every player at once, and the one that counts: the one playing (Spotify when several are, as musicman
// chooses: Soloist before the app, which only mirrors what Soloist plays; else the one that started most recently), else the one paused most recently, else none. Every change of any player is passed on with the
// active playback, since a paused player becoming active matters as much as a seek.

export interface PlaybackSource {
  active(): Playback | null;
  onChange(listener: (active: Playback | null) => void): () => void;
  seek?(positionMs: number): Promise<void>;
  probe?(): Promise<SyncReading>;
}

const SPOTIFY = ['soloist', 'spotify'];

export function choosePlayback(playbacks: Array<Playback | null>): Playback | null {
  const known = playbacks.filter((playback): playback is Playback => playback !== null && playback.track !== null);
  const playing = known.filter(playback => playback.state === 'playing');
  if (playing.length) return SPOTIFY.map(name => playing.find(playback => playback.player === name)).find(Boolean) ?? [...playing].sort((a, b) => b.changedAt - a.changedAt)[0];
  const paused = known.filter(playback => playback.state === 'paused').sort((a, b) => b.changedAt - a.changedAt);
  return paused[0] ?? null;
}

// How late each player's sound reaches the ears (Bluetooth, MPD's httpd, a relay): the active playback's position is
// moved back by its player's latency, so lines and words follow what is heard, on top of each track's own offset
export interface LatencyControl {
  // The active player's name, or null
  activePlayer(): string | null;
  latency(player: string): number;
  setLatency(player: string, ms: number): void;
}

export class PlayerHub implements PlaybackSource, LatencyControl {
  readonly players: Player[];
  private listeners = new Listeners<Playback | null>();
  private unsubscribe: Array<() => void> = [];
  private latencies: Record<string, number>;

  constructor(players: Player[], { latency = {} }: { latency?: Record<string, number> } = {}) {
    this.players = players;
    this.latencies = { ...latency };
  }

  latency(player: string): number {
    return this.latencies[player] ?? 0;
  }

  setLatency(player: string, ms: number): void {
    if (this.latency(player) === ms) return;
    this.latencies[player] = ms;
    if (this.activePlayer() === player) this.listeners.emit(this.active());
  }

  activePlayer(): string | null {
    return choosePlayback(this.players.map(player => player.current()))?.player ?? null;
  }

  start(): void {
    for (const player of this.players) {
      this.unsubscribe.push(player.onChange(() => this.listeners.emit(this.active())));
      player.start();
    }
  }

  // Once every player has answered or failed its first attempt
  async ready(): Promise<void> {
    await Promise.all(this.players.map(player => player.ready()));
  }

  active(): Playback | null {
    const playback = choosePlayback(this.players.map(player => player.current()));
    const late = playback ? this.latency(playback.player) : 0;
    return playback && late ? { ...playback, positionMs: playback.positionMs - late } : playback;
  }

  onChange(listener: (active: Playback | null) => void): () => void {
    return this.listeners.add(listener);
  }

  // In the active player
  async seek(positionMs: number): Promise<void> {
    const name = this.active()?.player;
    const player = this.players.find(candidate => candidate.name === name);
    if (!player) throw new Error('Nothing playing');
    // To be heard there, as the position shown is
    await player.seek(Math.max(0, positionMs + this.latency(player.name)));
  }

  // The active player's position read now against the running clock (types.ts SyncSample)
  async probe(): Promise<SyncReading> {
    const name = this.active()?.player;
    const player = this.players.find(candidate => candidate.name === name);
    if (!player) throw new Error('Nothing playing');
    if (!player.probe) throw new Error(`${player.name} cannot be read again`);
    const sample = await player.probe();
    if (!sample) throw new Error(`${player.name} is not playing`);
    return { player: player.name, ...sample, latencyMs: this.latency(player.name) };
  }

  // Players that cannot be reached, with why
  problems(): Array<{ player: string; problem: string }> {
    return this.players.flatMap(player => {
      const problem = player.problem();
      return problem ? [{ player: player.name, problem }] : [];
    });
  }

  async close(): Promise<void> {
    for (const unsubscribe of this.unsubscribe.splice(0)) unsubscribe();
    await Promise.all(this.players.map(player => player.close()));
  }
}
