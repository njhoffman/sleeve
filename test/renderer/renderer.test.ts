import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { expect } from 'chai';
import { mkdtemp, rm, utimes, writeFile, mkdir } from 'node:fs/promises';
import { request } from 'node:http';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { LyricsResult, ScoredCandidate } from '../../src/core/types.ts';
import { SleeveDaemon } from '../../src/daemon/server.ts';
import { sourceFor, SOURCE_ROOT, StaticFiles } from '../../src/daemon/static.ts';
import { NowPlaying } from '../../src/now/session.ts';
import type { NowState } from '../../src/now/state.ts';
import { PlayerHub } from '../../src/players/hub.ts';
import { Connection } from '../../src/renderer/connection.ts';
import { choiceIndex, focusUnder, softness, SOFT_SHAPES, outlineParts, flickerAnimation, FLICKER_MS, jitterAnimation, JITTER_MS, linesAway, FOCUS_STEPS, anchorShare, customMask, gradientWash, lyricsMasked, fadedBackground, nowBacking, partOpacity, backingParts, backingWords, candidateEntries, syncBadge, sameLyrics, ignoredRepeat, coverRetryDelay, artistUrl, coverId, coverTrackKey, coverUrl, clickStart, coverColors, darkVibrant, displaySettings, fullTint, tintPixels, flowSettings, flowStep, FLOW_PHASE_PERIOD, follow, formatOffset, formatTime, lineStart, offsetToast, lyricsInsets, lyricsShown, nowShowsCover, nowShowsProgress, nowText, panelPosition, resolveArea, NO_SCROLL_BACK, progress, reconnectDelay, SCROLL_BACK_MS, scrollBackOffset, singingWord, wordEasing, sweepAt, pulseAnimation, rippleAnimation, swellAnimation, trailAnimation, waveAnimation, hopAnimation, ballAt, TRAIL_MS, countIn, parseCountIn, easedFill, styledFill, styleRule, scrimAlpha, wholeCoverPosition, wholeCoverRect, coverDetail, SCRIM_MAX, status, swirlLayers, timingFunction, reducedMotion, wheel, wheelDelta, keepInStep, followMoving, rowAnchor, rowPosition, shadeable } from '../../src/renderer/view.ts';
import { until } from '../helpers/fakeMpd.ts';
import { fakePlayer } from '../helpers/players.ts';

const candidate = (provider: string, id: string | undefined, extra: Partial<ScoredCandidate> = {}): ScoredCandidate => ({
  provider, ...(id ? { id } : {}), track: { artist: 'A', title: 'T', album: 'Al', durationMs: 185_000 }, score: 0.9,
  detail: { title: 1, artist: 1, album: null, duration: null },
  lyrics: { synced: true, instrumental: false, lines: [{ time: 1000, text: 'one' }] }, ...extra
});
const result = (extra: Partial<LyricsResult> = {}): LyricsResult => ({
  best: candidate('lrclib', '1'), candidates: [candidate('lrclib', '1')], rejected: [], errors: [], pinned: false, offsetMs: 0, ...extra
});
const state = (extra: Partial<NowState> = {}): NowState => ({
  playback: { player: 'mpd', state: 'playing', track: { key: 'k', artist: 'A', title: 'T' }, positionMs: 0, at: 0, rate: 1, changedAt: 0 },
  query: { artist: 'A', title: 'T' }, result: result(), loading: false, error: null, ...extra
});

