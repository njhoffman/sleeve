import path from 'node:path';
import { openShared, defaultDatabasePath, type SleeveDatabase } from './db.ts';
import { ANSWER_KINDS, FILL_STATUSES, type AnswerKind, type FillReport, type FillStatus } from './fill.ts';

// The history of `sleeve cache fill`: each run (when, which sleeve, which providers, over what, how it ended) and what
// it found for each file (the status, the source shown, the provider whose words were laid over it, and what every
// provider asked had), so the sources can be followed over time: a provider gaining word times, files moving from lines
// to words. Runs over the same paths compare file by file. Kept in sleeve.db (fill_runs and fill_results, schema 17).

// How a run ended: through every file, stopped (Ctrl-C), the network gone, or a failure; null while it runs, or when
// it was killed
export type FillEnd = 'done' | 'stopped' | 'offline' | 'failed';

export interface FillResult {
  path: string;
  status: FillStatus;
  provider: string | null;
  wordsFrom: string | null;
  answers: Record<string, AnswerKind>;
}

export interface FillCounts {
  // Files by status
  status: Partial<Record<FillStatus, number>>;
  // Files by where the lyrics shown come from
  source: Record<string, number>;
  // Files shown with another provider's words laid over them, by that provider
  wordsFrom: Record<string, number>;
  // By provider, files by what it had
  answers: Record<string, Partial<Record<AnswerKind, number>>>;
}

export interface FillRun {
  id: number;
  startedAt: number;
  finishedAt: number | null;
  version: string;
  providers: string[];
  paths: string[];
  // Files it was to look up (after --limit); files is how many it did; limited: --limit left some out
  planned: number;
  limited: boolean;
  files: number;
  ended: FillEnd | null;
  counts: FillCounts;
}

// A file whose result differs between two runs; before or after is null for a file only one of them looked up
export interface FillChange {
  path: string;
  before: FillResult | null;
  after: FillResult | null;
}

type RunRow = { id: number; started_at: number; finished_at: number | null; version: string; providers: string; paths: string; planned: number; limited: number; ended: string | null };
type ResultRow = { path: string; status: string; provider: string | null; words_from: string | null; answers: string };

export function countResults(results: FillResult[]): FillCounts {
  const counts: FillCounts = { status: {}, source: {}, wordsFrom: {}, answers: {} };
  const add = <K extends string>(into: Partial<Record<K, number>>, key: K) => { into[key] = (into[key] ?? 0) + 1; };
  for (const result of results) {
    add(counts.status, result.status);
    if (result.provider) add(counts.source, result.provider);
    if (result.wordsFrom) add(counts.wordsFrom, result.wordsFrom);
    for (const [provider, kind] of Object.entries(result.answers)) add(counts.answers[provider] ??= {}, kind);
  }
  // In a fixed order, so runs read alike
  const ordered = <K extends string>(record: Partial<Record<K, number>>, order: K[]) =>
    Object.fromEntries(order.filter(key => record[key]).map(key => [key, record[key]])) as Partial<Record<K, number>>;
  counts.status = ordered(counts.status, FILL_STATUSES);
  for (const provider of Object.keys(counts.answers)) counts.answers[provider] = ordered(counts.answers[provider], ANSWER_KINDS);
  return counts;
}

const sameResult = (a: FillResult, b: FillResult) => a.status === b.status && a.provider === b.provider && a.wordsFrom === b.wordsFrom;

export class FillHistory {
  readonly database: SleeveDatabase;
  private owned: boolean;

  constructor(source: string | SleeveDatabase = defaultDatabasePath()) {
    ({ database: this.database, owned: this.owned } = openShared(source));
  }

  private get db() {
    return this.database.db;
  }

  start({ version, providers, paths, planned, limited = false, at = Date.now() }: { version: string; providers: string[]; paths: string[]; planned: number; limited?: boolean; at?: number }): number {
    const row = this.db.prepare('INSERT INTO fill_runs (started_at, version, providers, paths, planned, limited) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
      .get(at, version, JSON.stringify(providers), JSON.stringify(paths), planned, limited ? 1 : 0) as { id: number };
    return row.id;
  }

  record(run: number, report: FillReport): void {
    this.db.prepare('INSERT OR REPLACE INTO fill_results (run_id, path, status, provider, words_from, answers) VALUES (?, ?, ?, ?, ?, ?)')
      // Whole, as the run's paths are: a run over . and one over the same folder by name compare file by file
      .run(run, path.resolve(report.file), report.status, report.source?.provider ?? null, report.source?.wordsFrom ?? null, JSON.stringify(report.answers ?? {}));
  }

  finish(run: number, ended: FillEnd, at = Date.now()): void {
    this.db.prepare('UPDATE fill_runs SET finished_at = ?, ended = ? WHERE id = ?').run(at, ended, run);
  }

  results(run: number): FillResult[] {
    const rows = this.db.prepare('SELECT path, status, provider, words_from, answers FROM fill_results WHERE run_id = ? ORDER BY path').all(run) as ResultRow[];
    return rows.map(row => ({
      path: row.path, status: row.status as FillStatus, provider: row.provider, wordsFrom: row.words_from,
      answers: JSON.parse(row.answers) as Record<string, AnswerKind>
    }));
  }

  private fromRow(row: RunRow): FillRun {
    const results = this.results(row.id);
    return {
      id: row.id, startedAt: row.started_at, finishedAt: row.finished_at, version: row.version,
      providers: JSON.parse(row.providers) as string[], paths: JSON.parse(row.paths) as string[],
      planned: row.planned, limited: row.limited === 1, files: results.length, ended: row.ended as FillEnd | null, counts: countResults(results)
    };
  }

  // The last count runs, oldest first
  runs(count = 5): FillRun[] {
    const rows = this.db.prepare('SELECT * FROM fill_runs ORDER BY id DESC LIMIT ?').all(count) as RunRow[];
    return rows.reverse().map(row => this.fromRow(row));
  }

  run(id: number): FillRun | null {
    const row = this.db.prepare('SELECT * FROM fill_runs WHERE id = ?').get(id) as RunRow | undefined;
    return row ? this.fromRow(row) : null;
  }

  // The run before this one; null for the first
  previous(id: number): FillRun | null {
    const row = this.db.prepare('SELECT * FROM fill_runs WHERE id < ? ORDER BY id DESC LIMIT 1').get(id) as RunRow | undefined;
    return row ? this.fromRow(row) : null;
  }

  // The files whose status or sources differ from one run to the other, by path. A file only one run looked up (new, or
  // gone from the library) is a change only when both went through the same paths to the end: a run over one folder, or
  // one stopped halfway, would otherwise list every file the other had.
  changes(from: number, to: number): FillChange[] {
    const before = new Map(this.results(from).map(result => [result.path, result]));
    const after = new Map(this.results(to).map(result => [result.path, result]));
    const head = (id: number, files: number) => {
      const row = this.db.prepare('SELECT * FROM fill_runs WHERE id = ?').get(id) as RunRow | undefined;
      return row && row.ended === 'done' && !row.limited && files === row.planned ? row.paths : null;
    };
    const covered = head(from, before.size);
    const samePaths = covered !== null && covered === head(to, after.size);
    const changes: FillChange[] = [];
    for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
      const was = before.get(path) ?? null, now = after.get(path) ?? null;
      if (was && now ? !sameResult(was, now) : samePaths) changes.push({ path, before: was, after: now });
    }
    return changes;
  }

  close(): void {
    if (this.owned) this.database.close();
  }
}
