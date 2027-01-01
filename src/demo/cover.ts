import { crc32, deflateSync } from 'node:zlib';

// sleeve demo's cover, drawn here as a PNG so the demo ships no image: a record on a sleeve whose colors run from deep
// blue to coral, with a gold label, so the looks that tint, sample or animate the cover have colors to work with.

export const DEMO_COVER_SIZE = 512;

export type Rgb = [number, number, number];

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map(at => Math.round(a[at] + (b[at] - a[at]) * t)) as Rgb;

const SLEEVE_FROM: Rgb = [24, 26, 82];
const SLEEVE_TO: Rgb = [232, 92, 104];
const VINYL: Rgb = [16, 16, 22];
const GROOVE: Rgb = [38, 38, 50];
const LABEL: Rgb = [244, 182, 66];
const HOLE: Rgb = [24, 26, 82];

export function demoCoverPixel(x: number, y: number, size = DEMO_COVER_SIZE): Rgb {
  const center = size / 2;
  const radius = Math.hypot(x + 0.5 - center, y + 0.5 - center) / size;
  if (radius < 0.012) return HOLE;
  if (radius < 0.11) return mix(LABEL, [255, 214, 120], (Math.sin(radius * 90) + 1) / 4);
  // Grooves, with a light catching them across one diagonal
  if (radius < 0.4) {
    const shine = Math.max(0, Math.cos(Math.atan2(y - center, x - center) * 2 - 0.8)) * 0.35;
    return mix(Math.round(radius * 260) % 3 === 0 ? GROOVE : VINYL, [120, 120, 150], shine);
  }
  return mix(SLEEVE_FROM, SLEEVE_TO, (x + y) / (2 * size));
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

// A picture as PNG bytes, 8-bit RGB, every row unfiltered
export function drawPng(width: number, height: number, pixel: (x: number, y: number) => Rgb): Buffer {
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) rows.set(pixel(x, y), row + 1 + x * 3);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

export const demoCoverPng = (size = DEMO_COVER_SIZE): Buffer => drawPng(size, size, (x, y) => demoCoverPixel(x, y, size));