// A module with a syntax error, a name declared twice included, leaves the page blank; tsc does not always say so
describe('renderer sources', () => {
  for (const name of readdirSync(new URL('../../src/renderer/', import.meta.url)).filter(file => file.endsWith('.ts'))) {
    it(`${name} loads as a module`, async () => {
      const source = stripTypeScriptTypes(readFileSync(new URL(`../../src/renderer/${name}`, import.meta.url), 'utf8'));
      const dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-renderer-'));
      try {
        const file = path.join(dir, `${name}.mjs`);
        await writeFile(file, source);
        expect(spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' }).stderr).to.equal('');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
});

describe('renderer view', () => {
  describe('the horizontal row', () => {
    const segments = [
      { start: 1000, end: 2000, left: 0, right: 100 },
      { start: 2000, end: 3000, left: 100, right: 160 },
      // A gap of two seconds to the next line, 80 pixels on
      { start: 5000, end: 9000, left: 240, right: 640 }
    ];

    it('holds the word sung at a third in, the middle or two thirds in, as the lyrics are aligned', () => {
      expect(rowAnchor('left')).to.be.closeTo(1 / 3, 1e-9);
      expect(rowAnchor('center')).to.equal(0.5);
      expect(rowAnchor('right')).to.be.closeTo(2 / 3, 1e-9);
    });

    it('runs through each segment at its own pace and across the gaps between them', () => {
      expect(rowPosition([], 5000)).to.equal(0);
      // Before the first, at its left; through a word as it is sung
      expect(rowPosition(segments, 0)).to.equal(0);
      expect(rowPosition(segments, 1500)).to.equal(50);
      expect(rowPosition(segments, 2500)).to.equal(130);
      // Across the gap: from the last word's right to the next line's left over the time between
      expect(rowPosition(segments, 3000)).to.equal(160);
      expect(rowPosition(segments, 4000)).to.equal(200);
      // A whole line without word times at an even rate, then held at the end
      expect(rowPosition(segments, 7000)).to.equal(440);
      expect(rowPosition(segments, 20_000)).to.equal(640);
    });

    it('never runs back over segments that overlap or have no length', () => {
      const odd = [{ start: 0, end: 1000, left: 0, right: 100 }, { start: 500, end: 500, left: 100, right: 150 }, { start: 600, end: 2000, left: 150, right: 290 }];
      let last = -Infinity;
      for (let at = 0; at <= 2200; at += 50) {
        const x = rowPosition(odd, at);
        expect(x, String(at)).to.be.at.least(last);
        last = x;
      }
    });

    it('follows a moving target exactly and eases only a jump', () => {
      // Moving on steadily: no lag
      expect(followMoving(100, 100, 110, 16, 110)).to.equal(110);
      // A jump of 300 from where it was: part of it eased this frame, then on toward the target
      const eased = followMoving(0, 0, 300, 16, 110);
      expect(eased).to.be.above(0).and.below(300);
      expect(followMoving(eased, 300, 310, 16, 110)).to.be.above(eased + 10);
      expect(followMoving(eased, 300, 310, 0, 110)).to.equal(310 - (300 - eased));
      // A fast run is a run, not a jump: 30 px in a 16 ms frame
      expect(followMoving(500, 500, 530, 16, 110)).to.equal(530);
    });
  });

  describe('the now-playing panel', () => {
    const params = (text = '') => new URLSearchParams(text);
    const reading = (values: Record<string, string> = {}) => (name: string) => values[name] ?? '';

    it('shows only lyrics on the overlay and a line in a window unless told otherwise', () => {
      expect(displaySettings(reading(), params(), true)).to.deep.include({ preset: 'lyrics', position: 'top-left', align: 'left', visible: true });
      expect(displaySettings(reading(), params(), false)).to.deep.include({ preset: 'minimal', position: 'top-left', align: 'left', visible: true });
    });

    it('leaves the URL\'s look out under a change that replaces it, the stylesheet and defaults standing instead', () => {
      const url = params('now=card&now-position=center&lyrics-align=right&lyrics-words=pop&lyrics-word-ease=steps&lyrics-word-effects=wave&lyrics-area=50%25x50%25%2B0%2B0&now-area=10%25x10%25%2B0%2B0&background=%23112233&lyrics-background=cover&style=--lyrics-scale:2');
      const kept = displaySettings(reading(), url, false, { words: 'word' });
      expect(kept).to.deep.include({ preset: 'card', position: 'center', align: 'right', words: 'word', wordEase: 'steps', lyricsArea: '50%x50%+0+0', background: '#112233' });
      expect(kept.style).to.deep.equal({ '--lyrics-scale': '2' });
      const replaced = displaySettings(reading({ '--lyrics-align': 'center' }), url, false, { words: 'word', replace: true });
      expect(replaced).to.deep.include({ preset: 'minimal', position: 'top-left', align: 'center', words: 'word', wordEase: 'linear', wordEffects: [], lyricsArea: null, nowArea: null, background: null, lyricsBackground: null, visible: true });
      expect(replaced.style).to.deep.equal({});
      expect(displaySettings(reading(), url, false, { replace: true, style: { '--lyrics-scale': '3' } }).style).to.deep.equal({ '--lyrics-scale': '3' });
    });

    it('takes a live change over the URL over the stylesheet, passing over what it does not know', () => {
      const css = reading({ '--now-preset': ' full ', '--now-position': 'bottom-right', '--lyrics-align': 'center' });
      expect(displaySettings(css, params(), true)).to.deep.include({ preset: 'full', position: 'bottom-right', align: 'center', visible: true });
      expect(displaySettings(css, params('now=minimal&now-position=center-left&lyrics-align=right'), true)).to.deep.include({ preset: 'minimal', position: 'center-left', align: 'right', visible: true });
      expect(displaySettings(css, params('now=huge&now-position=middle'), true)).to.deep.include({ preset: 'full', position: 'bottom-right' });
      expect(displaySettings(reading(), params(), true).words).to.equal('fill');
      expect(displaySettings(reading({ '--lyrics-words': 'pop' }), params('lyrics-words=loud'), true).words).to.equal('pop');
      expect(displaySettings(reading({ '--lyrics-words': 'pop' }), params('lyrics-words=underline'), true, { words: 'none' }).words).to.equal('none');
      expect(displaySettings(reading({}), params(''), true).wordEase).to.equal('linear');
      expect(displaySettings(reading({ '--lyrics-word-ease': 'steps' }), params('lyrics-word-ease=wobble'), true).wordEase).to.equal('steps');
      expect(displaySettings(reading({ '--lyrics-word-ease': 'steps' }), params('lyrics-word-ease=ease-out'), true, { wordEase: 'ease-in-out' }).wordEase).to.equal('ease-in-out');
      expect(displaySettings(reading({}), params(''), true).wordEffects).to.deep.equal([]);
      expect(displaySettings(reading({ '--lyrics-word-effects': 'trail pulse' }), params(''), true).wordEffects).to.deep.equal(['pulse', 'trail']);
      // One it does not know passes to the next; none is a choice of its own
      expect(displaySettings(reading({ '--lyrics-word-effects': 'wave' }), params('lyrics-word-effects=glitter'), true).wordEffects).to.deep.equal(['wave']);
      expect(displaySettings(reading({ '--lyrics-word-effects': 'wave' }), params('lyrics-word-effects=none'), true).wordEffects).to.deep.equal([]);
      expect(displaySettings(reading({}), params('lyrics-word-effects=wave'), true, { wordEffects: 'bounce,rise' }).wordEffects).to.deep.equal(['bounce', 'rise']);
      expect(displaySettings(css, params('now=minimal'), true, { preset: 'lyrics', visible: false })).to.deep.include({ preset: 'lyrics', visible: false });
      // How the lyrics run: vertical unless told, a change over the URL over the stylesheet, an unknown one passed over
      expect(displaySettings(reading(), params(), true).direction).to.equal('vertical');
      expect(displaySettings(reading({ '--lyrics-direction': 'horizontal' }), params('lyrics-direction=diagonal'), true).direction).to.equal('horizontal');
      expect(displaySettings(reading({ '--lyrics-direction': 'horizontal' }), params('lyrics-direction=vertical'), true).direction).to.equal('vertical');
      expect(displaySettings(reading(), params('lyrics-direction=vertical'), true, { direction: 'horizontal' }).direction).to.equal('horizontal');
      // and left out with the rest of the URL's look under a replacing change
      expect(displaySettings(reading(), params('lyrics-direction=horizontal'), true, { replace: true }).direction).to.equal('vertical');
    });

    it('gives the full panel lines of its own, and the others one line', () => {
      const playing = state();
      expect(nowText(playing, 'minimal', 'A - T')).to.deep.equal({ title: 'A - T', artist: '', album: '' });
      expect(nowText(playing, 'full', 'A - T')).to.deep.include({ title: 'T', artist: 'A' });
      expect(nowText(state({ playback: null }), 'full', '')).to.deep.equal({ title: '', artist: '', album: '' });
    });

    it('gives the card title, artist and album lines, and the strip title and artist only', () => {
      const playing = state({ playback: { ...state().playback!, track: { ...state().playback!.track!, album: 'Al' } } });
      expect(nowText(playing, 'card', 'A - T')).to.deep.equal({ title: 'T', artist: 'A', album: 'Al' });
      expect(nowText(playing, 'strip', 'A - T')).to.deep.equal({ title: 'T', artist: 'A', album: '' });
      expect(nowText(state({ playback: null }), 'strip', '')).to.deep.equal({ title: '', artist: '', album: '' });
    });

    it('shows the seek bar with full, card and strip, and the cover with full and card', () => {
      expect(['lyrics', 'minimal', 'full', 'card', 'strip'].filter(preset => nowShowsProgress(preset as 'full'))).to.deep.equal(['full', 'card', 'strip']);
      expect(['lyrics', 'minimal', 'full', 'card', 'strip'].filter(preset => nowShowsCover(preset as 'full'))).to.deep.equal(['full', 'card']);
    });

    it('lays a strip along the top edge for a top position and the bottom one otherwise', () => {
      expect(panelPosition('strip', 'top-right')).to.equal('top-center');
      expect(panelPosition('strip', 'center-left')).to.equal('bottom-center');
      expect(panelPosition('strip', 'center')).to.equal('bottom-center');
      expect(panelPosition('strip', 'bottom-left')).to.equal('bottom-center');
      expect(panelPosition('card', 'center-left')).to.equal('center-left');
    });

    it('takes card, strip and the center position from the URL', () => {
      expect(displaySettings(reading(), params('now=card&now-position=center'), true)).to.deep.include({ preset: 'card', position: 'center' });
      expect(displaySettings(reading({ '--now-preset': 'strip' }), params(), false)).to.deep.include({ preset: 'strip' });
    });

    it('writes times as m:ss, and h:mm:ss from an hour', () => {
      expect(formatTime(0)).to.equal('0:00');
      expect(formatTime(61_999)).to.equal('1:01');
      expect(formatTime(3_725_000)).to.equal('1:02:05');
      expect(formatTime(undefined)).to.equal('');
    });

    it('takes areas like the rest, passing over a form it cannot read', () => {
      const css = reading({ '--lyrics-area': '50%x100%+0+0' });
      expect(displaySettings(css, params(), true)).to.deep.include({ lyricsArea: '50%x100%+0+0', nowArea: null });
      expect(displaySettings(css, params('lyrics-area=33%25x100%25%2B0%2B0'), true).lyricsArea).to.equal('33%x100%+0+0');
      expect(displaySettings(css, params('lyrics-area=rubbish'), true).lyricsArea).to.equal('50%x100%+0+0');
      // none leaves the lyrics out; a panel's area never is none
      const none = displaySettings(css, params('lyrics-area=none&now-area=none'), true);
      expect(none).to.deep.include({ lyricsArea: 'none', nowArea: null });
      expect(lyricsShown(none)).to.equal(false);
      expect(lyricsShown(displaySettings(css, params(), true))).to.equal(true);
      expect(displaySettings(reading(), params(), true, { lyricsArea: 'none' }).lyricsArea).to.equal('none');
      expect(displaySettings(css, params(), true, { nowArea: '100x100+0+0' }).nowArea).to.equal('100x100+0+0');
    });

    it('takes stylesheet variables from ?style= under a live change\'s, name by name, leaving out a URL style with anything wrong', () => {
      expect(displaySettings(reading(), params(), false).style).to.deep.equal({});
      const url = params(`style=${encodeURIComponent('--art-size:512;--art-blur:0')}`);
      expect(displaySettings(reading(), url, false).style).to.deep.equal({ '--art-size': '512', '--art-blur': '0' });
      expect(displaySettings(reading(), url, false, { style: { '--art-blur': '2', '--art-size': '' } }).style).to.deep.equal({ '--art-blur': '2' });
      expect(displaySettings(reading(), params(`style=${encodeURIComponent('--art-size:512;--now-preset:full')}`), false).style).to.deep.equal({});
    });

    it('writes the style as one rule that wins over /user.css, in a steady order', () => {
      expect(styleRule({})).to.equal('');
      expect(styleRule({ '--art-size': '512', '--art-animation': 'sleeve-art-swirl', '--art-blur': '' })).to.equal(':root:root { --art-animation: sleeve-art-swirl; --art-size: 512; }');
    });

    it('takes a lyrics background like the background, a live change over the URL over the stylesheet', () => {
      const css = reading({ '--lyrics-background': 'none' });
      expect(displaySettings(reading(), params(), false).lyricsBackground).to.equal(null);
      expect(displaySettings(css, params(), false).lyricsBackground).to.equal('none');
      expect(displaySettings(css, params('lyrics-background=cover%400.5'), false).lyricsBackground).to.equal('cover@0.5');
      expect(displaySettings(css, params('lyrics-background=clear'), false).lyricsBackground).to.equal('none');
      expect(displaySettings(css, params('lyrics-background=cover'), false, { lyricsBackground: '#10203099' }).lyricsBackground).to.equal('#10203099');
    });

    it('takes a background like the rest, with the old ?background=none meaning none', () => {
      const css = reading({ '--background': 'cover' });
      expect(displaySettings(reading(), params(), true).background).to.equal(null);
      expect(displaySettings(css, params(), true).background).to.equal('cover');
      expect(displaySettings(css, params('background=none'), false).background).to.equal('transparent');
      expect(displaySettings(css, params('background=%2310203099'), false).background).to.equal('#10203099');
      expect(displaySettings(css, params('background=clear'), false).background).to.equal('cover');
      expect(displaySettings(css, params('background=none'), false, { background: 'cover@0.5' }).background).to.equal('cover@0.5');
    });

    it('resolves an area in pixels or percent, clipped to the window', () => {
      const window = { width: 2000, height: 1000 };
      expect(resolveArea(null, window)).to.deep.equal({ left: 0, top: 0, width: 2000, height: 1000 });
      expect(resolveArea('25%x100%+0+0', window)).to.deep.equal({ left: 0, top: 0, width: 500, height: 1000 });
      expect(resolveArea('75%x50%+25%+50%', window)).to.deep.equal({ left: 500, top: 500, width: 1500, height: 500 });
      expect(resolveArea('300x200+10+20', window)).to.deep.equal({ left: 10, top: 20, width: 300, height: 200 });
      expect(resolveArea('300x200-100-50', window)).to.deep.equal({ left: 0, top: 0, width: 200, height: 150 });
      expect(resolveArea('300x200+1900+900', window)).to.deep.equal({ left: 1900, top: 900, width: 100, height: 100 });
      expect(resolveArea('300x200+3000+0', window).width).to.equal(0);
    });

    it('measures the lyrics\' clearance within their area, and leaves them alone for a panel elsewhere', () => {
      const area = { left: 0, top: 0, width: 500, height: 1000 };
      expect(lyricsInsets('bottom-left', { top: 850, right: 340, bottom: 980, left: 24 }, area)).to.deep.include({ bottom: 166 });
      expect(lyricsInsets('bottom-left', { top: 850, right: 1000, bottom: 980, left: 600 }, area)).to.deep.equal({ top: 0, right: 0, bottom: 0, left: 0 });
      expect(lyricsInsets('center-right', { top: 400, right: 480, bottom: 600, left: 300 }, { left: 100, top: 0, width: 400, height: 1000 }).right).to.equal(216);
    });

    it('counts the empty strip above the lyrics, however wide it is set', () => {
      const area = { width: 1000, height: 1000 };
      const panel = { top: 18, right: 200, bottom: 60, left: 24 };
      expect(lyricsInsets('top-left', panel, area, 0.08).top).to.equal(0);
      expect(lyricsInsets('top-left', panel, area, 0).top).to.equal(76);
      expect(lyricsInsets('top-left', panel, area, 0.02).top).to.equal(56);
    });

    it('keeps the lyrics clear of it: a strip at the top or bottom, a column at a side, nothing without one', () => {
      const view = { width: 1000, height: 1000 };
      const none = { top: 0, right: 0, bottom: 0, left: 0 };
      expect(lyricsInsets('top-left', null, view)).to.deep.equal(none);
      // Inside the faded top of the lyrics, as the one-line panel always was
      expect(lyricsInsets('top-left', { top: 18, right: 200, bottom: 60, left: 24 }, view)).to.deep.equal(none);
      expect(lyricsInsets('top-center', { top: 18, right: 600, bottom: 150, left: 300 }, view).top).to.equal(86);
      expect(lyricsInsets('bottom-right', { top: 850, right: 980, bottom: 980, left: 600 }, view)).to.deep.equal({ ...none, bottom: 166 });
      expect(lyricsInsets('center-left', { top: 400, right: 364, bottom: 600, left: 24 }, view)).to.deep.equal({ ...none, left: 380 });
      expect(lyricsInsets('center-right', { top: 400, right: 976, bottom: 600, left: 636 }, view)).to.deep.equal({ ...none, right: 380 });
      // In the middle there is no side to clear; the areas keep the two apart
      expect(lyricsInsets('center', { top: 300, right: 650, bottom: 700, left: 350 }, view)).to.deep.equal(none);
    });
  });

  it('tells covers apart by the track and the cover its player names, each at an address of its own', () => {
    expect(coverId(null)).to.equal(null);
    expect(coverId({ key: 'a b' })).to.equal('a b');
    const named = coverId({ key: 'a b', artUrl: 'https://i.example/1.jpg' })!;
    const other = coverId({ key: 'a b', artUrl: 'https://i.example/2.jpg' })!;
    expect(new Set([named, other, 'a b']).size).to.equal(3);
    expect(coverTrackKey(named)).to.equal('a b');
    expect(coverUrl('a b')).to.equal('/art/current?key=a%20b');
    expect(coverUrl(named, 2)).to.match(/^\/art\/current\?key=a%20b&art=[0-9a-z]+&try=2$/);
    expect(coverUrl(named)).to.not.equal(coverUrl(other));
    // With the token sleeved wants (0.108.0)
    expect(coverUrl('a b', 0, 'a+b')).to.equal('/art/current?key=a%20b&token=a%2Bb');
    expect(coverUrl(named, 1, 'T')).to.match(/^\/art\/current\?key=a%20b&art=[0-9a-z]+&try=1&token=T$/);
    // The artist's picture for the track (0.110.0), whatever cover the player names
    expect(artistUrl(named, 'background', 'a+b')).to.equal('/art/artist?key=a%20b&kind=background&token=a%2Bb');
    expect(artistUrl('k', 'portrait')).to.equal('/art/artist?key=k&kind=portrait');
    // An artist background fades as a cover does, and stays the artist's
    expect(fadedBackground({ kind: 'cover', alpha: null, artist: true }, 0.5)).to.deep.equal({ kind: 'cover', alpha: 0.5, artist: true });
  });

  it('asks for a failed cover again three times, waiting longer each time', () => {
    expect([0, 1, 2, 3].map(coverRetryDelay)).to.deep.equal([2_000, 10_000, 30_000, null]);
  });

  it('lets only the nudge keys repeat while held', () => {
    for (const key of ['+', '=', '-', '_']) expect(ignoredRepeat(key, true)).to.equal(false);
    for (const key of [' ', 'x', 't', 'w', 'r', 'p', '0']) expect(ignoredRepeat(key, true)).to.equal(true);
    expect(ignoredRepeat(' ', false)).to.equal(false);
  });

  describe('the lyrics shown', () => {
    const lyrics = (text: string): ScoredCandidate => ({
      provider: 'lrclib', id: '1', track: { artist: 'A', title: 'T' }, score: 0.9, detail: { artist: 1, title: 1, duration: 1, synced: 1 },
      lyrics: { synced: true, instrumental: false, lines: [{ time: 1000, text, words: [{ time: 1000, text }] }] }
    } as unknown as ScoredCandidate);

    it('are the same when sent again as another object, and not when anything they show differs', () => {
      const shown = lyrics('one');
      expect(sameLyrics(shown, structuredClone(shown))).to.equal(true);
      expect(sameLyrics(shown, { ...structuredClone(shown), score: 0.5 })).to.equal(true);
      expect(sameLyrics(shown, lyrics('two'))).to.equal(false);
      expect(sameLyrics(shown, { ...shown, id: '2' })).to.equal(false);
      expect(sameLyrics(shown, { ...shown, wordsFrom: { provider: 'musixmatch', id: '9' } })).to.equal(false);
      expect(sameLyrics(shown, { ...shown, lyrics: { ...shown.lyrics, lines: [{ ...shown.lyrics.lines[0], time: 1200 }] } })).to.equal(false);
      expect(sameLyrics(shown, null)).to.equal(false);
      expect(sameLyrics(null, null)).to.equal(true);
    });
  });

  describe('the whole cover', () => {
    const window = { width: 1920, height: 1080 };
    const third = { left: 0, top: 0, width: 640, height: 1080 };

    it('stands in the larger free side beside the lyrics, the largest square there less the margin', () => {
      // Lyrics in the left third: the right two thirds, 1280 x 1080, a 1080 square less 10% all round
      expect(wholeCoverRect(window, third, 'auto', 0.1)).to.deep.equal({ left: 640 + (1280 - 864) / 2, top: 108, width: 864, height: 864 });
      // Lyrics on the right: the left side
      const rightSide = { left: 1280, top: 0, width: 640, height: 1080 };
      expect(wholeCoverRect(window, rightSide, 'auto', 0).left).to.equal((1280 - 1080) / 2);
      // A narrow side: the square fits its width
      expect(wholeCoverRect(window, { left: 0, top: 0, width: 1400, height: 1080 }, 'auto', 0)).to.deep.include({ left: 1400, width: 520 });
    });

    it('takes the middle of the window when neither side is a fifth of it, or when asked', () => {
      const wide = { left: 100, top: 0, width: 1720, height: 1080 };
      const middle = { left: (1920 - 1080) / 2, top: 0, width: 1080, height: 1080 };
      expect(wholeCoverRect(window, wide, 'auto', 0)).to.deep.equal(middle);
      expect(wholeCoverRect(window, third, 'center', 0)).to.deep.equal(middle);
    });

    it('takes a side when asked, the middle when that side has no room', () => {
      expect(wholeCoverRect(window, { left: 960, top: 0, width: 960, height: 1080 }, 'left', 0).left).to.equal(0);
      expect(wholeCoverRect(window, third, 'left', 0).left).to.equal((1920 - 1080) / 2);
      expect(wholeCoverRect(window, third, 'right', 0).left).to.equal(640 + (1280 - 1080) / 2);
    });

    it('keeps the margin within 0 to 40%, and reads the position, auto for anything else', () => {
      expect(wholeCoverRect(window, third, 'auto', 3).width).to.be.closeTo(1080 * 0.2, 1e-9);
      expect(wholeCoverRect(window, third, 'auto', -1).width).to.equal(1080);
      expect(wholeCoverPosition(' right ')).to.equal('right');
      expect(wholeCoverPosition('top')).to.equal('auto');
      expect(wholeCoverPosition('')).to.equal('auto');
    });
  });

  describe('the scrim behind the lyrics', () => {
    // A side x side RGBA image, each pixel's gray from at(x, y)
    const image = (side: number, at: (x: number, y: number) => number) => {
      const pixels = new Uint8ClampedArray(side * side * 4);
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) pixels.set([at(x, y), at(x, y), at(x, y), 255], (y * side + x) * 4);
      return pixels;
    };

    it('reads a flat or smooth cover as no detail, a busy one as full, and in between in order', () => {
      expect(coverDetail(image(16, () => 128), 16)).to.equal(0);
      expect(coverDetail(image(16, x => x * 2), 16)).to.equal(0);
      expect(coverDetail(image(16, (x, y) => ((x + y) % 2) * 255), 16)).to.equal(1);
      const some = coverDetail(image(16, (x, y) => ((x + y) % 2) * 6), 16);
      expect(some).to.be.greaterThan(0).and.lessThan(1);
      expect(coverDetail(image(16, (x, y) => ((x + y) % 2) * 3), 16)).to.be.lessThan(some);
    });

    it('reads nothing from too few pixels', () => {
      expect(coverDetail([], 128)).to.equal(0);
      expect(coverDetail(image(1, () => 255), 1)).to.equal(0);
    });

    it('follows the detail when auto or unset, takes a number from 0 to 1 as it is, and treats anything else as auto', () => {
      expect(scrimAlpha('auto', 0)).to.equal(0);
      expect(scrimAlpha('auto', 1)).to.equal(SCRIM_MAX);
      expect(scrimAlpha('', 0.5)).to.equal(0.3);
      expect(scrimAlpha(' 0.25 ', 1)).to.equal(0.25);
      expect(scrimAlpha('0', 1)).to.equal(0);
      expect(scrimAlpha('3', 0)).to.equal(1);
      expect(scrimAlpha('-1', 1)).to.equal(0);
      expect(scrimAlpha('strong', 1)).to.equal(SCRIM_MAX);
    });
  });

  describe('the flow background', () => {
    const settings = (values: Record<string, string> = {}) => flowSettings(name => values[name] ?? '');

    it('takes its settings from CSS variables, its defaults for what is missing or unreadable, within range', () => {
      expect(settings()).to.deep.equal({ speed: 1, amount: 1, detail: 1, zoom: 1.4, saturation: 1.3, resolution: 0.25, fps: 30, period: 60, delay: 10, size: 2, brightness: 0.5,
        soft: 0, softSecond: -1, softTo: -1, softPeriod: 40, softPhase: 0, softEdge: 0.8 });
      expect(settings({ '--swirl-period': '0', '--swirl-size': '20', '--swirl-delay': '-4' })).to.deep.include({ period: 1, size: 6, delay: -4 });
      expect(settings({ '--flow-speed': ' 2.5 ', '--flow-fps': '20', '--art-saturation': '0.5' })).to.deep.include({ speed: 2.5, fps: 20, saturation: 0.5 });
      expect(settings({ '--flow-speed': 'fast' }).speed).to.equal(1);
      expect(settings({ '--flow-resolution': '9', '--flow-fps': '0', '--flow-zoom': '0' })).to.deep.include({ resolution: 1, fps: 1, zoom: 1 });
    });

    it('moves at the speed shown, so a new speed carries on from where the picture is', () => {
      const start = { ...settings(), phase: 10, turn: 0, softTurn: 0 };
      expect(flowStep(start, settings(), 500).phase).to.be.closeTo(10.5, 1e-9);
      // Wrapped where the shader draws the same, so it never grows past what a float32 holds finely
      const late = flowStep({ ...start, phase: FLOW_PHASE_PERIOD - 0.25 }, settings(), 500).phase;
      expect(late).to.be.closeTo(0.25, 1e-9);
      for (const frequency of [0.07, 0.09, 0.11, 0.13]) expect(Math.sin(late * frequency)).to.be.closeTo(Math.sin((FLOW_PHASE_PERIOD + 0.25) * frequency), 1e-9);
      const faster = flowStep(start, settings({ '--flow-speed': '20' }), 16);
      expect(faster.phase).to.be.closeTo(10.016, 1e-9);
      expect(faster.speed).to.be.greaterThan(1).and.lessThan(2);
    });

    it('glides to a changed setting and settles on it, the same at any frame rate; resolution and fps apply at once', () => {
      const target = settings({ '--flow-amount': '3', '--flow-resolution': '0.5', '--flow-fps': '60' });
      const steps = (count: number, dtMs: number) => {
        let view = { ...settings(), phase: 0, turn: 0, softTurn: 0 };
        for (let at = 0; at < count; at++) view = flowStep(view, target, dtMs);
        return view;
      };
      expect(steps(1, 16)).to.deep.include({ resolution: 0.5, fps: 60 });
      expect(steps(1, 16).amount).to.be.lessThan(1.1);
      expect(steps(30, 16).amount).to.be.closeTo(steps(15, 32).amount, 1e-6);
      expect(steps(500, 16).amount).to.equal(3);
    });

    it('turns the swirl once a period at the speed shown, and a new period carries on from where it is', () => {
      const start = { ...settings(), phase: 0, turn: 0.25, softTurn: 0 };
      expect(flowStep(start, settings(), 6000).turn).to.be.closeTo(0.35, 1e-9);
      expect(flowStep({ ...start, speed: -1 }, settings({ '--flow-speed': '-1' }), 6000).turn).to.be.closeTo(0.15, 1e-9);
      const slower = flowStep(start, settings({ '--swirl-period': '600' }), 16);
      expect(slower.turn).to.be.greaterThan(0.25).and.lessThan(0.25 + 0.016 / 60 + 1e-9);
      expect(slower.period).to.be.greaterThan(60).and.lessThan(600);
    });

    it('eases a turn as CSS does: the keywords, cubic-bezier(), linear for anything else', () => {
      const easeInOut = timingFunction('ease-in-out');
      expect(easeInOut(0)).to.equal(0);
      expect(easeInOut(1)).to.be.closeTo(1, 1e-6);
      expect(easeInOut(0.5)).to.be.closeTo(0.5, 1e-6);
      expect(easeInOut(0.1)).to.be.lessThan(0.05);
      expect(easeInOut(0.9)).to.be.greaterThan(0.95);
      expect(timingFunction(' Cubic-Bezier(0.42, 0, 0.58, 1) ')(0.2)).to.be.closeTo(easeInOut(0.2), 1e-6);
      expect(timingFunction('ease-in')(0.5)).to.be.lessThan(0.5);
      expect(timingFunction('ease-out')(0.5)).to.be.greaterThan(0.5);
      for (const text of ['linear', 'steps(4)', 'cubic-bezier(2, 0, 0.5, 1)', 'bounce', '']) expect(timingFunction(text)(0.3)).to.be.closeTo(0.3, 1e-9);
    });

    it('moves the soft focus there and back once a period, the second copy behind by its phase, or once and no more', () => {
      const soft = { soft: 0.8, softSecond: -1, softTo: 0, softPhase: 0.5 };
      const at = (softTurn: number, once = false) => softness({ ...soft, softTurn }, once).map(value => Math.round(value * 1000) / 1000 + 0);
      expect(at(0)).to.deep.equal([0.8, 0]);
      expect(at(0.5)).to.deep.equal([0, 0.8]);
      expect(at(3.25)).to.deep.equal([0.4, 0.4]);
      expect(softness({ ...soft, softPhase: 0, softTurn: 0 }, true)).to.deep.equal([0.8, 0.8]);
      expect(softness({ ...soft, softPhase: 0, softTurn: 7.2 }, true)[0]).to.be.closeTo(0, 1e-9);
      // Each copy its own, held still without a place to go
      expect(softness({ soft: 0.7, softSecond: 0, softTo: -1, softPhase: 0, softTurn: 0.4 })).to.deep.equal([0.7, 0]);
      const start = { ...settings({ '--art-soft-period': '20' }), phase: 0, turn: 0, softTurn: 0.25 };
      expect(flowStep(start, settings({ '--art-soft-period': '20' }), 5000).softTurn).to.be.closeTo(0.5, 1e-9);
      expect(settings({ '--art-soft-second': 'auto', '--art-soft-to': 'none' })).to.deep.include({ softSecond: -1, softTo: -1 });
      expect(['rim', '', 'heart'].map(name => choiceIndex(SOFT_SHAPES, name))).to.deep.equal([2, 0, 0]);
    });

    it('says how much of the cover a soft focus leaves under the lyrics, for the scrim', () => {
      const middle = { left: 0.2, top: 0.1, right: 0.8, bottom: 0.9 };
      expect(focusUnder([0], 'even', 0.8, 0, middle)).to.equal(1);
      expect(focusUnder([0.8], 'even', 0.8, 0, middle)).to.equal(0);
      // One sharp copy is enough to disturb the text
      expect(focusUnder([0.8, 0], 'even', 0.8, 0, middle)).to.equal(1);
      expect(focusUnder([0, 0], 'rim', 0.85, 0, middle)).to.be.lessThan(0.4);
      expect(focusUnder([0], 'lens', 0.85, 0, middle)).to.be.greaterThan(0.3);
      // The band is off the picture at the start of a round and in the middle halfway; on the left it comes sooner
      expect(focusUnder([0], 'sweep', 0.8, 0, middle)).to.equal(0);
      expect(focusUnder([0], 'sweep', 0.8, 0.5, middle)).to.be.greaterThan(0.3);
      const left = { left: 0, top: 0, right: 0.3, bottom: 1 };
      expect(focusUnder([0], 'sweep', 0.8, 0.33, left)).to.be.greaterThan(focusUnder([0], 'sweep', 0.8, 0.66, left));
    });

    it('places the swirl layers at the corners of a box 125% of the window, turning opposite ways, the second trailing', () => {
      const linear = (progress: number) => progress;
      const view = { turn: 0.25, period: 60, delay: 15, size: 2 };
      const [first, second] = swirlLayers(view, linear, 1600, 900);
      // In viewport lengths: the box runs from (-0.125, -0.0703) to (1.125, 0.6328)
      expect(first.x).to.be.closeTo(-0.125 + 1, 1e-9);
      expect(first.y).to.be.closeTo(-0.125 * 900 / 1600 + 1, 1e-9);
      expect(second.x).to.be.closeTo(1.125 - 1, 1e-9);
      expect(second.y).to.be.closeTo(1.125 * 900 / 1600 - 1, 1e-9);
      expect(first.angle).to.be.closeTo(Math.PI / 2, 1e-9);
      // 15 s behind on a 60 s turn is a quarter turn behind, played backward: at turn 0.25 it is at 360 degrees
      expect(second.angle).to.be.closeTo(2 * Math.PI, 1e-9);
      expect(swirlLayers({ ...view, turn: 1.25 }, linear, 1600, 900)[0].angle).to.be.closeTo(Math.PI / 2, 1e-9);
      expect(swirlLayers({ ...view, turn: 0.5 }, timingFunction('ease-in-out'), 900, 1600)[0].angle).to.be.closeTo(Math.PI, 1e-6);
    });
  });

  it('plays from a line at its time with the offset applied, and only lines with a time', () => {
    expect(lineStart({ time: 5000 }, 0)).to.equal(5000);
    expect(lineStart({ time: 5000 }, 250)).to.equal(5250);
    expect(lineStart({ time: 100 }, -250)).to.equal(0);
    expect(lineStart({ time: null }, 0)).to.equal(null);
    expect(lineStart(undefined, 0)).to.equal(null);
  });

  it('reads the count-in\'s length: seconds, milliseconds or off', () => {
    expect(['3s', '2.5s', '800ms', 'off', '0', 'none', '', 'soon'].map(value => parseCountIn(value))).to.deep.equal([3000, 2500, 800, 0, 0, 0, 3000, 3000]);
  });

  it('counts in a line after 5 s without singing, the dots filling in turn over the last seconds', () => {
    const lyrics = { synced: true, instrumental: false, lines: [
      { time: 0, text: 'hi' },
      { time: 2000, text: 'close behind' },
      { time: 12_000, text: 'after a gap' },
      { time: 14_000, text: ' ' },
      { time: 20_000, text: 'after a blank line' },
      { time: 22_000, text: 'one', end: 25_000 },
      { time: 29_000, text: 'four seconds on' }
    ] };
    // Before the first line, which starts too soon after the track does; between close lines: nothing
    expect(countIn(lyrics, 0, 0, 3000)).to.equal(null);
    expect(countIn(lyrics, 0, 1500, 3000)).to.equal(null);
    // Over the last 3 s before 12 s: nothing at 8.9 s, then a dot a second
    expect(countIn(lyrics, 0, 8900, 3000)).to.equal(null);
    expect(countIn(lyrics, 0, 9000, 3000)).to.deep.equal({ line: 2, dots: [0, 0, 0] });
    expect(countIn(lyrics, 0, 10_500, 3000)).to.deep.equal({ line: 2, dots: [1, 0.5, 0] });
    expect(countIn(lyrics, 0, 11_999, 3000)?.dots[2]).to.be.closeTo(1, 0.01);
    expect(countIn(lyrics, 0, 12_000, 3000)).to.equal(null);
    // A blank line at 14 s ends the singing there: 6 s before the next
    expect(countIn(lyrics, 0, 18_000, 3000)?.line).to.equal(4);
    // A line that says it ends at 25 s: 4 s before the next, too short
    expect(countIn(lyrics, 0, 27_000, 3000)).to.equal(null);
    // The offset moves it all; off shows nothing
    expect(countIn(lyrics, 1000, 10_000, 3000)).to.deep.equal({ line: 2, dots: [0, 0, 0] });
    expect(countIn(lyrics, 0, 10_500, 0)).to.equal(null);
    // A song whose first line comes 6 s in is counted in too; a lead longer than the gap is cut to it
    const late = { ...lyrics, lines: [{ time: 6000, text: 'late start' }] };
    expect(countIn(late, 0, 4500, 3000)).to.deep.equal({ line: 0, dots: [1, 0.5, 0] });
    expect(countIn(late, 0, 0, 10_000)).to.deep.equal({ line: 0, dots: [0, 0, 0] });
    expect(countIn({ ...late, synced: false }, 0, 4500, 3000)).to.equal(null);
  });

  it('plays from a word clicked when the line has word times, else from the line', () => {
    const timed = { time: 5000, text: 'one two three', words: [{ time: 5000, text: 'one ' }, { time: 5600, text: 'two ' }, { time: 6400, text: 'three' }] };
    expect(clickStart(timed, 1, 0)).to.equal(5600);
    expect(clickStart(timed, 2, -250)).to.equal(6150);
    // Off the words (a gap, the translation): the line
    expect(clickStart(timed, -1, 0)).to.equal(5000);
    // A word time before its line's is filled from the line, and played from there too
    expect(clickStart({ ...timed, words: [{ time: 5000, text: 'one ' }, { time: 4000, text: 'two ' }, { time: 6400, text: 'three' }] }, 1, 0)).to.equal(5000);
    // Estimated words: the line
    expect(clickStart({ time: 5000, text: 'one two three' }, 2, 0)).to.equal(5000);
    expect(clickStart({ time: null, text: 'one', words: [{ time: 1, text: 'one' }] }, 0, 0)).to.equal(null);
    expect(clickStart(undefined, 0, 0)).to.equal(null);
  });

  it('follows a target the same at any frame rate, and settles on it', () => {
    let fast = 0;
    for (let frame = 0; frame < 6; frame++) fast = follow(fast, 100, 16, 110);
    const slow = follow(0, 100, 96, 110);
    expect(fast).to.be.closeTo(slow, 1e-9);
    expect(follow(99.99, 100, 16, 110)).to.equal(100);
    expect(follow(5, 100, 0, 110)).to.equal(5);
    expect(follow(5, 100, 16, 0)).to.equal(100);
  });

  it('says whose offset a toast shows', () => {
    expect(offsetToast(state({ result: result({ offsetMs: 2500, offsetScope: 'player' }) }))).to.equal('Offset +2.5 s (mpd)');
    expect(offsetToast(state({ result: result({ offsetMs: -300, offsetScope: 'shared' }) }))).to.equal('Offset -300 ms (shared)');
    expect(offsetToast(state({ result: result({ offsetMs: 0, offsetScope: 'player' }) }))).to.equal('Offset 0 ms (mpd)');
    expect(offsetToast(state())).to.equal('Offset removed');
  });

  it('formats offsets and progress', () => {
    expect([formatOffset(100), formatOffset(-250), formatOffset(1500), formatOffset(-2000), formatOffset(0)]).to.deep.equal(['+100 ms', '-250 ms', '+1.5 s', '-2 s', '0 ms']);
    expect([progress(50, 100), progress(-5, 100), progress(500, 100), progress(50, undefined)]).to.deep.equal([0.5, 0, 1, 0]);
  });

  it('says what is shown, and what stands in for lyrics', () => {
    expect(status(state(), false)).to.deep.equal({ title: '', source: '', message: 'Waiting for sleeved' });
    expect(status(state({ playback: null }), true).message).to.equal('Nothing playing');
    expect(status(state(), true)).to.deep.equal({ title: 'A - T', source: 'lrclib', message: null });
    expect(status(state({ result: result({ pinned: true, offsetMs: -300 }) }), true).source).to.equal('lrclib · pinned · -300 ms');
    expect(status(state({ result: result({ offsetMs: 2500, offsetScope: 'shared' }) }), true).source).to.equal('lrclib · +2.5 s shared');
    // Where the word times come from: the lyrics' own, lent, or estimated by the page
    const worded = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'one', words: [{ time: 1000, text: 'one' }] }] };
    expect(status(state({ result: result({ best: candidate('lrclib', '1', { lyrics: worded }) }) }), true).source).to.equal('lrclib · words: lrclib');
    expect(status(state({ result: result({ best: candidate('netease', '1', { lyrics: worded, wordsFrom: { provider: 'musixmatch', id: '7' } }) }) }), true).source).to.equal('netease · words: musixmatch');
    expect(status(state(), true, true).source).to.equal('lrclib · words estimated');
    expect(status(state({ result: null, loading: true }), true).message).to.equal('Looking up lyrics');
    expect(status(state({ result: result({ best: null, marked: 'none' }) }), true)).to.deep.equal({ title: 'A - T', source: 'marked', message: 'No correct lyrics' });
    expect(status(state({ result: result({ best: null, marked: 'instrumental' }) }), true).message).to.equal('Instrumental');
    expect(status(state({ result: null, error: 'disk full' }), true).message).to.equal('Lookup failed: disk full');
    expect(status(state({ result: null, query: null }), true).message).to.equal('No artist or title to look up');
    expect(status(state({ result: result({ best: null }) }), true).message).to.equal('No lyrics found');
    const instrumental = candidate('lrclib', '1', { lyrics: { synced: false, instrumental: true, lines: [] } });
    expect(status(state({ result: result({ best: instrumental }) }), true)).to.deep.include({ source: 'lrclib · unsynced', message: 'Instrumental' });
    // A reload keeps the lyrics shown
    expect(status(state({ loading: true }), true).message).to.equal(null);
  });

  it('scrolls back by wheel within the lyrics, and returns to the current line a while after the last turn', () => {
    // Down a step of 100 px from where playback puts the lines: they move up
    let back = wheel(NO_SCROLL_BACK, 100, 0, 1000, -500, 300);
    expect(back).to.deep.equal({ offset: -100, until: 1000 + SCROLL_BACK_MS });
    // Up three lines (deltaMode 1), stopped at the first line
    back = wheel(back, -3, 1, 2000, -500, 300);
    expect(back.offset).to.equal(20);
    back = wheel(back, -1000, 0, 2500, -500, 300);
    expect(back.offset).to.equal(300);
    expect(scrollBackOffset(back, 2500 + SCROLL_BACK_MS - 1)).to.equal(300);
    expect(scrollBackOffset(back, 2500 + SCROLL_BACK_MS)).to.equal(0);
    // A turn after it has gone back starts from the current line again
    expect(wheel(back, 50, 0, 9000, -500, 300).offset).to.equal(-50);
  });

  it('works out the colors behind the lyrics from the cover as it shows: faded over the page and dimmed', () => {
    // Three white pixels and one red, fully opaque
    const pixels = [255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 255];
    const plain = coverColors(pixels, { opacity: 1, dim: 0, base: [0, 0, 0] });
    expect(plain.main).to.deep.equal([{ color: '#ffffff', share: 0.75 }, { color: '#ff0000', share: 0.25 }]);
    expect(plain.background).to.equal('#ffbfbf');
    // Half over black, then half dimmed: white shows as a quarter grey
    const shown = coverColors(pixels, { opacity: 0.5, dim: 0.5, base: [0, 0, 0] });
    expect(shown.main[0].color).to.equal('#404040');
    expect(coverColors([], { opacity: 1, dim: 0.5, base: [16, 18, 24] })).to.deep.equal({ background: '#08090c', main: [] });
  });

  // Sunamu's --color-bg, which its background multiplies each turning copy with
  it('picks the cover\'s dark vibrant color as node-vibrant does, else the commonest color made dark', () => {
    const repeat = (rgb: number[], times: number) => Array.from({ length: times }, () => [...rgb, 255]).flat();
    // Pale cream mostly, some dark saturated red, a little bright blue: the dark red is the dark vibrant
    expect(darkVibrant([...repeat([235, 225, 205], 80), ...repeat([140, 20, 30], 15), ...repeat([60, 140, 255], 5)])).to.equal('#8c141e');
    // Of two dark saturated reds, the one nearer lightness 0.26 wins over a commoner one near black
    expect(darkVibrant([...repeat([25, 2, 8], 50), ...repeat([90, 10, 20], 10)])).to.equal('#5a0a14');
    // None saturated and dark enough: the commonest color at lightness 0.26, here a grey
    expect(darkVibrant(repeat([200, 200, 200], 10))).to.equal('#424242');
    // Transparent pixels count for nothing, and no pixels give nothing
    expect(darkVibrant([...repeat([140, 20, 30], 3), 255, 255, 255, 0])).to.equal('#8c141e');
    expect(darkVibrant([])).to.equal(null);
  });

  // A dark cover's dark vibrant was near black, and the tinted swirl with it
  it('brings the cover\'s tint to full strength, keeping its hue', () => {
    expect(fullTint('#110e07')).to.equal('#ffd269');
    expect(fullTint('#692c1c')).to.equal('#ff6b44');
    expect(fullTint('#ff0000')).to.equal('#ff0000');
    // Colorless: white, which tints nothing; black alike, rather than dividing by nothing
    expect(fullTint('#404040')).to.equal('#ffffff');
    expect(fullTint('#000000')).to.equal('#ffffff');
    expect(fullTint('cover')).to.equal('cover');
  });

  // The colors behind the text follow the tint, so white text is not set on a light cover the tint has made dark blue
  it('tints the cover\'s color sample as the swirl tints its copies', () => {
    expect(tintPixels([255, 255, 255, 255, 200, 100, 50, 128], '#0086ff')).to.deep.equal([0, 134, 255, 255, 0, 53, 50, 128]);
    expect(tintPixels([10, 20, 30, 255], 'none')).to.deep.equal([10, 20, 30, 255]);
    const white = Array.from({ length: 16 }, () => [255, 255, 255, 255]).flat();
    expect(coverColors(tintPixels(white, '#0086ff'), { opacity: 1, dim: 0, base: [0, 0, 0] }).background).to.equal('#0086ff');
  });

  it('marks backing vocals by the text\'s own indexes, an emoji before them or within', () => {
    expect(backingParts('\u{1F3B5} oh (ooh) yes')).to.deep.equal([{ text: '\u{1F3B5} oh ', backing: false }, { text: '(ooh)', backing: true }, { text: ' yes', backing: false }]);
    expect(backingParts('(\u{1F3B5}) a')).to.deep.equal([{ text: '(\u{1F3B5})', backing: true }, { text: ' a', backing: false }]);
    expect(backingWords(['\u{1F3B5} ', 'a ', '(b) ', 'c'])).to.deep.equal([false, false, true, false]);
  });

  it('takes a finished animation up again where it should be, never from its start', () => {
    // As Web Animations do it: play() takes one at its end back to 0
    const fake = (currentTime: number, playState: string) => {
      return {
        playState, playbackRate: 1, time: currentTime,
        get currentTime() { return this.time; },
        set currentTime(value: unknown) { this.time = Number(value); },
        play() { if (this.playState === 'finished') this.time = 0; this.playState = 'running'; },
        pause() { this.playState = 'paused'; }
      };
    };
    const finished = fake(500, 'finished');
    keepInStep(finished, 470, true, 1);
    expect([finished.playState, finished.time]).to.deep.equal(['running', 470]);
    const paused = fake(300, 'paused');
    keepInStep(paused, 310, true, 1);
    expect([paused.playState, paused.time]).to.deep.equal(['running', 300]);
    keepInStep(paused, 320, false, 1);
    expect([paused.playState, paused.time]).to.deep.equal(['paused', 320]);
  });

  it('turns the row by a sideways swipe, and lines under each other by up and down only', () => {
    expect(wheelDelta({ deltaX: 80, deltaY: 3 }, true)).to.equal(80);
    expect(wheelDelta({ deltaX: 0, deltaY: 100 }, true)).to.equal(100);
    expect(wheelDelta({ deltaX: 80, deltaY: 3 }, false)).to.equal(3);
  });

  it('keeps still as the system asks, unless --motion says otherwise', () => {
    expect(['auto', '', ' full', 'reduced'].map(setting => reducedMotion(setting, true))).to.deep.equal([true, true, false, true]);
    expect(['auto', '', ' full', 'reduced'].map(setting => reducedMotion(setting, false))).to.deep.equal([false, false, false, true]);
  });

  it('takes a line\'s balanced parts in parentheses as backing vocals, by runs and by word', () => {
    expect(backingParts('Eardrums de-virginized (mine)')).to.deep.equal([{ text: 'Eardrums de-virginized ', backing: false }, { text: '(mine)', backing: true }]);
    expect(backingParts('(Come up to meet you)')).to.deep.equal([{ text: '(Come up to meet you)', backing: true }]);
    // Nested inside one part; an unclosed one left as it is
    expect(backingParts('a (b (c) d) e (open')).to.deep.equal([{ text: 'a ', backing: false }, { text: '(b (c) d)', backing: true }, { text: ' e (open', backing: false }]);
    expect(backingParts('no parentheses')).to.deep.equal([{ text: 'no parentheses', backing: false }]);
    expect(backingParts('')).to.deep.equal([]);
    expect(backingWords(['What ', 'you ', '(You\'re ', 'a ', 'mug)'])).to.deep.equal([false, false, true, true, true]);
    expect(backingWords(['(Hit-Boy)'])).to.deep.equal([true]);
    // Leading space before a word, and a word glued to its echo, which counts as the lead
    expect(backingWords([' ', ' (oh)', 'mine(mine)'])).to.deep.equal([false, true, false]);
  });

  it('badges how the lyrics shown are timed: words, words estimated, lines or unsynced, and nothing without lyrics', () => {
    const worded = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'one', words: [{ time: 1000, text: 'one' }] }] };
    expect(syncBadge(state())).to.equal('lines');
    expect(syncBadge(state(), true)).to.equal('words est.');
    expect(syncBadge(state({ result: result({ best: candidate('lrclib', '1', { lyrics: worded }) }) }), true)).to.equal('words');
    expect(syncBadge(state({ result: result({ best: candidate('netease', '1', { lyrics: worded, wordsFrom: { provider: 'musixmatch' } }) }) }))).to.equal('words');
    expect(syncBadge(state({ result: result({ best: candidate('lrclib', '1', { lyrics: { synced: false, instrumental: false, lines: [{ time: null, text: 'one' }] } }) }) }), true)).to.equal('unsynced');
    expect(syncBadge(state({ result: result({ best: candidate('lrclib', '1', { lyrics: { synced: false, instrumental: true, lines: [] } }) }) }))).to.equal('');
    expect(syncBadge(state({ result: result({ best: null, candidates: [] }) }))).to.equal('');
  });

  it('marks the candidates with word times, and where they come from', () => {
    const worded = { synced: true, instrumental: false, lines: [{ time: 1000, text: 'one', words: [{ time: 1000, text: 'one' }] }] };
    const own = candidate('lrclib', '1', { lyrics: worded });
    const lent = candidate('netease', '2', { lyrics: worded, wordsFrom: { provider: 'musixmatch' } });
    expect(candidateEntries(result({ candidates: [own, lent] }), own).map(entry => entry.label)).to.deep.equal([
      'lrclib: A - T (Al) 3:05, synced, 1 lines, word timing, score 0.90',
      'netease: A - T (Al) 3:05, synced, 1 lines, word timing from musixmatch, score 0.90'
    ]);
  });

  it('lists candidates as sleeve lyrics --all numbers them, leaving out those without an id', () => {
    const shown = candidate('lrclib', '1');
    const entries = candidateEntries(result({ candidates: [shown, candidate('local', undefined)], rejected: [candidate('netease', '9', { score: 0.3 })] }), shown);
    expect(entries).to.deep.equal([
      { ref: 'lrclib:1', label: 'lrclib: A - T (Al) 3:05, synced, 1 lines, score 0.90', shown: true, rejected: false },
      { ref: 'netease:9', label: 'netease: A - T (Al) 3:05, synced, 1 lines, score 0.30', shown: false, rejected: true }
    ]);
  });

  it('flickers and shakes a word within its own length, ending as it rests', () => {
    expect(flickerAnimation({ start: 0, end: 5000 }).duration).to.equal(FLICKER_MS);
    expect(flickerAnimation({ start: 100, end: 200 }).duration).to.equal(100);
    // No last keyframe: the stylesheet's own opacity
    expect(flickerAnimation({ start: 0, end: 5000 }).keyframes.at(-1)!.offset).to.be.below(1);
    const shake = jitterAnimation({ start: 0, end: 5000 });
    expect(shake.duration).to.equal(JITTER_MS);
    expect(shake.keyframes[0]).to.deep.equal({ offset: 0, translate: '0em 0em' });
    expect(shake.keyframes.at(-1)).to.deep.equal({ offset: 1, translate: '0em 0em' });
    expect(shake.keyframes).to.deep.equal(jitterAnimation({ start: 9000, end: 14000 }).keyframes);
    // A word of no length still has one
    expect(jitterAnimation({ start: 5, end: 5 })).to.include({ duration: 1 });
  });

  it('counts how far each line is from the one sung, up to the last step', () => {
    expect([0, 1, 2, 3].map(line => linesAway(line, 1))).to.deep.equal([1, 0, 1, 2]);
    expect(linesAway(2, -1)).to.equal(2);
    expect(linesAway(40, 1)).to.equal(FOCUS_STEPS);
  });

  it('averages a gradient\'s stops, each by its alpha, into the color it lays over a background', () => {
    expect(gradientWash('none')).to.equal(null);
    expect(gradientWash('#ff0000')).to.equal(null);
    expect(gradientWash('linear-gradient(red, transparent)')).to.equal(null);
    expect(gradientWash('linear-gradient(#ff000000, #00ff0000)')).to.equal(null);
    expect(gradientWash('linear-gradient(90deg, #ff0000, #0000ff)')).to.deep.equal({ kind: 'color', color: '#800080', alpha: 1 });
    // A clear stop thins it without coloring it
    expect(gradientWash('linear-gradient(160deg, #20406080, #ffffff00 80%)')).to.deep.equal({ kind: 'color', color: '#204060', alpha: 0.251 });
    expect(gradientWash('radial-gradient(#102030, #102030)', 0.5)).to.deep.equal({ kind: 'color', color: '#102030', alpha: 0.5 });
    expect(customMask('linear-gradient(to right, #000, transparent)')).to.equal(true);
    for (const setting of ['auto', 'none', '']) expect(customMask(setting), setting).to.equal(false);
  });

  it('masks the lyrics by their background: by itself behind an ellipse or a mask by hand, never without a background', () => {
    expect(lyricsMasked('auto', true, true, false)).to.equal(true);
    expect(lyricsMasked('auto', true, false, true)).to.equal(true);
    expect(lyricsMasked('auto', true, false, false)).to.equal(false);
    expect(lyricsMasked(' on ', true, false, false)).to.equal(true);
    expect(lyricsMasked('off', true, true, true)).to.equal(false);
    expect(lyricsMasked('on', false, true, true)).to.equal(false);
  });

  it('stands the line sung where --lyrics-anchor says, else where the mode does', () => {
    expect(anchorShare('auto', false)).to.equal(0.42);
    expect(anchorShare('', true)).to.equal(0.5);
    expect(anchorShare('60%', true)).to.equal(0.6);
    expect(anchorShare('0%', false)).to.equal(0);
    expect(anchorShare('150%', false)).to.equal(1);
    for (const wrong of ['0.6', '-5%', 'x%']) expect(anchorShare(wrong, false), wrong).to.equal(0.42);
  });

  it('eases a word\'s fill: steady, quick then slow, slow at both ends, or in steps of two letters', () => {
    for (const ease of ['linear', 'ease-out', 'ease-in-out', 'steps'] as const) {
      expect([easedFill(ease, 0, 5), easedFill(ease, 1, 5), easedFill(ease, -1, 5), easedFill(ease, 2, 5)], ease).to.deep.equal([0, 1, 0, 1]);
      // Never moving back as the word is sung
      const samples = Array.from({ length: 51 }, (_, at) => easedFill(ease, at / 50, 7));
      expect(samples.every((value, at) => !at || value >= samples[at - 1]), ease).to.equal(true);
    }
    expect(easedFill('linear', 0.3, 5)).to.equal(0.3);
    expect(easedFill('ease-out', 0.25, 5)).to.be.above(0.5);
    expect(easedFill('ease-in-out', 0.25, 5)).to.be.below(0.25);
    expect(easedFill('ease-in-out', 0.5, 5)).to.equal(0.5);
    expect(easedFill('ease-in-out', 0.75, 5)).to.be.above(0.75);
    // 7 letters: 4 steps; a one-letter word fills at once
    expect([0.1, 0.3, 0.5, 0.8].map(t => easedFill('steps', t, 7))).to.deep.equal([0.25, 0.5, 0.5, 1]);
    expect(easedFill('steps', 0.1, 1)).to.equal(1);
  });

  it('lights words whole for word and pop, and finds the word being sung', () => {
    expect([0, 0.3, 1].map(fill => styledFill('fill', fill))).to.deep.equal([0, 0.3, 1]);
    expect([0, 0.3, 1].map(fill => styledFill('underline', fill))).to.deep.equal([0, 0.3, 1]);
    expect([0, 0.01, 1].map(fill => styledFill('word', fill))).to.deep.equal([0, 1, 1]);
    expect([0, 0.5, 1].map(fill => styledFill('pop', fill))).to.deep.equal([0, 1, 1]);
    // Eased: the sweeping styles only
    expect(styledFill('fill', 0.5, 'ease-out')).to.equal(0.875);
    expect(styledFill('word', 0.5, 'ease-out')).to.equal(1);
    expect(styledFill('underline', 0.3, 'steps', 6)).to.be.closeTo(1 / 3, 1e-9);
    expect(singingWord([1, 1, 0.4, 0])).to.equal(2);
    expect(singingWord([1, 1, 1])).to.equal(-1);
    expect(singingWord([0, 0])).to.equal(-1);
  });

  it('gives the sweep\'s easing as CSS, and where its animation should be', () => {
    expect(wordEasing('linear', 5)).to.equal('linear');
    expect(wordEasing('ease-out', 5)).to.equal('cubic-bezier(0.33, 1, 0.68, 1)');
    expect(wordEasing('ease-in-out', 5)).to.equal('cubic-bezier(0.65, 0, 0.35, 1)');
    // A jump per two letters, each as it starts, as easedFill steps
    expect(wordEasing('steps', 5)).to.equal('steps(3, jump-start)');
    expect(wordEasing('steps', 0)).to.equal('steps(1, jump-start)');
    const word = { start: 1000, end: 1400 };
    expect(sweepAt(word, 900, true)).to.deep.equal({ length: 400, at: 0, running: false });
    expect(sweepAt(word, 1100, true)).to.deep.equal({ length: 400, at: 100, running: true });
    expect(sweepAt(word, 1100, false)).to.deep.equal({ length: 400, at: 100, running: false });
    expect(sweepAt(word, 2000, true)).to.deep.equal({ length: 400, at: 400, running: false });
    expect(sweepAt({ start: 5, end: 5 }, 5, true)).to.deep.equal({ length: 1, at: 0, running: false });
  });

  it('times each word effect by the word\'s own start and length', () => {
    const quick = { start: 1000, end: 1200 };
    const held = { start: 2000, end: 4000 };
    // pulse: up in a quarter of a quick word, then down with a time constant of half of it, through to nothing
    expect(pulseAnimation(quick)).to.deep.equal({
      duration: 510, delay: 0,
      keyframes: [{ offset: 0, opacity: 0 }, { offset: 0.098, opacity: 1 }, { offset: 0.196, opacity: 0.607 }, { offset: 0.294, opacity: 0.368 },
        { offset: 0.392, opacity: 0.223 }, { offset: 0.49, opacity: 0.135 }, { offset: 0.686, opacity: 0.05 }, { offset: 1, opacity: 0 }]
    });
    // A held word's pulse settles far slower
    expect(pulseAnimation(held).duration).to.equal(3300);
    // ripple: over the word's length, at least 280 ms; seen from the start, gone at the end
    const ripple = rippleAnimation(quick);
    expect(ripple.duration).to.equal(280);
    expect(ripple.keyframes.map(frame => [frame.opacity, frame.transform])).to.deep.equal([
      [0, 'scale(1)'], [0.688, 'scale(1.058)'], [0.563, 'scale(1.175)'], [0.375, 'scale(1.35)'], [0.188, 'scale(1.525)'], [0, 'scale(1.7)']
    ]);
    // swell: nothing for a quick word; a held one grows by the size over its length, then goes back
    expect(swellAnimation(quick, 0.2)).to.equal(null);
    expect(swellAnimation(held, 0.2)).to.deep.equal({ duration: 2160, delay: 0, keyframes: [{ offset: 0, scale: '1' }, { offset: 0.926, scale: '1.2' }, { offset: 1, scale: '1' }] });
    // trail: full while sung, fading after
    const trail = trailAnimation(quick);
    expect(trail.duration).to.equal(Math.round(200 + 4.6 * TRAIL_MS));
    expect(trail.keyframes.slice(0, 3)).to.deep.equal([{ offset: 0, opacity: 1 }, { offset: 0.035, opacity: 1 }, { offset: 0.14, opacity: 0.607 }]);
    expect(trail.keyframes.at(-1)).to.deep.equal({ offset: 1, opacity: 0 });
  });

  it('waves each letter in its turn, and hops the ball from word to word', () => {
    const word = { start: 1000, end: 1400 };
    // Three letters: each rises at its quarter of the word, over three quarters' share
    expect(waveAnimation(word, 0, 3)).to.deep.equal({
      duration: 300, delay: -50,
      keyframes: [{ offset: 0, transform: 'translateY(0em)' }, { offset: 0.5, transform: 'translateY(-0.16em)' }, { offset: 1, transform: 'translateY(0em)' }]
    });
    expect(waveAnimation(word, 2, 3).delay).to.equal(150);
    expect(waveAnimation(word, 1, 3, true).keyframes[1]).to.deep.equal({ offset: 0.5, top: '-0.16em' });
    // The ball sits on a word's middle and top; a hop's height follows its length, never lower than three tenths
    expect(ballAt({ x: 10, y: 0 })).to.equal('translate(calc(10px - 50%), calc(0px - 100% - 0.08em - 0em))');
    const hop = hopAnimation({ x: 10, y: 0 }, { x: 50, y: 20 }, 1000);
    expect(hop.duration).to.equal(1000);
    expect(hop.keyframes).to.have.length(9);
    expect(hop.keyframes[0]).to.deep.equal({ offset: 0, transform: ballAt({ x: 10, y: 0 }) });
    expect(hop.keyframes[4]).to.deep.equal({ offset: 0.5, transform: ballAt({ x: 30, y: 10 }, 1) });
    expect(hop.keyframes[8]).to.deep.equal({ offset: 1, transform: ballAt({ x: 50, y: 20 }) });
    expect(hopAnimation({ x: 0, y: 0 }, { x: 0, y: 0 }, 120).keyframes[4].transform).to.equal(ballAt({ x: 0, y: 0 }, 0.3));
  });

  it('backs off reconnecting up to five seconds', () => {
    expect([0, 1, 2, 3, 4, 5, 10].map(reconnectDelay)).to.deep.equal([250, 500, 1000, 2000, 4000, 5000, 5000]);
  });
});

