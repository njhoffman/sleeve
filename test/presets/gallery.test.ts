import { expect } from 'chai';
import type { DisplayRequest } from '../../src/daemon/server.ts';
import { everywhere, lookOf, presetNamed, PRESETS, type Preset, type Styles } from '../../src/presets/catalogue.ts';
import { Gallery, presetMadeOf, presetOfLook } from '../../src/presets/gallery.ts';
import { STYLE_KINDS, type Look } from '../../src/presets/kinds.ts';
import { readOwnPreset, type OwnPreset } from '../../src/presets/own.ts';
import type { DemoSong } from '../../src/protocol/messages.ts';
import { stylesKey, type Rating } from '../../src/presets/ratings.ts';
import { STYLES } from '../../src/presets/styles.ts';

function setUp(useSong?: (song: DemoSong) => Promise<void>) {
  const own = new Map<string, OwnPreset>();
  const rated = new Map<string, Map<string, Rating>>();
  const shown: DisplayRequest[] = [], windows: string[] = [], moves: string[] = [];
  const timers: Array<() => void> = [];
  const gallery = new Gallery({
    presets: () => {
      const mine = [...own].map(([name, preset]) => readOwnPreset(name, JSON.stringify(preset)));
      return [...PRESETS.filter(({ name }) => !own.has(name)), ...mine];
    },
    save: (name, preset) => void own.set(name, preset), remove: name => own.delete(name), own: () => new Set(own.keys()),
    ratings: {
      all: () => new Map([...rated].map(([name, each]) => [name, new Map(each)])),
      saved: (preset, rating) => void rated.set(preset, new Map(rating === null ? [] : [['', rating]])),
      rate: (preset, chosen, rating) => {
        const each = rated.get(preset) ?? new Map<string, Rating>();
        rated.set(preset, each);
        if (rating === null) each.delete(stylesKey(chosen));
        else each.set(stylesKey(chosen), rating);
      },
      forget: preset => void rated.delete(preset)
    },
    useSong, display: request => shown.push(request), openWindow: () => windows.push('open'), closeWindow: () => windows.push('close'), onMove: name => moves.push(name), intervalMs: 1000,
    setTimer: run => timers.push(run), clearTimer: timer => { timers[timer as number - 1] = () => { throw new Error('a cleared timer ran'); }; }
  });
  return { gallery, own, shown, windows, moves, timers };
}

