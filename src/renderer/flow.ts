import { softness, swirlLayers, type FlowView } from './view.ts';

// The cover moved by a fragment shader, drawn small and stretched, so the GPU cost stays low (quarter resolution at
// 30 fps took about half the GPU time of the CSS drift on an Iris Xe). Two looks:
// --art-animation: sleeve-art-flow, the cover (--art-size px) warped slowly;
// --art-animation: sleeve-art-swirl, Sunamu's background: two turning copies of the cover, exclusion blended, the
// small blurred cover standing in for its blur(180px) at a fraction of the cost.
// Everything moving is a uniform worked out in view.ts, so a changed setting carries on from where the picture is.

export type FlowMode = 'flow' | 'swirl';

const VERTEX = `#version 300 es
out vec2 uv;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 uv;
out vec4 color;
uniform sampler2D previous;
uniform sampler2D cover;
uniform float fade;
uniform float phase;
uniform float amount;
uniform float detail;
uniform float zoom;
uniform float saturation;
uniform vec2 aspect;
uniform int mode;
uniform vec2 frame;
uniform vec4 centers;
uniform vec2 angles;
uniform float size;
uniform float brightness;
uniform vec3 tint;
uniform vec2 soft;
uniform float softEdge;
uniform int softShape;
uniform float softTurn;
uniform int blend;
// A level of the cover's mipmap through a cubic B-spline (four bilinear reads): a blur with no blocks in it
vec3 level(sampler2D image, vec2 p, float lod) {
  vec2 side = vec2(textureSize(image, int(lod)));
  vec2 at = p * side - 0.5;
  vec2 f = fract(at);
  vec2 base = at - f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 low = w0 + w1;
  vec2 high = w2 + w3;
  vec2 a = (base - 0.5 + w1 / low) / side;
  vec2 b = (base + 1.5 + w3 / high) / side;
  return low.y * (low.x * textureLod(image, a, lod).rgb + high.x * textureLod(image, vec2(b.x, a.y), lod).rgb)
    + high.y * (low.x * textureLod(image, vec2(a.x, b.y), lod).rgb + high.x * textureLod(image, b, lod).rgb);
}
// The cover with its soft focus: 0 as drawn, 1 its broad colors only (a level of about 4 by 4)
vec3 blurred(sampler2D image, vec2 p, float amount) {
  float lod = amount * max(0.0, log2(float(textureSize(image, 0).x)) - 2.0);
  vec3 drawn = texture(image, p).rgb;
  if (lod < 0.01) return drawn;
  float down = floor(lod);
  vec3 near = down < 1.0 ? mix(drawn, level(image, p, 0.0), min(1.0, lod * 4.0)) : level(image, p, down);
  return mix(near, level(image, p, down + 1.0), lod - down);
}
vec3 sampled(vec2 p, float amount) {
  vec3 now = blurred(cover, p, amount);
  return fade < 1.0 ? mix(blurred(previous, p, amount), now, fade) : now;
}
// How far out of focus this point of the window is, for the shape: 0 as the copy's own, 1 as softEdge
float outOfFocus() {
  if (softShape == 0) return 0.0;
  if (softShape == 3) {
    // A band leaning across the picture, in from one side and out at the other
    float along = uv.x * 0.8 + uv.y * 0.2;
    return smoothstep(0.08, 0.42, abs(along - (fract(softTurn) * 1.9 - 0.45)));
  }
  vec2 out2 = (uv - 0.5) * 2.0;
  float away = smoothstep(0.25, 1.05, length(out2));
  return softShape == 1 ? away : 1.0 - away;
}
float focused(float own) {
  return mix(own, softEdge, outOfFocus());
}
vec3 blended(vec3 a, vec3 b) {
  if (blend == 1) return a + b - a * b;
  if (blend == 2) return max(a, b);
  if (blend == 3) return a * b;
  if (blend == 4) return (a + b) * 0.5;
  if (blend == 5) return mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(0.5, a));
  return a + b - 2.0 * a * b;
}
vec3 saturated(vec3 c) {
  return mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, saturation);
}
// One swirl layer at a point of the window (vmax, y down): the cover turned by angle around center, multiplied with
// the tint (white for none) as the CSS swirl's background-blend-mode does, then CSS's brightness() and saturate(),
// clamped as filters are
vec3 layer(vec2 at, vec2 center, float angle, float amount) {
  vec2 d = at - center;
  float c = cos(angle);
  float s = sin(angle);
  vec2 q = vec2(c * d.x + s * d.y, -s * d.x + c * d.y) / size + 0.5;
  return clamp(saturated(sampled(vec2(q.x, 1.0 - q.y), amount) * tint * brightness), 0.0, 1.0);
}
void main() {
  if (mode == 1) {
    vec2 at = vec2(uv.x, 1.0 - uv.y) * frame;
    vec3 a = layer(at, centers.xy, angles.x, focused(soft.x));
    vec3 b = layer(at, centers.zw, angles.y, focused(soft.y));
    color = vec4(blended(a, b), 1.0);
    return;
  }
  vec2 p = (uv - 0.5) * aspect / zoom + 0.5;
  // phase is wrapped by 200 pi (FLOW_PHASE_PERIOD): its frequencies here stay multiples of 0.01
  p += amount * 0.07 * vec2(sin(p.y * 3.1 * detail + phase * 0.11), cos(p.x * 2.7 * detail - phase * 0.09));
  p += amount * 0.04 * vec2(sin(p.y * 5.3 * detail - phase * 0.07), cos(p.x * 4.3 * detail + phase * 0.13));
  color = vec4(saturated(sampled(p, focused(soft.x))), 1.0);
}`;

