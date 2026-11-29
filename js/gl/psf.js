// Polychromatic PSF by FFT of the pupil function, computed on the GPU.
//
// For each wavelength the pupil grid spacing is chosen so that the PSF lands on a fine grid
// whose pixel is exactly (display pixel / s); the fine grid is then box-binned s x s into a
// T x T tile centered on texel (T/2, T/2). Each tile sums to ~1 (fraction of clear-aperture
// energy per display pixel), weighted per RGB channel. Wavelengths are processed in pairs (two
// complex fields per RGBA texture), each pair added into the tile.
import { GLSL_HEADER } from './glutil.js';
import { fftSizes } from './fft.js';
import { WAVELENGTHS, REF_WAVELENGTH } from '../optics.js';

export const MAX_TILE = 512; // largest PSF tile (px)

// Pupil field of the two wavelengths of a pair on the K x K transform grid. An optics model
// supplies the GLSL between prelude and main:
//   float amplitude(vec2 p, float dx)  clear fraction of the pupil sample of width dx at p
//   float wave(vec2 p)                 wavefront (nm) at p
// p is the pupil position normalized to the aperture radius. The transform sends the light at p
// toward image direction +grad wave(p), in the image's axes (x right, y up).
const PUPIL_PRELUDE = `
uniform int u_K;
uniform vec2 u_dxn;      // normalized pupil sample spacing for the two wavelengths
uniform vec2 u_lambda;   // nm
uniform float u_shift;   // PSF shift in fine pixels (centers even-sized bins)
out vec4 o;

float cover(float d, float dx) { return clamp(d / dx + 0.5, 0.0, 1.0); }
// Fraction of the pupil sample [perp - dx/2, perp + dx/2] across a strip of half width hw.
float stripCover(float perp, float hw, float dx) { return max(0.0, min(perp + 0.5 * dx, hw) - max(perp - 0.5 * dx, -hw)) / dx; }
`;

const PUPIL_MAIN = `
void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec2 sidx = vec2(ij.x < u_K / 2 ? ij.x : ij.x - u_K, ij.y < u_K / 2 ? ij.y : ij.y - u_K);
  float shiftPh = 6.283185307 * u_shift * (sidx.x + sidx.y) / float(u_K);
  vec2 p1 = sidx * u_dxn.x, p2 = sidx * u_dxn.y;
  float a1 = amplitude(p1, u_dxn.x), a2 = amplitude(p2, u_dxn.y);
  float ph1 = a1 > 0.0 ? 6.283185307 * wave(p1) / u_lambda.x + shiftPh : 0.0;
  float ph2 = a2 > 0.0 ? 6.283185307 * wave(p2) / u_lambda.y + shiftPh : 0.0;
  o = vec4(a1 * cos(ph1), a1 * sin(ph1), a2 * cos(ph2), a2 * sin(ph2));
}`;

/** The pupil-field program of an optics model, from its amplitude() and wave() GLSL. */
export function pupilProgram(ctx, modelGLSL) { return ctx.program(GLSL_HEADER + PUPIL_PRELUDE + modelGLSL + PUPIL_MAIN); }

const BIN_FS = GLSL_HEADER + `
uniform sampler2D u_F;   // transformed fields of one wavelength pair
uniform vec3 u_w[2];     // RGB weights of the pair, including energy normalization
uniform int u_K, u_s, u_T;
uniform ivec2 u_origin;
out vec4 o;

void main() {
  ivec2 uv = ivec2(gl_FragCoord.xy) - u_origin;
  ivec2 d = uv - ivec2(u_T / 2);
  int h = u_s / 2;
  vec3 sum = vec3(0.0);
  for (int a = 0; a < 64; a++) {
    if (a >= u_s) break;
    for (int b = 0; b < 64; b++) {
      if (b >= u_s) break;
      // f > -K here; % is undefined for negative operands in GLSL.
      ivec2 f = d * u_s + ivec2(a - h, b - h);
      vec4 F = texelFetch(u_F, (f + u_K) % u_K, 0);
      sum += u_w[0] * dot(F.xy, F.xy) + u_w[1] * dot(F.zw, F.zw);
    }
  }
  o = vec4(sum, 0.0);
}`;

