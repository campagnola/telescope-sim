// 2D mixed-radix (4, 2, 3) Stockham FFT on square RGBA32F textures, for sizes 2^a 3^b. Each
// texel holds two independent complex values (xy, zw), so one transform processes two signals.
import { GLSL_HEADER } from './glutil.js';

// One radix-r pass. Before it, sub-transforms of length L = sub / r lie in r groups n / r apart;
// output index (b sub + k) combines element (b L + k mod L) of each group with twiddles w^(q k).
const PASS_FS = GLSL_HEADER + `
uniform sampler2D u_src;
uniform int u_n;
uniform int u_radix;
uniform int u_sub;
uniform int u_horizontal;
uniform float u_sign;
uniform float u_scale;
out vec4 o;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int index = u_horizontal == 1 ? p.x : p.y;
  int L = u_sub / u_radix;
  int k = index % u_sub;
  int base = (index / u_sub) * L + k % L;
  int stride = u_n / u_radix;
  vec4 acc = vec4(0.0);
  for (int q = 0; q < 4; q++) {
    if (q >= u_radix) break;
    ivec2 pq = p;
    if (u_horizontal == 1) pq.x = base + q * stride; else pq.y = base + q * stride;
    vec4 x = texelFetch(u_src, pq, 0);
    float ang = u_sign * 6.283185307179586 * float((q * k) % u_sub) / float(u_sub);
    vec2 tw = vec2(cos(ang), sin(ang));
    acc += vec4(cmul(tw, x.xy), cmul(tw, x.zw));
  }
  o = acc * u_scale;
}`;

/** Radices of the passes for a 1D transform of length n (radix 4 where possible). */
export function fftRadices(n) {
  const out = [];
  let m = n;
  while (m % 4 === 0) { out.push(4); m /= 4; }
  if (m % 2 === 0) { out.push(2); m /= 2; }
  while (m % 3 === 0) { out.push(3); m /= 3; }
  if (m !== 1) throw new Error(`FFT size must be 2^a 3^b, got ${n}`);
  return out;
}

/**
 * Transform sizes from lo to hi (inclusive) with at most two factors of 3, ascending. Their cost
 * (passes x n^2) rises with size, so the smallest size that suffices is also the cheapest.
 */
export function fftSizes(lo, hi) {
  const out = [];
  for (let n = 1; n <= hi; n *= 2) for (const m of [n, 3 * n, 9 * n]) if (m >= lo && m <= hi) out.push(m);
  return out.sort((a, b) => a - b);
}

export class FFT {
  constructor(ctx) {
    this.ctx = ctx;
    this.pass = ctx.program(PASS_FS);
    this.scratch = new Map(); // N -> target
  }

  scratchFor(n) {
    if (!this.scratch.has(n)) this.scratch.set(n, this.ctx.target(n, n));
    return this.scratch.get(n);
  }

  /**
   * Transform `src` (texture, n x n) into `dst` (target, n x n). `dst` may hold `src`.
   * Forward uses exp(-i...), inverse uses exp(+i...) and divides by n^2.
   */
  transform(src, dst, n, inverse = false) {
    const radices = fftRadices(n);
    const scratch = this.scratchFor(n);
    let input = src;
    let pass = 0;
    const total = 2 * radices.length;
    for (const horizontal of [1, 0]) {
      let sub = 1;
      for (const radix of radices) {
        sub *= radix;
        // Even total pass count: alternate scratch/dst so the final pass lands in dst.
        const out = (pass % 2 === 0) ? scratch : dst;
        const last = pass === total - 1;
        this.ctx.run(this.pass, out, {
          u_src: input, u_n: n, u_radix: radix, u_sub: sub, u_horizontal: horizontal,
          u_sign: inverse ? 1 : -1, u_scale: (inverse && last) ? 1 / (n * n) : 1,
        });
        input = out.tex;
        pass++;
      }
    }
    return dst;
  }
}
