import { expect } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { answerFor, checkCommand, checkManyCommand, type Listen, playerOf, timesApart } from '../../src/cli/check.ts';
import { pickProviders } from '../../src/cli/lyrics.ts';
import type { Io } from '../../src/cli/output.ts';
import { LyricsCache } from '../../src/core/cache.ts';
import { SleeveDatabase } from '../../src/core/db.ts';
import { SongChecks } from '../../src/core/songChecks.ts';
import { fetchLyrics, queryForFile } from '../../src/core/fetchLyrics.ts';
import { TrackPrefs } from '../../src/core/prefs.ts';
import type { ScoredCandidate } from '../../src/core/types.ts';
import { NotInstalled } from '../../src/listen/ear.ts';
import { timedLines } from '../../src/listen/letters.ts';
import { madeUp, sing } from '../helpers/heard.ts';
import { writeTaggedMp3 } from '../helpers/id3.ts';

const timed = (id: string, lines: Array<{ time: number; text: string }>) => ({
  candidate: { provider: 'lrclib', id, track: { artist: 'A', title: 'T' }, lyrics: { synced: true, instrumental: false, lines }, score: 1, detail: { title: 1, artist: 1, album: 1, duration: 1 } } as ScoredCandidate,
  lines: timedLines(lines)
});

