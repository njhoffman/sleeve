import { demoResult } from '../../src/demo/song.ts';
import { NowPlaying } from '../../src/now/session.ts';
import { Listeners, type Playback } from '../../src/players/types.ts';

// The system's players for sleeve demo, the gallery and the preset page, so that no test follows the real ones

export const noPlayers = async (): Promise<never> => { throw new Error('No players: leave MPD or MPRIS on'); };

// One player, playing a song with synced lyrics (or what result says), started and stopped by hand
export function fakePlayers({ playing = true, result = demoResult }: { playing?: boolean; result?: () => ReturnType<typeof demoResult> | Promise<ReturnType<typeof demoResult>> } = {}) {
  const listeners = new Listeners<Playback | null>();
  const at = performance.now();
  const made = {
    playback: { player: 'mpd', state: playing ? 'playing' : 'paused', track: { key: 'real-track', artist: 'Real', title: 'Song', durationMs: 200_000 }, positionMs: 0, at, rate: 1, changedAt: at } as Playback,
    opened: 0, closed: 0,
    turn(state: Playback['state']) {
      made.playback = { ...made.playback, state };
      listeners.emit(made.playback);
    },
    async open() {
      made.opened++;
      const session = new NowPlaying({ active: () => made.playback, onChange: listener => listeners.add(listener) }, { lookup: async () => result(), prefetch: false, retryDelaysMs: [] });
      session.start();
      return { session, hub: null as never, close: async () => { made.closed++; session.close(); } };
    }
  };
  return made;
}
