// Eyepiece-view renderer.
//
// Pipeline (image is N x N, square, covering the visible part of the field):
//   1. PSF atlas: G x G grid of polychromatic PSF tiles across the image (G = 1: one PSF
//      for every star).
//   2. Image job, in units spread over frames, in a W x W window of the image: a compact group
//      of stars' light, or else the image plus a margin that keeps the convolutions' wrap-around
//      out of the image. It works in display levels (display.js): eyepiece luminance times the
//      display gain.
//      a. Stars, each with its own display gain, are splatted with additive blending into the
//         float window, each using the PSF interpolated between its four nearest atlas tiles;
//         the window's spectrum (packed R+iG, B) is kept.
//      b. An extended object (image or cluster glow) is resampled into the window and convolved
//         with the PSF in the frequency domain, one atlas tile per unit: the spectrum of the
//         object weighted by the tile's interpolation weight, times the tile's spectrum and the
//         display gain at each frequency, is added to the kept spectrum.
//      c. The spectrum times the atmospheric MTF, inverse transformed, gives one or two seeing
//         images (better / worse moments of seeing), which replace the displayed ones.
//   3. Per frame: composite only — blend the seeing images, shift by the image motion, add the
//      adaptation level and sky, compress into the display's range and apply the field stop.
import { GLSL_HEADER } from './glutil.js';
import { FFT } from './fft.js';
import { PSFEngine, MAX_TILE } from './psf.js';
import { LRU } from '../lru.js';
import { MAX_POOLS } from '../display.js';


// PSF tile lookup with the outer 12% of the tile tapered so its truncation edge is not visible.
const TILE_GLSL = `
uniform sampler2D u_atlas;
uniform int u_T;
vec3 texelT(ivec2 tile, ivec2 i) {
  if (any(lessThan(i, ivec2(0))) || any(greaterThanEqual(i, ivec2(u_T)))) return vec3(0.0);
  return texelFetch(u_atlas, tile * u_T + i, 0).rgb;
}
float taper(vec2 c) {
  vec2 e = min(c, float(u_T - 1) - c) / (0.12 * float(u_T));
  return smoothstep(0.0, 1.0, clamp(min(e.x, e.y), 0.0, 1.0));
}
vec3 tileSample(ivec2 tile, vec2 c) {
  float w = taper(c);
  if (w <= 0.0) return vec3(0.0);
  vec2 fl = floor(c), f = c - fl;
  ivec2 i = ivec2(fl);
  return w * mix(mix(texelT(tile, i), texelT(tile, i + ivec2(1, 0)), f.x),
             mix(texelT(tile, i + ivec2(0, 1)), texelT(tile, i + ivec2(1, 1)), f.x), f.y);
}`;

// Channel spectra of a transform packed as (R + iG, B + i0), and the reverse packing.
const SPECTRUM_GLSL = `
void unpackRGB(sampler2D S, ivec2 k, int n, out vec2 FR, out vec2 FG, out vec2 FB) {
  ivec2 km = (ivec2(n) - k) % n;
  vec4 z = texelFetch(S, k, 0), zm = texelFetch(S, km, 0);
  FR = 0.5 * vec2(z.x + zm.x, z.y - zm.y);
  FG = 0.5 * vec2(z.y + zm.y, zm.x - z.x);
  FB = z.zw;
}
vec4 packRGB(vec2 FR, vec2 FG, vec2 FB) { return vec4(FR.x - FG.y, FR.y + FG.x, FB); }
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }`;

// Display gain of a feature whose mean in pool k is resp[k] times its amplitude (display.js
// featureGain; pool uniforms from poolUniforms).
const GAIN_GLSL = `
uniform int u_pools;
uniform float u_poolSide[${MAX_POOLS}], u_poolObs[${MAX_POOLS}], u_poolView[${MAX_POOLS}]; // px; thresholds
uniform float u_poolScale, u_poolDC, u_poolDay, u_poolDayGain;
float featureGain(float resp[${MAX_POOLS}]) {
  float g = 0.0, v = 0.0;
  for (int k = 0; k < ${MAX_POOLS}; k++) {
    if (k >= u_pools) break;
    g = max(g, abs(resp[k]) / u_poolObs[k]);
    v = max(v, abs(resp[k]) / u_poolView[k]);
  }
  return pow(min(u_poolDC, u_poolScale * g / v), 1.0 - u_poolDay) * pow(u_poolDayGain, u_poolDay);
}`;

