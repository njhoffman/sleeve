import { expect } from 'chai';
import { formatLrc, looksLikeLrc, parseLrc, plainText } from '../../src/core/lrc.ts';

describe('LRC', () => {
  it('parses timed lines, scaling fractions by their length', () => {
    const lyrics = parseLrc('[00:01.5]half\n[00:02.05]hundredths\n[00:03.123]millis\n[01:04]no fraction\n[00:05:20]colon');
    expect(lyrics.synced).to.equal(true);
    expect(lyrics.lines.map(line => [line.time, line.text])).to.deep.equal([
      [1500, 'half'], [2050, 'hundredths'], [3123, 'millis'], [5200, 'colon'], [64000, 'no fraction']
    ]);
  });

  it('repeats a line for each of its timestamps, in time order', () => {
    const lyrics = parseLrc('[00:10.00][00:30.00]Chorus\n[00:20.00]Verse');
    expect(lyrics.lines.map(line => [line.time, line.text])).to.deep.equal([[10000, 'Chorus'], [20000, 'Verse'], [30000, 'Chorus']]);
  });

  it('gives each stamp of a repeated line its own word times', () => {
    const words = (source: string) => parseLrc(source).lines.map(line => [line.time, line.words?.map(word => word.time), line.end]);
    expect(words('[00:10.00][01:10.00]<00:10.00>One <00:10.50>two<00:11.00>')).to.deep.equal([[10_000, [10_000, 10_500], 11_000], [70_000, [70_000, 70_500], 71_000]]);
    // The words timed for the second stamp, and an offset over both
    expect(words('[offset:1000]\n[00:10.00][01:10.00]<01:10.00>One <01:10.50>two')).to.deep.equal([[9_000, [9_000, 9_500], undefined], [69_000, [69_000, 69_500], undefined]]);
  });

  it('ignores an [offset:] tag no lyrics could be off by', () => {
    expect(parseLrc('[offset:-3000000000]\n[00:10.00]a').lines[0].time).to.equal(10_000);
    expect(parseLrc('[offset:-600000]\n[00:10.00]a').lines[0].time).to.equal(610_000);
  });

  it('takes a time in the text for text: only those the line starts with are its times', () => {
    const lyrics = parseLrc('[00:12.00]Meet me at [10:30] tonight\n[00:20.00] [00:40.00]Spaced [1:05] out');
    expect(lyrics.lines.map(line => [line.time, line.text])).to.deep.equal([
      [12000, 'Meet me at [10:30] tonight'], [20000, 'Spaced [1:05] out'], [40000, 'Spaced [1:05] out']
    ]);
  });

  it('skips ID tags, applies [offset:] (positive shows lyrics sooner) and keeps blank-free text', () => {
    const lyrics = parseLrc('﻿[ar:Someone]\r\n[ti:Song]\r\n[offset:+500]\r\n\r\n[00:01.00]  One  \r\n[00:00.20]Early');
    expect(lyrics.lines.map(line => [line.time, line.text])).to.deep.equal([[0, 'Early'], [500, 'One']]);
  });

  it('reads enhanced LRC word times', () => {
    const lyrics = parseLrc('[00:10.00]<00:10.00>Hello <00:10.50>big <00:11.25>world');
    expect(lyrics.lines[0]).to.deep.equal({
      time: 10000, text: 'Hello big world',
      words: [{ time: 10000, text: 'Hello ' }, { time: 10500, text: 'big ' }, { time: 11250, text: 'world' }]
    });
  });

  it('keeps the spacing of enhanced LRC: syllables join, space before a time goes to the word before it', () => {
    const syllables = parseLrc('[00:10.00]<00:10.00>Hel<00:10.20>lo <00:10.60>there');
    expect(syllables.lines[0].text).to.equal('Hello there');
    expect(syllables.lines[0].words).to.deep.equal([{ time: 10000, text: 'Hel' }, { time: 10200, text: 'lo ' }, { time: 10600, text: 'there' }]);
    // A closing time with no text after it is when the line ends, and is written back
    const before = parseLrc('[00:10.00]<00:10.00>One<00:10.50>   two <00:11.00> ');
    expect(before.lines[0]).to.deep.equal({ time: 10000, text: 'One two', words: [{ time: 10000, text: 'One ' }, { time: 10500, text: 'two' }], end: 11000 });
    expect(formatLrc(before)).to.equal('[00:10.00]<00:10.00>One <00:10.50>two<00:11.00>');
    expect(formatLrc(before, { words: false })).to.equal('[00:10.00]One two');
    expect(parseLrc('[00:10.00]<00:10.00>One <00:10.50>two').lines[0].end).to.equal(undefined);
  });

  it('starts text before the first word time at the line time', () => {
    const lyrics = parseLrc('[00:05.00]Oh <00:05.50>yeah');
    expect(lyrics.lines[0]).to.deep.equal({ time: 5000, text: 'Oh yeah', words: [{ time: 5000, text: 'Oh ' }, { time: 5500, text: 'yeah' }] });
  });

  it('treats text without timestamps as unsynced', () => {
    const lyrics = parseLrc('First line\nSecond line\n');
    expect(lyrics).to.deep.equal({ synced: false, instrumental: false, lines: [{ time: null, text: 'First line' }, { time: null, text: 'Second line' }] });
  });

  it('formats lyrics back to LRC, with word times, and as plain text', () => {
    const source = '[00:01.50]One\n[01:02.03]<01:02.03>Two <01:02.50>words';
    const lyrics = parseLrc(source);
    expect(formatLrc(lyrics)).to.equal(source);
    expect(plainText(lyrics)).to.equal('One\nTwo words');
    expect(formatLrc(parseLrc('plain\ntext'))).to.equal('plain\ntext');
    expect(formatLrc(parseLrc('[00:10.00]<00:10.00>Hel<00:10.20>lo <00:10.60>there'))).to.equal('[00:10.00]<00:10.00>Hel<00:10.20>lo <00:10.60>there');
  });

  it('tells LRC text from plain text', () => {
    expect(looksLikeLrc('Intro\n[00:12.34]Line')).to.equal(true);
    expect(looksLikeLrc('Just words [with brackets]')).to.equal(false);
  });
});
