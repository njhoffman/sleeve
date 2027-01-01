import { expect } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defaultDatabasePath, FOUND_TTL_MS, LyricsCache, nextBatch, NOT_FOUND_TTL_MS } from '../../src/core/cache.ts';
import { trackMatch } from '../../src/core/db.ts';
import type { Candidate } from '../../src/core/types.ts';

const candidate: Candidate = {
  provider: 'lrclib', id: '1', track: { artist: 'Radiohead', title: 'Airbag', durationMs: 284_000 },
  lyrics: { synced: true, instrumental: false, lines: [{ time: 1000, text: 'In the next world war' }] }
};

describe('LyricsCache', () => {
  let time: number, cache: LyricsCache;
  beforeEach(() => {
    time = 1_000_000;
    cache = new LyricsCache(':memory:', { now: () => time });
  });
  afterEach(() => cache.close());

  const query = { artist: 'Radiohead', title: 'Airbag', durationMs: 284_400 };

  it('returns a stored answer for the same track: normalized names, a duration within 2 seconds', () => {
    cache.put('lrclib', query, [candidate]);
    expect(cache.get('lrclib', { artist: 'radiohead', title: 'Airbag (Remastered)', durationMs: 286_000 })).to.deep.equal({ candidates: [candidate], fetchedAt: 1_000_000 });
    expect(cache.get('lrclib', { ...query, durationMs: 287_000 })).to.equal(null);
    expect(cache.get('lrclib', { artist: 'Radiohead', title: 'Airbag' })).to.equal(null);
    expect(cache.get('other', query)).to.equal(null);
  });

  it('keeps durationless answers apart from timed ones', () => {
    cache.put('lrclib', { artist: 'Radiohead', title: 'Airbag' }, [candidate]);
    expect(cache.get('lrclib', { artist: 'Radiohead', title: 'Airbag' })?.candidates).to.have.length(1);
    expect(cache.get('lrclib', query)).to.equal(null);
  });

  it('expires "none" answers after a week and found ones after half a year', () => {
    cache.put('lrclib', query, []);
    cache.put('other', query, [candidate]);
    time += NOT_FOUND_TTL_MS;
    expect(cache.get('lrclib', query)).to.deep.equal({ candidates: [], fetchedAt: 1_000_000 });
    time += 1;
    expect(cache.get('lrclib', query)).to.equal(null);
    expect(cache.get('other', query)).to.not.equal(null);
    time = 1_000_000 + FOUND_TTL_MS + 1;
    expect(cache.get('other', query)).to.equal(null);
  });

  it('keeps an answer whose every candidate is the wrong song, length or script a week, as one with none', () => {
    const wrongSong = { ...candidate, track: { ...candidate.track, artist: 'Someone Else', title: 'Other Song' } };
    const wrongLength = { ...candidate, track: { ...candidate.track, durationMs: 200_000 } };
    const cyrillic = { ...candidate, track: { ...candidate.track, title: 'Эйрбэг' } };
    cache.put('lrclib', query, [wrongSong, wrongLength, cyrillic]);
    cache.put('other', query, [wrongSong, candidate]);
    expect(cache.stats().byProvider).to.deep.equal({ lrclib: { found: 0, notFound: 1 }, other: { found: 1, notFound: 0 } });
    time += NOT_FOUND_TTL_MS + 1;
    expect(cache.get('lrclib', query)).to.equal(null);
    expect(cache.get('other', query)).to.not.equal(null);
  });

  it('takes found answers stored before their candidates were scored for none, by their stored names', () => {
    cache.put('lrclib', query, [candidate]);
    cache.put('other', query, [candidate]);
    // As 0.98.0 stored it: found for having candidates at all
    cache.database.db.prepare("UPDATE answers SET found = 1, candidates = ? WHERE provider = 'other'").run(JSON.stringify([{ ...candidate, track: { artist: 'Someone Else', title: 'Other Song' } }]));
    expect(cache.stats().byProvider).to.deep.equal({ lrclib: { found: 1, notFound: 0 }, other: { found: 0, notFound: 1 } });
    time += NOT_FOUND_TTL_MS + 1;
    expect(cache.get('lrclib', query)).to.not.equal(null);
    expect(cache.get('other', query)).to.equal(null);
  });

  it('never deletes lyrics the scoring refuses: they are passed over, asked for again, and found again when it takes them', () => {
    cache.put('musixmatch', query, [candidate]);
    cache.put('lrclib', query, []);
    // A scoring that refuses them, as a mistake in a new version would: here, by the name they are stored under
    const named = (title: string) => cache.database.db.prepare("UPDATE answers SET title_key = ? WHERE provider = 'musixmatch'").run(title);
    named('something else');
    time += NOT_FOUND_TTL_MS + 1;
    // Only the answer with no candidate goes
    expect(cache.prune()).to.equal(1);
    expect(cache.stats().byProvider).to.deep.equal({ musixmatch: { found: 0, notFound: 1 } });
    expect(cache.clear({ expiredOnly: true })).to.equal(0);
    expect(cache.get('musixmatch', { ...query, title: 'something else' }, { anyAge: true })).to.equal(null);
    // The next version puts it right
    named('airbag');
    expect(cache.reassess()).to.equal(1);
    expect(cache.get('musixmatch', query)?.candidates).to.deep.equal([candidate]);
  });

  it('gives another answer that matches when the closest is past its time', () => {
    const wrong = { ...candidate, track: { ...candidate.track, title: 'Other Song' } };
    cache.put('lrclib', query, [wrong]);
    time += NOT_FOUND_TTL_MS + 1;
    // Stored for a length too far from the first to replace it, and near enough to one between them
    cache.put('lrclib', { ...query, durationMs: query.durationMs + 3000 }, [{ ...candidate, track: { ...candidate.track, durationMs: query.durationMs + 3000 } }]);
    expect(cache.stats().answers).to.equal(2);
    expect(cache.get('lrclib', { ...query, durationMs: query.durationMs + 1400 })?.candidates[0].track.title).to.equal(candidate.track.title);
  });

  it('reassesses in batches once per sleeve version, as sleeved prunes after listening', async () => {
    const stale = [{ ...candidate, track: { artist: 'Someone Else', title: 'Other Song' } }];
    for (const title of ['One', 'Two', 'Three', 'Four', 'Five']) cache.put('lrclib', { ...query, title }, [{ ...candidate, track: { ...candidate.track, title } }]);
    const stored = () => cache.stats().byProvider.lrclib;
    // Three of them stored before their candidates were scored
    cache.database.db.prepare("UPDATE answers SET found = 1, candidates = ? WHERE title_key IN ('one', 'three', 'five')").run(JSON.stringify(stale));
    time += NOT_FOUND_TTL_MS + 1;
    // And one that never had any, past its week: all that is deleted
    cache.put('lrclib', { ...query, title: 'Six' }, []);
    time += NOT_FOUND_TTL_MS + 1;
    expect(await cache.prunePaced('1.0.0', { batch: 2 })).to.equal(1);
    expect(cache.assessedBy()).to.equal('1.0.0');
    expect(stored()).to.deep.equal({ found: 2, notFound: 3 });
    // The same version reads no answer again: one made unshowable now stays found
    cache.database.db.prepare("UPDATE answers SET candidates = ? WHERE title_key = 'two'").run(JSON.stringify(stale));
    expect(await cache.prunePaced('1.0.0')).to.equal(0);
    expect(cache.database.db.prepare("SELECT found FROM answers WHERE title_key = 'two'").get()).to.deep.equal({ found: 1 });
    // Stopping as sleeved does leaves the version unrecorded, for the next start
    expect(await cache.prunePaced('1.1.0', { stopped: () => true })).to.equal(0);
    expect(cache.assessedBy()).to.equal('1.0.0');
    // A new version reads them again: that one is none now, and kept
    expect(await cache.prunePaced('1.1.0')).to.equal(0);
    expect(stored()).to.deep.equal({ found: 1, notFound: 4 });
  });

  it('sizes the batches it reassesses by how long the last took, from one answer to the most', () => {
    expect(nextBatch(5, 1)).to.equal(10);
    expect(nextBatch(100, 30)).to.equal(50);
    expect(nextBatch(10, 1000)).to.equal(1);
    expect(nextBatch(150, 0)).to.equal(200);
    expect(nextBatch(2, 0, 2)).to.equal(2);
  });

  it('keeps an answer for a band joined by "&" whose lyrics say "and", and the other way round, when it is reassessed', () => {
    const named = (artist: string) => ({ ...candidate, track: { ...candidate.track, artist } });
    cache.put('lrclib', { ...query, artist: 'Echo & the Bunnymen' }, [named('Echo and the Bunnymen')]);
    cache.put('other', { ...query, artist: 'Echo and the Bunnymen' }, [named('Echo & the Bunnymen')]);
    cache.put('netease', { ...query, artist: 'Simon & Garfunkel' }, [named('Mumford and Sons')]);
    expect(cache.reassess()).to.equal(0);
    expect(cache.stats().byProvider).to.deep.equal({ lrclib: { found: 1, notFound: 0 }, netease: { found: 0, notFound: 1 }, other: { found: 1, notFound: 0 } });
    expect(cache.knownId('lrclib', { artist: 'Echo & the Bunnymen', title: 'Airbag' })).to.equal('1');
  });

  it('finds a track by an index for each way it can match, never reading all of a provider\'s answers', () => {
    const key = { artist: 'radiohead', title: 'airbag', duration: 284_000, isrc: 'GBAYE0000351', spotifyId: '7ujL8Is7FyIE8uoe4O3807' };
    const db = cache.database.db;
    for (const [name, asked] of Object.entries({ both: key, isrc: { ...key, spotifyId: null }, spotify: { ...key, isrc: null }, names: { ...key, isrc: null, spotifyId: null }, lengthless: { ...key, duration: null } })) {
      const { where, params } = trackMatch(asked, { provider: 'lrclib' });
      const plan = (db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM answers WHERE ${where}`).all(...params) as Array<{ detail: string }>).map(row => row.detail);
      const steps = plan.filter(detail => /^(SEARCH|SCAN)/.test(detail));
      expect(steps, name).to.have.length(1 + Number(Boolean(asked.isrc)) + Number(Boolean(asked.spotifyId)));
      for (const step of steps) expect(step, name).to.match(/\(provider=\? AND (isrc|spotify_id|artist_key)=\?/);
    }
  });

  it('gives the id of the stored candidate that fits the track, by Spotify id, ISRC or names', () => {
    const ids = { spotifyId: '7ujL8Is7FyIE8uoe4O3807', isrc: 'GBAYE0000351' };
    const wrong = { ...candidate, id: 'wrong', track: { artist: 'Someone Else', title: 'Other Song' } };
    cache.put('lrclib', { ...query, ...ids }, [wrong, { ...candidate, id: 'right' }]);
    for (const track of [{ spotifyId: ids.spotifyId }, { isrc: ids.isrc }, { artist: 'Radiohead', title: 'Airbag' }]) expect(cache.knownId('lrclib', track)).to.equal('right');
    expect(cache.knownId('lrclib', { spotifyId: ids.spotifyId }, () => [{ kind: 'wrong', provider: 'lrclib', id: 'right', artist: 'Radiohead', title: 'Airbag', words: '', times: [], reportedAt: 0 }])).to.equal(null);
    expect(cache.knownId('lrclib', { spotifyId: '0000000000000000000000' })).to.equal(null);
  });

  it('removes only the "none" answers past their time, by provider too, and keeps found ones at any age', () => {
    cache.put('lrclib', query, []);
    cache.put('other', query, [candidate]);
    cache.put('netease', query, []);
    time += NOT_FOUND_TTL_MS;
    expect(cache.prune()).to.equal(0);
    time += 1;
    expect(cache.clear({ provider: 'netease', expiredOnly: true })).to.equal(1);
    expect(cache.prune()).to.equal(1);
    expect(cache.get('other', query)).to.not.equal(null);
    time = 1_000_000 + 3 * FOUND_TTL_MS;
    expect(cache.prune()).to.equal(0);
    expect(cache.clear({ expiredOnly: true })).to.equal(0);
    expect(cache.stats().answers).to.equal(1);
  });

  it('gives a found answer past its time with anyAge, never a "none" one', () => {
    cache.put('other', query, [candidate]);
    cache.put('lrclib', query, []);
    time = 1_000_000 + 3 * FOUND_TTL_MS;
    expect(cache.get('other', query)).to.equal(null);
    expect(cache.get('other', query, { anyAge: true })).to.deep.equal({ candidates: [candidate], fetchedAt: 1_000_000 });
    expect(cache.get('lrclib', query, { anyAge: true })).to.equal(null);
    // Asked again, the new answer replaces it
    cache.put('other', query, []);
    expect(cache.get('other', query, { anyAge: true })).to.deep.equal({ candidates: [], fetchedAt: time });
  });

  it('replaces an earlier answer for the same track', () => {
    cache.put('lrclib', query, []);
    time += 10;
    cache.put('lrclib', { ...query, durationMs: 284_000 }, [candidate]);
    expect(cache.get('lrclib', query)?.candidates).to.deep.equal([candidate]);
    expect(cache.stats().answers).to.equal(1);
  });

  it('counts and clears answers, by provider or only those without lyrics', () => {
    cache.put('lrclib', query, [candidate]);
    cache.put('lrclib', { ...query, title: 'Lucky' }, []);
    cache.put('netease', query, []);
    expect(cache.stats()).to.deep.equal({
      file: ':memory:', answers: 3, found: 1, notFound: 2,
      byProvider: { lrclib: { found: 1, notFound: 1 }, netease: { found: 0, notFound: 1 } }
    });
    expect(cache.clear({ provider: 'lrclib', notFoundOnly: true })).to.equal(1);
    expect(cache.clear({ notFoundOnly: true })).to.equal(1);
    expect(cache.clear()).to.equal(1);
    expect(cache.stats().answers).to.equal(0);
  });

  it('lives in $XDG_DATA_HOME/sleeve and creates its directory, keeping answers across opens', async () => {
    expect(defaultDatabasePath({ XDG_DATA_HOME: '/x' })).to.equal('/x/sleeve/sleeve.db');
    expect(defaultDatabasePath({ HOME: os.homedir() })).to.equal(path.join(os.homedir(), '.local/share/sleeve/sleeve.db'));
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-cache-'));
    try {
      const file = path.join(dir, 'nested', 'sleeve.db');
      const first = new LyricsCache(file);
      first.put('lrclib', query, [candidate]);
      first.close();
      const second = new LyricsCache(file);
      expect(second.get('lrclib', query)?.candidates).to.deep.equal([candidate]);
      second.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