/**
 * Far-field diffraction wings of the in-focus pupil per display pixel, as a fraction of a star's
 * light, at the longest wavelength (the widest wings); agent_helpers/psf_wings_test.html checks
 * them against a large transform. For pixels of P lambda/D at rho lambda/D (D the aperture within
 * the eye pupil): the rings' maxima, twice their mean P^2 / ((1 - e) pi^3 rho^3) for central
 * obstruction e, and along each spike n (A_v / A) (w / D) P sinc^2(rho w / D) from the n vanes
 * (area A_v, width w, length L) across it, times min(1, P L / D) for pixels narrower than the spike.
 */
function wingModel(pupil, diffPx) {
  const ld = diffPx / pupil.outer; // lambda / D (px)
  const e = pupil.inner / pupil.outer, wD = pupil.vaneHW / pupil.outer, P = 1 / ld;
  const vaneFraction = 2 * pupil.vaneHW / (Math.PI * (pupil.outer + pupil.inner)); // A_v / A
  const perSpike = pupil.vanes % 2 === 0 ? 2 : 1; // opposite vanes share a spike
  const across = Math.min(1, P * (1 - e) / 2); // P L / D
  return { ld, ring: 2 * P * P / ((1 - e) * Math.PI ** 3), spike: pupil.vanes ? perSpike * vaneFraction * wD * P * across : 0, wD };
}

/**
 * Radius (display px) beyond which a PSF's wings stay below `level` (fraction of the star's light
 * per pixel), with sinc^2 bounded by min(1, 1 / (pi x)^2); 0 for an infinite level.
 */
function wingRadius(wings, level) {
  const rings = Math.cbrt(wings.ring / level);
  const spikes = wings.spike > level ? Math.sqrt(wings.spike / level) / Math.PI / wings.wD : 0;
  return Math.max(rings, spikes) * wings.ld;
}

/**
 * Radius (display px) of the tile region a star needs: the geometric blur and diffraction core,
 * and the wings above `level` (fraction of its light per pixel below which it is invisible).
 */
export function psfRadius(plan, level) {
  return Math.min(plan.T / 2, 1.2 * plan.blurPx + Math.max(3 * plan.diffPx, wingRadius(plan.wings, level)));
}

/**
 * Choose FFT size K, binning factor s and tile size T.
 *  D: aperture (mm); pixelRad: display pixel (rad); slopeNm: max |dW/drho| (nm); level: the
 *  wings the tile must hold, as for psfRadius (for the scene's brightest star; Infinity for none).
 */
