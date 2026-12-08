import { LyricsCache } from '../core/cache.ts';
import { configuredLimits } from '../core/providers/musixmatch.ts';
import { ProviderQuota, utcDay, type QuotaBlock } from '../core/quota.ts';
import { done, outStyle, type Io } from './lyrics.ts';
import { gradientBar, paint, percent, table, type Cell } from './style.ts';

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