describe('sleeve check', function () {
  this.timeout(60_000);
  const song = madeUp(1, 20), command = (name: string, value: string) => `${name} ${value}`;

  describe('what it answers', () => {
    const shown = timed('1', song), other = timed('2', madeUp(2, 20));
    const late = timed('3', song.map(line => ({ ...line, time: line.time + 3000 })));
    const says = (answers: Record<string, number>) => (each: typeof shown) => each.candidate.id! in answers ? { offsetMs: answers[each.candidate.id!], agreeing: 1 } : null;

    it('calls the lyrics shown right within a second, counting the offset they have', () => {
      expect(answerFor(shown, 0, [], says({ 1: 732 }), command)).to.deep.equal({ verdict: 'right', lyrics: 'lrclib:1', offsetMs: 0 });
      expect(answerFor(shown, 2000, [], says({ 1: 2300 }), command)).to.have.property('verdict', 'right');
      expect(answerFor(shown, 2000, [], says({ 1: 0 }), command)).to.deep.equal({ verdict: 'offset', lyrics: 'lrclib:1', offsetMs: 0, commands: ['offset 0'] });
    });

    it('gives the offset that puts them right', () => {
      expect(answerFor(shown, 0, [], says({ 1: -2213 }), command)).to.deep.equal({ verdict: 'offset', lyrics: 'lrclib:1', offsetMs: -2200, commands: ['offset -2200'] });
    });

    it('proposes others that are sung, those in time first', () => {
      expect(answerFor(shown, 0, [other], says({ 2: 300 }), command)).to.deep.equal({ verdict: 'other', lyrics: 'lrclib:2', offsetMs: 0, commands: ['pick lrclib:2'] });
      expect(answerFor(null, 0, [late, other], says({ 2: 0, 3: -3000 }), command)).to.have.property('lyrics', 'lrclib:2');
      expect(answerFor(null, 0, [late], says({ 3: -3000 }), command)).to.have.deep.property('commands', ['pick lrclib:3', 'offset -3000']);
    });

    it('calls the lyrics shown right when others with their words and times are sung', () => {
      expect(answerFor(shown, 0, [late], says({ 3: -3000 }), command)).to.have.property('verdict', 'right');
      expect(answerFor(late, 0, [shown], says({ 1: 0 }), command)).to.deep.equal({ verdict: 'other', lyrics: 'lrclib:1', offsetMs: 0, commands: ['pick lrclib:1'] });
    });

    it('cannot tell when it is sure of none', () => {
      expect(answerFor(shown, 0, [other], says({}), command)).to.have.property('verdict', 'unknown');
    });

    it('measures how far apart the times of the same words are', () => {
      expect(timesApart(shown.lines, late.lines)).to.equal(3000);
      expect(timesApart(shown.lines, other.lines)).to.equal(null);
      // The same words with each line split in two, one of them spelled another way
      const split = late.lines.flatMap(({ time, words }, index) => [{ time, words: words.slice(0, 2) }, { time: time + 900, words: index ? words.slice(2) : [...words.slice(2, -1), 'tha'] }]);
      expect(timesApart(shown.lines, split)).to.equal(3000);
      expect(timesApart(split, shown.lines)).to.equal(-3000);
      expect(timesApart([], shown.lines)).to.equal(null);
      expect(timesApart(shown.lines.slice(0, 3), shown.lines)).to.equal(null);
    });
  });

  describe('on a file', () => {
    let dir: string, out: string[], err: string[], io: Io, cache: LyricsCache;
    const savedData = process.env.XDG_DATA_HOME;
    const hear: Listen = async () => sing(song, 90_000);
    const local = { providers: 'embedded' };
    beforeEach(async () => {
      dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-check-'));
      process.env.XDG_DATA_HOME = dir;
      out = []; err = [];
      io = { out: text => out.push(text), err: text => err.push(text) };
      cache = new LyricsCache(':memory:');
    });
    afterEach(async () => {
      cache.close();
      if (savedData === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = savedData;
      await rm(dir, { recursive: true, force: true });
    });
    const fillCache = (artists = 8) => {
      for (let each = 0; each < artists; each++) {
        const track = { artist: `Artist ${each}`, title: `Song ${each}` };
        cache.put('lrclib', track, [{ provider: 'lrclib', id: String(each), track, lyrics: { synced: true, instrumental: false, lines: madeUp(20 + each, 20) } }]);
      }
    };
    const file = (lines: Array<{ time: number; text: string }>) => writeTaggedMp3(path.join(dir, "it's a song.mp3"), { artist: 'A', title: 'T', synced: lines });

    it('proposes an offset, with the command for it, and changes nothing', async () => {
      fillCache();
      const song5 = await file(song.map(line => ({ ...line, time: line.time + 5000 })));
      expect(await checkCommand(song5, local, io, { cache }, hear)).to.equal(0);
      expect(out.join('\n')).to.match(/not at these times: -\d+ms/).and.to.match(/sleeve offset '.*it'\\''s a song\.mp3' -\d+ --providers=embedded/);
    });

    it('checks the file\'s own lyrics, which are the ones shown, not better ones online', async () => {
      fillCache();
      const own = await file(song.map(line => ({ ...line, time: line.time + 5000 })));
      // In time and with word times, so it ranks first when every source is asked
      cache.put('lrclib', { artist: 'A', title: 'T' }, [{ provider: 'lrclib', id: 'online', track: { artist: 'A', title: 'T' }, lyrics: { synced: true, instrumental: false, lines: song.map(line => ({ ...line, words: [{ time: line.time, text: line.text }] })) } }]);
      expect(await checkCommand(own, { providers: 'embedded,lrclib', json: true }, io, { cache }, hear)).to.equal(0);
      expect(JSON.parse(out.join(''))).to.include({ verdict: 'offset', lyrics: `embedded:${own}#SYLT` });
    });

    it('checks with a player\'s own offset, which is the one that counts there', async () => {
      fillCache();
      const own = await file(song.map(line => ({ ...line, time: line.time + 5000 })));
      const prefs = new TrackPrefs(':memory:'), query = await queryForFile(own);
      const ran = async (options = {}) => {
        out = [];
        expect(await checkCommand(own, { ...local, json: true, ...options }, io, { cache, prefs }, hear)).to.equal(0);
        return JSON.parse(out.join('')) as { verdict: string; offsetMs?: number; player?: string; commands?: string[] };
      };
      try {
        expect(await ran()).to.not.have.property('player');
        const lyrics = { synced: true, instrumental: false, lines: song.map(line => ({ ...line, time: line.time + 5000 })) };
        const shown = { provider: 'embedded', id: `${own}#SYLT`, track: { artist: 'A', title: 'T' }, lyrics };
        prefs.setOffset(query, 4000, shown, 'mpd');
        const wrong = await ran();
        expect(wrong).to.include({ verdict: 'offset', player: 'mpd' });
        expect(wrong.commands![0]).to.match(/ -\d+ --player=mpd /);
        prefs.setOffset(query, wrong.offsetMs!, shown, 'mpd');
        expect(await ran()).to.include({ verdict: 'right', player: 'mpd' });
        // Another player has none of its own: the shared one counts there
        expect(await ran({ player: 'spotify' })).to.include({ verdict: 'offset', player: 'spotify' });
        expect(playerOf(prefs.get(query))).to.equal('mpd');
        out = [];
        await checkCommand(own, local, io, { cache, prefs }, hear);
        expect(out.join('\n')).to.contain('Checked with mpd\'s offset');
      } finally {
        prefs.close();
      }
    });

    it('goes through the files in doubt or reported, one at a time, and on from there the next time', async function () {
      this.timeout(60_000);
      const short = madeUp(1, 8);
      fillCache();
      const database = new SleeveDatabase(':memory:'), checks = new SongChecks(database), prefs = new TrackPrefs(database);
      const heard: string[] = [];
      const listening: Listen = async file => { heard.push(path.basename(file)); return sing(short, 40_000); };
      const tagged = (title: string, late = 0) => writeTaggedMp3(path.join(dir, `${title}.mp3`), { artist: 'A', title, synced: short.map(line => ({ ...line, time: line.time + late })) });
      const late = await tagged('late', 5000), fine = await tagged('fine', -800);
      await tagged('unreported');
      const check = (options = {}) => { out.length = 0; err.length = 0; heard.length = 0; return checkManyCommand([dir], { ...local, ...options }, io, { cache, prefs, checks }, listening); };
      try {
        expect(await check()).to.equal(0);
        expect(out).to.deep.equal(['Nothing doubtful or reported here (--all listens to every file)']);
        for (const file of [late, fine]) {
          const query = await queryForFile(file);
          prefs.addReport(query, 'wrong', { provider: 'netease', id: '1', track: { artist: 'A', title: query.title }, lyrics: { synced: true, instrumental: false, lines: madeUp(3, 5) } });
        }
        expect(await check({ limit: '1' })).to.equal(0);
        expect(heard).to.have.length(1);
        expect(err.at(-1)).to.include('1 left by --limit');
        expect(await check()).to.equal(0);
        expect(heard).to.have.length(1);
        expect(out.join('\n')).to.match(/right +\S*fine\.mp3/).and.to.match(/at other times +\S*late\.mp3\n +sleeve offset \S+late\.mp3 -\d+/);
        expect(err.at(-1)).to.include('1 of them known from before');
        // Other times of the lyrics shown: it listens again
        const lateQuery = await queryForFile(late), { best } = await fetchLyrics(lateQuery, { providers: pickProviders('embedded') });
        prefs.setOffset(lateQuery, -3000, best!);
        await check({ json: true });
        expect(heard).to.deep.equal(['late.mp3']);
        expect(out.map(line => JSON.parse(line).verdict).sort()).to.deep.equal(['offset', 'right']);
        await check({ again: true });
        expect(heard).to.have.length(2);
        await check({ all: true });
        expect(heard).to.deep.equal(['unreported.mp3']);
        expect(await checkManyCommand([dir], { title: 'x' }, io, { cache, prefs, checks }, listening).catch(error => error.message)).to.include('--title is for a single file');
        expect(await checkManyCommand([dir], { limit: '0' }, io, { cache, prefs, checks }, listening).catch(error => error.message)).to.include('--limit');
      } finally {
        database.close();
      }
    });

    it('cannot tell for another song\'s lyrics, with exit status 1', async () => {
      fillCache();
      expect(await checkCommand(await file(madeUp(3, 20)), { ...local, json: true }, io, { cache }, hear)).to.equal(1);
      expect(JSON.parse(out.join(''))).to.have.property('verdict', 'unknown');
    });

    it('does not listen without synced lyrics, or songs to compare with', async () => {
      const never: Listen = () => { throw new Error('listened'); };
      expect(await checkCommand(await file(song), local, io, { cache }, never)).to.equal(1);
      expect(out.at(-1)).to.contain('sleeve cache fill');
      const bare = await writeTaggedMp3(path.join(dir, 'bare.mp3'), { artist: 'A', title: 'T' });
      expect(await checkCommand(bare, local, io, { cache }, never)).to.equal(1);
      expect(out.at(-1)).to.contain('No synced lyrics');
    });

    it('says what to install', async () => {
      fillCache();
      const bare: Listen = async () => { throw new NotInstalled('the model is not installed'); };
      expect(await checkCommand(await file(song), local, io, { cache }, bare)).to.equal(2);
      expect(err.join('\n')).to.contain('just listen-install');
      // The real ear, with no model in this XDG_DATA_HOME
      expect(await checkCommand(await file(song), local, io, { cache })).to.equal(2);
    });

    it('takes other artists\' songs from the store, one each and the same each time', () => {
      fillCache();
      const first = cache.otherSongs({ artist: 'Artist 3', title: 'Anything' }, 7);
      expect(first).to.have.length(7);
      expect(first).to.deep.equal(cache.otherSongs({ artist: 'Artist 3', title: 'Anything' }, 7));
      expect(first.some(lyrics => lyrics.lines[0].text === madeUp(23, 1)[0].text)).to.equal(false);
    });
  });
});