describe('renderer files', () => {
  it('serves the page and the browser-safe sources only', () => {
    const root = '/r';
    expect(sourceFor('/', root)).to.equal('/r/renderer/index.html');
    expect(sourceFor('/src/renderer/main.ts', root)).to.equal('/r/renderer/main.ts');
    expect(sourceFor('/src/protocol/mirror.ts', root)).to.equal('/r/protocol/mirror.ts');
    expect(sourceFor('/src/now/lines.ts', root)).to.equal('/r/now/lines.ts');
    for (const refused of ['/src/now/session.ts', '/src/daemon/server.ts', '/src/renderer/../daemon/server.ts', '/src/renderer/%2e%2e/daemon/server.ts',
      '/src/../package.json', '/package.json', '/src/renderer/notes.md', '/src/renderer/%zz', '/src/renderer/a%00.ts']) {
      expect(sourceFor(refused, root), refused).to.equal(null);
    }
  });

  describe('over HTTP', () => {
    let dir: string, daemon: SleeveDaemon, session: NowPlaying;
    const get = (urlPath: string, method = 'GET') => new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: daemon.port!, path: urlPath, method }, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body }));
      });
      req.on('error', reject);
      req.end();
    });

    beforeEach(async () => {
      dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-static-'));
      await mkdir(path.join(dir, 'renderer'));
      await writeFile(path.join(dir, 'renderer', 'index.html'), '<!DOCTYPE html><p>hi</p>');
      await writeFile(path.join(dir, 'renderer', 'a.ts'), 'import type { X } from "./x.ts";\nexport const a: number = 1;\n');
      session = new NowPlaying(new PlayerHub([fakePlayer('mpd')]));
      session.start();
      daemon = new SleeveDaemon(session, { port: 0, socketPath: null, renderer: new StaticFiles(dir, path.join(dir, 'user.css')) });
      await daemon.listen();
    });
    afterEach(async () => {
      await daemon.close();
      session.close();
      await rm(dir, { recursive: true, force: true });
    });

    it('serves HTML as it is and TypeScript as JavaScript, again after an edit', async () => {
      const page = await get('/');
      expect(page).to.deep.include({ status: 200, body: '<!DOCTYPE html><p>hi</p>' });
      expect(page.headers).to.deep.include({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
      expect(page.headers['content-security-policy']).to.match(/connect-src 'self'/);
      const script = await get('/src/renderer/a.ts');
      expect(script.headers['content-type']).to.equal('text/javascript; charset=utf-8');
      expect(script.body).to.not.include('import type');
      expect(script.body).to.match(/export const a\s*= 1;/);
      await writeFile(path.join(dir, 'renderer', 'a.ts'), 'export const b: string = "x";\n');
      const later = new Date(Date.now() + 5000);
      await utimes(path.join(dir, 'renderer', 'a.ts'), later, later);
      expect((await get('/src/renderer/a.ts')).body).to.match(/export const b\s*= "x";/);
      expect(await get('/src/renderer/a.ts', 'HEAD')).to.deep.include({ status: 200, body: '' });
    });

    it('serves the user\'s stylesheet, or an empty one', async () => {
      expect(await get('/user.css')).to.deep.include({ status: 200, body: '' });
      await writeFile(path.join(dir, 'user.css'), ':root { --art-animation: sleeve-art-drift; }');
      const css = await get('/user.css');
      expect(css).to.deep.include({ status: 200, body: ':root { --art-animation: sleeve-art-drift; }' });
      expect(css.headers['content-type']).to.equal('text/css; charset=utf-8');
    });

    it('answers 404 for anything else', async () => {
      for (const urlPath of ['/src/renderer/missing.ts', '/src/daemon/server.ts', '/favicon.ico']) {
        expect((await get(urlPath)).status, urlPath).to.equal(404);
      }
      expect((await get('/', 'POST')).status).to.equal(404);
    });

    it('serves the real renderer\'s sources', async () => {
      await daemon.close();
      daemon = new SleeveDaemon(session, { port: 0, socketPath: null });
      await daemon.listen();
      for (const urlPath of ['/', '/src/renderer/main.ts', '/src/renderer/style.css', '/src/protocol/mirror.ts', '/src/players/types.ts']) {
        expect((await get(urlPath)).status, urlPath).to.equal(200);
      }
      expect(SOURCE_ROOT).to.equal(path.resolve(import.meta.dirname, '../../src'));
    });
  });
});

