import { DEFAULT_PROVIDERS, fetchLyrics, queryForFile, type FetchOptions } from './fetchLyrics.ts';
import { networkDown, OFFLINE_STOP_AFTER, OFFLINE_WINDOW_MS } from './tagger.ts';
import { throttledFetch } from './throttle.ts';
import type { LyricsResult } from './types.ts';
import { wordTimed } from './words.ts';

// `sleeve cache fill`: every file looked up as playback would look it up (word times wanted, the file's own lyrics
// first, picks and marks honored), so that the answers are in sleeve.db before the song plays and it shows at once,
// word by word where any source has word times. Files are never written. Answers already stored are read, not asked
// for again, so a run that stops (Ctrl-C, the network gone, a provider's daily limit) picks up where it left off;
// a provider at its daily limit is left out of the lookups and asked on a later run. As in `sleeve tag`, a few files
// are looked up at once (jobs), requests to each service spaced delayMs apart or as its rate limit asks.

export type FillStatus =
  | 'words' // synced lyrics with word times (the source's own, or laid over them from another)
  | 'lines' // synced lyrics without word times
  | 'unsynced' // only plain text
  | 'instrumental'
  | 'none' // nothing that fits, or marked by the user as having none
  | 'offline' // no network to ask a provider over; nothing stored for it
  | 'skipped' // not a track sleeve can look up (no artist or title tag)
  | 'failed'; // the lookup itself failed

export const FILL_STATUSES: FillStatus[] = ['words', 'lines', 'unsynced', 'instrumental', 'none', 'offline', 'skipped', 'failed'];

export interface FillReport {
  file: string;
  status: FillStatus;
  detail?: string;
  // Providers that failed for the file (timed out, a server error): what they would have given is not stored, so a
  // later run asks them again and may find more, word times among them
  failedProviders?: string[];
}

export interface FillOptions extends Pick<FetchOptions, 'providers' | 'timeoutMs' | 'fetch' | 'cache' | 'prefs' | 'userAgent' | 'tags'> {
  // The gap between requests to one service
  delayMs?: number;
  // Files looked up at once
  jobs?: number;
  // Stop after this many files looked up
  limit?: number;
  // Ends the run: no file is started after it, and the lookups under way are cut short, not reported and not stored
  // (the next run asks them again)
  signal?: AbortSignal;
  // Told once when the run stops for want of a network
  onNetworkDown?: () => void;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onFile?: (report: FillReport) => void;
}

export const DEFAULT_FILL_DELAY_MS = 300;
export const DEFAULT_FILL_JOBS = 2;

export async function fillFiles(files: string[], options: FillOptions = {}): Promise<Record<FillStatus, number>> {
  const counts = Object.fromEntries(FILL_STATUSES.map(status => [status, 0])) as Record<FillStatus, number>;
  const now = options.now ?? Date.now;
  const providers = options.providers ?? DEFAULT_PROVIDERS;
  const limits = providers.flatMap(provider => provider.rateLimit ? [provider.rateLimit] : []);
  const fetch = throttledFetch(options.fetch ?? globalThis.fetch, {
    gapMs: options.delayMs ?? DEFAULT_FILL_DELAY_MS, limits, now, ...(options.sleep ? { sleep: options.sleep } : {})
  });
  const jobs = Math.max(1, options.jobs ?? DEFAULT_FILL_JOBS);
  const count = Math.min(files.length, options.limit ?? files.length);
  // Reports by file, held until the ones before them are in; null for a file not reported
  const done: Array<FillReport | null> = [];
  let reported = 0;
  let started = 0;
  let failure: { error: unknown } | null = null;
  let offlineAt: number[] = [];
  let networkGone = false;
  const noteOffline = () => {
    const at = now();
    offlineAt = [...offlineAt.filter(earlier => at - earlier <= OFFLINE_WINDOW_MS), at];
    if (networkGone || offlineAt.length < OFFLINE_STOP_AFTER) return;
    networkGone = true;
    options.onNetworkDown?.();
  };
  const flush = () => {
    for (; reported < started && done[reported] !== undefined; reported++) {
      const report = done[reported];
      if (!report) continue;
      counts[report.status]++;
      options.onFile?.(report);
    }
  };
  const more = () => started < count && !options.signal?.aborted && !failure && !networkGone;
  const worker = async () => {
    while (more()) {
      const index = started++;
      try {
        const report = await fillFile(files[index], { ...options, providers, fetch });
        // Interrupted: the lookup was cut short, so it says nothing; the next run asks again
        const counted = !options.signal?.aborted;
        done[index] = counted ? report : null;
        if (counted && report.status === 'offline') noteOffline();
      } catch (error) {
        done[index] = null;
        failure ??= { error };
      }
      try {
        flush();
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  if (failure) throw (failure as { error: unknown }).error;
  return counts;
}

async function fillFile(file: string, options: FillOptions & { fetch: typeof fetch }): Promise<FillReport> {
  const report = (status: FillStatus, detail?: string): FillReport => ({ file, status, ...(detail ? { detail } : {}) });
  let query;
  try {
    query = await queryForFile(file, {}, options.tags);
  } catch (error) {
    return report('skipped', (error as Error).message);
  }
  const { providers, timeoutMs, fetch, cache, prefs, userAgent, tags, signal } = options;
  let result: LyricsResult;
  try {
    result = await fetchLyrics(query, {
      providers: providers!, fetch,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}), ...(cache ? { cache } : {}), ...(prefs ? { prefs } : {}),
      ...(userAgent ? { userAgent } : {}), ...(tags ? { tags } : {}), ...(signal ? { signal } : {})
    });
  } catch (error) {
    return report('failed', (error as Error).message);
  }
  const errors = result.errors.filter(error => error.provider !== 'prefs');
  if (networkDown(errors, providers!.filter(provider => !provider.local).map(provider => provider.name))) return report('offline', `no network: ${errors.filter(error => error.offline).map(error => error.provider).join(', ')}`);
  const problems = errors.map(error => `${error.provider} failed: ${error.message}`);
  const failed = [...new Set(errors.map(error => error.provider))];
  const classified = classify(result, problems, report);
  return failed.length ? { ...classified, failedProviders: failed } : classified;
}

export function classify(result: LyricsResult, problems: string[], report: (status: FillStatus, detail?: string) => FillReport): FillReport {
  const detail = (...parts: Array<string | null | undefined>) => [...parts, ...problems].filter(Boolean).join('; ') || undefined;
  if (result.marked) return report(result.marked === 'instrumental' ? 'instrumental' : 'none', detail('marked by you'));
  const best = result.best;
  if (!best) return report('none', detail());
  const source = best.id !== undefined ? `${best.provider} ${best.id}` : best.provider;
  if (best.lyrics.instrumental) return report('instrumental', detail(source));
  if (!best.lyrics.synced) return report('unsynced', detail(source));
  const worded = wordTimed(best.lyrics);
  if (!worded) return report('lines', detail(source));
  return report('words', detail(source, best.wordsFrom ? `words from ${best.wordsFrom.provider}` : null));
}
