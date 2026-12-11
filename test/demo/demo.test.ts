import { expect } from 'chai';
import { inflateSync } from 'node:zlib';
import { rasterFormat } from '../../src/daemon/art.ts';
import { DEMO_COVER_SIZE, demoCoverPng } from '../../src/demo/cover.ts';
import { DemoPlayer } from '../../src/demo/player.ts';
import { DEMO_PRESETS, findPreset, presetOptions, shellWord, stylesheetDefaults, type DemoPreset } from '../../src/demo/presets.ts';
import { DEMO_DURATION_MS, DEMO_LINES, DEMO_TRACK, demoResult, timedLine } from '../../src/demo/song.ts';
import { DemoTour, type DemoState } from '../../src/demo/tour.ts';
import type { DisplayRequest } from '../../src/daemon/server.ts';
import { parseCommand, styleNameError, styleValueError, WORD_EASES, WORD_EFFECTS, WORD_STYLES, NOW_PRESETS, type DisplayChange } from '../../src/protocol/messages.ts';
import type { Playback } from '../../src/players/types.ts';
import { parseShellArgs } from '../../src/shell/layout.ts';

describe('the demo song', () => {
  it('shares a line\'s time among its words by their letters and weights, the words joined being the line', () => {
    const line = timedLine(1, 3, 'Hold on~3 me');
    expect(line.time).to.equal(1000);
    expect(line.end).to.equal(3000);
    expect(line.text).to.equal('Hold on me');
    expect(line.words!.map(word => word.text)).to.deep.equal(['Hold ', 'on ', 'me']);
    // Hold 4, on 2 x 3 = 6, me 2: 12 in all over 2 s
    expect(line.words!.map(word => word.time)).to.deep.equal([1000, 1667, 2667]);
  });

  it('has a time for every word, in order, within the song, with gaps long enough for the count-in and backing vocals', () => {
    let last = -1;
    for (const line of DEMO_LINES) {
      expect(line.words!.length, line.text).to.be.greaterThan(0);
      for (const word of line.words!) {
        expect(word.time, line.text).to.be.greaterThan(last);
        last = word.time;
      }
      expect(line.end!).to.be.greaterThan(last);
      expect(line.end!).to.be.at.most(DEMO_DURATION_MS);
    }
    expect(DEMO_LINES[0].time).to.be.at.least(5000);
    expect(DEMO_LINES.some(line => /\(.+\)/.test(line.text))).to.equal(true);
    const gaps = DEMO_LINES.slice(1).map((line, at) => line.time! - DEMO_LINES[at].end!);
    expect(gaps.filter(gap => gap >= 5000)).to.have.length.at.least(2);
  });

  it('answers as the only candidate, synced, with nothing to retry', () => {
    const result = demoResult();
    expect(result.best?.lyrics.synced).to.equal(true);
    expect(result.candidates).to.deep.equal([result.best]);
    expect(result.errors).to.deep.equal([]);
    expect(DEMO_TRACK.durationMs).to.equal(DEMO_DURATION_MS);
  });
});

describe('the demo cover', () => {
  it('is a PNG of the size given that a page would be served', () => {
    const png = demoCoverPng(32);
    expect(rasterFormat(png)).to.equal('image/png');
    expect(png.readUInt32BE(16)).to.equal(32);
    expect(png.readUInt32BE(20)).to.equal(32);
    const idat = png.indexOf('IDAT');
    const rows = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    expect(rows.length).to.equal(32 * (32 * 3 + 1));
  });

  it('draws in more than one color', () => {
    const png = demoCoverPng();
    expect(png.readUInt32BE(16)).to.equal(DEMO_COVER_SIZE);
    const idat = png.indexOf('IDAT');
    const rows = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    const colors = new Set<string>();
    for (let at = 1; at < rows.length; at += 3 * 37) colors.add(rows.subarray(at, at + 3).toString('hex'));
    expect(colors.size).to.be.greaterThan(10);
  });
});

