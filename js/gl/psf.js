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

const WAVEFRONT_GLSL = `
uniform float u_w020, u_w040;
uniform vec2 u_coma, u_astig, u_tref, u_tilt, u_edge;
uniform vec3 u_zone;
float wave(vec2 p) {
  float r2 = dot(p, p), rho = sqrt(r2);
  float t = max(0.0, (rho - u_edge.y) / (1.0 - u_edge.y));
  float zr = (rho - u_zone.y) / u_zone.z;
  return u_w020 * r2 + u_w040 * r2 * r2
    + r2 * dot(p, u_coma)
    + u_astig.x * (p.x * p.x - p.y * p.y) + u_astig.y * 2.0 * p.x * p.y
    + u_tref.x * (p.x * p.x * p.x - 3.0 * p.x * p.y * p.y) + u_tref.y * (3.0 * p.x * p.x * p.y - p.y * p.y * p.y)
    + u_zone.x * exp(-zr * zr)
    + u_edge.x * t * t
    + dot(p, u_tilt);
}`;

const PUPIL_FS = GLSL_HEADER + WAVEFRONT_GLSL + `
uniform int u_K;
uniform vec2 u_dxn;      // normalized pupil sample spacing for the two wavelengths
uniform vec2 u_lambda;   // nm
uniform float u_shift;   // PSF shift in fine pixels (centers even-sized bins)
uniform float u_outer, u_inner;
uniform vec2 u_shadow, u_hub; // centers of the secondary's shadow and of the vanes
uniform int u_vanes;
uniform float u_vaneHW, u_vaneAngle;
uniform sampler2D u_vig;  // vignetting by the secondary over pupil coords [-1, 1]^2
out vec4 o;

float cover(float d, float dx) { return clamp(d / dx + 0.5, 0.0, 1.0); }

float amplitude(vec2 p, float dx) {
  float r = length(p);
  float a = cover(u_outer - r, dx) * cover(length(p - u_shadow) - u_inner, dx);
  if (a == 0.0) return 0.0;
  a *= texture(u_vig, p * 0.5 + 0.5).r;
  for (int k = 0; k < 8; k++) {
    if (k >= u_vanes) break;
    float ang = u_vaneAngle + 6.283185307 * float(k) / float(u_vanes);
    vec2 dir = vec2(cos(ang), sin(ang));
    vec2 q = p - u_hub;
    float perp = abs(q.x * dir.y - q.y * dir.x);
    float cov = max(0.0, min(perp + 0.5 * dx, u_vaneHW) - max(perp - 0.5 * dx, -u_vaneHW)) / dx;
    cov *= cover(dot(q, dir), dx); // each vane is a ray from the hub
    a *= 1.0 - clamp(cov, 0.0, 1.0);
  }
  return a;
}

void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec2 sidx = vec2(ij.x < u_K / 2 ? ij.x : ij.x - u_K, ij.y < u_K / 2 ? ij.y : ij.y - u_K);
  float shiftPh = 6.283185307 * u_shift * (sidx.x + sidx.y) / float(u_K);
  vec2 p1 = sidx * u_dxn.x, p2 = sidx * u_dxn.y;
  // The pupil's features (shadows, vignetting) are given in the view's axes. The wavefront's
  // axes are those rotated by 180°: the transform sends pupil point p toward image direction
  // +grad W, whereas rays cross at focus (inside focus, the image of a pupil feature is on its
  // side of the view).
  float a1 = amplitude(-p1, u_dxn.x), a2 = amplitude(-p2, u_dxn.y);
  float ph1 = a1 > 0.0 ? 6.283185307 * wave(p1) / u_lambda.x + shiftPh : 0.0;
  float ph2 = a2 > 0.0 ? 6.283185307 * wave(p2) / u_lambda.y + shiftPh : 0.0;
  o = vec4(a1 * cos(ph1), a1 * sin(ph1), a2 * cos(ph2), a2 * sin(ph2));
}`;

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
 * Choose FFT size K, binning factor s and tile size T.
 *  D: aperture (mm); pixelRad: display pixel (rad); slopeNm: max |dW/drho| (nm).
 */
