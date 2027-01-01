import path from 'node:path';
import { defaultDatabasePath, openShared, type SleeveDatabase } from './db.ts';

// What `sleeve check` said about each file it listened to (song_checks in sleeve.db), so that a run over many files goes on
// where it stopped and `sleeve review` can say it. A file has its latest answer only, with a key of all that went into it:
// another file, other lyrics or another offset make it out of date.

export type Answer =
  // The lyrics shown are sung, and in time
  | { verdict: 'right'; lyrics: string; offsetMs: number }
  // They are sung, but at other times: the offset that puts them right
  | { verdict: 'offset'; lyrics: string; offsetMs: number; commands: string[] }
  // Others are sung
  | { verdict: 'other'; lyrics: string; offsetMs: number; commands: string[] }
  | { verdict: 'unknown'; reason: string };
export const VERDICTS: ReadonlyArray<Answer['verdict']> = ['right', 'offset', 'other', 'unknown'];

export class SongChecks {
  private database: SleeveDatabase;
  private owned: boolean;
  private now: () => number;

  constructor(source: string | SleeveDatabase = defaultDatabasePath(), { now = Date.now }: { now?: () => number } = {}) {
    ({ database: this.database, owned: this.owned } = openShared(source));
    this.now = now;
  }

  // With a key, only an answer that still holds
  get(file: string, key?: string): Answer | null {
    const row = this.database.db.prepare('SELECT key, answer FROM song_checks WHERE path = ?').get(path.resolve(file)) as { key: string; answer: string } | undefined;
    return row && (key === undefined || row.key === key) ? JSON.parse(row.answer) as Answer : null;
  }

  put(file: string, key: string, answer: Answer): void {
    this.database.db.prepare('INSERT INTO song_checks (path, key, answer, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET key = excluded.key, answer = excluded.answer, checked_at = excluded.checked_at')
      .run(path.resolve(file), key, JSON.stringify(answer), this.now());
  }

  close(): void {
    if (this.owned) this.database.close();
  }
}