const UNIFORMS = ['previous', 'cover', 'fade', 'phase', 'amount', 'detail', 'zoom', 'saturation', 'aspect', 'mode', 'frame', 'centers', 'angles', 'size', 'brightness', 'tint', 'soft', 'softEdge', 'softShape', 'softTurn', 'blend'] as const;
type Uniform = typeof UNIFORMS[number];

// What is not a number that glides: the shape of the soft focus and the copies' blend as their places in view.ts's lists,
// and whether the focus moves once a cover
export interface FlowChoices {
  shape: number;
  blend: number;
  once: boolean;
}

export class CoverFlow {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private uniforms = new Map<Uniform, WebGLUniformLocation | null>();
  // Unit 0 holds the cover before, unit 1 the cover now
  private textures: WebGLTexture[] = [];
  private cover: TexImageSource | null = null;
  private fadeFrom = 0;
  private fadeMs = 0;
  private lastDraw = -Infinity;
  // Whether the textures have their smaller levels, which only a soft focus reads
  private levels = false;
  // How many covers the textures have taken
  private covers = 0;
  // The swirl's tint as 0 to 1 a channel, white for none (setTint)
  private tint: [number, number, number] = [1, 1, 1];

  // The layer it draws in, whose size it takes (the window's, or the lyrics area's for their own cover)
  private readonly parent: HTMLElement;