export function planPSF({ D, pixelRad, lambdas, weights, slopeNm, pupil, Tmax = 512, Kmin = 128, Kmax = 2048 }) {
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
  const wrapPx = Mneeded / pixelDiff; // FFT field (display px) that avoids wrap-around
  const sizes = fftSizes(Kmin, Kmax);
  const K = sizes.find(n => n / s >= Math.max(wrapPx, Math.min(Tneeded, Tmax))) ?? Kmax;
  const T = Math.min(Tmax, 2 * Math.floor(K / s / 2));
  const dxn = lambdas.map(l => 2 * l * s / (Dnm * K * pixelRad));
  // Clear-aperture area in units of (D/2)^2, then in samples, for energy normalization.
  const areaNorm = Math.PI * (pupil.outer ** 2 - pupil.inner ** 2) - pupil.vanes * 2 * pupil.vaneHW * (pupil.outer - pupil.inner);
  const norm = dxn.map(d => (d * d) / (K * K * areaNorm));
  const w = new Float32Array(24);
  lambdas.forEach((_, k) => { for (let c = 0; c < 3; c++) w[3 * k + c] = weights[k][c] * norm[k]; });
  return { K, s, T, lambdas, pairs: Math.ceil(lambdas.length / 2), dxn, w, shift: s % 2 ? 0 : -0.5,
    sampled: K / s >= wrapPx && T >= Tneeded, // no wrap-around and no clipping
    coreR: blurPx + 1.22 * diffPx }; // radius (px) holding nearly all of the PSF's light
}

/**
 * Spectral samples for a display pixel of pixelRad (rad) with aperture D (mm). For pixels of
 * >= 8 lambda/D the sparse set matches the full one to within 4% of peak at any focus
 * (agent_helpers/spectral_test.html).
 */
export function psfWavelengths(D, pixelRad) {
  return WAVELENGTHS[D * 1e6 * pixelRad / REF_WAVELENGTH >= 8 ? 'sparse' : 'full'];
}

export function wavefrontUniforms(wf) {
  return { u_w020: wf.w020, u_w040: wf.w040, u_coma: wf.coma, u_astig: wf.astig, u_tref: wf.tref,
    u_tilt: wf.tilt, u_zone: wf.zone, u_edge: wf.edge };
}

export class PSFEngine {
  constructor(ctx, fft) {
    this.ctx = ctx;
    this.fft = fft;
    this.pupilProg = ctx.program(PUPIL_FS);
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

  /** Add wavelength pair k of a PSF tile into `dest` at tile origin [x0, y0]; pair 0 overwrites. */
  computePair(plan, pupil, wf, k, dest, origin) {
    const { K } = plan, gl = this.ctx.gl;
    const buf = this.bufferFor(K);
    // An odd last wavelength is paired with itself; its zero weight in plan.w drops the copy.
    const i1 = 2 * k, i2 = Math.min(2 * k + 1, plan.lambdas.length - 1);
    this.ctx.run(this.pupilProg, buf, {
      ...wavefrontUniforms(wf),
      u_K: K, u_dxn: [plan.dxn[i1], plan.dxn[i2]], u_lambda: [plan.lambdas[i1], plan.lambdas[i2]],
      u_shift: plan.shift, u_outer: pupil.outer, u_inner: pupil.inner, u_shadow: pupil.shadow, u_hub: pupil.hub, u_vanes: pupil.vanes,
      u_vaneHW: pupil.vaneHW, u_vaneAngle: pupil.vaneAngle, u_vig: pupil.vignetting,
    });
    this.fft.transform(buf.tex, buf, K);
    if (k > 0) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); }
    this.ctx.run(this.binProg, dest, {
      u_F: buf, u_w: plan.w.subarray(6 * k, 6 * k + 6), u_K: K, u_s: plan.s, u_T: plan.T, u_origin: origin,
    }, [origin[0], origin[1], plan.T, plan.T]);
    gl.disable(gl.BLEND);
  }

  /** Compute one PSF tile into `dest` at tile origin [x0, y0]. */
  compute(plan, pupil, wf, dest, origin = [0, 0]) {
    for (let k = 0; k < plan.pairs; k++) this.computePair(plan, pupil, wf, k, dest, origin);
  }
}