// Colour saturation of light of luminance L (cd/m^2): rod vision is colour blind.
const SATURATION_GLSL = `
float saturation(float L) {
  float x = clamp((log(max(L, 1e-12)) / log(10.0) + 2.5) / 3.0, 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}`;

/** Uniforms of GAIN_GLSL for display.js pools. */
function poolUniforms(pools) {
  return { u_pools: pools.side.length, u_poolSide: pools.side, u_poolObs: pools.obs, u_poolView: pools.view,
    u_poolScale: pools.scale, u_poolDC: pools.dc, u_poolDay: pools.day, u_poolDayGain: pools.dayGain };
}

const SPLAT_VS = `#version 300 es
in vec2 a_corner;
in vec2 a_pos;
in float a_flux;
in vec3 a_color;
in float a_radius;
uniform vec2 u_size;     // window size (px)
uniform vec2 u_origin;   // window origin in the image (px)
uniform int u_G;
uniform float u_gridStep;
uniform sampler2D u_starGain; // per atlas tile entry: (display gain, energy fraction of the brightest pixel)
uniform float u_bgLum;   // sky luminance in the eyepiece (cd/m^2)
flat out vec2 v_star;
flat out vec3 v_rgb;
flat out ivec2 v_tile;
flat out vec2 v_w;
${SATURATION_GLSL}
vec2 tileGain(ivec2 t) { return texelFetch(u_starGain, ivec2(t.x * u_G + t.y, 0), 0).rg; }
void main() {
  vec2 p = a_pos - u_origin + a_corner * a_radius;
  gl_Position = vec4(p / u_size * 2.0 - 1.0, 0.0, 1.0);
  v_star = a_pos - u_origin;
  vec2 gp;
  if (u_G == 1) { v_tile = ivec2(0); v_w = vec2(0.0); gp = tileGain(ivec2(0)); }
  else {
    vec2 g = clamp(a_pos / u_gridStep, vec2(0.0), vec2(float(u_G - 1)));
    vec2 g0 = min(floor(g), vec2(float(u_G - 2)));
    v_tile = ivec2(g0);
    v_w = g - g0;
    gp = mix(mix(tileGain(v_tile), tileGain(v_tile + ivec2(1, 0)), v_w.x),
             mix(tileGain(v_tile + ivec2(0, 1)), tileGain(v_tile + ivec2(1, 1)), v_w.x), v_w.y);
  }
  v_rgb = a_flux * gp.x * mix(vec3(1.0), a_color, saturation(a_flux * gp.y + u_bgLum));
}`;

const SPLAT_FS = GLSL_HEADER + TILE_GLSL + `
uniform int u_G;
flat in vec2 v_star;
flat in vec3 v_rgb;
flat in ivec2 v_tile;
flat in vec2 v_w;
out vec4 o;
void main() {
  vec2 c = gl_FragCoord.xy - v_star + float(u_T / 2);
  vec3 psf;
  if (u_G == 1) psf = tileSample(ivec2(0), c);
  else psf = mix(mix(tileSample(v_tile, c), tileSample(v_tile + ivec2(1, 0), c), v_w.x),
                 mix(tileSample(v_tile + ivec2(0, 1), c), tileSample(v_tile + ivec2(1, 1), c), v_w.x), v_w.y);
  o = vec4(v_rgb * psf, 0.0);
}`;

// Packs an RGB image as (R + iG, B + i0) for the forward FFT.
const PACK_FS = GLSL_HEADER + `
uniform sampler2D u_src;
out vec4 o;
void main() { vec3 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0).rgb; o = vec4(c.r, c.g, c.b, 0.0); }`;

