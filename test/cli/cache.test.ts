import { expect } from 'chai';
import { FOUND_TTL_MS, LyricsCache } from '../../src/core/cache.ts';
import { cacheClearCommand } from '../../src/cli/cache.ts';
import type { Candidate } from '../../src/core/types.ts';

describe('sleeve cache clear', () => {
  const candidate: Candidate = {
    provider: 'lrclib', id: '1', track: { artist: 'A', title: 'T', durationMs: 200_000 },
    lyrics: { synced: true, instrumental: false, lines: [{ time: 1000, text: 'x' }] }
  };

  it('removes only the answers past their time with --expired, by provider too', () => {
    let time = 1_000_000;
    const cache = new LyricsCache(':memory:', { now: () => time });
    cache.put('lrclib', { artist: 'A', title: 'Old', durationMs: 200_000 }, []);
    cache.put('netease', { artist: 'A', title: 'Old', durationMs: 200_000 }, []);
    // Lyrics for another song, which no scoring takes now: kept, as a later one may
    cache.put('netease', { artist: 'A', title: 'Refused', durationMs: 200_000 }, [candidate]);
    time += FOUND_TTL_MS + 1;
    cache.put('lrclib', { artist: 'A', title: 'New', durationMs: 200_000 }, [candidate]);
    const out: string[] = [];
    const io = { out: (text: string) => out.push(text), err: (text: string) => out.push(text) };
    // Left open between runs: the command closes what it opens, so it is handed one that ignores close
    const open = () => Object.assign(Object.create(cache) as LyricsCache, { close: () => {} });
    expect(cacheClearCommand({ expired: true, provider: 'NetEase' }, io, open)).to.equal(0);
    expect(cacheClearCommand({ expired: true }, io, open)).to.equal(0);
    expect(out.map(line => line.replace(/\x1b\[[0-9;]*m/g, ''))).to.deep.equal(['Removed 1 expired answers from netease', 'Removed 1 expired answers']);
    expect(cache.stats().answers).to.equal(2);
    cache.close();
  });
});