export function planPSF({ D, pixelRad, lambdas, weights, slopeNm, pupil, level, Tmax = MAX_TILE, Kmin = 128, Kmax = 2048 }) {
  const Dnm = D * 1e6;
  const lmin = Math.min(...lambdas);
  // Fine samples per display pixel. One per lambda/D keeps the pupil inside the FFT grid and,
  // for pixels of 4 lambda/D or more, bins to within 2% of a Nyquist-sampled PSF
  // (agent_helpers/sampling_test.html); smaller pixels get Nyquist sampling.
  const pixelDiff = Dnm * pixelRad / lmin; // display pixel in units of lambda_min / D
  const s = Math.max(1, Math.ceil((pixelDiff >= 4 ? 1 : 2) * pixelDiff - 1e-9));
  // Pupil samples needed to resolve the wavefront slope, i.e. an FFT field wide enough that the
  // PSF does not wrap around.
  const Mneeded = Math.max(48, 5 * slopeNm / lmin + 16);
  // Tile must hold the geometric blur (radius from the max wavefront slope) plus diffraction,
  // with a margin of 30 lambda/D (all but ~1% of the diffraction wings), 3 to 8 px.
  const blurPx = slopeNm * 1e-6 / (D / 2) / pixelRad;
  const diffPx = Math.max(...lambdas) * 1e-9 / (D * 1e-3) / pixelRad; // lambda/D in pixels
  const Tneeded = 2 * Math.ceil(1.2 * blurPx + 3 * diffPx + Math.min(8, Math.max(3, 30 * diffPx)));
  // ... and the wings of the brightest star down to its visibility level, which the transform's
  // field (the tile) must also hold: light beyond it wraps around into the tile.
  const wings = wingModel(pupil, diffPx);
  const Twings = 2 * Math.ceil(1.2 * blurPx + wingRadius(wings, level));
  const wrapPx = Mneeded / pixelDiff; // FFT field (display px) that avoids wrap-around
  const sizes = fftSizes(Kmin, Kmax);
  const Tcap = Math.min(Tmax, 2 * Math.floor(Kmax / s / 2));
  const K = sizes.find(n => n / s >= Math.max(wrapPx, Math.min(Math.max(Tneeded, Twings), Tcap))) ?? Kmax;
  const T = Math.min(Tmax, 2 * Math.floor(K / s / 2));
  const dxn = lambdas.map(l => 2 * l * s / (Dnm * K * pixelRad));
  // Clear-aperture area in units of (D/2)^2, then in samples, for energy normalization.
  const areaNorm = Math.PI * (pupil.outer ** 2 - pupil.inner ** 2) - pupil.vanes * 2 * pupil.vaneHW * (pupil.outer - pupil.inner);
  const norm = dxn.map(d => (d * d) / (K * K * areaNorm));
  const w = new Float32Array(24);
  lambdas.forEach((_, k) => { for (let c = 0; c < 3; c++) w[3 * k + c] = weights[k][c] * norm[k]; });
  return { K, s, T, lambdas, pairs: Math.ceil(lambdas.length / 2), dxn, w, shift: s % 2 ? 0 : -0.5,
    sampled: K / s >= wrapPx && T >= Tneeded, // no wrap-around and no clipping
    wingsHeld: T >= Twings, // the brightest star's visible wings fit in the tile
    blurPx, diffPx, wings };
}

/**
 * Spectral samples for a display pixel of pixelRad (rad) with aperture D (mm). For pixels of
 * >= 8 lambda/D the sparse set matches the full one to within 4% of peak at any focus
 * (agent_helpers/spectral_test.html).
 */
export function psfWavelengths(D, pixelRad) {
  return WAVELENGTHS[D * 1e6 * pixelRad / REF_WAVELENGTH >= 8 ? 'sparse' : 'full'];
}

export class PSFEngine {
  constructor(ctx, fft) {
    this.ctx = ctx;
    this.fft = fft;
    this.binProg = ctx.program(BIN_FS);
    this.buffer = null; // K x K field of the current wavelength pair
  }

  bufferFor(K) {
    if (this.buffer?.w !== K) {
      this.ctx.deleteTarget(this.buffer);
      this.buffer = this.ctx.target(K, K);
    }
    return this.buffer;
  }

  /**
   * Add wavelength pair k of a PSF tile into `dest` at tile origin [x0, y0]; pair 0 overwrites.
   * field: { prog, uniforms }, the optics model's pupil-field program (see pupilProgram).
   */
  computePair(plan, field, k, dest, origin) {
    const { K } = plan, gl = this.ctx.gl;
    const buf = this.bufferFor(K);
    // An odd last wavelength is paired with itself; its zero weight in plan.w drops the copy.
    const i1 = 2 * k, i2 = Math.min(2 * k + 1, plan.lambdas.length - 1);
    this.ctx.run(field.prog, buf, {
      ...field.uniforms,
      u_K: K, u_dxn: [plan.dxn[i1], plan.dxn[i2]], u_lambda: [plan.lambdas[i1], plan.lambdas[i2]], u_shift: plan.shift,
    });
    this.fft.transform(buf.tex, buf, K);
    if (k > 0) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); }
    this.ctx.run(this.binProg, dest, {
      u_F: buf, u_w: plan.w.subarray(6 * k, 6 * k + 6), u_K: K, u_s: plan.s, u_T: plan.T, u_origin: origin,
    }, [origin[0], origin[1], plan.T, plan.T]);
    gl.disable(gl.BLEND);
  }

  /** Compute one PSF tile into `dest` at tile origin [x0, y0]. */
  compute(plan, field, dest, origin = [0, 0]) {
    for (let k = 0; k < plan.pairs; k++) this.computePair(plan, field, k, dest, origin);
  }
}
