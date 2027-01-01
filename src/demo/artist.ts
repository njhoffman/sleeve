import type { Picture } from '../core/tags/reader.ts';
import { ArtistArt, type ArtistKind } from '../daemon/artist.ts';
import type { PlayingTrack } from '../players/types.ts';
import { drawPng, mix, type Rgb } from './cover.ts';
import { DEMO_TRACK } from './song.ts';

// The demo band's pictures, drawn here as its cover is, for the looks that show the artist: a wide one of four players on a
// stage under colored lights, and a portrait of one of them.

const NIGHT: Rgb = [10, 10, 24];
const FLOOR: Rgb = [30, 16, 40];
const FIGURE: Rgb = [6, 6, 12];
const LIGHTS: Array<{ x: number; lean: number; color: Rgb }> = [
  { x: 0.16, lean: 0.14, color: [80, 120, 255] }, { x: 0.38, lean: -0.06, color: [200, 80, 220] },
  { x: 0.62, lean: 0.06, color: [255, 120, 100] }, { x: 0.84, lean: -0.14, color: [255, 190, 90] }
];
const PLAYERS = [{ x: 0.2, tall: 0.44 }, { x: 0.41, tall: 0.5 }, { x: 0.6, tall: 0.47 }, { x: 0.8, tall: 0.42 }];

const inEllipse = (x: number, y: number, centerX: number, centerY: number, wide: number, high: number) => ((x - centerX) / wide) ** 2 + ((y - centerY) / high) ** 2 < 1;

// A figure standing on the ground: across and up are in heights of the picture
function inFigure(across: number, y: number, tall: number, ground: number): boolean {
  const head = ground - tall;
  return inEllipse(across, y, 0, head, tall * 0.105, tall * 0.13)
    || (y > head + tall * 0.1 && y < ground && Math.abs(across) < tall * (y < head + tall * 0.24 ? (y - head) * 0.75 / tall : 0.17 - (y - head) / tall * 0.05));
}

function lit(x: number, y: number, base: Rgb): Rgb {
  let color = base;
  for (const light of LIGHTS) {
    const middle = light.x + light.lean * y, reach = 0.035 + 0.11 * y;
    const strength = Math.max(0, 1 - Math.abs(x - middle) / reach) * (1 - y * 0.55);
    color = mix(color, light.color, strength * 0.75);
  }
  return color;
}

export function stagePixel(px: number, py: number, width: number, height: number): Rgb {
  const x = px / width, y = py / height, wide = width / height;
  for (const player of PLAYERS) {
    if (inFigure((x - player.x) * wide, y, player.tall, 0.9)) return FIGURE;
    // A guitar's neck, up to the right
    const across = (x - player.x) * wide, up = 0.66 - y;
    if (player.tall < 0.48 && across > -0.08 && across < 0.2 && Math.abs(up - across * 0.45) < 0.012) return FIGURE;
  }
  return lit(x, y, y > 0.88 ? FLOOR : mix(NIGHT, FLOOR, y * 0.6));
}

export function portraitPixel(px: number, py: number, size: number): Rgb {
  const x = px / size, y = py / size;
  const shape = inEllipse(x, y, 0.5, 0.4, 0.15, 0.19) || inEllipse(x, y, 0.5, 1.0, 0.36, 0.36) || (Math.abs(x - 0.5) < 0.065 && y > 0.5 && y < 0.72);
  const back = mix([70, 60, 190], [255, 130, 110], (x + y) / 2);
  if (!shape) return mix(back, [255, 220, 170], Math.max(0, 1 - Math.hypot(x - 0.72, y - 0.22) / 0.5) * 0.5);
  // A light from the right along the figure's edge
  return mix([18, 16, 40], [120, 70, 110], Math.max(0, Math.min(1, (x - 0.5) * 2.4)));
}

const PICTURES: Record<ArtistKind, () => Buffer> = {
  background: () => drawPng(960, 540, (x, y) => stagePixel(x, y, 960, 540)),
  portrait: () => drawPng(360, 360, (x, y) => portraitPixel(x, y, 360))
};

// The demo song's artist has these, each drawn when first asked for; any other song's has what sleeved would show
export class DemoArtist extends ArtistArt {
  private drawn = new Map<ArtistKind, Picture>();

  override picture(track: PlayingTrack, kind: ArtistKind): Promise<Picture | null> {
    if (track.key !== DEMO_TRACK.key) return super.picture(track, kind);
    const picture = this.drawn.get(kind) ?? { format: 'image/png', data: PICTURES[kind]() };
    this.drawn.set(kind, picture);
    return Promise.resolve(picture);
  }
}
