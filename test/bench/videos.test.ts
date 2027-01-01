import { expect } from 'chai';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromeHere, presetLooks } from '../../src/bench/looks.ts';
import { CLIP_FROM_MS, CLIP_MS, ffmpegArguments, FPS, recordLooks, SteadyFrames, videosDir } from '../../src/bench/videos.ts';
import { DEMO_DURATION_MS } from '../../src/demo/song.ts';

describe('clips of the presets', () => {
  it('have a steady rate, each frame the last one drawn by its time', () => {
    const written: string[] = [];
    const frames = new SteadyFrames(1000, 5, frame => written.push(String(frame)));
    // At 30 a second: 1000, 1033.3, 1066.7, 1100, 1133.3
    for (const [at, name] of [[500, 'early'], [990, 'a'], [1040, 'b'], [1050, 'c'], [1100, 'd'], [2000, 'late']] as const) frames.add(at, Buffer.from(name));
    frames.end();
    expect(written).to.deep.equal(['a', 'a', 'c', 'd', 'd']);
    expect(frames.drawn).to.equal(3);
  });

  it('go on with the last frame of a page that stands still, and need one at all', () => {
    const written: string[] = [];
    const still = new SteadyFrames(1000, 3, frame => written.push(String(frame)));
    still.add(900, Buffer.from('a'));
    still.end();
    expect(written).to.deep.equal(['a', 'a', 'a']);
    expect(() => new SteadyFrames(0, 3, () => {}).end()).to.throw('no frame');
  });

  it('are of a part within the demo\'s song, in the user\'s videos, silent', () => {
    expect(CLIP_FROM_MS + CLIP_MS).to.be.lessThan(DEMO_DURATION_MS);
    expect(videosDir({ XDG_VIDEOS_DIR: '/v' })).to.equal('/v/sleeve');
    expect(videosDir({})).to.equal(path.join(os.homedir(), 'Videos', 'sleeve'));
    expect(ffmpegArguments('/v/pop.mp4').at(-1)).to.equal('/v/pop.mp4');
    expect(ffmpegArguments('x')).to.include('-an');
  });

  it('are recorded from the page, in place of the one before, and leave other files alone', async function () {
    if (!await chromeHere() || spawnSync('ffprobe', ['-version']).status !== 0) this.skip();
    this.timeout(60_000);
    const out = mkdtempSync(path.join(os.tmpdir(), 'sleeve-videos-'));
    try {
      writeFileSync(path.join(out, 'pop.mp4'), 'old');
      writeFileSync(path.join(out, 'mine.txt'), '');
      const recorded = (await recordLooks(presetLooks().filter(({ name }) => name === 'pop'), { out, clipMs: 1000 }))!;
      expect(recorded.map(({ name, file }) => [name, file])).to.deep.equal([['pop', path.join(out, 'pop.mp4')]]);
      expect(recorded[0].fps).to.be.greaterThan(0);
      expect(readdirSync(out).sort()).to.deep.equal(['mine.txt', 'pop.mp4']);
      const { streams } = JSON.parse(String(spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', recorded[0].file]).stdout)) as { streams: Array<Record<string, unknown>> };
      expect(streams).to.have.length(1);
      expect(streams[0]).to.include({ codec_name: 'h264', width: 1280, height: 720, pix_fmt: 'yuv420p', nb_read_frames: String(FPS) });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
