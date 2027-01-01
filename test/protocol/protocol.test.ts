import { expect } from 'chai';
import type { LyricsResult, ScoredCandidate } from '../../src/core/types.ts';
import { describeReport, describeSync, parseWordEffects, parseBackground, parseCommand, parseCoverColors, parseLyricsBackground, parseStylePairs, styleNameError, styleParam } from '../../src/protocol/messages.ts';
import { fromWire, SessionMirror } from '../../src/protocol/mirror.ts';

const best: ScoredCandidate = {
  provider: 'lrclib', id: '1', track: { artist: 'A', title: 'T' }, score: 1, detail: { title: 1, artist: 1, album: null, duration: null },
  lyrics: { synced: true, instrumental: false, lines: [{ time: 1000, text: 'one' }, { time: 3000, text: 'two' }] }
};
const result: LyricsResult = { best, candidates: [best], rejected: [], errors: [], pinned: false, offsetMs: 0 };
const track = { key: 'k', artist: 'A', title: 'T', durationMs: 60_000 };

describe('describeReport', () => {
  it('says what was reported and what shows now', () => {
    expect(describeReport({ kind: 'wrong', ref: 'lrclib:1', next: 'netease:2', untimed: false })).to.equal('Wrong lyrics: lrclib:1; showing netease:2');
    expect(describeReport({ kind: 'wrong', ref: 'lrclib:1', next: null, untimed: false })).to.equal('Wrong lyrics: lrclib:1; no lyrics left');
    expect(describeReport({ kind: 'mistimed', ref: 'lrclib:1', next: 'lrclib:1', untimed: true })).to.equal('Wrong times: lrclib:1; showing the words without times');
    expect(describeSync({ player: 'mpd', errorMs: 12, roundTripMs: 3, latencyMs: 0 })).to.equal('mpd: off by +12 ms, round trip 3 ms');
    expect(describeSync({ player: 'spotify', errorMs: -40, roundTripMs: 1, latencyMs: 150 })).to.equal('spotify: off by -40 ms, round trip 1 ms, latency 150 ms');
    expect(describeReport({ kind: 'words', ref: 'lrclib:1', next: 'lrclib:1', untimed: false })).to.equal('Wrong word times: lrclib:1; showing its lines without them');
  });
});