// Extended source resampled into the window of the N x N image, packed for the FFT: luminance (the
// source's mean over the pixel's footprint times u_gain), its colour faded as faint light's is,
// times the interpolation weight of atlas tile u_tile when the atlas has several tiles (the same
// bilinear weights the star splats use).
const RESAMPLE_FS = GLSL_HEADER + SATURATION_GLSL + `
uniform sampler2D u_src;
uniform int u_kind;          // 0: image texture, 1: King profile
uniform int u_mono;          // single-channel texture
uniform vec2 u_srcSize;      // source px
uniform float u_srcScale;    // arcsec per source px
uniform vec2 u_king;         // King core and tidal radii (arcsec)
uniform float u_pArc;        // arcsec per image px
uniform vec2 u_pan;          // sky position of the image center (arcsec)
uniform int u_N;
uniform vec2 u_origin;       // window origin in the image (px)
uniform vec3 u_gain;         // eyepiece luminance per unit source value, per channel
uniform float u_bgLum;       // sky luminance in the eyepiece (cd/m^2)
uniform int u_taps;          // footprint samples per axis
uniform float u_lod;
uniform int u_G;
uniform float u_gridStep;
uniform ivec2 u_tile;
out vec4 o;

vec3 sourceAt(vec2 sky) {
  vec2 uv = vec2(0.5 + sky.x / (u_srcScale * u_srcSize.x), 0.5 - sky.y / (u_srcScale * u_srcSize.y));
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(0.0);
  vec4 t = textureLod(u_src, uv, u_lod);
  return u_mono == 1 ? vec3(t.r) : t.rgb;
}
float king(float r) {
  if (r >= u_king.y) return 0.0;
  float a = 1.0 / sqrt(1.0 + (r / u_king.x) * (r / u_king.x)) - 1.0 / sqrt(1.0 + (u_king.y / u_king.x) * (u_king.y / u_king.x));
  return a * a;
}
void main() {
  vec2 px = gl_FragCoord.xy + u_origin;
  vec2 sky = (px - 0.5 * float(u_N)) * u_pArc + u_pan;
  vec3 v = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= u_taps) break;
    for (int j = 0; j < 8; j++) {
      if (j >= u_taps) break;
      vec2 s = sky + ((vec2(float(i), float(j)) + 0.5) / float(u_taps) - 0.5) * u_pArc;
      v += u_kind == 1 ? vec3(king(length(s))) : sourceAt(s);
    }
  }
  v *= u_gain / float(u_taps * u_taps);
  float lum = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = mix(vec3(lum), v, saturation(lum + u_bgLum));
  if (u_G > 1) {
    vec2 g = clamp(px / u_gridStep, vec2(0.0), vec2(float(u_G - 1))) - vec2(u_tile);
    v *= max(0.0, 1.0 - abs(g.x)) * max(0.0, 1.0 - abs(g.y));
  }
  o = vec4(v.r, v.g, v.b, 0.0);
}`;

// Atlas tile u_tileIndex, centered on pixel (0, 0) of a u_N x u_N window with wrap-around, packed.
const PAD_FS = GLSL_HEADER + TILE_GLSL + `
uniform int u_N;
uniform ivec2 u_tileIndex;
out vec4 o;
void main() {
  ivec2 k = ivec2(gl_FragCoord.xy);
  ivec2 d = ivec2(k.x < u_N / 2 ? k.x : k.x - u_N, k.y < u_N / 2 ? k.y : k.y - u_N);
  vec2 c = vec2(d + u_T / 2);
  vec3 v = all(lessThan(abs(d), ivec2(u_T / 2))) ? taper(c) * texelT(u_tileIndex, d + u_T / 2) : vec3(0.0);
  o = vec4(v.r, v.g, v.b, 0.0);
}`;

// Per-channel product of two packed spectra (convolution of the images), times the display gain
// of extended light at each frequency (display.js extendedGain).
const MULTIPLY_FS = GLSL_HEADER + SPECTRUM_GLSL + GAIN_GLSL + `
uniform sampler2D u_A, u_B;
uniform int u_N;
out vec4 o;
float sinc(float x) { return x == 0.0 ? 1.0 : sin(x) / x; }
void main() {
  ivec2 k = ivec2(gl_FragCoord.xy);
  vec2 aR, aG, aB, bR, bG, bB;
  unpackRGB(u_A, k, u_N, aR, aG, aB);
  unpackRGB(u_B, k, u_N, bR, bG, bB);
  vec2 f = vec2(k.x < u_N / 2 ? k.x : k.x - u_N, k.y < u_N / 2 ? k.y : k.y - u_N) / float(u_N);
  float resp[${MAX_POOLS}]; // a sinusoid's mean over each pool
  for (int p = 0; p < ${MAX_POOLS}; p++) resp[p] = sinc(3.14159265 * f.x * u_poolSide[p]) * sinc(3.14159265 * f.y * u_poolSide[p]);
  o = packRGB(cmul(aR, bR), cmul(aG, bG), cmul(aB, bB)) * featureGain(resp);
}`;

// The long-exposure Kolmogorov seeing profile as a mixture of Gaussians: [weight, sigma / FWHM]
// (encircled energy within 0.3% from 0.1 to 10 FWHM; agent_helpers/kolmogorov_fit.mjs).
const SEEING_MIX = [[0.7339, 0.415], [0.2376, 0.800], [0.0285, 2.900]];

