import { defaultDatabasePath, openShared, type SleeveDatabase } from '../core/db.ts';
import type { Styles } from './catalogue.ts';
import { STYLE_KINDS } from './kinds.ts';

// What the user thinks of the presets: 1 to 3, or 0 to hide one, for a preset with the styles chosen for it

export type Rating = 0 | 1 | 2 | 3;

// The styles chosen over a preset's own, as one text; '' for none
export const stylesKey = (chosen: Styles): string => STYLE_KINDS.filter(kind => chosen[kind]).map(kind => `${kind}=${chosen[kind]}`).join(' ');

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

  // A preset deleted takes its ratings with it
  forget(preset: string): void {
    this.database.db.prepare('DELETE FROM preset_ratings WHERE preset = ?').run(preset);
  }

  close(): void {
    if (this.owned) this.database.close();
  }
}
