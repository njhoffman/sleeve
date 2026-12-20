import path from 'node:path';
import pkg from '../../package.json' with { type: 'json' };
import { LyricsCache } from '../core/cache.ts';
import { FillHistory, type FillChange, type FillEnd, type FillResult, type FillRun } from '../core/fillHistory.ts';
import { DEFAULT_TIMEOUT_MS, type FetchOptions } from '../core/fetchLyrics.ts';
import { ANSWER_KINDS, DEFAULT_FILL_DELAY_MS, DEFAULT_FILL_JOBS, FILL_STATUSES, fillFiles, type FillReport, type FillStatus } from '../core/fill.ts';
import { listMp3s } from '../core/tagger.ts';
import { configuredLimits } from '../core/providers/musixmatch.ts';
import { ProviderQuota, utcDay, type QuotaBlock } from '../core/quota.ts';
import { done, errStyle, outStyle, parseDuration, pickProviders, problem, warn, type Io } from './lyrics.ts';
import { openStores } from './stores.ts';
import { elapsed, gradientBar, LiveLine, paint, percent, shortenPath, stylePath, table, truncate, visibleWidth, type Cell, type Paint, type Painter, type StreamStyle } from './style.ts';
import { forBatch, whole } from './tag.ts';

// `sleeve cache` (what is stored) and `sleeve cache clear` (forget answers so providers are asked again)

export interface CacheOptions {
  json?: boolean;
}

export interface ClearCommandOptions {
  provider?: string;
  notFound?: boolean;
  expired?: boolean;
}

function withCache<T>(open: () => LyricsCache, use: (cache: LyricsCache) => T): T {
  const cache = open();
  try {
    return use(cache);
  } finally {
    cache.close();
  }
}

interface Today {
  day: string;
  // Calls by provider and kind
  calls: Record<string, Record<string, number>>;
  blocked: Record<string, QuotaBlock>;
}

function today(cache: LyricsCache): Today {
  const quota = new ProviderQuota(cache.database);
  const calls: Today['calls'] = {};
  for (const row of quota.usage()) (calls[row.provider] ??= {})[row.kind] = row.calls;
  return { day: utcDay(Date.now()), calls, blocked: quota.blocks() };
}

