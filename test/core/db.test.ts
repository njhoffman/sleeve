import { spawn } from 'node:child_process';
import { expect } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LyricsCache } from '../../src/core/cache.ts';
import { SCHEMA_VERSION, SleeveDatabase } from '../../src/core/db.ts';
import { TrackPrefs } from '../../src/core/prefs.ts';
import { TagRetries } from '../../src/core/retries.ts';

describe('SleeveDatabase', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-db-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  const query = { artist: 'Radiohead', title: 'Airbag', durationMs: 284_000 };

  it('holds the write lock for a whole transaction, so another process writing between its read and write waits', () => {
    const file = path.join(dir, 'sleeve.db');
    const database = new SleeveDatabase(file);
    database.db.exec('CREATE TABLE counts (n INTEGER)');
    // Another process, asking once instead of waiting
    const other = new DatabaseSync(file);
    other.exec('PRAGMA busy_timeout = 0');
    let otherWrote = true;
    database.transaction(() => {
      const before = (database.db.prepare('SELECT count(*) AS n FROM counts').get() as { n: number }).n;
      try { other.exec('INSERT INTO counts VALUES (1)'); } catch { otherWrote = false; }
      // Deferred, this write would fail (SQLITE_BUSY_SNAPSHOT: the read's snapshot is stale), which no wait cures
      database.db.prepare('INSERT INTO counts VALUES (?)').run(before + 10);
    });
    expect(otherWrote).to.equal(false);
    expect(database.db.prepare('SELECT n FROM counts').all()).to.deep.equal([{ n: 10 }]);
    other.close();
    database.db.close();
  });

  it('upgrades a schema 1 database in place, keeping its answers but LRCLIB\'s (stored before its word times)', () => {
    const file = path.join(dir, 'sleeve.db');
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE answers (id INTEGER PRIMARY KEY, provider TEXT NOT NULL, artist_key TEXT NOT NULL, title_key TEXT NOT NULL,
        duration_ms INTEGER, found INTEGER NOT NULL, candidates TEXT NOT NULL, fetched_at INTEGER NOT NULL);
      INSERT INTO answers (provider, artist_key, title_key, duration_ms, found, candidates, fetched_at)
        VALUES ('lrclib', 'radiohead', 'airbag', 284000, 0, '[]', ${Date.now()}), ('netease', 'radiohead', 'airbag', 284000, 0, '[]', ${Date.now()});
      PRAGMA user_version = 1;
    `);
    old.close();

    const database = new SleeveDatabase(file);
    const version = database.db.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(version.user_version).to.equal(SCHEMA_VERSION);
    expect(new LyricsCache(database).get('netease', query)).to.deep.include({ candidates: [] });
    expect(new LyricsCache(database).get('lrclib', query)).to.equal(null);
    const prefs = new TrackPrefs(database);
    prefs.setOffset(query, 100, { provider: 'lrclib', id: '1', track: { artist: 'Radiohead', title: 'Airbag' }, lyrics: { synced: true, instrumental: false, lines: [] } });
    expect(prefs.get(query)?.offset?.ms).to.equal(100);
    database.close();
  });

  it('drops stored answers with word times from before line ends (schema 10), keeping the rest', () => {
    const file = path.join(dir, 'sleeve.db');
    const words = { synced: true, instrumental: false, lines: [{ time: 1, text: 'a', words: [{ time: 1, text: 'a' }] }] };
    const lines = { synced: true, instrumental: false, lines: [{ time: 1, text: 'a' }] };
    const track = { artist: 'Radiohead', title: 'Airbag' };
    const before = new SleeveDatabase(file);
    const cache = new LyricsCache(before);
    cache.put('musixmatch', query, [{ provider: 'musixmatch', id: '1', track, lyrics: words }]);
    cache.put('lrclib', query, [{ provider: 'lrclib', id: '2', track, lyrics: lines }]);
    before.db.exec('ALTER TABLE track_prefs DROP COLUMN player_offsets; ALTER TABLE track_prefs DROP COLUMN offset_times; PRAGMA user_version = 9');
    before.close();
    const after = new SleeveDatabase(file);
    const kept = new LyricsCache(after);
    expect(kept.get('musixmatch', query)).to.equal(null);
    expect(kept.get('lrclib', query)?.candidates).to.have.length(1);
    after.close();
  });

  it('ages the lyrics LRCLIB found without times (schema 20), so they are asked for again but still stand in', () => {
    const file = path.join(dir, 'sleeve.db');
    const track = { artist: 'Radiohead', title: 'Airbag' };
    const lyrics = (synced: boolean) => ({ synced, instrumental: false, lines: [{ time: synced ? 1 : null, text: 'a' }] });
    const before = new SleeveDatabase(file);
    const cache = new LyricsCache(before);
    cache.put('lrclib', query, [{ provider: 'lrclib', id: '1', track, lyrics: lyrics(false) }]);
    cache.put('lrclib', { ...query, title: 'Lucky' }, [{ provider: 'lrclib', id: '2', track: { ...track, title: 'Lucky' }, lyrics: lyrics(true) }]);
    cache.put('lrclib', { ...query, title: 'Electioneering' }, []);
    cache.put('netease', query, [{ provider: 'netease', id: '3', track, lyrics: lyrics(false) }]);
    before.db.exec('ALTER TABLE track_prefs DROP COLUMN offset_times; PRAGMA user_version = 19');
    before.close();
    const after = new SleeveDatabase(file);
    const kept = new LyricsCache(after);
    expect(kept.get('lrclib', query)).to.equal(null);
    expect(kept.get('lrclib', query, { anyAge: true })?.candidates).to.have.length(1);
    expect(kept.get('lrclib', { ...query, title: 'Lucky' })?.candidates).to.have.length(1);
    expect(kept.get('lrclib', { ...query, title: 'Electioneering' })?.candidates).to.deep.equal([]);
    expect(kept.get('netease', query)?.candidates).to.have.length(1);
    after.close();
  });

  for (const [from, why] of [[14, 'its word times (schema 15)'], [15, 'the breaks in them (schema 16)']] as const) it(`drops the lyrics NetEase found before ${why}, keeping its misses, the rest and picks`, () => {
    const file = path.join(dir, `sleeve-${from}.db`);
    const lines = { synced: true, instrumental: false, lines: [{ time: 1, text: 'a' }] };
    const track = { artist: 'Radiohead', title: 'Airbag' };
    const picked = { provider: 'netease', id: '3', track, lyrics: lines };
    const before = new SleeveDatabase(file);
    const cache = new LyricsCache(before);
    cache.put('netease', query, [picked]);
    cache.put('netease', { ...query, title: 'Other' }, []);
    cache.put('lrclib', query, [{ provider: 'lrclib', id: '2', track, lyrics: lines }]);
    new TrackPrefs(before).setPick(query, picked);
    before.db.exec(`ALTER TABLE track_prefs DROP COLUMN offset_times; PRAGMA user_version = ${from}`);
    before.close();
    const after = new SleeveDatabase(file);
    const kept = new LyricsCache(after);
    expect(kept.get('netease', query)).to.equal(null);
    expect(kept.get('netease', { ...query, title: 'Other' })).to.deep.include({ candidates: [] });
    expect(kept.get('lrclib', query)?.candidates).to.have.length(1);
    expect(new TrackPrefs(after).get(query)?.pick).to.deep.equal(picked);
    after.close();
  });

  it('drops stored Musixmatch misses, some made without a key (schema 11)', () => {
    const file = path.join(dir, 'sleeve.db');
    const track = { artist: 'Radiohead', title: 'Airbag' };
    const lines = { synced: true, instrumental: false, lines: [{ time: 1, text: 'a' }] };
    const before = new SleeveDatabase(file);
    const cache = new LyricsCache(before);
    cache.put('musixmatch', query, []);
    cache.put('musixmatch', { ...query, title: 'Other' }, [{ provider: 'musixmatch', id: '1', track: { ...track, title: 'Other' }, lyrics: lines }]);
    cache.put('netease', query, []);
    before.db.exec('ALTER TABLE track_prefs DROP COLUMN player_offsets; ALTER TABLE track_prefs DROP COLUMN offset_times; PRAGMA user_version = 10');
    before.close();
    const after = new SleeveDatabase(file);
    const kept = new LyricsCache(after);
    expect(kept.get('musixmatch', query)).to.equal(null);
    expect(kept.get('musixmatch', { ...query, title: 'Other' })?.candidates).to.have.length(1);
    expect(kept.get('netease', query)).to.deep.include({ candidates: [] });
    after.close();
  });

  it('dates the deferred files of a schema 4 database from the upgrade', () => {
    const file = path.join(dir, 'sleeve.db');
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE tag_retries (path TEXT PRIMARY KEY, attempts INTEGER NOT NULL, next_at INTEGER NOT NULL, error TEXT NOT NULL);
      INSERT INTO tag_retries VALUES ('/a.mp3', 4, 5, 'lrclib: 503');
      CREATE TABLE track_prefs (id INTEGER PRIMARY KEY);
      CREATE TABLE answers (id INTEGER PRIMARY KEY, provider TEXT NOT NULL, found INTEGER NOT NULL DEFAULT 0, candidates TEXT NOT NULL DEFAULT '[]', fetched_at INTEGER NOT NULL DEFAULT 0);
      PRAGMA user_version = 4;
    `);
    old.close();
    const before = Date.now() - 1000;
    const database = new SleeveDatabase(file);
    const retry = new TagRetries(database).get('/a.mp3')!;
    expect(retry).to.include({ attempts: 4, nextAt: 5, error: 'lrclib: 503' });
    expect(retry.firstAt).to.be.within(before, Date.now() + 1000);
    database.close();
  });

  it('migrates once when several processes open a new file together', async function () {
    // Eight Node starts: seconds on a loaded machine
    this.timeout(20_000);
    const file = path.join(dir, 'race.db');
    const source = new URL('../../src/core/db.ts', import.meta.url).href;
    const script = `import { SleeveDatabase } from ${JSON.stringify(source)}; new SleeveDatabase(${JSON.stringify(file)}).close();`;
    const run = () => new Promise<{ code: number | null; stderr: string }>(resolve => {
      const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('close', code => resolve({ code, stderr }));
    });
    // Eight: four caught a lock taken before the wait was set (turning the file to WAL) only now and then
    const results = await Promise.all(Array.from({ length: 8 }, run));
    expect(results).to.deep.equal(results.map(() => ({ code: 0, stderr: '' })));
    const database = new SleeveDatabase(file);
    expect((database.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).to.equal(SCHEMA_VERSION);
    database.close();
  });

  it('refuses a database from a newer sleeve', () => {
    const file = path.join(dir, 'sleeve.db');
    const newer = new DatabaseSync(file);
    newer.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    newer.close();
    expect(() => new SleeveDatabase(file)).to.throw(`is from a newer sleeve (schema ${SCHEMA_VERSION + 1})`);
  });

  it('is shared by the stores and left open when they close', () => {
    const database = new SleeveDatabase(':memory:');
    const cache = new LyricsCache(database);
    const prefs = new TrackPrefs(database);
    cache.close();
    prefs.close();
    expect(cache.stats().answers).to.equal(0);
    expect(prefs.get(query)).to.equal(null);
    database.close();
  });
});
