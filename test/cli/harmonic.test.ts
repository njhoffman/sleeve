import { expect } from 'chai';
import { lyricsCommand, type LyricsOptions } from '../../src/cli/lyrics.ts';
import type { Io } from '../../src/cli/output.ts';
import { fakeFetch } from '../helpers/fetch.ts';

// What harmonic reads of sleeve lyrics (docs/harmonic.md): a change that fails here is a change to that contract first

const ASKED = { artist: 'A', title: 'T', duration: '10', json: true, cache: false, prefs: false, providers: 'lrclib' } as LyricsOptions;
const record = (syncedLyrics: string | null, more: object = {}) => ({ id: 7, trackName: 'T', artistName: 'A', albumName: 'B', duration: 10, instrumental: false, plainLyrics: 'one two\nthree', syncedLyrics, ...more });

async function run(body: unknown, options: Partial<LyricsOptions> = {}) {
  const out: string[] = [], err: string[] = [];
  const io = { out: (line: string) => void out.push(line), err: (line: string) => void err.push(line) } as Io;
  const code = await lyricsCommand(undefined, { ...ASKED, ...options }, io, { fetch: fakeFetch(body ? [{ match: /\/api\/get\?/, body }] : []).fetch });
  return { code, json: out.length ? JSON.parse(out.join('\n')) : null };
}

describe('the contract with harmonic', () => {
  const synced = record('[00:01.00]one two\n[00:03.00]\n[00:04.00]three');

  it('gives the lyrics, where they are from and the offset, with the times as the source has them', async () => {
    const { code, json } = await run(synced);
    expect(code).to.equal(0);
    expect(json.best).to.deep.include({ provider: 'lrclib', id: '7' });
    expect(json.best.track).to.deep.include({ artist: 'A', title: 'T', album: 'B', durationMs: 10_000 });
    expect(json.best.lyrics).to.include({ synced: true, instrumental: false });
    expect(json.best.lyrics.lines.map(({ time, text }: { time: number; text: string }) => [time, text])).to.deep.equal([[1000, 'one two'], [3000, ''], [4000, 'three']]);
    expect(json.offsetMs).to.equal(0);
    expect(json.best).to.not.have.property('wordsFrom');
  });

  it('gives each word its times, its line in those lyrics and how it was timed', async () => {
    const { code, json } = await run(synced, { words: true });
    expect(code).to.equal(0);
    expect(json.map(({ line, timing, text }: Record<string, unknown>) => [line, timing, text])).to.deep.equal([[0, 'estimate', 'one'], [0, 'estimate', 'two'], [2, 'estimate', 'three']]);
    for (const word of json) {
      expect(Object.keys(word)).to.include.members(['start', 'end']);
      expect(Number.isInteger(word.start) && Number.isInteger(word.end) && word.end >= word.start).to.equal(true);
    }
  });

  it('exits 1 with best null and no lyrics, and with nothing printed for the words of untimed ones', async () => {
    const none = await run(null);
    expect([none.code, none.json.best]).to.deep.equal([1, null]);
    expect(none.json.errors).to.be.an('array');
    expect(await run(null, { words: true })).to.deep.equal({ code: 1, json: null });
    const untimed = await run(record(null));
    expect([untimed.code, untimed.json.best.lyrics.synced]).to.deep.equal([0, false]);
    expect(await run(record(null), { words: true })).to.deep.equal({ code: 1, json: null });
  });
});
