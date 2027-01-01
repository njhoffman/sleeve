import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { CLASSES, type Heard } from './letters.ts';

// Listening to a file: ffmpeg gives its sound, and the model (MMS's forced aligner as ONNX, run by the optional package in
// listen/) the letters it hears. `just listen-install` puts both there. A song takes about half its length, so what was heard
// is kept for the last few.

const RATE = 16_000;
// The model hears 30 s at a time, with 2 s more either side that are left out of what it says
const PART = 30 * RATE;
const SPARE = 2 * RATE;
const SAMPLES = 320;
const KEPT = 20;

const PACKAGE = new URL('../../listen/package.json', import.meta.url);

export class NotInstalled extends Error {
  override name = 'NotInstalled';
}

export const modelPath = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'sleeve', 'listen', 'model.onnx');

const heardPath = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'sleeve', 'heard');

// What is used of onnxruntime-node, which is not among sleeve's own packages
interface Runtime {
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
  InferenceSession: { create(file: string, options: { intraOpNumThreads: number }): Promise<Session> };
}
interface Session {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array; dims: readonly number[] }>>;
}

function runtime(): Runtime {
  try {
    return createRequire(PACKAGE)('onnxruntime-node') as Runtime;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') throw new NotInstalled('onnxruntime-node is not installed');
    throw error;
  }
}

// The whole song, mono, 16,000 samples a second
function soundOf(file: string): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let said = '';
    ffmpeg.stdout.on('data', chunk => chunks.push(chunk));
    ffmpeg.stderr.on('data', chunk => { said = (said + chunk).slice(-2000); });
    ffmpeg.on('error', error => reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? new NotInstalled('ffmpeg is not installed') : error));
    ffmpeg.on('close', code => {
      const bytes = Buffer.concat(chunks);
      // A damaged frame is passed over with a complaint, and ffmpeg goes on
      if (code || bytes.length < 4) reject(new Error(`ffmpeg could not read ${file}: ${said.trim().split('\n').at(-1) || `exit status ${code}`}`));
      else resolve(new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.length & ~3))));
    });
  });
}

// The model's raw scores for the part's own frames, each frame made log probabilities
export function logProbabilities(raw: Float32Array, out: Float32Array, at: number): void {
  for (let frame = 0; frame < raw.length; frame += CLASSES) {
    let most = -Infinity, sum = 0;
    for (let each = 0; each < CLASSES; each++) most = Math.max(most, raw[frame + each]);
    for (let each = 0; each < CLASSES; each++) sum += Math.exp(raw[frame + each] - most);
    const total = most + Math.log(sum);
    for (let each = 0; each < CLASSES; each++) out[at + frame + each] = raw[frame + each] - total;
  }
}

async function listenTo(file: string, model: string, onProgress?: (share: number) => void): Promise<Heard> {
  const { InferenceSession, Tensor } = runtime();
  const sound = await soundOf(file);
  const session = await InferenceSession.create(model, { intraOpNumThreads: Math.max(1, os.availableParallelism() >> 1) });
  const frames = Math.floor(sound.length / SAMPLES), scores = new Float32Array(frames * CLASSES);
  for (let start = 0; start < sound.length; start += PART) {
    const input = new Float32Array(PART + 2 * SPARE);
    const from = Math.max(0, start - SPARE);
    input.set(sound.subarray(from, start + PART + SPARE), from - (start - SPARE));
    const { logits } = await session.run({ input_values: new Tensor('float32', input, [1, input.length]) });
    if (logits.dims[2] !== CLASSES) throw new Error(`${model} is not the model sleeve listens with`);
    const first = start / SAMPLES, count = Math.min(PART / SAMPLES, frames - first);
    if (count > 0) logProbabilities(logits.data.subarray(SPARE / SAMPLES * CLASSES, (SPARE / SAMPLES + count) * CLASSES), scores, first * CLASSES);
    onProgress?.(Math.min(1, (start + PART) / sound.length));
  }
  return { frames, scores };
}

async function keep(file: string, heard: Heard): Promise<void> {
  const dir = path.dirname(file), partial = `${file}.${process.pid}`;
  await mkdir(dir, { recursive: true });
  await writeFile(partial, new Uint8Array(heard.scores.buffer, heard.scores.byteOffset, heard.scores.byteLength));
  await rename(partial, file);
  const all = await Promise.all((await readdir(dir)).filter(name => name.endsWith('.f32')).map(async name => ({ name, at: (await stat(path.join(dir, name))).mtimeMs })));
  for (const { name } of all.sort((a, b) => b.at - a.at).slice(KEPT)) await rm(path.join(dir, name), { force: true });
}

export interface ListenOptions {
  onProgress?: (share: number) => void;
}

// What is sung in the file; throws NotInstalled when something it needs is missing
export async function listen(file: string, { onProgress }: ListenOptions = {}): Promise<Heard> {
  const model = modelPath();
  if (!existsSync(model)) throw new NotInstalled('the model is not installed');
  const [{ size, mtimeMs }, { size: modelSize }] = await Promise.all([stat(file), stat(model)]);
  const key = createHash('sha256').update([path.resolve(file), size, mtimeMs, modelSize].join('\n')).digest('hex').slice(0, 24);
  const kept = path.join(heardPath(), `${key}.f32`);
  const known = await readFile(kept).catch(() => null);
  if (known?.length && known.length % (CLASSES * 4) === 0) {
    await utimes(kept, new Date(), new Date()).catch(() => {});
    return { frames: known.length / 4 / CLASSES, scores: new Float32Array(known.buffer.slice(known.byteOffset, known.byteOffset + known.length)) };
  }
  const heard = await listenTo(file, model, onProgress);
  // Kept to save time only: a full disk is no reason to throw away what was heard
  await keep(kept, heard).catch(() => {});
  return heard;
}
