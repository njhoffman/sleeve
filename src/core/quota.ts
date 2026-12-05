import { openShared, type SleeveDatabase } from './db.ts';

// How many calls each online provider was sent today (a UTC day), by kind, and which providers are not to be asked
// until a time: a provider whose daily limit is used up, by sleeve's own count or by the service's answer, is left out
// of lookups until the next UTC day, so lookups go on without it and nothing it would answer is stored as "none".
// sleeve.db holds both, so `sleeve tag`, `sleeve lyrics` and sleeved count together.

export interface QuotaLimits {
  // Calls in all
  total?: number;
  // Calls of the kind taken
  kind?: number;
}

export interface QuotaBlock {
  until: number;
  reason: string;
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

export class ProviderQuota {
  private database: SleeveDatabase;
  private owned: boolean;
  private now: () => number;

  constructor(source: string | SleeveDatabase, { now = Date.now }: { now?: () => number } = {}) {
    ({ database: this.database, owned: this.owned } = openShared(source));
    this.now = now;
  }

  private get db() {
    return this.database.db;
  }

  // Why the provider is not to be asked now, or null
  blocked(provider: string): QuotaBlock | null {
    const row = this.db.prepare('SELECT until, reason FROM provider_blocks WHERE provider = ?').get(provider) as { until: number; reason: string } | undefined;
    return row && row.until > this.now() ? { until: row.until, reason: row.reason } : null;
  }

  // Leaves the provider out until the next UTC day; returns the error to throw
  exhaust(provider: string, reason: string): QuotaExhausted {
    const until = nextUtcDay(this.now());
    this.db.prepare('INSERT INTO provider_blocks (provider, until, reason) VALUES (?, ?, ?) ON CONFLICT (provider) DO UPDATE SET until = excluded.until, reason = excluded.reason')
      .run(provider, until, reason);
    return new QuotaExhausted(provider, until, reason);
  }

  // Counts a call about to be sent; throws QuotaExhausted instead when it would pass a limit (or the provider is blocked)
  take(provider: string, kind: string, limits: QuotaLimits = {}): void {
    const block = this.blocked(provider);
    if (block) throw new QuotaExhausted(provider, block.until, block.reason);
    const day = utcDay(this.now());
    // Checked and counted in one transaction, so two processes cannot both take the last call; the block is written after it
    const over = this.database.transaction(() => {
      const rows = this.db.prepare('SELECT kind, calls FROM provider_calls WHERE day = ? AND provider = ?').all(day, provider) as Array<{ kind: string; calls: number }>;
      const total = rows.reduce((sum, row) => sum + row.calls, 0);
      const ofKind = rows.find(row => row.kind === kind)?.calls ?? 0;
      if (limits.total !== undefined && total >= limits.total) return `${provider}'s daily limit of ${limits.total} calls is used up`;
      if (limits.kind !== undefined && ofKind >= limits.kind) return `${provider}'s daily limit of ${limits.kind} ${kind} calls is used up`;
      this.db.prepare('INSERT INTO provider_calls (day, provider, kind, calls) VALUES (?, ?, ?, 1) ON CONFLICT (day, provider, kind) DO UPDATE SET calls = calls + 1')
        .run(day, provider, kind);
      return null;
    });
    if (over) throw this.exhaust(provider, over);
  }

  // The calls of a day (today by default), by provider and kind
  usage(day: string = utcDay(this.now())): ProviderUsage[] {
    return this.db.prepare('SELECT provider, kind, calls FROM provider_calls WHERE day = ? ORDER BY provider, kind').all(day) as unknown as ProviderUsage[];
  }

  // The blocks still in force, by provider
  blocks(): Record<string, QuotaBlock> {
    const rows = this.db.prepare('SELECT provider, until, reason FROM provider_blocks WHERE until > ?').all(this.now()) as Array<{ provider: string; until: number; reason: string }>;
    return Object.fromEntries(rows.map(row => [row.provider, { until: row.until, reason: row.reason }]));
  }

  close(): void {
    if (this.owned) this.database.close();
  }
}