// Fraction of each seeing mixture component about offset x (px) that falls inside [-L/2, L/2].
const INSIDE_GLSL = `
uniform float u_seeing; // FWHM (px)
float erf(float x) { // Abramowitz & Stegun 7.1.26, |error| < 1.5e-7
  float t = 1.0 / (1.0 + 0.3275911 * abs(x));
  return sign(x) * (1.0 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * exp(-x * x));
}
vec3 inside(float x, float L) {
  vec3 s = 0.70710678 / (vec3(${SEEING_MIX.map(m => m[1]).join(', ')}) * u_seeing);
  return 0.5 * vec3(erf((0.5 * L - x) * s.x) + erf((0.5 * L + x) * s.x), erf((0.5 * L - x) * s.y) + erf((0.5 * L + x) * s.y),
                    erf((0.5 * L - x) * s.z) + erf((0.5 * L + x) * s.z));
}`;

// Energy of each atlas tile's star image, blurred by the seeing, in a centred square of side 2^k px,
// in two passes. Rows: for each mixture component, a tile row's sum weighted by the fraction of
// the component inside the square's columns: fragment (k, entry * T + row), entry i * G + j.
const BOX_ROWS_FS = GLSL_HEADER + TILE_GLSL + INSIDE_GLSL + `
uniform int u_G;
out vec4 o;
void main() {
  ivec2 f = ivec2(gl_FragCoord.xy);
  float L = exp2(float(f.x));
  int entry = f.y / u_T, j = f.y % u_T;
  ivec2 tile = ivec2(entry / u_G, entry % u_G);
  vec3 row = vec3(0.0);
  for (int i = 0; i < ${MAX_TILE}; i++) {
    if (i >= u_T) break;
    row += inside(float(i - u_T / 2), L) * taper(vec2(i, j)) * dot(texelT(tile, ivec2(i, j)), vec3(0.2126, 0.7152, 0.0722));
  }
  o = vec4(row, 0.0);
}`;

// ... columns: the row sums weighted likewise, mixed: fragment (k, entry).
const BOXES_FS = GLSL_HEADER + INSIDE_GLSL + `
uniform sampler2D u_rows;
uniform int u_T;
out vec4 o;
void main() {
  ivec2 f = ivec2(gl_FragCoord.xy);
  float L = exp2(float(f.x));
  vec3 e = vec3(0.0);
  for (int j = 0; j < ${MAX_TILE}; j++) {
    if (j >= u_T) break;
    e += inside(float(j - u_T / 2), L) * texelFetch(u_rows, ivec2(f.x, f.y * u_T + j), 0).rgb;
  }
  o = vec4(dot(vec3(${SEEING_MIX.map(m => m[0]).join(', ')}), e), 0.0, 0.0, 0.0);
}`;

// Display gain of each atlas tile's star image, from its energies in the pools (u_boxes, from
// BOXES_FS), and the energy fraction of its brightest pixel: fragment (entry, 0).
const STAR_GAIN_FS = GLSL_HEADER + GAIN_GLSL + `
uniform sampler2D u_boxes;
out vec4 o;
void main() {
  int entry = int(gl_FragCoord.x);
  float resp[${MAX_POOLS}];
  for (int k = 0; k < ${MAX_POOLS}; k++) resp[k] = k < u_pools ? texelFetch(u_boxes, ivec2(k, entry), 0).r / (u_poolSide[k] * u_poolSide[k]) : 0.0;
  o = vec4(featureGain(resp), texelFetch(u_boxes, ivec2(0, entry), 0).r, 0.0, 0.0);
}`;

// Applies the per-channel atmospheric MTF to the packed spectrum.
const SEEING_FS = GLSL_HEADER + SPECTRUM_GLSL + `
uniform sampler2D u_S;
uniform int u_N;
uniform float u_p;        // rad per pixel
uniform vec3 u_r0;        // Fried parameter per channel (m)
uniform vec3 u_lam;       // channel wavelengths (m)
uniform float u_D;        // aperture (m)
uniform int u_short;      // 1: short-exposure (tilt-removed) MTF
out vec4 o;
float mtf(float f, float lam, float r0) {
  float x = lam * f;
  float e = 3.44 * pow(x / r0, 5.0 / 3.0);
  if (u_short == 1) e *= max(0.0, 1.0 - pow(min(x / u_D, 1.0), 1.0 / 3.0));
  return exp(-e);
}
void main() {
  ivec2 k = ivec2(gl_FragCoord.xy);
  vec2 FR, FG, FB;
  unpackRGB(u_S, k, u_N, FR, FG, FB);
  vec2 ks = vec2(k.x < u_N / 2 ? k.x : k.x - u_N, k.y < u_N / 2 ? k.y : k.y - u_N);
  float f = length(ks) / (float(u_N) * u_p);
  o = packRGB(FR * mtf(f, u_lam.x, u_r0.x), FG * mtf(f, u_lam.y, u_r0.y), FB * mtf(f, u_lam.z, u_r0.z));
}`;

