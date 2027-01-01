import { defaultDatabasePath, openShared, type SleeveDatabase } from '../core/db.ts';
import { stylesKey, type Rating, type StyleKind, type Styles } from './kinds.ts';

// What the user thinks of the presets, kept in sleeve.db

export { stylesKey, type Rating };

export class PresetRatings {
  private database: SleeveDatabase;
  private owned: boolean;
  private now: () => number;

  constructor(source: string | SleeveDatabase = defaultDatabasePath(), { now = Date.now }: { now?: () => number } = {}) {
    ({ database: this.database, owned: this.owned } = openShared(source));
    this.now = now;
  }

  // Every rating, by preset, then by stylesKey
  all(): Map<string, Map<string, Rating>> {
    const ratings = new Map<string, Map<string, Rating>>();
    for (const { preset, styles, rating } of this.database.db.prepare('SELECT preset, styles, rating FROM preset_ratings').all() as unknown as Array<{ preset: string; styles: string; rating: Rating }>) {
      ratings.set(preset, (ratings.get(preset) ?? new Map<string, Rating>()).set(styles, rating));
    }
    return ratings;
  }

  // null takes the rating back
  rate(preset: string, chosen: Styles, rating: Rating | null): void {
    if (rating === null) this.database.db.prepare('DELETE FROM preset_ratings WHERE preset = ? AND styles = ?').run(preset, stylesKey(chosen));
    else {
      this.database.db.prepare('INSERT INTO preset_ratings (preset, styles, rating, rated_at) VALUES (?, ?, ?, ?) ON CONFLICT (preset, styles) DO UPDATE SET rating = excluded.rating, rated_at = excluded.rated_at')
        .run(preset, stylesKey(chosen), rating, this.now());
    }
  }

  // A look saved under a name: what was thought of the one it had goes, and the rating of what was saved comes with it
  saved(preset: string, rating: Rating | null): void {
    this.database.transaction(() => {
      this.forget(preset);
      if (rating !== null) this.rate(preset, {}, rating);
    });
  }

  // A preset deleted takes its ratings with it
  forget(preset: string): void {
    this.database.db.prepare('DELETE FROM preset_ratings WHERE preset = ?').run(preset);
  }

  // A style of the user's own deleted, or saved over, takes every rating of a preset with it chosen along
  forgetStyle(kind: StyleKind, name: string): void {
    for (const [preset, rated] of this.all()) {
      for (const key of rated.keys()) {
        const chosen: Styles = Object.fromEntries(key.split(' ').filter(Boolean).map(each => each.split('=')));
        if (chosen[kind] === name) this.rate(preset, chosen, null);
      }
    }
  }

  close(): void {
    if (this.owned) this.database.close();
  }
}