const utc = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// One line per provider asked today or left out: its calls, against its limits where sleeve knows them
function todayLines({ calls, blocked }: Today): string[] {
  const lines: string[] = [];
  const providerOf = (name: string) => name.split('/')[0];
  for (const provider of [...new Set([...Object.keys(calls), ...Object.keys(blocked).map(providerOf)])].sort()) {
    const kinds = calls[provider] ?? {};
    const total = Object.values(kinds).reduce((sum, count) => sum + count, 0);
    const parts = Object.entries(kinds).map(([kind, count]) => `${count} ${kind}`).join(', ');
    const limits = provider === 'musixmatch' ? configuredLimits() : null;
    const of = limits ? ` (limits ${limits.dailyCalls}, ${limits.dailyLyricsCalls} lyrics)` : '';
    lines.push(`  ${provider} today: ${total} calls${parts ? `: ${parts}` : ''}${of}`);
    for (const [, block] of Object.entries(blocked).filter(([name]) => providerOf(name) === provider)) {
      lines.push(`  ${provider}${block.kind ? `'s ${block.kind} calls` : ''} left out until ${utc(block.until)}: ${block.reason}`);
    }
  }
  return lines;
}

export function cacheStatsCommand(options: CacheOptions, io: Io, open: () => LyricsCache = () => new LyricsCache()): number {
  const { stats, usage } = withCache(open, cache => ({ stats: cache.stats(), usage: today(cache) }));
  if (options.json) {
    io.out(JSON.stringify({ ...stats, today: usage }, null, 2));
    return 0;
  }
  const style = outStyle(io);
  if (style.rich) {
    const paints = paint(style);
    io.out(`${paints.dim(stats.file)}`);
    const row = (name: string, found: number, without: number, styled: boolean): Cell[] => [
      styled ? { text: name, style: paints.bold } : { text: name, style: paints.cyan }, String(found), String(without),
      gradientBar(found / (found + without), 20, style.depth), percent(found / (found + without))
    ];
    const rows = [
      ['', 'lyrics', 'none', '', 'found'].map(text => ({ text, style: paints.dim })),
      ...Object.entries(stats.byProvider).map(([provider, counts]) => row(provider, counts.found, counts.notFound, false)),
      row('all', stats.found, stats.notFound, true)
    ];
    for (const line of table(rows, { right: [1, 2, 4] })) io.out(line);
    for (const line of todayLines(usage)) io.out(paints.dim(line.trim()));
    return 0;
  }
  io.out(`${stats.file}: ${stats.answers} answers, ${stats.found} with lyrics, ${stats.notFound} without`);
  for (const [provider, counts] of Object.entries(stats.byProvider)) {
    io.out(`  ${provider}: ${counts.found} with lyrics, ${counts.notFound} without`);
  }
  for (const line of todayLines(usage)) io.out(line);
  return 0;
}

export function cacheClearCommand(options: ClearCommandOptions, io: Io, open: () => LyricsCache = () => new LyricsCache()): number {
  const removed = withCache(open, cache => options.expired && !options.provider && !options.notFound ? cache.prune() : cache.clear({
    ...(options.provider ? { provider: options.provider.toLowerCase() } : {}),
    notFoundOnly: Boolean(options.notFound),
    expiredOnly: Boolean(options.expired)
  }));
  const what = [options.expired ? 'expired' : '', options.notFound ? '"none" answers' : 'answers', options.provider ? `from ${options.provider.toLowerCase()}` : ''].filter(Boolean).join(' ');
  done(io, `Removed ${removed} ${what}`);
  return 0;
}

export interface FillCommandOptions {
  delay?: string;
  jobs?: string;
  limit?: string;
  providers?: string;
  timeout?: string;
  verbose?: boolean;
  // Only files whose newest run found neither word times nor an instrumental, and files no run has looked up
  missing?: boolean;
  // commander's --no-prefs sets this false
  prefs?: boolean;
}

// Lines for these only with --verbose: what a run over the library mostly finds
const QUIET_FILL: FillStatus[] = ['words', 'lines', 'unsynced', 'instrumental', 'none'];
const FILL_STATUS_WIDTH = 12;

const fillColor = (status: FillStatus, paints: Paint): Painter => ({
  words: paints.green, lines: (text: string) => text, unsynced: paints.dim, instrumental: paints.cyan, none: paints.dim,
  offline: paints.red, skipped: paints.dim, failed: paints.red
} as Record<FillStatus, Painter>)[status];

function fillLine(report: FillReport, shown: string, style: StreamStyle): string {
  const paints = paint(style);
  const status = fillColor(report.status, paints)(report.status.padEnd(FILL_STATUS_WIDTH));
  const width = style.columns ? Math.max(30, Math.floor((style.columns - FILL_STATUS_WIDTH - 1) * 0.55)) : null;
  const file = stylePath(width ? shortenPath(shown, width) : shown, paints);
  const detail = report.detail?.replaceAll('; ', ' · ');
  return detail ? `${status} ${file}  ${paints.dim(detail)}` : `${status} ${file}`;
}

function fillProgress(finished: number, total: number, counts: Record<FillStatus, number>, short: number, tookMs: number, style: StreamStyle): string {
  const fraction = total ? finished / total : 0;
  const shown = (['words', 'lines', 'failed', 'offline'] as FillStatus[]).filter(status => counts[status] || status === 'words' || status === 'lines');
  const tail = [`${percent(fraction).padStart(4)}`, `${finished}/${total}`, ...shown.map(status => `${counts[status]} ${status}`),
    ...(short ? [`${short} short`] : []), elapsed(tookMs)].join(' · ');
  const columns = style.columns ?? 80;
  const room = columns - visibleWidth(tail) - 2;
  if (room < 10) return truncate(tail, columns - 1);
  return `${gradientBar(fraction, Math.min(32, room), style.depth)} ${tail}`;
}

// The files --missing looks up: those whose newest result has no word times (an instrumental needs none), and those
// no run kept has looked up
const SETTLED: FillStatus[] = ['words', 'instrumental'];
export function withoutWords(files: string[], latest: Map<string, FillStatus>): string[] {
  return files.filter(file => {
    const status = latest.get(path.resolve(file));
    return !status || !SETTLED.includes(status);
  });
}

// `sleeve cache fill <paths...>`: each mp3 looked up as playback would, its answers stored (src/core/fill.ts). One
// line per file that failed or that a provider failed for (every file with --verbose), then the counts, and how many
// files are short of a provider's answer. Resolves to 1 when a file failed, else 0.
export async function cacheFillCommand(paths: string[], options: FillCommandOptions, io: Io, given: FetchOptions & { signal?: AbortSignal; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> } = {}): Promise<number> {
  const delayMs = whole(options.delay, '--delay', DEFAULT_FILL_DELAY_MS);
  const jobs = whole(options.jobs, '--jobs', DEFAULT_FILL_JOBS, 1);
  const limit = options.limit === undefined ? undefined : whole(options.limit, '--limit', 0);
  const timeoutMs = options.timeout ? parseDuration(options.timeout) : DEFAULT_TIMEOUT_MS;
  const providers = forBatch(pickProviders(options.providers)!);
  const found = await listMp3s(paths);
  const base = paths.length === 1 ? path.resolve(paths[0]) : process.cwd();
  const shown = (file: string) => {
    const relative = path.relative(base, path.resolve(file));
    return relative && !relative.startsWith('..') ? relative : file;
  };
  const stores = openStores({ cache: true, prefs: options.prefs !== false }, given);
  const started = Date.now();
  // Each run and what it found per file, for sleeve cache history; a history that cannot be written is said once and
  // left, the run goes on
  const history = new FillHistory(stores.cache!.database);
  const files = options.missing ? withoutWords(found, history.latestStatus()) : found;
  let run: number | null = null;
  const unkept = (error: unknown) => warn(io, `Not kept in sleeve cache history: ${error instanceof Error ? error.message : String(error)}`);
  const recording = (work: (id: number) => void) => {
    if (run === null) return;
    try {
      work(run);
    } catch (error) {
      run = null;
      unkept(error);
    }
  };
  const line = io.live && errStyle(io).tty ? new LiveLine(io.live) : null;
  // Ctrl-C starts no more files and cuts the lookups under way short; what they had not stored is asked next run
  const abort = new AbortController();
  const signal = given.signal ? AbortSignal.any([abort.signal, given.signal]) : abort.signal;
  const interrupted = () => {
    line?.clear();
    io.err('Stopping: the lookups under way are cut short and asked again on the next run (Ctrl-C again to quit now)');
    abort.abort();
    process.once('SIGINT', () => process.exit(130));
  };
  process.once('SIGINT', interrupted);
  const { cache: _cache, prefs: _prefs, signal: _signal, ...rest } = given;
  const total = Math.min(files.length, limit ?? files.length);
  const leftOut = found.length - files.length;
  let counts: Record<FillStatus, number>;
  let networkGone = false;
  // Files a provider failed for: found what the others had, short of its answer
  const short = new Map<string, number>();
  let shortFiles = 0;
  let ended: FillEnd = 'failed';
  try {
    try {
      run = history.start({ version: pkg.version, providers: providers.map(provider => provider.name), paths: paths.map(given => path.resolve(given)), planned: total, limited: total < found.length });
    } catch (error) {
      unkept(error);
    }
    const seen = Object.fromEntries(FILL_STATUSES.map(status => [status, 0])) as Record<FillStatus, number>;
    let finished = 0;
    const style = outStyle(io);
    const settled = options.missing ? ` (${leftOut} left out, found with word times or instrumental)` : '';
    io.err(`Looking up ${total} file${total === 1 ? '' : 's'}${settled}; answers stored before are read, not asked for again`);
    counts = await fillFiles(files, {
      ...rest, providers, timeoutMs, delayMs, jobs, signal,
      ...(limit !== undefined ? { limit } : {}),
      cache: stores.cache!,
      ...(stores.prefs ? { prefs: stores.prefs } : {}),
      onNetworkDown: () => { networkGone = true; },
      onFile: (report: FillReport) => {
        finished++;
        recording(id => history.record(id, report));
        seen[report.status]++;
        if (report.failedProviders && report.status !== 'offline' && report.status !== 'failed') {
          shortFiles++;
          for (const provider of report.failedProviders) short.set(provider, (short.get(provider) ?? 0) + 1);
        }
        if (options.verbose || !QUIET_FILL.includes(report.status) || report.failedProviders) {
          line?.clear();
          io.out(style.rich ? fillLine(report, shown(report.file), style) : `${report.status.padEnd(FILL_STATUS_WIDTH)} ${shown(report.file)}${report.detail ? `  (${report.detail})` : ''}`);
        }
        line?.update(() => fillProgress(finished, total, seen, shortFiles, Date.now() - started, errStyle(io)));
      }
    });
    ended = signal.aborted ? 'stopped' : networkGone ? 'offline' : 'done';
  } finally {
    recording(id => history.finish(id, ended));
    line?.clear();
    process.off('SIGINT', interrupted);
    stores.close();
  }
  const parts = FILL_STATUSES.filter(status => counts[status]).map(status => `${counts[status]} ${status}`);
  const stopped = signal.aborted || networkGone;
  io.err(`${stopped ? 'Stopped: ' : ''}${parts.join(', ') || 'no mp3 files'}${parts.length ? ` in ${elapsed(Date.now() - started)}` : ''}`);
  if (shortFiles) {
    const who = [...short].map(([provider, files]) => `${provider} ${files}`).join(', ');
    warn(io, `${shortFiles} file${shortFiles === 1 ? '' : 's'} short of a provider that failed (${who}): run again to ask it again, the rest is read as stored`);
  }
  if (networkGone) warn(io, 'The network looks down, so the run stopped. Run it again once the network is back: what was stored is read, not asked for again');
  return counts.failed || counts.offline ? 1 : 0;
}

export interface HistoryCommandOptions {
  runs?: string;
  // --changes alone is true; with a run, its id
  changes?: string | boolean;
  json?: boolean;
}

const stamp = (at: number) => {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
};

// A count, and how it moved from the run before (shown when it did)
function countCell(count: number, before: number | null, paints: Paint): Cell[] {
  const change = before === null || count === before ? '' : count > before ? `+${count - before}` : `-${before - count}`;
  return [String(count), change ? { text: change, style: paints.dim } : ''];
}

// The runs side by side: what each found by status, by the source shown, by whose words were laid over it, and what
// each provider had; each count with its change from the run before
function historyTable(runs: FillRun[], paints: Paint): string[] {
  const label = (text: string, depth = 0): Cell => depth ? `${'  '.repeat(depth)}${text}` : { text, style: paints.bold };
  const rows: Cell[][] = [];
  const plain = (name: string, values: string[]) => rows.push([label(name), ...values.flatMap(value => [value, ''])]);
  plain('run', runs.map(run => String(run.id)));
  plain('started', runs.map(run => stamp(run.startedAt)));
  plain('sleeve', runs.map(run => run.version));
  plain('ended', runs.map(run => run.ended ?? (run.finishedAt === null ? 'unfinished' : '')));
  const counted = (name: string, depth: number, value: (run: FillRun) => number) => rows.push([
    label(name, depth), ...runs.flatMap((run, at) => countCell(value(run), at ? value(runs[at - 1]) : null, paints))
  ]);
  counted('files', 0, run => run.files);
  const keys = (pick: (run: FillRun) => Record<string, unknown>, order: string[] = []) => {
    const seen = new Set(runs.flatMap(run => Object.keys(pick(run))));
    return [...order.filter(key => seen.has(key)), ...[...seen].filter(key => !order.includes(key)).sort()];
  };
  const section = (title: string, pick: (run: FillRun) => Record<string, number | undefined>, order?: string[]) => {
    const names = keys(pick, order);
    if (!names.length) return;
    rows.push([label(title)]);
    for (const name of names) counted(name, 1, run => pick(run)[name] ?? 0);
  };
  section('status', run => run.counts.status, FILL_STATUSES);
  section('shown from', run => run.counts.source);
  section('words laid over from', run => run.counts.wordsFrom);
  for (const provider of keys(run => run.counts.answers)) {
    section(`${provider} had`, run => run.counts.answers[provider] ?? {}, ANSWER_KINDS);
  }
  return table(rows, { right: runs.flatMap((_, at) => [1 + at * 2]) }).map(line => line.trimEnd());
}

// A file's result in a few words: lines from lrclib, words from netease (laid over lrclib's), none
function described(result: FillResult | null): string {
  if (!result) return 'not looked up';
  if (!result.provider) return result.status;
  return result.wordsFrom ? `${result.status} from ${result.provider} + ${result.wordsFrom}` : `${result.status} from ${result.provider}`;
}

function changeLines(changes: FillChange[], paints: Paint): string[] {
  const moves = new Map<string, number>();
  for (const change of changes) {
    const move = `${change.before?.status ?? 'new'} -> ${change.after?.status ?? 'gone'}`;
    moves.set(move, (moves.get(move) ?? 0) + 1);
  }
  const lines = [...moves].sort((a, b) => b[1] - a[1]).map(([move, count]) => `  ${move}: ${count}`);
  lines.push('');
  for (const line of table(changes.map(change => [
    { text: described(change.before), style: paints.dim }, '->', described(change.after), { text: change.path, style: paints.dim }
  ]))) lines.push(line);
  return lines;
}

// `sleeve cache history`: the last runs of sleeve cache fill side by side; with --changes, the files whose result changed
// from the run before (the last run's, or the one given)
export function cacheHistoryCommand(options: HistoryCommandOptions, io: Io, open: () => FillHistory = () => new FillHistory()): number {
  const count = whole(options.runs, '--runs', 5, 1);
  const history = open();
  try {
    const paints = paint(outStyle(io));
    if (options.changes !== undefined && options.changes !== false) {
      const latest = history.runs(1)[0];
      const id = options.changes === true ? latest?.id : whole(options.changes, '--changes', 0, 1);
      const to = id === undefined ? null : history.run(id);
      if (!to) {
        if (id === undefined) return noRuns(io, options);
        problem(io, `No fill run ${id}: sleeve cache history lists them`);
        return 1;
      }
      const from = history.previous(to.id);
      const changes = from ? history.changes(from.id, to.id) : [];
      if (options.json) {
        io.out(JSON.stringify({ from: from?.id ?? null, to: to.id, changes }, null, 2));
        return 0;
      }
      if (!from) {
        io.out(`Run ${to.id} is the first kept over ${to.paths.join(', ')}: nothing to set it against`);
        return 0;
      }
      io.out(`Run ${to.id} (sleeve ${to.version}, ${stamp(to.startedAt)}) against run ${from.id} (sleeve ${from.version}, ${stamp(from.startedAt)}): ${changes.length} file${changes.length === 1 ? '' : 's'} changed`);
      if (changes.length) for (const line of changeLines(changes, paints)) io.out(line);
      return 0;
    }
    const runs = history.runs(count);
    if (!runs.length) return noRuns(io, options);
    if (options.json) {
      io.out(JSON.stringify({ runs }, null, 2));
      return 0;
    }
    for (const line of historyTable(runs, paints)) io.out(line);
    return 0;
  } finally {
    history.close();
  }
}

function noRuns(io: Io, options: HistoryCommandOptions): number {
  if (options.json) io.out(JSON.stringify(options.changes ? { from: null, to: null, changes: [] } : { runs: [] }, null, 2));
  else io.out('No fill runs kept yet: sleeve cache fill keeps each one');
  return 0;
}
