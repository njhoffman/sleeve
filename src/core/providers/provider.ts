import type { ProviderQuota } from '../quota.ts';
import type { Candidate, TrackQuery } from '../types.ts';
import type { TagReader } from '../tags/reader.ts';

// What every provider is given: the HTTP client (fetch, replaced in tests), the signal that ends its turn
// (the per-provider timeout, or the caller giving up), the user agent online services ask for, and the tag
// reader for providers that look inside local files.
export interface ProviderContext {
  fetch: typeof fetch;
  signal: AbortSignal;
  userAgent: string;
  tags: TagReader;
  // Counts the calls sent and keeps daily limits (sleeve.db's, through the cache), when the lookup has a cache
  quota?: ProviderQuota;
  // false when the lookup does not want word times (sleeve tag): a provider may skip requests made only for them, and
  // then calls partial()
  words?: boolean;
  // Says the answer is short of what the provider would give: requests skipped (words: false), or one that failed (the
  // error given), whose answer is still returned. Such an answer is used but not stored, so the next lookup asks again;
  // a failure is reported with the lookup's errors.
  partial?: (error?: unknown) => void;
  // Milliseconds left before signal fires for the lookup's timeout (waits for a turn at a throttled fetch not counted):
  // a provider with a request that only adds to an answer it holds can bound that request by it, and keep the answer
  timeLeft?: () => number;
}

// A source of lyrics. search() returns every candidate it has for the query, unscored, and [] when it has
// none or the query is not for it (an online-only track for a local provider). It throws on failures
// (network, a service error), which the caller reports without stopping the other providers.
export interface Provider {
  name: string;
  // Local providers are cheap and authoritative: they run first and need no network
  local: boolean;
  search(query: TrackQuery, context: ProviderContext): Promise<Candidate[]>;
  // What the service asks of clients that send many requests (a library run): the least time between two
  // requests to its host, and whether they go one at a time
  rateLimit?: RateLimit;
  // It can give word times: asked for them when the lyrics shown are synced without words (src/core/words.ts)
  words?: boolean;
  // Why it cannot be asked now (no API key), or null when it can: a provider that cannot is left out of the lookup,
  // neither asked, stored nor reported, so the answers it would have given are not stored as "none"
  unavailable?(): string | null;
}

export interface RateLimit {
  host: string;
  gapMs: number;
  serial: boolean;
}

export class ProviderHttpError extends Error {
  status: number;

  constructor(provider: string, status: number, detail: string) {
    super(`${provider} answered ${status}${detail ? `: ${detail}` : ''}`);
    this.status = status;
  }
}

// What fetch's failure says when this machine has no way out, as opposed to a service that refuses or does not answer: no
// name resolved, no route. fetch wraps the system's error in cause; with several addresses to try, cause holds them all.
const NO_NETWORK = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH']);

export function networkDown(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string; errors?: Array<{ code?: string }> } } | null)?.cause;
  return [cause?.code, ...(cause?.errors ?? []).map(each => each.code)].some(code => code !== undefined && NO_NETWORK.has(code));
}
