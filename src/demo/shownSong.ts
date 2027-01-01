import type { DemoSong } from '../protocol/messages.ts';

// The song the looks are shown over, as the tour and the gallery say it: chosen by hand (the s key), one choice after
// another so two quick ones end on the second, or changed by the stage as it follows the players.

export class ShownSong {
  private song: DemoSong = 'demo';
  private choosing: Promise<void> = Promise.resolve();
  private use: (song: DemoSong) => Promise<void>;
  private changed: () => void;

  // use switches to a song chosen, and rejects when it cannot
  constructor(use: (song: DemoSong) => Promise<void>, changed: () => void) {
    this.use = use;
    this.changed = changed;
  }

  current(): DemoSong {
    return this.song;
  }

  // Asked for even when it shows already: chosen, it stays whatever the players do
  choose(song: DemoSong): Promise<void> {
    const chosen = this.choosing.catch(() => {}).then(async () => {
      await this.use(song);
      this.set(song);
    });
    this.choosing = chosen;
    return chosen;
  }

  set(song: DemoSong): void {
    if (song === this.song) return;
    this.song = song;
    this.changed();
  }
}