describe('renderer connection', () => {
  it('gives up a connection that has gone quiet, and opens another', async function () {
    this.timeout(8000);
    const player = fakePlayer('mpd', { playback: { player: 'mpd', state: 'paused', track: { key: 'k', artist: 'A', title: 'T' }, positionMs: 4000, at: 0, rate: 1, changedAt: 0 } });
    const session = new NowPlaying(new PlayerHub([player]), { lookup: async () => result() });
    session.start();
    await session.settled();
    const daemon = new SleeveDaemon(session, { port: 0, socketPath: null });
    await daemon.listen();
    // Between page and sleeved, a link that can go silent both ways while staying open, as a half-gone connection does
    let frozen = false;
    const links: Socket[] = [];
    const proxy = createServer(client => {
      const upstream = connect(daemon.port!, '127.0.0.1');
      links.push(client, upstream);
      client.on('data', data => { if (!frozen) upstream.write(data); });
      upstream.on('data', data => { if (!frozen) client.write(data); });
      for (const [one, other] of [[client, upstream], [upstream, client]]) {
        one.on('error', () => {});
        one.on('close', () => other.destroy());
      }
    });
    await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
    const connection = new Connection(`ws://127.0.0.1:${(proxy.address() as AddressInfo).port}/ws`, {}, { pingMs: 50, silentMs: 300 });
    const changes: boolean[] = [];
    connection.onConnected(connected => changes.push(connected));
    try {
      connection.start();
      await until(() => connection.connected);
      // Pinged and answered: quiet sleeved (nothing playing changes) keeps the connection
      await new Promise(resolve => setTimeout(resolve, 600));
      expect(changes).to.deep.equal([true]);
      frozen = true;
      await until(() => !connection.connected, 2000);
      frozen = false;
      await until(() => connection.connected, 3000);
      expect(changes).to.deep.equal([true, false, true]);
    } finally {
      connection.close();
      for (const link of links) link.destroy();
      links.length = 0;
    }
    // Checked less often than silentMs, as a throttled background tab's timers run: a quiet sleeved that answers each
    // ping is kept, and one that stops answering is still given up
    const throttled = new Connection(`ws://127.0.0.1:${(proxy.address() as AddressInfo).port}/ws`, {}, { pingMs: 400, silentMs: 300 });
    const kept: boolean[] = [];
    throttled.onConnected(connected => kept.push(connected));
    try {
      throttled.start();
      await until(() => throttled.connected);
      await new Promise(resolve => setTimeout(resolve, 1500));
      expect(kept).to.deep.equal([true]);
      frozen = true;
      await until(() => !throttled.connected, 2000);
      expect(kept).to.deep.equal([true, false]);
    } finally {
      frozen = false;
      throttled.close();
      connection.close();
      for (const link of links) link.destroy();
      await new Promise(resolve => proxy.close(resolve));
      await daemon.close();
      session.close();
    }
  });


  it('mirrors the daemon, answers commands, and reconnects when it comes back', async () => {
    const player = fakePlayer('mpd', { playback: { player: 'mpd', state: 'paused', track: { key: 'k', artist: 'A', title: 'T' }, positionMs: 4000, at: 0, rate: 1, changedAt: 0 } });
    const session = new NowPlaying(new PlayerHub([player]), { lookup: async () => result() });
    session.start();
    await session.settled();
    let daemon = new SleeveDaemon(session, { port: 0, socketPath: null });
    await daemon.listen();
    const port = daemon.port!;
    const connection = new Connection(`ws://127.0.0.1:${port}/ws`);
    const changes: boolean[] = [];
    connection.onConnected(connected => changes.push(connected));
    try {
      expect(await connection.send({ type: 'state' })).to.deep.include({ ok: false, error: 'Not connected to sleeved' });
      connection.start();
      await until(() => connection.connected);
      expect(connection.mirror.current().result).to.deep.equal(result());
      expect(connection.mirror.position()).to.equal(4000);
      expect(await connection.send({ type: 'nudge', ms: 200 })).to.deep.include({ ok: true, data: { offsetMs: 200, scope: 'player', player: 'mpd' } });
      await until(() => connection.mirror.current().result?.offsetMs === 200);

      await daemon.close();
      await until(() => !connection.connected);
      daemon = new SleeveDaemon(session, { port, socketPath: null });
      await daemon.listen();
      await until(() => connection.connected, 3000);
      expect(changes).to.deep.equal([true, false, true]);

      // A reconnect to another version says so (the reconnect above, to the same version, could not have)
      const upgrades: string[] = [];
      connection.onUpgrade(version => upgrades.push(version));
      await daemon.close();
      await until(() => !connection.connected);
      daemon = new SleeveDaemon(session, { port, socketPath: null, version: '99.0.0' });
      await daemon.listen();
      await until(() => connection.connected, 3000);
      expect(upgrades).to.deep.equal(['99.0.0']);
    } finally {
      connection.close();
      await daemon.close();
      session.close();
    }
  });
});

