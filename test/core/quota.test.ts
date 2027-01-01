import { expect } from 'chai';
import { SleeveDatabase } from '../../src/core/db.ts';
import { nextUtcDay, ProviderQuota, QuotaExhausted, utcDay } from '../../src/core/quota.ts';

describe('provider quota', () => {
  it('counts calls per UTC day and kind, and starts each day over', () => {
    let now = Date.UTC(2026, 11, 4, 23, 59);
    const quota = new ProviderQuota(':memory:', { now: () => now });
    quota.take('musixmatch', 'matcher');
    quota.take('musixmatch', 'lyrics');
    quota.take('musixmatch', 'lyrics');
    quota.take('lrclib', 'get');
    expect(quota.usage()).to.deep.equal([
      { provider: 'lrclib', kind: 'get', calls: 1 },
      { provider: 'musixmatch', kind: 'lyrics', calls: 2 },
      { provider: 'musixmatch', kind: 'matcher', calls: 1 }
    ]);
    now = Date.UTC(2026, 11, 5, 0, 1);
    expect(quota.usage()).to.deep.equal([]);
    expect(quota.usage('2026-12-04')).to.have.length(3);
    quota.close();
  });

  it('stops at a limit of the kind for that kind alone, and at the limit in all for every call, until the next UTC day', () => {
    let now = Date.UTC(2026, 11, 4, 12);
    const quota = new ProviderQuota(':memory:', { now: () => now });
    quota.take('p', 'a', { total: 3, kind: 1 });
    expect(() => quota.take('p', 'a', { total: 3, kind: 1 })).to.throw(QuotaExhausted, 'p\'s daily limit of 1 a calls is used up; not asked again until 2026-12-05 00:00 UTC');
    // Its calls of the kind are blocked now; the others go on
    expect(() => quota.take('p', 'a')).to.throw(QuotaExhausted);
    quota.take('p', 'b');
    expect(quota.blocked('p')).to.equal(null);
    expect(quota.blocked('p', 'a')).to.deep.equal({ until: Date.UTC(2026, 11, 5), reason: 'p\'s daily limit of 1 a calls is used up', kind: 'a' });
    expect(quota.blocks()).to.deep.equal({ 'p/a': { until: Date.UTC(2026, 11, 5), reason: 'p\'s daily limit of 1 a calls is used up', kind: 'a' } });
    // The refused calls were not counted
    expect(quota.usage()).to.deep.equal([{ provider: 'p', kind: 'a', calls: 1 }, { provider: 'p', kind: 'b', calls: 1 }]);
    now = Date.UTC(2026, 11, 5);
    expect(quota.blocked('p', 'a')).to.equal(null);
    quota.take('p', 'b', { total: 2 });
    quota.take('p', 'b', { total: 2 });
    expect(() => quota.take('p', 'b', { total: 2 })).to.throw('p\'s daily limit of 2 calls is used up');
    // The limit in all blocks every kind
    expect(() => quota.take('p', 'c')).to.throw(QuotaExhausted);
    expect(quota.blocked('p', 'c')).to.deep.equal({ until: Date.UTC(2026, 11, 6), reason: 'p\'s daily limit of 2 calls is used up' });
    quota.close();
  });

  it('stops short of the share kept for others without blocking them', () => {
    const quota = new ProviderQuota(':memory:', { now: () => Date.UTC(2026, 11, 4, 12) });
    for (let call = 0; call < 3; call++) quota.take('p', 'lyrics', { total: 100, kind: 4, keep: 0.25 });
    expect(() => quota.take('p', 'lyrics', { total: 100, kind: 4, keep: 0.25 })).to.throw(QuotaExhausted, 'the rest of p\'s daily lyrics calls is kept for lyrics lookups');
    expect(quota.blocks()).to.deep.equal({});
    // A lookup, keeping nothing, takes the last one
    quota.take('p', 'lyrics', { total: 100, kind: 4 });
    expect(() => quota.take('p', 'lyrics', { total: 100, kind: 4 })).to.throw('p\'s daily limit of 4 lyrics calls is used up');
    quota.close();
  });

  it('spaces every process\'s calls by the gap, each taking the next turn', () => {
    const database = new SleeveDatabase(':memory:');
    const one = new ProviderQuota(database);
    const two = new ProviderQuota(database);
    expect([one.pace('m', 300, 1000), two.pace('m', 300, 1000), one.pace('m', 300, 1100), one.pace('other', 300, 1100)]).to.deep.equal([0, 300, 500, 0]);
    expect(two.pace('m', 300, 5000)).to.equal(0);
    database.close();
  });

  it('is shared by everything that opens the same database', () => {
    const database = new SleeveDatabase(':memory:');
    const one = new ProviderQuota(database);
    const two = new ProviderQuota(database);
    one.exhaust('musixmatch', 'told so');
    expect(two.blocked('musixmatch')).to.include({ reason: 'told so' });
    two.close();
    database.close();
  });

  it('works in UTC days', () => {
    expect(utcDay(Date.UTC(2026, 11, 31, 23, 59))).to.equal('2026-12-31');
    expect(nextUtcDay(Date.UTC(2026, 11, 31, 5))).to.equal(Date.UTC(2027, 0, 1));
  });

  it('takes a turn left far ahead by a clock since set back as none', () => {
    const quota = new ProviderQuota(':memory:');
    quota.pace('m', 300, 3_600_000);
    expect(quota.pace('m', 300, 1000)).to.equal(0);
    expect(quota.pace('m', 300, 1000)).to.equal(300);
    quota.close();
  });
});
