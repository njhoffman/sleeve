import { openShared, type SleeveDatabase } from './db.ts';

// How many calls each online provider was sent today (a UTC day), by kind, and which providers, or which kinds of their
// calls, are not to be asked until a time: a limit of all calls used up, by sleeve's own count or by the service's
// answer, leaves the provider out until the next UTC day; a limit of one kind (Musixmatch's lyrics calls) leaves out
// only that kind, so its other calls (`sleeve musixmatch`'s catalogue calls) go on. Lookups need lyrics calls, so they
// leave out a provider whose lyrics calls are blocked; they go on without it and nothing it would answer is stored as
// "none". sleeve.db holds all of it, and when each provider may be sent its next call (pace), so `sleeve tag`,
// `sleeve lyrics`, `sleeve musixmatch` and sleeved count and keep their pace together.

export interface QuotaLimits {
  // Calls in all
  total?: number;
  // Calls of the kind taken
  kind?: number;
  // The share of each limit (0 to 1) left for others: the caller stops short of it, without blocking anyone (sleeve
  // musixmatch leaves the lookups their lyrics calls)
  keep?: number;
}

export interface QuotaBlock {
  until: number;
  reason: string;
  // The kind of calls left out; absent when it is all of them
  kind?: string;
}

export interface ProviderUsage {
  provider: string;
  kind: string;
  calls: number;
}

export class QuotaExhausted extends Error {
  readonly provider: string;
  readonly until: number;
  constructor(provider: string, until: number, reason: string) {
    super(`${reason}; not asked again until ${new Date(until).toISOString().replace(/:\d\d\.\d+Z$/, ' UTC').replace('T', ' ')}`);
    this.name = 'QuotaExhausted';
    this.provider = provider;
    this.until = until;
  }
}

export function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

// The next UTC midnight after at
export function nextUtcDay(at: number): number {
  const day = new Date(at);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1);
}

// A turn further ahead than this was given by a clock since set back: no queue of calls is that long
const STALE_TURN_MS = 60_000;

export class ProviderQuota {
  private database: SleeveDatabase;
  private owned: boolean;
  private now: () => number;
  private wall: () => number;

  // now tells the day (and the blocks' times); wall the pace
  constructor(source: string | SleeveDatabase, { now = Date.now, wall = Date.now }: { now?: () => number; wall?: () => number } = {}) {
    ({ database: this.database, owned: this.owned } = openShared(source));
    this.now = now;
    this.wall = wall;
  }

  private get db() {
    return this.database.db;
  }

  // Why the provider's calls of the kind (or with none, all its calls) are not to be sent now, or null: a block of all
  // its calls first
  blocked(provider: string, kind = ''): QuotaBlock | null {
    const rows = this.db.prepare('SELECT kind, until, reason FROM provider_blocks WHERE provider = ? AND kind IN (\'\', ?) AND until > ? ORDER BY kind')
      .all(provider, kind, this.now()) as Array<{ kind: string; until: number; reason: string }>;
    const [row] = rows;
    return row ? { until: row.until, reason: row.reason, ...(row.kind ? { kind: row.kind } : {}) } : null;
  }

  // Leaves the provider's calls of the kind (all of them by default) out until the next UTC day, or for forMs; returns the
  // error to throw
  exhaust(provider: string, reason: string, { kind = '', forMs }: { kind?: string; forMs?: number } = {}): QuotaExhausted {
    const until = forMs === undefined ? nextUtcDay(this.now()) : this.now() + forMs;
    this.db.prepare('INSERT INTO provider_blocks (provider, kind, until, reason) VALUES (?, ?, ?, ?) ON CONFLICT (provider, kind) DO UPDATE SET until = excluded.until, reason = excluded.reason')
      .run(provider, kind, until, reason);
    return new QuotaExhausted(provider, until, reason);
  }