// Final composite: blended, shifted seeing images, then field stop, sky background and
// perceptual tone mapping.
const COMPOSITE_FS = GLSL_HEADER + `
uniform sampler2D u_imgA, u_imgB;
uniform float u_blend;     // weight of image B (worse seeing)
uniform vec2 u_shift;      // image shift (image px)
uniform int u_N;           // image size (px)
uniform int u_W;           // size of the window held by the seeing images (px)
uniform vec2 u_origin;     // window origin in the image (px); the image is dark outside it
uniform vec2 u_center;     // canvas px
uniform float u_side;      // canvas px spanned by the image
uniform float u_fsR;       // field-stop radius in image uv
uniform float u_level;     // display level (linear, fraction of white) of the adaptation luminance
uniform float u_offset;    // display offset of the sky from it
uniform float u_span;      // display offset of zero luminance below it, at the gain of uniform light
uniform float u_lat;       // fractional lateral colour at the field edge (R magnified, B reduced)
uniform float u_dist;      // fractional pincushion distortion at the field edge
out vec4 o;

vec3 texel(sampler2D img, ivec2 i) {
  if (any(lessThan(i, ivec2(0))) || any(greaterThanEqual(i, ivec2(u_W)))) return vec3(0.0);
  return texelFetch(img, i, 0).rgb;
}
vec3 bilinear(sampler2D img, vec2 uv) {
  vec2 c = uv * float(u_N) - u_origin - 0.5;
  vec2 fl = floor(c), f = c - fl;
  ivec2 i = ivec2(fl);
  return mix(mix(texel(img, i), texel(img, i + ivec2(1, 0)), f.x),
             mix(texel(img, i + ivec2(0, 1)), texel(img, i + ivec2(1, 1)), f.x), f.y);
}
vec3 sampleRGB(sampler2D img, vec2 uvR, vec2 uvG, vec2 uvB) {
  return vec3(bilinear(img, uvR).r, bilinear(img, uvG).g, bilinear(img, uvB).b);
}
float toSRGB(float x) { return x <= 0.0031308 ? 12.92 * x : 1.055 * pow(x, 1.0 / 2.4) - 0.055; }

void main() {
  vec2 off = (gl_FragCoord.xy - u_center) / u_side;
  float r = length(off);
  float px = 1.0 / u_side;
  float inside = clamp((u_fsR - r) / px + 0.5, 0.0, 1.0);
  if (inside <= 0.0) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  // Apparent (display) radius -> focal-plane radius, keeping the field stop fixed.
  float u = r / u_fsR;
  vec2 fp = off * (1.0 + u_dist) / (1.0 + u_dist * u * u);
  float lat = u_lat * 0.5;
  vec2 sh = u_shift / float(u_N);
  vec2 uvR = 0.5 + fp / (1.0 + lat) - sh, uvG = 0.5 + fp - sh, uvB = 0.5 + fp / (1.0 - lat) - sh;
  vec3 d = sampleRGB(u_imgA, uvR, uvG, uvB);
  if (u_blend > 0.0) d = mix(d, sampleRGB(u_imgB, uvR, uvG, uvB), u_blend);
  d += u_offset;
  // Departures from the adaptation level, into the display's range: above it compressed smoothly up
  // to white; below it a power law of luminance that reaches black at zero luminance; both with
  // unit slope at the adaptation level.
  vec3 up = d / (1.0 + d / (1.0 - u_level));
  vec3 down = u_level * (pow(max(1.0 + d / u_span, 0.0), vec3(u_span / u_level)) - 1.0);
  // A boolean select: blending would add the other branch's value, huge (or Inf) far from its range.
  vec3 lin = u_level + mix(down, up, greaterThanEqual(d, vec3(0.0)));
  lin *= inside;
  o = vec4(toSRGB(lin.r), toSRGB(lin.g), toSRGB(lin.b), 1.0);
}`;

const ATLAS_CACHE = 4; // finished atlases kept, so switching back (A/B, mirror type) is immediate

/** `set` if its targets are n x n, else a new set of n x n targets with the given names (the old freed). */
function resized(ctx, set, n, names) {
  if (set?.n === n) return set;
  if (set) for (const name of names) ctx.deleteTarget(set[name]);
  return Object.fromEntries([['n', n], ...names.map(name => [name, ctx.target(n, n)])]);
}

