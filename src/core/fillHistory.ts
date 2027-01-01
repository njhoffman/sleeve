import path from 'node:path';
import type { StatementSync } from 'node:sqlite';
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

// In a fixed order, so runs read alike
const ordered = <K extends string>(record: Partial<Record<K, number>>, order: K[]) =>
  Object.fromEntries(order.filter(key => record[key]).map(key => [key, record[key]])) as Partial<Record<K, number>>;

// The runs kept: a new one past this many takes the oldest's place (a library run is a few MB). Besides them, the newest
// run over each set of paths and the newest that went through them whole stay, so many small runs (an album each) never
// drop the library's, which --missing and the history go by
export const KEEP_RUNS = 20;

const sameResult = (a: FillResult, b: FillResult) => a.status === b.status && a.provider === b.provider && a.wordsFrom === b.wordsFrom;

export class FillHistory {
  readonly database: SleeveDatabase;
  private owned: boolean;
  private insert: StatementSync | null = null;

  constructor(source: string | SleeveDatabase = defaultDatabasePath()) {
    ({ database: this.database, owned: this.owned } = openShared(source));
  }

  private get db() {
    return this.database.db;
  }

  start({ version, providers, paths, planned, limited = false, at = Date.now() }: { version: string; providers: string[]; paths: string[]; planned: number; limited?: boolean; at?: number }): number {
    const row = this.db.prepare('INSERT INTO fill_runs (started_at, version, providers, paths, planned, limited) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
      .get(at, version, JSON.stringify(providers), JSON.stringify(paths), planned, limited ? 1 : 0) as { id: number };
    this.database.transaction(() => {
      const kept = `SELECT id FROM (SELECT id FROM fill_runs ORDER BY id DESC LIMIT ?)
        UNION SELECT max(id) FROM fill_runs GROUP BY paths
        UNION SELECT max(id) FROM fill_runs WHERE ended = 'done' AND limited = 0 GROUP BY paths`;
      this.db.prepare(`DELETE FROM fill_results WHERE run_id NOT IN (${kept})`).run(KEEP_RUNS);
      this.db.prepare(`DELETE FROM fill_runs WHERE id NOT IN (${kept})`).run(KEEP_RUNS);
    });
    return row.id;
  }

  record(run: number, report: FillReport): void {
    this.insert ??= this.db.prepare('INSERT OR REPLACE INTO fill_results (run_id, path, status, provider, words_from, answers) VALUES (?, ?, ?, ?, ?, ?)');
    this.insert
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

  // Each file's status in the newest run that looked it up, by whole path, over every run kept (one still under way
  // included): what sleeve cache fill --missing goes by
  latestStatus(): Map<string, FillStatus> {
    // SQLite takes the bare status from the row that gives max(run_id)
    const rows = this.db.prepare('SELECT path, status, max(run_id) AS run FROM fill_results GROUP BY path').all() as Array<{ path: string; status: string }>;
    return new Map(rows.map(row => [row.path, row.status as FillStatus]));
  }

  // What a run found, counted in SQL rather than read file by file; with over, only the files run over looked up too
  counts(run: number, { over }: { over?: number } = {}): { files: number; counts: FillCounts } {
    return over === undefined
      ? this.countRows('SELECT * FROM fill_results WHERE run_id = ?', [run])
      : this.countRows('SELECT * FROM fill_results WHERE run_id = ? AND path IN (SELECT path FROM fill_results WHERE run_id = ?)', [run, over]);
  }

  // The library as the runs over run's paths from since to run left it: each file's result in the newest of them that
  // looked it up (what a run that left files out adds to a whole run before; files gone before since are not counted)
  latestCounts(run: number, since: number): { files: number; counts: FillCounts } {
    // SQLite takes the bare columns from the row that gives max(run_id)
    return this.countRows('SELECT path, status, provider, words_from, answers, max(run_id) AS run_id FROM fill_results WHERE run_id BETWEEN ? AND ? AND run_id IN (SELECT id FROM fill_runs WHERE paths = (SELECT paths FROM fill_runs WHERE id = ?)) GROUP BY path', [since, run, run]);
  }

  // Counts over the rows source selects (fill_results' columns), with its parameters
  private countRows(source: string, params: number[]): { files: number; counts: FillCounts } {
    const from = `(${source}) AS picked`;
    const by = (column: string) => Object.fromEntries((this.db.prepare(`SELECT ${column} AS key, count(*) AS n FROM ${from} WHERE ${column} IS NOT NULL GROUP BY ${column} ORDER BY ${column}`)
      .all(...params) as Array<{ key: string; n: number }>).map(row => [row.key, row.n]));
    const status = by('status') as Partial<Record<FillStatus, number>>;
    const answers: FillCounts['answers'] = {};
    const pairs = this.db.prepare(`SELECT each.key AS provider, each.value AS kind, count(*) AS n FROM ${from}, json_each(picked.answers) AS each GROUP BY each.key, each.value ORDER BY each.key`)
      .all(...params) as Array<{ provider: string; kind: AnswerKind; n: number }>;
    for (const pair of pairs) (answers[pair.provider] ??= {})[pair.kind] = pair.n;
    for (const provider of Object.keys(answers)) answers[provider] = ordered(answers[provider], ANSWER_KINDS);
    return {
      files: Object.values(status).reduce((sum, n) => sum + (n ?? 0), 0),
      counts: { status: ordered(status, FILL_STATUSES), source: by('provider'), wordsFrom: by('words_from'), answers }
    };
  }

  private fromRow(row: RunRow): FillRun {
    const { files, counts } = this.counts(row.id);
    return {
      id: row.id, startedAt: row.started_at, finishedAt: row.finished_at, version: row.version,
      providers: JSON.parse(row.providers) as string[], paths: JSON.parse(row.paths) as string[],
      planned: row.planned, limited: row.limited === 1, files, ended: row.ended as FillEnd | null, counts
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

  // The last run before this one over the same paths (a run over one album says nothing of the library); null when none
  previous(id: number): FillRun | null {
    const row = this.db.prepare('SELECT * FROM fill_runs WHERE id < ? AND paths = (SELECT paths FROM fill_runs WHERE id = ?) ORDER BY id DESC LIMIT 1').get(id, id) as RunRow | undefined;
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