describe('parseCommand', () => {
  it('takes reports of the two kinds only', () => {
    expect(parseCommand('{"type":"report","kind":"mistimed"}')).to.deep.equal({ command: { type: 'report', kind: 'mistimed' } });
    expect(parseCommand('{"type":"unreport"}')).to.deep.equal({ command: { type: 'unreport' } });
    expect(parseCommand('{"type":"display","words":"pop"}')).to.deep.equal({ command: { type: 'display', words: 'pop' } });
    expect(parseCommand('{"type":"display","words":"loud"}')).to.deep.equal({ error: 'display needs words to be fill, word, pop, underline, none' });
    expect(parseCommand('{"type":"display","direction":"horizontal"}')).to.deep.equal({ command: { type: 'display', direction: 'horizontal' } });
    expect(parseCommand('{"type":"display","direction":"up"}')).to.deep.equal({ error: 'display needs direction to be vertical, horizontal' });
    expect(parseCommand('{"type":"display","wordEase":"steps"}')).to.deep.equal({ command: { type: 'display', wordEase: 'steps' } });
    expect(parseCommand('{"type":"display","wordEase":"bounce"}')).to.deep.equal({ error: 'display needs wordEase to be linear, ease-out, ease-in-out, steps' });
    expect(parseCommand('{"type":"display","wordEffects":"pulse wave"}')).to.deep.equal({ command: { type: 'display', wordEffects: 'pulse wave' } });
    expect(parseCommand('{"type":"display","wordEffects":"none"}')).to.deep.equal({ command: { type: 'display', wordEffects: 'none' } });
    const effects = 'display needs wordEffects to be none or some of pulse, ripple, wave, swell, spotlight, bounce, rise, trail, flicker, jitter, type, focus';
    expect(parseCommand('{"type":"display","wordEffects":"pulse sparkle"}')).to.deep.equal({ error: effects });
    expect(parseCommand('{"type":"display","wordEffects":["pulse"]}')).to.deep.equal({ error: effects });
    expect(parseCommand('{"type":"latency","nudge":-50}')).to.deep.equal({ command: { type: 'latency', nudge: -50 } });
    expect(parseCommand('{"type":"latency","player":"mpd","ms":200}')).to.deep.equal({ command: { type: 'latency', player: 'mpd', ms: 200 } });
    expect(parseCommand('{"type":"latency","ms":-1}')).to.deep.equal({ error: 'latency\'s ms must be whole milliseconds, not negative' });
    expect(parseCommand('{"type":"latency","ms":1,"nudge":1}')).to.deep.equal({ error: 'latency takes ms or nudge, not both' });
    expect(parseCommand('{"type":"tap"}')).to.deep.equal({ command: { type: 'tap' } });
    expect(parseCommand('{"type":"tap","at":1764900000000}')).to.deep.equal({ command: { type: 'tap', at: 1764900000000 } });
    expect(parseCommand('{"type":"tap","at":"now"}')).to.deep.equal({ error: 'tap\'s at must be whole milliseconds of the wall clock' });
    expect(parseCommand('{"type":"report","kind":"bad"}')).to.deep.equal({ error: 'report needs kind, wrong, mistimed or words' });
    expect(parseCommand('{"type":"report","kind":"words"}')).to.deep.equal({ command: { type: 'report', kind: 'words' } });
    expect(parseCommand('{"type":"sync"}')).to.deep.equal({ command: { type: 'sync' } });
  });

  it('takes every command with what it needs', () => {
    expect(parseCommand('{"type":"nudge","ms":-100,"id":3}')).to.deep.equal({ command: { type: 'nudge', ms: -100, id: 3 } });
    expect(parseCommand('{"type":"pick","ref":"lrclib:1","id":"a"}')).to.deep.equal({ command: { type: 'pick', ref: 'lrclib:1', id: 'a' } });
    expect(parseCommand('{"type":"subscribe","lines":true}')).to.deep.equal({ command: { type: 'subscribe', lines: true } });
    expect(parseCommand('{"type":"mark","mark":"instrumental"}')).to.deep.equal({ command: { type: 'mark', mark: 'instrumental' } });
    expect(parseCommand('{"type":"mark","mark":"maybe"}')).to.deep.equal({ error: 'mark needs mark, none or instrumental' });
    expect(parseCommand('{"type":"display","instance":"DP-3-lyrics","preset":"full","position":"bottom-left","align":"center","visible":false}')).to.have.property('command');
    expect(parseCommand('{"type":"display","reset":true}')).to.have.property('command');
    expect(parseCommand('{"type":"display","preset":"card","position":"center"}')).to.have.property('command');
    expect(parseCommand('{"type":"display","preset":"strip"}')).to.have.property('command');
    expect(parseCommand('{"type":"display","lyricsArea":"33%x100%+0+0","nowArea":"67%x100%+33%+0"}')).to.have.property('command');
    // No lyrics at all since 0.54.0; a panel always has an area
    expect(parseCommand('{"type":"display","lyricsArea":"none"}')).to.have.property('command');
    expect(parseCommand('{"type":"display","nowArea":"none"}')).to.have.property('error');
    for (const area of ['rubbish', '0x100+0+0', '100x0%+0+0', '100x100', '33%x100%', 5]) {
      const parsed = parseCommand(JSON.stringify({ type: 'display', lyricsArea: area })) as { error: string };
      expect(parsed.error, String(area)).to.include('lyricsArea').and.include(String(area));
    }
    for (const fill of ['transparent', '#102030', '#10203099', 'cover', 'cover@0.6', 'cover@1', 'COVER']) expect(parseCommand(JSON.stringify({ type: 'display', background: fill })), fill).to.have.property('command');
    for (const fill of ['clear', '#12', '#1020309', 'cover@2', 'cover@', 5]) {
      expect((parseCommand(JSON.stringify({ type: 'display', background: fill })) as { error: string }).error, String(fill)).to.include('background').and.include(String(fill));
    }
    expect(parseBackground('#10203080')).to.deep.include({ kind: 'color', color: '#102030' });
    // Behind the lyrics alone (0.57.0): the same fills, and none
    for (const fill of ['none', 'transparent', '#102030', '#10203099', 'cover', 'cover@0.6']) expect(parseCommand(JSON.stringify({ type: 'display', lyricsBackground: fill })), fill).to.have.property('command');
    for (const fill of ['clear', 'cover@2', '', 5]) {
      expect((parseCommand(JSON.stringify({ type: 'display', lyricsBackground: fill })) as { error: string }).error, String(fill)).to.include('lyricsBackground');
    }
    expect(parseLyricsBackground('None')).to.deep.equal({ kind: 'transparent' });
    expect(parseLyricsBackground('cover@0.5')).to.deep.equal({ kind: 'cover', alpha: 0.5 });
    expect(parseLyricsBackground('auto')).to.equal(null);
    // A page's cover colors (0.58.0)
    const colors = { background: '#402030', main: [{ color: '#802040', share: 0.6 }], darkVibrant: null };
    expect(parseCommand(JSON.stringify({ type: 'coverColors', key: 'k1', colors }))).to.have.property('command');
    for (const [bad, wrong] of [
      [{ key: '', colors }, 'key'],
      [{ key: 'k1', colors: { ...colors, background: 'red' } }, 'colors'],
      [{ key: 'k1', colors: { ...colors, main: [{ color: '#802040', share: 2 }] } }, 'colors'],
      [{ key: 'k1', colors: { ...colors, main: Array(7).fill({ color: '#802040', share: 0.1 }) } }, 'colors'],
      [{ key: 'k1', colors: { ...colors, darkVibrant: 'auto' } }, 'colors'],
      [{ key: 'k1' }, 'colors']
    ] as const) {
      expect((parseCommand(JSON.stringify({ type: 'coverColors', ...bad })) as { error: string }).error, JSON.stringify(bad)).to.include(wrong);
    }
    expect(parseCoverColors({ ...colors, darkVibrant: '#5a1a30' })).to.deep.equal({ ...colors, darkVibrant: '#5a1a30' });
    expect((parseBackground('#10203080') as { alpha: number }).alpha).to.be.closeTo(0.5, 0.01);
    expect(parseBackground('cover')).to.deep.equal({ kind: 'cover', alpha: null });
    expect(parseBackground('cover@.6')).to.deep.equal({ kind: 'cover', alpha: 0.6 });
    // The artist's picture in the cover's place (0.110.0)
    expect(parseBackground('artist')).to.deep.equal({ kind: 'cover', alpha: null, artist: true });
    expect(parseBackground('Artist@0.6')).to.deep.equal({ kind: 'cover', alpha: 0.6, artist: true });
    expect(parseBackground('artist@2')).to.equal(null);
    expect(parseLyricsBackground('artist')).to.deep.equal({ kind: 'cover', alpha: null, artist: true });
    expect(parseCommand('{"type":"display","background":"artist@0.5","lyricsBackground":"artist"}')).to.have.property('command');
    expect(styleNameError('--now-art')).to.equal(null);
    expect(parseCommand('{"type":"display"}')).to.deep.equal({ error: 'display needs something to change' });
    expect(parseCommand('{"type":"display","replace":true}')).to.have.property('command');
    expect(parseCommand('{"type":"display","replace":"yes"}')).to.deep.equal({ error: 'display needs replace to be true or false' });
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--art-animation': 'sleeve-art-swirl', '--swirl-timing': 'cubic-bezier(0.4, 0, 0.6, 1)', '--lyrics-scrim': '', '--flow-zoom': '1.4' } }))).to.have.property('command');
    // The now-playing panel's size and margin, since 0.49.0; its other variables stay the page's own
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--now-scale': '2.5', '--now-margin': '48px' } }))).to.have.property('command');
    // The values as checked: blank drops the name, padding goes, so nothing longer than the limit is kept
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--art-size': '   ', '--art-blur': ' 4px \n' } }))).to.deep.equal({ command: { type: 'display', style: { '--art-size': '', '--art-blur': '4px' } } });
    const padded = parseCommand(JSON.stringify({ type: 'display', style: { '--art-blur': `4px${' '.repeat(10_000)}` } }));
    expect((padded as { command: { style: Record<string, string> } }).command.style['--art-blur']).to.equal('4px');
    // The parts' opacities, since 0.78.0
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--now-opacity': '0.5', '--now-cover-opacity': '0', '--now-text-opacity': '80%', '--background-opacity': '0.3', '--lyrics-past-opacity': '0.2', '--lyrics-background-opacity': '0.5' } }))).to.have.property('command');
    // The panel's look, since 0.80.0
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--now-text-scale': '1.4', '--now-color': '#ffd000', '--now-background': '#000000a0', '--now-background-shape': 'ellipse', '--now-title-weight': '800', '--now-halo': '0.5', '--now-halo-size': '0.4em' } }))).to.have.property('command');
    // The containers, more opacities and lettering, since 0.100.0
    expect(parseCommand(JSON.stringify({ type: 'display', style: {
      '--now-background-gradient': 'linear-gradient(120deg, #ff6a8850, #2a3a8a30 70%)', '--now-background-mask': 'linear-gradient(to right, #000, transparent)', '--now-background-falloff': 'smooth',
      '--now-background-shadow': '0 12px 30px #000000a0', '--now-background-inner-shadow': '0 0 20px #000000', '--now-background-border': '1px solid #ffffff38', '--now-background-blur': '14px', '--now-background-opacity': '0.5',
      '--now-title-opacity': '0.9', '--now-seek-opacity': '50%', '--now-badge-opacity': '0', '--now-shadow-opacity': '0', '--now-font': 'Georgia, serif', '--now-letter-spacing': '0.04em', '--now-cover-radius': '50%', '--now-cover-spin': '8s',
      '--lyrics-mask': 'on', '--lyrics-background-gradient': 'radial-gradient(closest-side, #4a2a6ac0, #0a0e1c00)', '--lyrics-tilt': '25deg'
    } }))).to.have.property('command');
    // The song fade, since 0.81.0
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--song-fade': '1.2s' } }))).to.have.property('command');
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--motion': 'reduced' } }))).to.have.property('command');
    // The lyric text, since 0.56.0
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--lyrics-scale': '1.5', '--lyrics-color': '#ffd000', '--lyrics-color-coming': 'auto', '--lyrics-weight': '500', '--lyrics-current-weight': '800', '--lyrics-current-glow': '12px', '--lyrics-fade-top': '10%', '--lyrics-clear-bottom': '4%' } }))).to.have.property('command');
    for (const [style, wrong] of [
      [{ '--now-preset': 'full' }, '--now-preset'],
      [{ '--now-scale-x': '2' }, '--now-scale-x'],
      [{ '--now-foo-opacity': '1' }, '--now-foo-opacity'],
      [{ '--now-background-mask': 'url(x)' }, '--now-background-mask'],
      [{ '--background': 'cover' }, '--background'],
      [{ '--now-veil': '#000000' }, '--now-veil'],
      [{ '--now-area': '33%x100%+0+0' }, '--now-area'],
      [{ '--lyrics-scrim-alpha': '1' }, '--lyrics-scrim-alpha'],
      [{ '--lyrics': '1' }, '--lyrics'],
      // The page's own options go as options, never as style (0.57.2)
      [{ '--lyrics-area': '50%x100%+0+0' }, 'own option'],
      [{ '--lyrics-align': 'center' }, 'own option'],
      [{ '--lyrics-direction': 'horizontal' }, 'own option'],
      [{ '--lyrics-background': 'cover' }, 'own option'],
      [{ '--swirl-tint-color': '#102030' }, '--swirl-tint-color'],
      [{ '--art-layer-opacity': '1' }, '--art-layer-opacity'],
      [{ color: 'red' }, 'color'],
      [{ '--art-size': 512 }, '--art-size'],
      [{ '--art-blur': 'url(http:x)' }, 'url'],
      [{ '--art-blur': '0; } body { display: none' }, 'characters'],
      [{ '--art-blur': '"0"' }, 'characters'],
      [['--art-size'], 'object']
    ] as const) {
      expect((parseCommand(JSON.stringify({ type: 'display', style })) as { error: string }).error, JSON.stringify(style)).to.include('style').and.include(wrong);
    }
    expect(parseCommand(JSON.stringify({ type: 'display', style: { '--lyrics-background-edge': '10%' } }))).to.have.property('command');
    for (const bad of ['{"instance":"__proto__","preset":"full"}', '{"preset":"huge"}', '{"position":"middle"}', '{"align":"up"}', '{"visible":"no"}', '{"reset":1}', '{"instance":"","preset":"full"}']) {
      expect(parseCommand(JSON.stringify({ type: 'display', ...JSON.parse(bad) })), bad).to.have.property('error');
    }
    expect(parseCommand('{"type":"seek","ms":61500}')).to.deep.equal({ command: { type: 'seek', ms: 61_500 } });
    for (const ms of [-1, 1.5, '10', null]) expect(parseCommand(JSON.stringify({ type: 'seek', ms }))).to.deep.equal({ error: 'seek needs ms, whole milliseconds, not negative' });
    for (const type of ['unpick', 'refresh', 'candidates', 'state']) expect(parseCommand(JSON.stringify({ type }))).to.have.property('command');
  });

  it('says what is wrong, with the id when there is one', () => {
    expect(parseCommand('nope')).to.deep.equal({ error: 'Not JSON' });
    expect(parseCommand('[1]')).to.deep.equal({ error: 'Not a JSON object' });
    expect(parseCommand('{"type":"jump","id":7}')).to.deep.equal({ error: 'Unknown command: jump', id: 7 });
    expect(parseCommand('{"type":"nudge","ms":1.5}')).to.deep.equal({ error: 'nudge needs ms, whole milliseconds' });
    expect(parseCommand('{"type":"offset"}')).to.deep.equal({ error: 'offset needs ms, whole milliseconds' });
    expect(parseCommand('{"type":"nudge","ms":100,"scope":"everyone"}')).to.deep.equal({ error: 'nudge\'s scope must be player or shared' });
    expect(parseCommand('{"type":"unoffset","scope":1}')).to.deep.equal({ error: 'unoffset\'s scope must be player or shared' });
    expect(parseCommand('{"type":"offset","ms":-250,"scope":"shared"}')).to.deep.equal({ command: { type: 'offset', ms: -250, scope: 'shared' } });
    expect(parseCommand('{"type":"offsets","id":3}')).to.deep.equal({ command: { type: 'offsets', id: 3 } });
    expect(parseCommand('{"type":"pick","ref":""}')).to.deep.equal({ error: 'pick needs ref, as provider:id' });
    expect(parseCommand('{"type":"subscribe"}')).to.deep.equal({ error: 'subscribe needs lines, true or false, or lyrics, all or best' });
    expect(parseCommand('{"type":"subscribe","lines":1}')).to.deep.equal({ error: 'subscribe needs lines, true or false' });
    expect(parseCommand('{"type":"subscribe","lyrics":"best"}')).to.deep.equal({ command: { type: 'subscribe', lyrics: 'best' } });
    expect(parseCommand('{"type":"state","id":{}}')).to.deep.equal({ error: 'id must be a string or a number' });
  });
});