/** Atlas grid step (px) for G x G tiles across an N px image. */
function gridStep(G, N) { return G > 1 ? N / (G - 1) : 0; }

/** Field positions (px from the image center) of the atlas tiles; tile (i, j) is entry i * G + j. */
export function atlasPoints(G, N) {
  if (G === 1) return [[0, 0]];
  const step = gridStep(G, N), pts = [];
  for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) pts.push([i * step - N / 2, j * step - N / 2]);
  return pts;
}

export class EyepieceRenderer {
  constructor(ctx) {
    this.ctx = ctx;
    const gl = ctx.gl;
    if (!ctx.floatBlend) throw new Error('EXT_float_blend is required for additive float rendering.');
    this.fft = new FFT(ctx);
    this.psf = new PSFEngine(ctx, this.fft);
    this.splatProg = ctx.program(SPLAT_FS, SPLAT_VS);
    this.packProg = ctx.program(PACK_FS);
    this.resampleProg = ctx.program(RESAMPLE_FS);
    this.padProg = ctx.program(PAD_FS);
    this.multiplyProg = ctx.program(MULTIPLY_FS);
    this.seeingProg = ctx.program(SEEING_FS);
    this.compositeProg = ctx.program(COMPOSITE_FS);
    this.boxRowsProg = ctx.program(BOX_ROWS_FS);
    this.boxesProg = ctx.program(BOXES_FS);
    this.starGainProg = ctx.program(STAR_GAIN_FS);
    this.N = 0;          // size of the displayed image
    this.shown = null;   // { W, origin } of the window held by the displayed seeing images
    this.imgs = null;    // displayed seeing images imgA, imgB
    this.targets = null; // W x W star image, spectrum and work targets of the image job
    this.objectTargets = null; // W x W object and PSF spectra; key names the kept unweighted object spectrum
    this.blank = ctx.texture(1, 1, { internal: 'RGBA8', data: new Uint8Array(4) }); // for unused samplers
    this.atlas = null;
    this.atlasInfo = null;
    this.atlases = new LRU(ATLAS_CACHE, e => ctx.deleteTarget(e.atlas)); // job key -> { atlas, info }

    // Instanced quad geometry.
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const corner = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const prog = this.splatProg.prog;
    const loc = n => gl.getAttribLocation(prog, n);
    gl.enableVertexAttribArray(loc('a_corner'));
    gl.vertexAttribPointer(loc('a_corner'), 2, gl.FLOAT, false, 0, 0);
    this.instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    const stride = 7 * 4;
    for (const [name, size, off] of [['a_pos', 2, 0], ['a_flux', 1, 2], ['a_color', 3, 3], ['a_radius', 1, 6]]) {
      gl.enableVertexAttribArray(loc(name));
      gl.vertexAttribPointer(loc(name), size, gl.FLOAT, false, stride, off * 4);
      gl.vertexAttribDivisor(loc(name), 1);
    }
    gl.bindVertexArray(null);
  }

  // ---- PSF atlas ------------------------------------------------------------------------

  /**
   * Start computing the PSF atlas for an N x N image; stepPSF() then does the work.
   *  G: atlas grid size; tiles: one per atlas tile, in atlasPoints(G, N) order, from the optics
   *  model: { key (names its pupil function), field() (its pupil-field program, see psf.js) }
   */
  beginPSF({ N, plan, tiles, G }) {
    const key = JSON.stringify([N, G, plan, tiles.map(t => t.key)]);
    this.psfJob = { key, plan, tiles, fields: [], G, step: gridStep(G, N), next: 0,
      units: this.atlases.has(key) ? 0 : tiles.length * plan.pairs };
  }

  /** Fraction of the current PSF job done. */
  psfProgress() { return this.psfJob.units ? this.psfJob.next / this.psfJob.units : 1; }

  /** Compute up to maxPairs wavelength pairs of atlas tiles; returns true once the atlas is ready. */
  stepPSF(maxPairs) {
    const job = this.psfJob;
    const { plan, G, step, tiles, fields } = job;
    if (job.next < job.units) {
      job.target ??= this.ctx.target(G * plan.T, G * plan.T);
      for (let n = 0; n < maxPairs && job.next < job.units; n++, job.next++) {
        const tile = Math.floor(job.next / plan.pairs), k = job.next % plan.pairs;
        const i = Math.floor(tile / G), j = tile % G;
        fields[tile] ??= tiles[tile].field();
        this.psf.computePair(plan, fields[tile], k, job.target, [i * plan.T, j * plan.T]);
      }
      if (job.next < job.units) return false;
      this.atlases.set(job.key, { atlas: job.target, info: { G, T: plan.T, step, plan } });
    }
    const entry = this.atlases.get(job.key);
    this.atlas = entry.atlas;
    this.atlasInfo = entry.info;
    this.psfJob = null;
    return true;
  }