describe('part opacities', () => {
  it('reads an opacity from 0 to 1 or a percentage, and 1 for anything else', () => {
    expect(partOpacity('')).to.equal(1);
    expect(partOpacity('0.4')).to.equal(0.4);
    expect(partOpacity('40%')).to.equal(0.4);
    expect(partOpacity('0')).to.equal(0);
    expect(partOpacity('2')).to.equal(1);
    expect(partOpacity('-1')).to.equal(0);
    expect(partOpacity('half')).to.equal(1);
  });

  it('takes a color for the panel\'s backing, and nothing else', () => {
    expect(nowBacking('#102030')).to.deep.equal({ kind: 'color', color: '#102030', alpha: 1 });
    expect(nowBacking('#10203080')).to.deep.equal({ kind: 'color', color: '#102030', alpha: 128 / 255 });
    expect(nowBacking('#10203000')).to.equal(null);
    for (const text of ['', 'none', 'cover', 'cover@0.5', 'transparent', 'red']) expect(nowBacking(text), text).to.equal(null);
  });

  it('fades a background by its opacity, a cover over the page\'s color into one over the window', () => {
    expect(fadedBackground(null, 0.5)).to.equal(null);
    expect(fadedBackground({ kind: 'transparent' }, 0.5)).to.deep.equal({ kind: 'transparent' });
    expect(fadedBackground({ kind: 'color', color: '#102030', alpha: 0.8 }, 0.5)).to.deep.equal({ kind: 'color', color: '#102030', alpha: 0.4 });
    expect(fadedBackground({ kind: 'cover', alpha: 0.6 }, 0.5)).to.deep.equal({ kind: 'cover', alpha: 0.3 });
    expect(fadedBackground({ kind: 'cover', alpha: null }, 0.25)).to.deep.equal({ kind: 'cover', alpha: 0.25 });
    // At 1, as written
    const cover = { kind: 'cover' as const, alpha: null };
    expect(fadedBackground(cover, 1)).to.equal(cover);
  });
});

describe('outlineParts', () => {
  it('casts the lines\' shadow from a copy only where no word hides, dims or is outlined', () => {
    const plain = { outlined: false, effects: ['pulse', 'swell', 'bounce'], aheadOpacity: 1, wordOpacity: 1 };
    expect(shadeable(plain)).to.equal(true);
    for (const change of [{ outlined: true }, { effects: ['rise'] }, { effects: ['swell', 'spotlight'] }, { effects: ['type'] }, { aheadOpacity: 0.4 }, { wordOpacity: 0.9 }]) {
      expect(shadeable({ ...plain, ...change }), JSON.stringify(change)).to.equal(false);
    }
  });

  it('gives the width and the color, in either order, and null for no outline', () => {
    expect(outlineParts('0.16em #000000')).to.deep.equal({ width: '0.16em', color: '#000000' });
    expect(outlineParts(' rgba(0, 0, 0, 0.5) 3px')).to.deep.equal({ width: '3px', color: 'rgba(0, 0, 0, 0.5)' });
    expect(outlineParts('2px')).to.deep.equal({ width: '2px', color: 'currentColor' });
    for (const none of ['0px', '0', '', '0px #000000']) expect(outlineParts(none), none).to.equal(null);
  });
});