describe('SessionMirror', () => {
  it('reads style as NAME=VALUE flags or a URL\'s NAME:VALUE pairs, and writes the URL form back', () => {
    expect(parseStylePairs(['--art-size=512', '--swirl-timing=cubic-bezier(0, 0, 1, 1)', ''], '=')).to.deep.equal({ style: { '--art-size': '512', '--swirl-timing': 'cubic-bezier(0, 0, 1, 1)' } });
    expect(parseStylePairs('--art-size:512;--art-blur:0'.split(';'), ':')).to.deep.equal({ style: { '--art-size': '512', '--art-blur': '0' } });
    expect(parseStylePairs(['--art-size'], '=')).to.deep.equal({ error: '--art-size is not NAME=VALUE' });
    expect(parseStylePairs(['--now-preset=full'], '=')).to.have.property('error');
    expect(styleParam({ '--art-size': '512', '--art-blur': '0' })).to.equal('--art-size:512;--art-blur:0');
  });

  it('merges style name by name, an instance\'s over every page\'s', () => {
    const mirror = new SessionMirror();
    mirror.apply({ type: 'display', displays: { '*': { style: { '--art-size': '512', '--art-blur': '0' } }, one: { style: { '--art-blur': '2' } } } });
    expect(mirror.displayFor('one').style).to.deep.equal({ '--art-size': '512', '--art-blur': '2' });
    expect(mirror.displayFor('two').style).to.deep.equal({ '--art-size': '512', '--art-blur': '0' });
    mirror.apply({ type: 'display', displays: { '*': { preset: 'full' } } });
    expect(mirror.displayFor('one')).to.deep.equal({ preset: 'full' });
  });

  it('gives a page its instance\'s display changes over every page\'s, and forgets them when the daemon starts over', () => {
    const mirror = new SessionMirror();
    expect(mirror.displayFor('one')).to.deep.equal({});
    const seen = mirror.displaysSeen;
    mirror.apply({ type: 'display', displays: { '*': { preset: 'minimal', align: 'center' }, one: { preset: 'full' } } });
    expect(mirror.displaysSeen).to.be.greaterThan(seen);
    expect(mirror.displayFor('one')).to.deep.equal({ preset: 'full', align: 'center' });
    expect(mirror.displayFor('two')).to.deep.equal({ preset: 'minimal', align: 'center' });
    expect(mirror.displayFor(null)).to.deep.equal({ preset: 'minimal', align: 'center' });
    const before = mirror.displaysSeen;
    mirror.apply({ type: 'hello', protocol: 1, version: 'x' });
    expect(mirror.displayFor('one')).to.deep.equal({});
    expect(mirror.displaysSeen).to.be.greaterThan(before);
  });

  it('has the look kept over a restart under every page\'s changes, but for a page a program places', () => {
    const mirror = new SessionMirror();
    const kept = { words: 'pop' as const, align: 'left' as const, replace: true, style: { '--lyrics-scale': '1.5' } };
    mirror.apply({ type: 'display', displays: { '*': { align: 'center' }, one: { style: { '--lyrics-weight': '700' } } }, kept });
    expect(mirror.displayFor(null)).to.deep.equal({ ...kept, align: 'center' });
    expect(mirror.displayFor('one')).to.deep.equal({ ...kept, align: 'center', style: { '--lyrics-scale': '1.5', '--lyrics-weight': '700' } });
    expect(mirror.displayFor('one', true)).to.deep.equal({ align: 'center', style: { '--lyrics-weight': '700' } });
    mirror.apply({ type: 'display', displays: { '*': { words: 'fill', replace: true } }, kept });
    expect(mirror.displayFor(null)).to.deep.equal({ words: 'fill', replace: true });
    mirror.apply({ type: 'hello', protocol: 1, version: 'x' });
    expect(mirror.displayFor(null)).to.deep.equal({});
  });

  it('takes a look to keep for every page only, and a page\'s own look checked as a change is', () => {
    const error = (command: object) => (parseCommand(JSON.stringify(command)) as { error?: string }).error;
    expect(error({ type: 'display', words: 'pop', replace: true, keep: true })).to.equal(undefined);
    expect(error({ type: 'display', words: 'pop', keep: true })).to.include('keeps only');
    expect(error({ type: 'display', words: 'pop', replace: true, keep: true, instance: 'one' })).to.include('keeps only');
    expect(error({ type: 'look', mode: 'overlay', look: { words: 'pop' } })).to.equal(undefined);
    expect(error({ type: 'look', mode: 'overlay', look: { words: 'nope' } })).to.include('words');
    expect(error({ type: 'look', mode: 'tv', look: {} })).to.include('mode');
    expect(error({ type: 'look', mode: 'window' })).to.include('look needs look');
  });

  it('puts the daemon\'s wall-clock stamp on the local monotonic clock', () => {
    // Sent 250 ms ago by the wall clock; locally that is monotonic 750
    const playback = fromWire({ player: 'mpd', state: 'playing', track, positionMs: 5000, at: 1_000_000, rate: 1 }, { wall: () => 1_000_250, monotonic: () => 1000 });
    expect(playback).to.deep.include({ at: 750, changedAt: 750, positionMs: 5000 });
  });

  it('corrects for a daemon on another machine whose clock is off, as hello gives it', () => {
    // The daemon's clock is 3 s ahead: its stamp 2 s before its now is 2 s ago here, not 5
    const mirror = new SessionMirror({ wall: () => 50_000, monotonic: () => 10_000 });
    mirror.apply({ type: 'hello', protocol: 1, version: '9.9.9', now: 53_000 });
    expect(mirror.skew).to.equal(3000);
    mirror.apply({ type: 'playback', playback: { player: 'mpd', state: 'playing', track, positionMs: 5000, at: 51_000, rate: 1 } });
    expect(mirror.current().playback).to.deep.include({ at: 8000 });
    expect(mirror.position(10_000)).to.equal(7000);
    // An older daemon sends no clock: taken as this one
    mirror.apply({ type: 'hello', protocol: 1, version: '9.9.8' });
    expect(mirror.skew).to.equal(0);
  });

  it('rebuilds the session state from messages and finds the line playing', () => {
    let wall = 10_000;
    const mirror = new SessionMirror({ wall: () => wall, monotonic: () => wall });
    const changes: unknown[] = [];
    mirror.onChange(state => changes.push(state));
    expect(mirror.apply({ type: 'hello', protocol: 1, version: '9.9.9' })).to.equal(false);
    expect(mirror.version).to.equal('9.9.9');
    expect(mirror.apply({ type: 'offset', offsetMs: 100 })).to.equal(false);
    mirror.apply({ type: 'playback', playback: { player: 'mpd', state: 'playing', track, positionMs: 500, at: 10_000, rate: 1 } });
    mirror.apply({ type: 'lyrics', key: 'mpd:k', trackKey: 'k', query: { artist: 'A', title: 'T' }, loading: false, error: null, result });
    mirror.apply({ type: 'players', problems: [{ player: 'spotify', problem: 'not running' }] });
    expect(mirror.problems()).to.deep.equal([{ player: 'spotify', problem: 'not running' }]);
    expect(mirror.line(wall).index).to.equal(-1);
    expect(mirror.line(wall + 600)).to.deep.include({ index: 0, time: 1000 });
    expect(mirror.position(wall + 600)).to.equal(1100);
    mirror.apply({ type: 'offset', offsetMs: 2000 });
    expect(mirror.current().result!.offsetMs).to.equal(2000);
    expect(mirror.line(wall + 600).index).to.equal(-1);
    mirror.apply({ type: 'playback', playback: null });
    expect(mirror.position()).to.equal(0);
    expect(changes).to.have.length(4);
  });
});

describe('parseWordEffects', () => {
  it('reads a list of effects, spaces or commas between, each once and in their own order', () => {
    expect(parseWordEffects('pulse')).to.deep.equal(['pulse']);
    expect(parseWordEffects(' Trail, pulse  wave,pulse ')).to.deep.equal(['pulse', 'wave', 'trail']);
    expect(parseWordEffects('none')).to.deep.equal([]);
    expect(parseWordEffects('')).to.deep.equal([]);
    expect(parseWordEffects('pulse none')).to.equal(null);
    expect(parseWordEffects('pulse glitter')).to.equal(null);
  });
});