  // ---- Image ----------------------------------------------------------------------------

  /**
   * Start composing the image with the current atlas; stepImage() then does the work.
   *  stars: [{px, py, flux (eyepiece luminance for a unit PSF), color: [r,g,b], radius}] in image pixels
   *  win: { W, origin } window of the N x N image the job works in (see the pipeline above)
   *  object: null or { source, gain: [r,g,b], pArc, pan: [x, y] (arcsec) }: gain is eyepiece
   *          luminance per source unit; source is an image ({ id, tex, size, scale, mono }) or a
   *          King profile ({ id, king: [rc, rt] })
   *  display: { pools (display.js), sky (eyepiece luminance), seeing (FWHM px) }
   *  seeing, pixelRad, D: as for the seeing pass (see seeingImages)
   */
  beginImage({ N, win, stars, object, display, seeing, pixelRad, D }) {
    const { G } = this.atlasInfo;
    const units = [() => this.splat(stars, win, display)];
    if (object) {
      const tiles = G === 1 ? [[0, 0]] : Array.from({ length: G * G }, (_, t) => [Math.floor(t / G), t % G]);
      for (const tile of tiles) units.push(() => this.convolveObject(object, N, win, tile, display));
    }
    units.push(() => this.seeingImages(N, win, seeing, pixelRad, D));
    this.imageJob = { units, next: 0 };
  }

  /** Fraction of the current image job done. */
  imageProgress() { return this.imageJob.next / this.imageJob.units.length; }

  /** Run up to maxUnits units of the image job; returns true once the new image is shown. */
  stepImage(maxUnits) {
    const job = this.imageJob;
    for (let n = 0; n < maxUnits && job.next < job.units.length; n++) job.units[job.next++]();
    if (job.next < job.units.length) return false;
    this.imageJob = null;
    return true;
  }

  /** W x W targets of the image job (star image, spectrum, work). */
  targetsFor(W) {
    this.targets = resized(this.ctx, this.targets, W, ['starImg', 'spec', 'work']);
    return this.targets;
  }

  /** W x W spectra of the object and of a PSF tile. */
  objectTargetsFor(W) {
    this.objectTargets = resized(this.ctx, this.objectTargets, W, ['spec', 'psfSpec']);
    return this.objectTargets;
  }