describe('the demo player', () => {
  it('plays from the start, again when the song ends, and seeks within it', async () => {
    let now = 100;
    const timers: Array<{ run: () => void; ms: number }> = [];
    const player = new DemoPlayer(DEMO_TRACK, { monotonic: () => now, setTimer: (run, ms) => { timers.push({ run, ms }); return timers.length; }, clearTimer: () => {} });
    const seen: Array<Playback | null> = [];
    player.onChange(playback => seen.push(playback));
    player.start();
    expect(seen.at(-1)).to.include({ player: 'demo', state: 'playing', positionMs: 0, at: 100, rate: 1 });
    expect(timers.at(-1)!.ms).to.equal(DEMO_DURATION_MS);
    now = 5000;
    await player.seek(70_000);
    expect(seen.at(-1)).to.include({ positionMs: 70_000, at: 5000 });
    expect(timers.at(-1)!.ms).to.equal(DEMO_DURATION_MS - 70_000);
    await player.seek(10_000_000);
    expect(seen.at(-1)!.positionMs).to.equal(DEMO_DURATION_MS - 1);
    timers.at(-1)!.run();
    expect(seen.at(-1)!.positionMs).to.equal(0);
    expect(player.active()).to.equal(seen.at(-1));
  });
});

describe('the demo presets', () => {
  const defaults = stylesheetDefaults();

  it('have names of their own, and each one is a display change sleeved takes', () => {
    expect(new Set(DEMO_PRESETS.map(preset => preset.name)).size).to.equal(DEMO_PRESETS.length);
    for (const preset of DEMO_PRESETS) {
      expect(preset.name, preset.name).to.match(/^[a-z][a-z0-9-]*$/);
      expect(preset.description, preset.name).to.match(/^[A-Z].*[^.]$/);
      const parsed = parseCommand(JSON.stringify({ type: 'display', reset: true, ...preset.change }));
      expect(parsed, preset.name).to.have.property('command');
      for (const [name, value] of Object.entries(preset.change.style ?? {})) {
        expect(styleNameError(name), `${preset.name} ${name}`).to.equal(null);
        expect(styleValueError(name, value), `${preset.name} ${name}`).to.equal(null);
      }
    }
  });

  it('set only what differs from a window\'s defaults, and only variables the stylesheet has', () => {
    for (const preset of DEMO_PRESETS) {
      const settings = Object.keys(preset.change).filter(key => key !== 'style').length + Object.keys(preset.change.style ?? {}).length;
      expect(presetOptions(preset, defaults), preset.name).to.have.length(settings);
      // A --lyrics-art-*, --lyrics-flow-* or --lyrics-swirl-* name stands for the window's of the same name
      for (const name of Object.keys(preset.change.style ?? {})) expect(defaults, `${preset.name} ${name}`).to.have.property(name.replace(/^--lyrics-(?=(?:art|flow|swirl)-)/, '--'));
    }
  });

  it('start from the defaults, and go through every panel, word style, ease and effect', () => {
    expect(DEMO_PRESETS[0].change).to.deep.equal({});
    const used = (key: Exclude<keyof DisplayChange, 'visible'>) => new Set(DEMO_PRESETS.flatMap(preset => String(preset.change[key] ?? '').split(/[ ,]+/)).filter(Boolean));
    for (const preset of NOW_PRESETS.filter(name => name !== 'minimal')) expect(used('preset'), preset).to.include(preset);
    for (const style of WORD_STYLES.filter(name => name !== 'fill')) expect(used('words'), style).to.include(style);
    for (const ease of WORD_EASES.filter(name => name !== 'linear')) expect(used('wordEase'), ease).to.include(ease);
    for (const effect of WORD_EFFECTS) expect(used('wordEffects'), effect).to.include(effect);
    const animations = new Set(DEMO_PRESETS.map(preset => preset.change.style?.['--art-animation']).filter(Boolean));
    for (const animation of ['sleeve-art-swirl', 'sleeve-art-flow', 'sleeve-art-drift']) expect(animations, animation).to.include(animation);
  });

  it('have the looks of backdrop\'s covers: the sharp ones, the Sunamu ones and the tints', () => {
    const named = (name: string) => DEMO_PRESETS.find(preset => preset.name === name)?.change.style ?? {};
    for (const name of ['sharp-turning', 'sharp-tinted', 'sharp-bright', 'sharp-bright-tinted', 'sharp-duotone', 'sunamu', 'sunamu-tinted', 'sunamu-offset', 'sunamu-vivid', 'soft', 'soft-tinted']) {
      expect(named(name)['--art-animation'], name).to.equal('sleeve-art-swirl-css');
      expect(named(name)['--swirl-blur'] === '0px', name).to.equal(name.startsWith('sharp'));
    }
    expect(named('sharp')).to.include({ '--art-blur': '0', '--art-opacity': '1' });
    expect(named('swirl-lively')['--art-animation']).to.equal('sleeve-art-swirl');
  });

  it('read the stylesheet\'s own values, comments left out', () => {
    expect(stylesheetDefaults(':root { /* --a: no; */ --lyrics-scale: 1; --x:\n  2px 3px ; }\nhtml { --lyrics-scale: 9; }')).to.deep.equal({ '--lyrics-scale': '1', '--x': '2px 3px' });
    expect(defaults['--lyrics-scale']).to.equal('1');
    expect(defaults['--art-animation']).to.equal('none');
  });

  it('give their settings as the sleeve shell options that make them, which the shell reads back', () => {
    const preset: DemoPreset = { name: 'x', description: 'X', change: { preset: 'card', words: 'fill', wordEffects: 'rise trail', style: { '--lyrics-sung-color': '#89f7fe #66a6ff', '--lyrics-scale': '1' } } };
    const options = presetOptions(preset, defaults);
    expect(options).to.deep.equal(['--now card', '--lyrics-word-effects rise,trail', '--style \'--lyrics-sung-color=#89f7fe #66a6ff\'']);
    expect(presetOptions(DEMO_PRESETS[0], defaults)).to.deep.equal([]);
    for (const each of DEMO_PRESETS) {
      const words = presetOptions(each, defaults).flatMap(option => {
        const [flag, ...rest] = option.split(' ');
        const value = rest.join(' ');
        return [flag, value.startsWith('\'') ? value.slice(1, -1) : value];
      });
      expect(() => parseShellArgs(['--window', ...words]), each.name).not.to.throw();
    }
  });

  it('quote a value with spaces or quotes for a shell', () => {
    expect(shellWord('--a=1px')).to.equal('--a=1px');
    expect(shellWord('a b')).to.equal('\'a b\'');
    expect(shellWord('it\'s')).to.equal('\'it\'\\\'\'s\'');
  });

  it('are found by name or by number from 1', () => {
    expect(findPreset('pop')).to.equal(DEMO_PRESETS.findIndex(preset => preset.name === 'pop'));
    expect(findPreset('1')).to.equal(0);
    expect(findPreset(String(DEMO_PRESETS.length))).to.equal(DEMO_PRESETS.length - 1);
    for (const text of ['0', String(DEMO_PRESETS.length + 1), '1.5', 'nope']) expect(findPreset(text), text).to.equal(null);
  });
});