  constructor(parent: HTMLElement) {
    this.parent = parent;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'flow';
    parent.prepend(this.canvas);
    this.canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      this.gl = null;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.setUp();
      if (this.cover) this.setCover(this.cover, performance.now(), 0);
    });
    this.setUp();
  }

  // False without WebGL 2 or while its context is lost: the page falls back to the still cover
  get available(): boolean {
    return this.gl !== null;
  }

  private setUp(): void {
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
    if (!gl) return;
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      // A mistake in a look's GLSL would otherwise only show as the still cover
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.warn(`sleeve: the cover's ${type === gl.VERTEX_SHADER ? 'vertex' : 'fragment'} shader did not compile, so the cover stays still:`, gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('sleeve: the cover\'s shaders did not link, so the cover stays still:', gl.getProgramInfoLog(program));
      return;
    }
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    for (const name of UNIFORMS) {
      this.uniforms.set(name, gl.getUniformLocation(program, name));
    }
    gl.uniform1i(this.uniforms.get('previous')!, 0);
    gl.uniform1i(this.uniforms.get('cover')!, 1);
    this.textures = [gl.createTexture(), gl.createTexture()];
    this.textures.forEach((texture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    });
    this.gl = gl;
    this.levels = false;
    this.covers = 0;
    this.lastDraw = -Infinity;
  }

  // Cross-fades from the cover shown to this one, over fadeMs
  setCover(image: TexImageSource, now: number, fadeMs: number): void {
    const gl = this.gl;
    const first = this.cover === null;
    this.cover = image;
    if (!gl) return;
    this.covers++;
    this.textures.reverse();
    this.textures.forEach((texture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    if (this.levels) gl.generateMipmap(gl.TEXTURE_2D);
    this.fadeFrom = now;
    this.fadeMs = first ? 0 : fadeMs;
    this.lastDraw = -Infinity;
  }

  // No cover any more: the next one comes in by itself, with no fade from this one
  // The color each swirl layer is multiplied with, as #rrggbb channels (0 to 255), or null for none
  setTint(rgb: [number, number, number] | null): void {
    this.tint = rgb ? [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255] : [1, 1, 1];
  }

  // Lets the context, its textures and the canvas go; a layer that wants the shader again makes a new one
  dispose(): void {
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this.gl = null;
    this.cover = null;
    this.textures = [];
    this.canvas.remove();
  }

  forgetCover(): void {
    this.cover = null;
  }

  // Makes the covers' smaller levels when a soft focus first wants them, and reads the cover as before without one
  private setLevels(on: boolean): void {
    const gl = this.gl;
    if (!gl || on === this.levels) return;
    this.levels = on;
    this.textures.forEach((texture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, on ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      // The cover before is empty until there was one
      if (on && (unit === 1 || this.covers > 1)) gl.generateMipmap(gl.TEXTURE_2D);
    });
    gl.activeTexture(gl.TEXTURE1);
  }

  // Draws when the frame rate asks for one; ease is --swirl-timing as a function
  draw(now: number, view: FlowView, mode: FlowMode, ease: (progress: number) => number, choices: FlowChoices = { shape: 0, blend: 0, once: false }): void {
    const gl = this.gl;
    if (!gl || !this.cover || now - this.lastDraw < 1000 / view.fps - 2) return;
    this.lastDraw = now;
    const [boxWidth, boxHeight] = [this.parent.clientWidth || innerWidth, this.parent.clientHeight || innerHeight];
    const width = Math.max(1, Math.round(boxWidth * view.resolution));
    const height = Math.max(1, Math.round(boxHeight * view.resolution));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    const uniform = (name: Uniform) => this.uniforms.get(name)!;
    const soft = softness(view, choices.once);
    this.setLevels(soft.some(amount => amount > 0) || view.softTo >= 0 || choices.shape > 0);
    gl.uniform2f(uniform('soft'), ...soft);
    gl.uniform1f(uniform('softEdge'), view.softEdge);
    gl.uniform1i(uniform('softShape'), choices.shape);
    gl.uniform1f(uniform('softTurn'), view.softTurn % 1);
    gl.uniform1i(uniform('blend'), choices.blend);
    gl.uniform1f(uniform('fade'), this.fadeMs > 0 ? Math.min(1, (now - this.fadeFrom) / this.fadeMs) : 1);
    gl.uniform1f(uniform('phase'), view.phase);
    gl.uniform1f(uniform('amount'), view.amount);
    gl.uniform1f(uniform('detail'), view.detail);
    gl.uniform1f(uniform('zoom'), view.zoom);
    gl.uniform1f(uniform('saturation'), view.saturation);
    gl.uniform2f(uniform('aspect'), width > height ? 1 : width / height, width > height ? height / width : 1);
    gl.uniform1i(uniform('mode'), mode === 'swirl' ? 1 : 0);
    if (mode === 'swirl') {
      const vmax = Math.max(1, boxWidth, boxHeight);
      const [first, second] = swirlLayers(view, ease, boxWidth, boxHeight);
      gl.uniform2f(uniform('frame'), boxWidth / vmax, boxHeight / vmax);
      gl.uniform4f(uniform('centers'), first.x, first.y, second.x, second.y);
      gl.uniform2f(uniform('angles'), first.angle, second.angle);
      gl.uniform1f(uniform('size'), view.size);
      gl.uniform1f(uniform('brightness'), view.brightness);
      gl.uniform3f(uniform('tint'), ...this.tint);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
