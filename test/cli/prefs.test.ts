import { expect } from 'chai';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { main, negativeOffsets } from '../../src/cli/program.ts';
import { offsetCommand, pickCommand } from '../../src/cli/prefs.ts';
import { type Io, parseOffset } from '../../src/cli/output.ts';
import { fakeFetch, fixture } from '../helpers/fetch.ts';
import { writeTaggedMp3 } from '../helpers/id3.ts';

describe('sleeve pick and sleeve offset', function () {
  // Each test runs a dozen or more commands end to end (about 60 ms each), too close to mocha's 2 s under load
  this.timeout(10_000);
  let out: string[], err: string[], io: Io, dir: string, savedData: string | undefined, file: string;
  beforeEach(async () => {
    out = []; err = [];
    io = { out: text => out.push(text), err: text => err.push(text) };
    dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-prefs-'));
    savedData = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = path.join(dir, 'data');
    // Two local candidates: the sidecar (two lines) ranks over the embedded lyrics (one line)
    file = await writeTaggedMp3(path.join(dir, 'song.mp3'), { artist: 'A', title: 'T', synced: [{ time: 1000, text: 'Embedded' }] });
    await writeFile(path.join(dir, 'song.lrc'), '[00:02.00]Sidecar\n[00:04.00]Two');
  });
  afterEach(async () => {
    process.env.XDG_DATA_HOME = savedData;
    await rm(dir, { recursive: true, force: true });
  });

  const embeddedRef = () => `embedded:${file}#SYLT`;
  const local = ['-p', 'sidecar,embedded'];

  it('parses offsets in whole milliseconds', () => {
    expect(parseOffset('250')).to.equal(250);
    expect(() => parseOffset('3000000s')).to.throw('at most 10 minutes either way');
    expect(parseOffset('+250ms')).to.equal(250);
    expect(parseOffset('-1200')).to.equal(-1200);
    expect(parseOffset('1.5s')).to.equal(1500);
    expect(parseOffset('+2.5 s')).to.equal(2500);
    expect(parseOffset('-0.25s')).to.equal(-250);
    expect(parseOffset('-300ms')).to.equal(-300);
    expect(parseOffset('1.2345s')).to.equal(1235);
    expect(() => parseOffset('1.5')).to.throw('Invalid offset: 1.5');
    expect(() => parseOffset('1.5ms')).to.throw('Invalid offset: 1.5ms');
    expect(() => parseOffset('2m')).to.throw('Invalid offset: 2m');
  });

  it('takes negative offsets with a unit as arguments, not options', async () => {
    expect(negativeOffsets(['ctl', 'nudge', '-1.5s', '--socket', 'x'])).to.deep.equal(['ctl', 'nudge', '-1500', '--socket', 'x']);
    expect(negativeOffsets(['offset', '-250ms', '-1.1s', '-2s', '+2s', '-100', '-p', '--style=--x=-2s', '-1.5'])).to.deep.equal(['offset', '-250', '-1100', '-2000', '+2s', '-100', '-p', '--style=--x=-2s', '-1.5']);
    expect(negativeOffsets(['ctl', 'offset', '-2s'])).to.deep.equal(['ctl', 'offset', '-2000']);
    // Elsewhere left as given: a title that looks like an offset
    expect(negativeOffsets(['lyrics', '-a', 'x', '-t', '-1s'])).to.deep.equal(['lyrics', '-a', 'x', '-t', '-1s']);
    expect(negativeOffsets(['ctl', 'display', '--style', '-1s'])).to.deep.equal(['ctl', 'display', '--style', '-1s']);
    expect(await main(['offset', file, '-1.5s', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Offset -1500ms, shared, on sidecar:${dir}/song.lrc (A - T)`);
    expect(await main(['offset', file, '-250ms', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Offset -250ms, shared, on sidecar:${dir}/song.lrc (A - T)`);
  });

  it('marks a track, so sleeve lyrics finds nothing however much there is, and --reset undoes it', async () => {
    const local = ['-p', 'sidecar,embedded'];
    expect(await main(['pick', '--none', file], io)).to.equal(0);
    expect(out.at(-1)).to.equal('Marked A - T as having no correct lyrics; lyrics already in its file stay there');
    expect(await main(['lyrics', file, ...local], io)).to.equal(1);
    expect(err.at(-1)).to.equal('A - T is marked as having no correct lyrics (sleeve pick --reset to undo)');
    expect(await main(['pick', '--instrumental', file], io)).to.equal(0);
    expect(out.at(-1)).to.equal('Marked A - T as instrumental; lyrics already in its file stay there');
    expect(await main(['pick', '--reset', file], io)).to.equal(0);
    expect(await main(['lyrics', file, ...local], io)).to.equal(0);
    err.length = 0;
    expect(await main(['pick', '--none', '--reset', file], io)).to.equal(2);
    expect(err.at(-1)).to.match(/Give only one of --reset, --none/);
  });

  it('numbers candidates in sleeve lyrics --all and picks one by number, then shows it from then on', async () => {
    expect(await main(['lyrics', file, '--all', ...local], io)).to.equal(0);
    expect(out[0]).to.match(new RegExp(`^1 sidecar:${dir}/song\\.lrc {2}sidecar: A - T`));
    expect(out[1]).to.equal(`2 ${embeddedRef()}  embedded: A - T 0:03, synced, 1 line, score 1.00`);

    expect(await main(['pick', file, '2', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Picked ${embeddedRef()} for A - T: embedded: A - T 0:03, synced, 1 line, score 1.00`);
    expect(await main(['lyrics', file, ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal('[00:01.00]Embedded');
    expect(err.at(-1)).to.equal('embedded: A - T 0:03, synced, 1 line, score 1.00, pinned');

    expect(await main(['lyrics', file, '--all', ...local], io)).to.equal(0);
    expect(out.at(-2)).to.equal(`1 ${embeddedRef()}  embedded: A - T 0:03, synced, 1 line, score 1.00, pinned`);

    expect(await main(['lyrics', file, '--no-prefs', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal('[00:02.00]Sidecar\n[00:04.00]Two');

    expect(await main(['pick', '--reset', file], io)).to.equal(0);
    expect(out.at(-1)).to.equal('Removed the pick for A - T');
    expect(await main(['pick', '--reset', file], io)).to.equal(0);
    expect(out.at(-1)).to.equal('No pick for A - T');
  });

  it('picks by provider:id, and says when there is no such candidate', async () => {
    expect(await pickCommand([file, embeddedRef()], { providers: 'sidecar,embedded' }, io)).to.equal(0);
    expect(out.at(-1)).to.match(/^Picked embedded:/);
    expect(await pickCommand([file, 'lrclib:1'], { providers: 'sidecar,embedded' }, io)).to.equal(1);
    expect(err.at(-1)).to.equal('No candidate lrclib:1 for A - T; list them with sleeve lyrics --all');
    expect(await pickCommand([file, '9'], { providers: 'sidecar,embedded' }, io)).to.equal(1);
    const invalid = await pickCommand([file, 'nonsense'], {}, io).catch(caught => caught);
    expect(invalid.message).to.equal('Invalid candidate: nonsense (use provider:id, or a number from sleeve lyrics --all)');
    const missing = await pickCommand([], {}, io).catch(caught => caught);
    expect(missing.message).to.match(/^Give a candidate/);
  });

  it('pins an online candidate by its id, using the stored answer', async () => {
    const fake = fakeFetch([{ match: /\/api\/get\?/, body: fixture('lrclib/get-death-cab-interior-decorator.json') }, { match: /\/api\/search\?/, body: [] }]);
    const track = { artist: 'Death Cab for Cutie', title: 'Death of an Interior Decorator', duration: '177', providers: 'lrclib' };
    expect(await pickCommand(['lrclib:321980'], track, io, { fetch: fake.fetch })).to.equal(0);
    expect(out.at(-1)).to.match(/^Picked lrclib:321980 for Death Cab for Cutie - Death of an Interior Decorator: lrclib: /);
    expect(await main(['lyrics', '-a', track.artist, '-t', track.title, '-d', '177', '-p', 'lrclib'], io)).to.equal(0);
    expect(err.at(-1)).to.match(/, pinned$/);
    // One lookup (get, and its search for word times), stored and used again
    expect(fake.calls.filter(call => call.url.includes('/api/get?'))).to.have.length(1);
  });

  it('shifts the lyrics shown by an offset, for the candidate it was set against only', async () => {
    expect(await main(['offset', file, ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal('No offset for A - T');
    expect(await main(['offset', file, '-500', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Offset -500ms, shared, on sidecar:${dir}/song.lrc (A - T)`);
    expect(await main(['lyrics', file, ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal('[00:01.50]Sidecar\n[00:03.50]Two');
    expect(err.at(-1)).to.match(/score 1\.00, offset -500ms$/);
    expect(await main(['lyrics', file, '--format', 'plain', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal('Sidecar\nTwo');
    expect(await main(['lyrics', file, '--json', ...local], io)).to.equal(0);
    const json = JSON.parse(out.at(-1)!);
    expect(json).to.deep.include({ offsetMs: -500, pinned: false });
    expect(json.best.lyrics.lines[0].time).to.equal(2000);

    expect(await main(['offset', file, ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Shared offset -500ms for sidecar:${dir}/song.lrc (A - T)`);
    // The .lrc timed anew: the offset was for the old times
    await writeFile(path.join(dir, 'song.lrc'), '[00:01.20]Sidecar\n[00:03.20]Two');
    expect(await main(['lyrics', file, ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal('[00:01.20]Sidecar\n[00:03.20]Two');
    expect(await main(['offset', file, ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Shared offset -500ms for sidecar:${dir}/song.lrc, whose times have changed since; not applied`);
    await writeFile(path.join(dir, 'song.lrc'), '[00:02.00]Sidecar\n[00:04.00]Two');
    await main(['pick', file, '2', ...local], io);
    expect(await main(['lyrics', file, ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal('[00:01.00]Embedded');
    expect(await main(['offset', file, ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Shared offset -500ms for sidecar:${dir}/song.lrc, which is not the lyrics shown now (${embeddedRef()}); not applied`);

    expect(await main(['offset', file, '+250', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Offset +250ms, shared, on ${embeddedRef()} (A - T)`);
    expect(await main(['offset', file, '0', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal('Removed the shared offset for A - T');
    expect(await main(['offset', '--reset', file], io)).to.equal(0);
    expect(out.at(-1)).to.equal('No shared offset for A - T');
  });

  it('keeps an offset per player with --player, listed after the shared one', async () => {
    expect(await main(['offset', file, '1.5s', ...local], io)).to.equal(0);
    expect(await main(['offset', file, '2.5s', '--player', 'mpd', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Offset +2500ms for mpd on sidecar:${dir}/song.lrc (A - T)`);
    expect(await main(['offset', file, '-800', '--player', 'spotify', ...local], io)).to.equal(0);
    out.length = 0;
    expect(await main(['offset', file, ...local], io)).to.equal(0);
    const ref = `sidecar:${dir}/song.lrc`;
    expect(out).to.deep.equal([`Shared offset +1500ms for ${ref} (A - T)`, `mpd offset +2500ms for ${ref} (A - T)`, `spotify offset -800ms for ${ref} (A - T)`]);
    // A player's 0 stands against the shared offset; --reset drops it, back to the shared one
    expect(await main(['offset', file, '0', '--player', 'mpd', ...local], io)).to.equal(0);
    expect(out.at(-1)).to.equal(`Offset 0ms for mpd on ${ref} (A - T)`);
    expect(await main(['offset', file, '--reset', '--player', 'mpd'], io)).to.equal(0);
    expect(out.at(-1)).to.equal('Removed mpd\'s offset for A - T');
    const bad = await offsetCommand([file, '100'], { player: 'no way' }, io).catch(caught => caught);
    expect(bad.message).to.equal('Invalid player: no way (a name like mpd or spotify)');
  });

  it('rejects offsets it cannot read and has nothing to offset without lyrics', async () => {
    const bad = await offsetCommand([file, 'soon'], {}, io).catch(caught => caught);
    expect(bad.message).to.equal('Invalid offset: soon (milliseconds like 250 or -1200, or seconds like 2.5s)');
    const both = await offsetCommand([file, '100'], { reset: true }, io).catch(caught => caught);
    expect(both.message).to.equal('Give an offset or --reset, not both');
    const bare = await writeTaggedMp3(path.join(dir, 'bare.mp3'), { artist: 'B', title: 'U' });
    expect(await offsetCommand([bare, '100'], { providers: 'sidecar,embedded' }, io)).to.equal(1);
    expect(err.at(-1)).to.equal('No lyrics found for B - U, so nothing to offset');
  });
});
