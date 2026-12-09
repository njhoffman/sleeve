import path from 'node:path';
import { LyricsCache } from '../core/cache.ts';
import { DEFAULT_TIMEOUT_MS, type FetchOptions } from '../core/fetchLyrics.ts';
import { DEFAULT_FILL_DELAY_MS, DEFAULT_FILL_JOBS, FILL_STATUSES, fillFiles, type FillReport, type FillStatus } from '../core/fill.ts';
import { listMp3s } from '../core/tagger.ts';
import { configuredLimits } from '../core/providers/musixmatch.ts';
import { ProviderQuota, utcDay, type QuotaBlock } from '../core/quota.ts';
import { done, errStyle, outStyle, parseDuration, pickProviders, warn, type Io } from './lyrics.ts';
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
  for (const provider of [...new Set([...Object.keys(calls), ...Object.keys(blocked)])].sort()) {
    const kinds = calls[provider] ?? {};
    const total = Object.values(kinds).reduce((sum, count) => sum + count, 0);
    const parts = Object.entries(kinds).map(([kind, count]) => `${count} ${kind}`).join(', ');
    const limits = provider === 'musixmatch' ? configuredLimits() : null;
    const of = limits ? ` (limits ${limits.dailyCalls}, ${limits.dailyLyricsCalls} lyrics)` : '';
    lines.push(`  ${provider} today: ${total} calls${parts ? `: ${parts}` : ''}${of}`);
    if (blocked[provider]) lines.push(`  ${provider} left out until ${utc(blocked[provider].until)}: ${blocked[provider].reason}`);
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

// `sleeve cache fill <paths...>`: each mp3 looked up as playback would, its answers stored (src/core/fill.ts). One
// line per file that failed or that a provider failed for (every file with --verbose), then the counts, and how many
// files are short of a provider's answer. Resolves to 1 when a file failed, else 0.
export async function cacheFillCommand(paths: string[], options: FillCommandOptions, io: Io, given: FetchOptions & { signal?: AbortSignal; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> } = {}): Promise<number> {
  const delayMs = whole(options.delay, '--delay', DEFAULT_FILL_DELAY_MS);
  const jobs = whole(options.jobs, '--jobs', DEFAULT_FILL_JOBS, 1);
  const limit = options.limit === undefined ? undefined : whole(options.limit, '--limit', 0);
  const timeoutMs = options.timeout ? parseDuration(options.timeout) : DEFAULT_TIMEOUT_MS;
  const providers = forBatch(pickProviders(options.providers)!);
  const files = await listMp3s(paths);
  const base = paths.length === 1 ? path.resolve(paths[0]) : process.cwd();
  const shown = (file: string) => {
    const relative = path.relative(base, path.resolve(file));
    return relative && !relative.startsWith('..') ? relative : file;
  };
  const stores = openStores({ cache: true, prefs: options.prefs !== false }, given);
  const started = Date.now();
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
  let counts: Record<FillStatus, number>;
  let networkGone = false;
  // Files a provider failed for: found what the others had, short of its answer
  const short = new Map<string, number>();
  let shortFiles = 0;
  try {
    const seen = Object.fromEntries(FILL_STATUSES.map(status => [status, 0])) as Record<FillStatus, number>;
    let finished = 0;
    const style = outStyle(io);
    io.err(`Looking up ${total} file${total === 1 ? '' : 's'}; answers stored before are read, not asked for again`);
    counts = await fillFiles(files, {
      ...rest, providers, timeoutMs, delayMs, jobs, signal,
      ...(limit !== undefined ? { limit } : {}),
      cache: stores.cache!,
      ...(stores.prefs ? { prefs: stores.prefs } : {}),
      onNetworkDown: () => { networkGone = true; },
      onFile: (report: FillReport) => {
        finished++;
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
  } finally {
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