  /** Splat stars into the window, each at its display gain, and keep its spectrum. */
  splat(stars, win, display) {
    const { ctx } = this, gl = ctx.gl;
    const { starImg, spec, work } = this.targetsFor(win.W);
    const data = new Float32Array(stars.length * 7);
    stars.forEach((s, i) => data.set([s.px, s.py, s.flux, s.color[0], s.color[1], s.color[2], s.radius], i * 7));
    const gains = stars.length ? this.starGains(display) : null;
    ctx.bindTarget(starImg);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (stars.length) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.useProgram(this.splatProg.prog);
      const { G, T, step } = this.atlasInfo;
      ctx.setUniforms(this.splatProg, { u_size: [win.W, win.W], u_origin: win.origin, u_G: G, u_gridStep: step, u_atlas: this.atlas, u_T: T,
        u_starGain: gains, u_bgLum: display.sky });
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(this.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, stars.length);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      ctx.deleteTarget(gains);
    }
    ctx.run(this.packProg, work, { u_src: starImg });
    this.fft.transform(work.tex, spec, win.W);
  }

  /** Spectrum of the object (weighted for atlas tile `tile` when G > 1) into `dst`. */
  objectSpectrum(object, N, win, tile, display, dst) {
    const { G, step } = this.atlasInfo;
    const { work } = this.targetsFor(win.W);
    const src = object.source;
    let sampling;
    if (src.king) sampling = { u_kind: 1, u_king: src.king, u_src: this.blank, u_taps: 4 };
    else {
      // Footprint samples: enough to cover the pixel, each from the mip level of its share.
      const f = object.pArc / src.scale, taps = Math.min(8, Math.ceil(f));
      sampling = { u_kind: 0, u_src: src.tex, u_mono: src.mono ? 1 : 0, u_srcSize: src.size, u_srcScale: src.scale,
        u_taps: taps, u_lod: Math.max(0, Math.log2(f / taps)) };
    }
    this.ctx.run(this.resampleProg, work, {
      ...sampling, u_pArc: object.pArc, u_pan: object.pan, u_N: N, u_origin: win.origin, u_gain: object.gain, u_bgLum: display.sky,
      u_G: G, u_gridStep: step, u_tile: tile,
    });
    this.fft.transform(work.tex, dst, win.W);
  }

  /** Add the object convolved with atlas tile `tile` (weighted by that tile when G > 1) to the spectrum. */
  convolveObject(object, N, win, tile, display) {
    const { ctx } = this, gl = ctx.gl;
    const { G, T } = this.atlasInfo;
    const { W } = win, ot = this.objectTargetsFor(W);
    // The unweighted object's spectrum does not depend on the PSF, so it is kept between images.
    const key = JSON.stringify([N, win, object.pArc, object.pan, object.gain, display.sky, object.source.id]);
    if (G > 1 || ot.key !== key) {
      this.objectSpectrum(object, N, win, tile, display, ot.spec);
      ot.key = G > 1 ? '' : key;
    }
    const { work, spec } = this.targetsFor(W);
    ctx.run(this.padProg, work, { u_atlas: this.atlas, u_T: T, u_N: W, u_tileIndex: tile });
    this.fft.transform(work.tex, ot.psfSpec, W);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    ctx.run(this.multiplyProg, spec, { u_A: ot.spec, u_B: ot.psfSpec, u_N: W, ...poolUniforms(display.pools) });
    gl.disable(gl.BLEND);
  }

  /**
   * Seeing-blurred images of the job's spectrum, one per entry (at most two; the composite
   * blends between them), which become the displayed images.
   *  seeing: [{ r0: [R,G,B] (m), lam: [R,G,B] (m), short: bool }], pixelRad, D (mm)
   */
  seeingImages(N, win, seeing, pixelRad, D) {
    const { ctx } = this;
    const { W } = win, { spec, work } = this.targetsFor(W);
    // A missing target would make ctx.run render to the canvas instead of failing.
    if (seeing.length > 2) throw new Error(`at most 2 seeing images, got ${seeing.length}`);
    this.imgs = resized(ctx, this.imgs, W, ['imgA', 'imgB']);
    const imgs = [this.imgs.imgA, this.imgs.imgB];
    seeing.forEach((s, i) => {
      ctx.run(this.seeingProg, work, {
        u_S: spec, u_N: W, u_p: pixelRad, u_r0: s.r0, u_lam: s.lam, u_D: D * 1e-3, u_short: s.short ? 1 : 0,
      });
      this.fft.transform(work.tex, imgs[i], W, true);
    });
    this.N = N;
    this.shown = win;
  }

  /** A new G^2 x 1 target of each atlas tile's star display gain and brightest-pixel energy fraction. */
  starGains(display) {
    const boxes = this.starEnergies(display.seeing, display.pools.side.length), gains = this.ctx.target(this.atlasInfo.G ** 2, 1);
    this.ctx.run(this.starGainProg, gains, { ...poolUniforms(display.pools), u_boxes: boxes });
    this.ctx.deleteTarget(boxes);
    return gains;
  }

  /**
   * Energy fractions of each atlas tile's star image, blurred by long-exposure seeing of FWHM
   * seeing px, inside centred squares of side 1, 2, 4, ... px (count sizes): a new count x G^2
   * target, texel (k, tile entry i * G + j).
   */
  starEnergies(seeing, count) {
    const { G, T } = this.atlasInfo;
    const rows = this.ctx.target(count, G * G * T), t = this.ctx.target(count, G * G);
    this.ctx.run(this.boxRowsProg, rows, { u_atlas: this.atlas, u_T: T, u_G: G, u_seeing: seeing });
    this.ctx.run(this.boxesProg, t, { u_rows: rows, u_T: T, u_seeing: seeing });
    this.ctx.deleteTarget(rows);
    return t;
  }

  /**
   * Composite to the canvas.
   *  view: { center: [x, y], side, fsR, lateral, distortion }   tone: { level, offset, span } (display.js displayMapping)
   *  blend: weight of the second seeing image; shift: image shift (image px)
   */
  present({ view, tone, blend, shift }) {
    this.ctx.run(this.compositeProg, null, {
      u_imgA: this.imgs.imgA, u_imgB: this.imgs.imgB, u_blend: blend, u_shift: shift, u_N: this.N, u_W: this.shown.W, u_origin: this.shown.origin,
      u_center: view.center, u_side: view.side, u_fsR: view.fsR,
      u_level: tone.level, u_offset: tone.offset, u_span: tone.span,
      u_lat: view.lateral, u_dist: view.distortion,
    });
  }
}
