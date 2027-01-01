import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DemoStage } from '../demo/stage.ts';
import { chromeHere, launchChrome, type NamedLook } from './looks.ts';

// Clips of looks over the demo's song, recorded as headless Chrome draws them (`just preset-videos`). Every clip has the
// same part of the song: a slow line, a fast one and a held note. Chrome sends a frame when the page has drawn one, so a
// clip at a steady rate has the newest at each of its frames' times.

export const FPS = 30;
export const CLIP_FROM_MS = 28_000;
export const CLIP_MS = 12_000;
// The look takes its place before the clip begins
const LEAD_MS = 1500;
const SIZE = { width: 1280, height: 720 };

export const videosDir = (env: NodeJS.ProcessEnv = process.env) => path.join(env.XDG_VIDEOS_DIR || path.join(os.homedir(), 'Videos'), 'sleeve');

// Frames that come at any time (ms), written at a steady rate from `from` on: count of them, each the last one drawn by then
export class SteadyFrames {
  // Of those drawn within the clip
  drawn = 0;
  private from: number;
  private count: number;
  private write: (frame: Buffer) => void;
  private newest: Buffer | null = null;
  private written = 0;

  constructor(from: number, count: number, write: (frame: Buffer) => void) {
    this.from = from;
    this.count = count;
    this.write = write;
  }

  add(at: number, frame: Buffer): void {
    while (this.newest && this.written < this.count && this.timeOf(this.written) < at) this.next();
    if (at >= this.from && at < this.timeOf(this.count)) this.drawn++;
    this.newest = frame;
  }

  // The rest, as last drawn
  end(): void {
    if (!this.newest) throw new Error('Chrome sent no frame');
    while (this.written < this.count) this.next();
  }

  private timeOf(index: number): number {
    return this.from + index * 1000 / FPS;
  }

  private next(): void {
    this.write(this.newest!);
    this.written++;
  }
}

// JPEGs on stdin to an H.264 file that plays anywhere. veryfast: it runs beside the recording
export const ffmpegArguments = (file: string): string[] => [
  '-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-',
  '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-movflags', '+faststart', '-an', file
];

export interface Recorded {
  name: string;
  file: string;
  // How many frames a second Chrome drew
  fps: number;
}

export interface RecordOptions {
  out?: string;
  pages?: number;
  clipMs?: number;
  onRecorded?: (recorded: Recorded) => void;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Records every look into out/NAME.mp4, in place of one there, several at once, each with a server and a Chrome of its own. null without Chrome
export async function recordLooks(looks: readonly NamedLook[], { out = videosDir(), pages = 2, clipMs = CLIP_MS, onRecorded }: RecordOptions = {}): Promise<Recorded[] | null> {
  if (!await chromeHere()) return null;
  mkdirSync(out, { recursive: true });
  const results: Recorded[] = [], parts = new Set<string>();
  const dropParts = () => { for (const part of parts) rmSync(part, { force: true }); };
  // Ctrl-C leaves no half a clip
  process.on('exit', dropParts);
  let next = 0, failed = false;
  const work = async () => {
    const stage = new DemoStage();
    await stage.open();
    const browser = (await launchChrome())!;
    try {
      const page = await browser.newPage({ viewport: SIZE });
      await page.goto(stage.address);
      await page.waitForSelector('#lines .line');
      const cdp = await page.context().newCDPSession(page);
      let frames: SteadyFrames | null = null;
      cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
        frames?.add(metadata.timestamp! * 1000, Buffer.from(data, 'base64'));
        cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      });
      const record = async ({ name, look }: NamedLook): Promise<Recorded> => {
        const file = path.join(out, `${name}.mp4`), part = path.join(out, `.${name}.part.mp4`);
        parts.add(part);
        const ffmpeg = spawn('ffmpeg', ffmpegArguments(part), { stdio: ['pipe', 'ignore', 'pipe'] });
        let said = '';
        ffmpeg.stderr.setEncoding('utf8').on('data', text => { said += text; });
        // Gone early: its exit says why
        ffmpeg.stdin.on('error', () => {});
        const ended = once(ffmpeg, 'close').then(([status]) => status as number, (error: Error) => { said = error.message; return 1; });
        try {
          // No fade from the last look's cover
          stage.daemon.display({ reset: true, ...look, style: { '--art-fade': '0ms', ...look.style } });
          await stage.player.seek(CLIP_FROM_MS - LEAD_MS);
          const taken = frames = new SteadyFrames(Date.now() + LEAD_MS, Math.round(clipMs * FPS / 1000), frame => { ffmpeg.stdin.write(frame); });
          await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92 });
          await sleep(LEAD_MS + clipMs);
          await cdp.send('Page.stopScreencast');
          frames = null;
          taken.end();
          ffmpeg.stdin.end();
          if (await ended !== 0) throw new Error(`ffmpeg: ${said.trim() || 'failed'}`);
          renameSync(part, file);
          return { name, file, fps: taken.drawn * 1000 / clipMs };
        } finally {
          ffmpeg.kill();
          rmSync(part, { force: true });
          parts.delete(part);
        }
      };
      while (!failed && next < looks.length) {
        const recorded = await record(looks[next++]);
        results.push(recorded);
        onRecorded?.(recorded);
      }
    } catch (error) {
      // The others stop after the clip they are at
      failed = true;
      throw error;
    } finally {
      await browser.close();
      await stage.close();
    }
  };
  try {
    const done = await Promise.allSettled(Array.from({ length: Math.min(pages, looks.length) }, work));
    const broken = done.find(each => each.status === 'rejected');
    if (broken) throw broken.reason;
  } finally {
    process.off('exit', dropParts);
  }
  const order = new Map(looks.map(({ name }, at) => [name, at]));
  return results.sort((a, b) => order.get(a.name)! - order.get(b.name)!);
}