describe('the preset gallery', () => {
  it('ends on the second of two quick switches of the song, and tells the stage\'s own', async () => {
    const { gallery } = setUp(song => new Promise(resolve => setTimeout(resolve, song === 'playing' ? 20 : 0)));
    const songs: DemoSong[] = [];
    gallery.onChange(state => songs.push(state.song));
    await Promise.all([gallery.song('playing'), gallery.song('demo')]);
    gallery.songChanged('playing');
    expect(songs).to.deep.equal(['playing', 'demo', 'playing']);
    expect(gallery.current().song).to.equal('playing');
  });

  it('shows a preset in one window, another in its place, and closes it on the one showing', () => {
    const { gallery, shown, windows } = setUp();
    gallery.toggle('pop');
    gallery.toggle('karaoke');
    expect(windows).to.deep.equal(['open']);
    expect(shown.at(-1)).to.deep.equal({ reset: true, ...presetNamed('karaoke')!.change });
    gallery.toggle('karaoke');
    expect(windows).to.deep.equal(['open', 'close']);
    expect(gallery.shown).to.equal(null);
  });

  it('steps through the styles of the kind chosen, the look in the window following, and back to its own', () => {
    const { gallery, shown } = setUp();
    while (gallery.kind !== 'colors') gallery.nextKind(1);
    const choices = gallery.styleChoices('karaoke');
    expect(choices[0]).to.equal(undefined);
    expect(choices).to.not.include('gold');
    gallery.show('karaoke');
    gallery.stepStyle('karaoke', 1);
    expect(gallery.entry('karaoke')!.chosen).to.deep.equal({ colors: choices[1] });
    expect(shown.at(-1)).to.deep.equal({ reset: true, ...lookOf(presetNamed('karaoke')!, { colors: choices[1] }) });
    gallery.stepStyle('karaoke', -2);
    expect(gallery.entry('karaoke')!.chosen).to.deep.equal({ colors: choices.at(-1) });
    const before = shown.length;
    gallery.stepStyle('pop', 1);
    expect(shown.length, 'a preset not in the window').to.equal(before);
    gallery.drop('karaoke');
    expect(shown.at(-1)).to.deep.equal({ reset: true, ...presetNamed('karaoke')!.change });
  });

  it('hides a preset rated 0, and passes over a style rated 0 with it', () => {
    const { gallery } = setUp();
    const all = gallery.entries().length;
    gallery.stepStyle('pop', 1);
    const first = gallery.entry('pop')!.chosen;
    gallery.rate('pop', 0);
    expect(gallery.entries()).to.have.length(all);
    gallery.drop('pop');
    gallery.stepStyle('pop', 1);
    expect(gallery.entry('pop')!.chosen).to.not.deep.equal(first);
    gallery.drop('pop');
    gallery.rate('pop', 0);
    expect(gallery.entries().some(({ preset }) => preset.name === 'pop')).to.equal(false);
    gallery.showHidden = true;
    expect(gallery.entries()).to.have.length(all);
    gallery.rate('pop', null);
    gallery.showHidden = false;
    expect(gallery.entries()).to.have.length(all);
  });

  it('saves a look whole, its rating too, and brings sleeve\'s own back when one in its place is deleted', () => {
    const { gallery, own } = setUp();
    gallery.nextKind(1);
    gallery.stepStyle('ticker-band', 1);
    gallery.rate('ticker-band', 2);
    const look = gallery.look('ticker-band');
    expect(gallery.nameFor('ticker-band')).to.equal('my-ticker-band');
    gallery.save('ticker-band', 'my-band');
    expect(gallery.look('my-band')).to.deep.equal(look);
    expect(gallery.entry('my-band')).to.deep.include({ own: true, rating: 2, chosen: {} });
    expect(gallery.entry('ticker-band')!.chosen).to.deep.equal({});
    expect(gallery.taken('my-band', 'my-band')).to.equal(null);
    expect(gallery.taken('my-band', 'pop')).to.be.a('string');
    expect(gallery.taken('pop', 'my-band')).to.be.a('string');
    expect(() => gallery.save('pop', 'No Name')).to.throw('small letters');
    gallery.save('my-band', 'pop');
    expect(gallery.look('pop')).to.deep.equal(look);
    expect(gallery.remove('pop')).to.equal(true);
    expect(gallery.look('pop')).to.deep.equal(presetNamed('pop')!.change);
    expect(gallery.remove('pop')).to.equal(false);
    expect([...own.keys()]).to.deep.equal(['my-band']);
  });

  it('takes a look apart into the styles it is just made of, and the rest', () => {
    for (const { name, change } of PRESETS) {
      const made = presetOfLook(everywhere(change));
      const clean = (look: Look) => { const { styles, display } = presetOfLook(everywhere(look)); return { styles, display }; };
      expect(clean(lookOf({ styles: made.styles, own: made.display ?? {} })), name).to.deep.equal({ styles: made.styles, display: made.display });
    }
    const colors = STYLES.colors.find(style => style.name === 'blue')!.look;
    expect(presetOfLook({ ...colors, align: 'center' })).to.deep.equal({ styles: { layout: 'centered', colors: 'blue' } });
    expect(presetOfLook({ ...colors, nowArea: '33%x100%+0+0' })).to.deep.equal({ styles: { colors: 'blue' }, display: { nowArea: '33%x100%+0+0' } });
  });

  it('forgets what was thought of a look that another is saved over', () => {
    const { gallery } = setUp();
    gallery.save('pop', 'mine');
    gallery.rate('mine', 0);
    expect(gallery.entries().some(({ preset }) => preset.name === 'mine')).to.equal(false);
    gallery.save('ticker-band', 'mine');
    expect(gallery.entry('mine')).to.deep.include({ rating: null });
    expect(gallery.entries().some(({ preset }) => preset.name === 'mine')).to.equal(true);
  });

  it('keeps the exact look of every preset with a style of each kind in place of its own', () => {
    const chosen: Styles = { layout: 'strip', background: 'flow', colors: 'blue', lettering: 'outlined', words: 'popping' };
    for (const preset of PRESETS as readonly Preset[]) {
      for (const styles of [{}, ...STYLE_KINDS.map(kind => ({ [kind]: chosen[kind] }))]) {
        expect(readOwnPreset('x', JSON.stringify(presetMadeOf(preset, styles))).change, `${preset.name} ${stylesKey(styles)}`).to.deep.equal(lookOf(preset, styles));
      }
    }
  });

  it('tours from a preset past the hidden ones, its card shown only then, and a key in the window moves it', () => {
    const { gallery, moves, timers } = setUp();
    const [first, second, third] = PRESETS.map(({ name }) => name);
    gallery.rate(second, 0);
    gallery.show(first);
    expect(gallery.current()).to.deep.include({ card: false, paused: true, index: 0, name: first });
    gallery.pause(false);
    expect(gallery.current()).to.deep.include({ card: true, paused: false });
    timers.at(-1)!();
    expect(moves).to.deep.equal([third]);
    expect(gallery.shown).to.equal(third);
    gallery.step(-2);
    expect(moves.at(-1)).to.equal(PRESETS.at(-1)!.name);
    gallery.pause(true);
    expect(gallery.touring).to.equal(false);
    gallery.tour(first);
    gallery.windowClosed();
    expect(gallery.touring).to.equal(false);
  });
});