describe('the demo tour', () => {
  const presets: DemoPreset[] = [
    { name: 'a', description: 'A', change: {} },
    { name: 'b', description: 'B', change: { words: 'pop' } },
    { name: 'c', description: 'C', change: { align: 'center', style: { '--lyrics-scale': '1.4' } } }
  ];

  function tour(start = 0) {
    const applied: DisplayRequest[] = [];
    const timers = new Map<number, { run: () => void; ms: number }>();
    let id = 0;
    const states: DemoState[] = [];
    const made = new DemoTour(presets, {
      intervalMs: 5000, start, apply: request => applied.push(request),
      setTimer: (run, ms) => { const own = ++id; timers.set(own, { run: () => { timers.delete(own); run(); }, ms }); return own; },
      clearTimer: timer => { timers.delete(timer as number); }
    });
    made.onChange(state => states.push(state));
    return { made, applied, timers, states };
  }

  it('applies each preset whole over a reset, and moves on after the interval', () => {
    const { made, applied, timers, states } = tour();
    made.start();
    expect(applied).to.deep.equal([{ reset: true }]);
    expect(states.at(-1)).to.deep.equal({ index: 0, count: 3, name: 'a', description: 'A', options: [], intervalMs: 5000, paused: false, song: 'demo' });
    expect(timers.size).to.equal(1);
    [...timers.values()][0].run();
    expect(applied.at(-1)).to.deep.equal({ reset: true, words: 'pop' });
    expect(states.at(-1)).to.include({ index: 1, name: 'b' });
    expect(states.at(-1)!.options).to.deep.equal(['--lyrics-words pop']);
    expect(timers.size).to.equal(1);
  });

  it('steps either way, wrapping around, each step a whole interval', () => {
    const { made, applied, timers } = tour(1);
    made.start();
    made.step(-2);
    expect(made.current().index).to.equal(2);
    expect(applied.at(-1)).to.deep.equal({ reset: true, align: 'center', style: { '--lyrics-scale': '1.4' } });
    made.step(1);
    expect(made.current().index).to.equal(0);
    made.step(7);
    expect(made.current().index).to.equal(1);
    expect(timers.size).to.equal(1);
    expect([...timers.values()][0].ms).to.equal(5000);
  });

  it('stops the timer while paused and keeps stepping by hand', () => {
    const { made, timers, states } = tour();
    made.start();
    made.pause(true);
    expect(timers.size).to.equal(0);
    expect(states.at(-1)!.paused).to.equal(true);
    made.step(1);
    expect(timers.size).to.equal(0);
    expect(made.current()).to.include({ index: 1, paused: true });
    const before = states.length;
    made.pause(true);
    expect(states).to.have.length(before);
    made.pause(false);
    expect(timers.size).to.equal(1);
    made.close();
    expect(timers.size).to.equal(0);
  });

  it('switches the song in the order asked, stays on a refused one, and quits through its owner', async () => {
    const asked: string[] = [];
    let refuse = false;
    let quits = 0;
    const made = new DemoTour(presets, {
      intervalMs: 5000, apply: () => {}, onQuit: () => quits++,
      useSong: async song => {
        await new Promise(resolve => setTimeout(resolve, song === 'playing' ? 20 : 0));
        if (refuse) throw new Error('no players');
        asked.push(song);
      }
    });
    const states: DemoState[] = [];
    made.onChange(state => states.push(state));
    // A quick switch there and back ends on the second, each made in turn
    await Promise.all([made.song('playing'), made.song('demo')]);
    expect(asked).to.deep.equal(['playing', 'demo']);
    expect(made.current().song).to.equal('demo');
    expect(states.map(state => state.song)).to.deep.equal(['playing', 'demo']);
    // Already there: nothing asked
    await made.song('demo');
    expect(asked).to.have.length(2);
    refuse = true;
    const error = await made.song('playing').catch(caught => caught);
    expect(error).to.be.instanceOf(Error);
    expect(made.current().song).to.equal('demo');
    made.quit();
    expect(quits).to.equal(1);
  });

  it('starts where it is told, and needs a preset', () => {
    const { made } = tour(5);
    expect(made.current().index).to.equal(2);
    expect(() => new DemoTour([], { intervalMs: 1000, apply: () => {} })).to.throw('needs a preset');
  });
});