  // How long to wait before sending the provider a call, gapMs after the last one any process was given, holding the
  // turn it waits for: a process asking at the same time gets the next one. By the wall clock, not the one that tells the day.
  pace(provider: string, gapMs: number, now: number = this.wall()): number {
    return this.database.transaction(() => {
      const row = this.db.prepare('SELECT next_at FROM provider_pace WHERE provider = ?').get(provider) as { next_at: number } | undefined;
      const next = row?.next_at ?? 0;
      const at = next > now + STALE_TURN_MS + gapMs ? now : Math.max(now, next);
      this.db.prepare('INSERT INTO provider_pace (provider, next_at) VALUES (?, ?) ON CONFLICT (provider) DO UPDATE SET next_at = excluded.next_at')
        .run(provider, at + gapMs);
      return at - now;
    });
  }

  // Counts a call about to be sent; throws QuotaExhausted instead when it would pass a limit (or its calls are blocked).
  // A limit reached blocks the provider (all its calls, or those of the kind); the share kept for others (limits.keep)
  // stops this call alone.
  take(provider: string, kind: string, limits: QuotaLimits = {}): void {
    const block = this.blocked(provider, kind);
    if (block) throw new QuotaExhausted(provider, block.until, block.reason);
    const day = utcDay(this.now());
    // Checked and counted in one transaction, so two processes cannot both take the last call; the block is written after it
    const over = this.database.transaction(() => {
      const rows = this.db.prepare('SELECT kind, calls FROM provider_calls WHERE day = ? AND provider = ?').all(day, provider) as Array<{ kind: string; calls: number }>;
      const total = rows.reduce((sum, row) => sum + row.calls, 0);
      const ofKind = rows.find(row => row.kind === kind)?.calls ?? 0;
      if (limits.total !== undefined && total >= limits.total) return { reason: `${provider}'s daily limit of ${limits.total} calls is used up`, kind: '' };
      if (limits.kind !== undefined && ofKind >= limits.kind) return { reason: `${provider}'s daily limit of ${limits.kind} ${kind} calls is used up`, kind };
      const keep = limits.keep ?? 0;
      const kept = (limit: number | undefined, used: number) => keep > 0 && limit !== undefined && used >= Math.floor(limit * (1 - keep));
      if (kept(limits.total, total) || kept(limits.kind, ofKind)) return { reason: `the rest of ${provider}'s daily ${kept(limits.kind, ofKind) ? `${kind} ` : ''}calls is kept for lyrics lookups`, kept: true };
      this.db.prepare('INSERT INTO provider_calls (day, provider, kind, calls) VALUES (?, ?, ?, 1) ON CONFLICT (day, provider, kind) DO UPDATE SET calls = calls + 1')
        .run(day, provider, kind);
      return null;
    });
    if (over?.kept) throw new QuotaExhausted(provider, nextUtcDay(this.now()), over.reason);
    if (over) throw this.exhaust(provider, over.reason, { kind: over.kind });
  }

  // The calls of a day (today by default), by provider and kind
  usage(day: string = utcDay(this.now())): ProviderUsage[] {
    return this.db.prepare('SELECT provider, kind, calls FROM provider_calls WHERE day = ? ORDER BY provider, kind').all(day) as unknown as ProviderUsage[];
  }

  // The blocks still in force, by provider for a block of all its calls, by provider/kind for one of a kind
  blocks(): Record<string, QuotaBlock> {
    const rows = this.db.prepare('SELECT provider, kind, until, reason FROM provider_blocks WHERE until > ? ORDER BY provider, kind').all(this.now()) as Array<{ provider: string; kind: string; until: number; reason: string }>;
    return Object.fromEntries(rows.map(row => [row.kind ? `${row.provider}/${row.kind}` : row.provider, { until: row.until, reason: row.reason, ...(row.kind ? { kind: row.kind } : {}) }]));
  }

  close(): void {
    if (this.owned) this.database.close();
  }
}
