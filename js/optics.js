// Pure optics model: derived telescope quantities, wavefront aberration coefficients and
// wavefront statistics. Lengths in mm, wavefront coefficients in nm, angles in radians.
//
// Pupil coordinates (x, y) are normalized to the full aperture radius (rho = 1 at D/2), along
// the eyepiece view's axes (x right, y up) rotated by 180° (see the PSF's pupil shader).
// Wavefront terms (all summed, nm):
//   w020 rho^2 + w040 rho^4
//   + rho^2 (x coma[0] + y coma[1])                    third-order coma
//   + astig[0] (x^2 - y^2) + astig[1] (2 x y)            astigmatism (defocus part folded into w020)
//   + tref[0] (x^3 - 3 x y^2) + tref[1] (3 x^2 y - y^3)  trefoil ("pinched" optics)
//   + zone[0] exp(-((rho - zone[1]) / zone[2])^2)       zonal bump
//   + edge[0] max(0, (rho - edge[1]) / (1 - edge[1]))^2   turned edge
//   + tilt[0] x + tilt[1] y
// Sign convention: positive w020 = observing plane beyond (outside) focus; positive w040 =
// undercorrection (marginal zone focuses closer to the mirror), as for a spherical mirror.

import { DEG } from './units.js';

export const REF_WAVELENGTH = 550; // nm, used for "waves" in the UI
export const NOTICEABLE_RMS = 0.05; // waves RMS (tilt removed) of a wavefront change that noticeably changes the PSF

/**
 * Field-stop diameter (mm): the published value, else the usual estimate f * AFOV (so that
 * TFOV = AFOV / magnification), which real eyepieces match far better than 2 f tan(AFOV / 2).
 */
export function fieldStopDiameter(eyepiece) { return eyepiece.fieldStop ?? eyepiece.f * eyepiece.afov * DEG; }

/** Apparent angle (rad) spanned by the field stop. */
export function apparentField(eyepiece) { return fieldStopDiameter(eyepiece) / eyepiece.f; }

export function derived(scope, eyepiece, observer) {
  const N = scope.F / scope.D;
  const mag = scope.F / eyepiece.f;
  const exitPupil = scope.D / mag;
  const fieldStop = fieldStopDiameter(eyepiece);
  const tfov = fieldStop / scope.F; // rad
  const effAperture = Math.min(scope.D, mag * observer.pupil);
  const obstruction = scope.secondary / scope.D;
  // Clear area (mm^2) of the aperture the eye uses: annulus minus spider vanes (vanes run from the
  // hub to the rim).
  const vaneLen = (effAperture - scope.secondary) / 2;
  const clearArea = Math.PI / 4 * (effAperture ** 2 - scope.secondary ** 2) - scope.vanes * scope.vaneWidth * vaneLen;
  return { N, mag, exitPupil, fieldStop, tfov, effAperture, obstruction, clearArea };
}

/**
 * Normalized pupil description for the PSF: radii relative to the full aperture radius
 * (outer < 1 when the eye pupil cuts the exit pupil), vane half-width, vane angle (rad).
 */
export function pupilGeometry(scope, d) {
  return { outer: d.effAperture / scope.D, inner: scope.secondary / scope.D, vanes: scope.vanes,
    vaneHW: scope.vaneWidth / scope.D, vaneAngle: scope.vaneAngle * DEG };
}

/** Conic constant of the primary from its figure setting. */
export function conic(scope) {
  return { sphere: 0, parabola: -1, custom: scope.K }[scope.mirror];
}

function emptyWavefront() {
  return { w020: 0, w040: 0, coma: [0, 0], astig: [0, 0], tref: [0, 0], zone: [0, 0.7, 0.08], edge: [0, 0.85], tilt: [0, 0] };
}

function addAstig(wf, w222, angle) {
  // w222 rho^2 cos^2(phi - angle) = w222/2 rho^2 + w222/2 [cos 2a (x^2 - y^2) + sin 2a (2xy)]
  wf.w020 += w222 / 2;
  wf.astig[0] += w222 / 2 * Math.cos(2 * angle);
  wf.astig[1] += w222 / 2 * Math.sin(2 * angle);
}

/**
 * Wavefront at a field position.
 * fieldMM: [x, y] position in the telescope focal plane (mm) relative to the eyepiece axis.
 * axisTheta: [x, y] field angle (rad) of the eyepiece axis relative to the primary's optical
 *            axis (from collimation error).
 */
export function wavefront(state, fieldMM, axisTheta) {
  const { scope, eyepiece, focus } = state;
  const N = scope.F / scope.D;
  const y = scope.D / 2, F = scope.F;
  const nm = 1e6;
  const wf = emptyWavefront();

  wf.w020 = defocusNm(scope, focus);
  wf.w040 = (1 + conic(scope)) * y ** 4 / (32 * F ** 3) * nm;

  // Primary off-axis aberrations (stop at the mirror: independent of conic).
  const th = [fieldMM[0] / F + axisTheta[0], fieldMM[1] / F + axisTheta[1]];
  const thMag = Math.hypot(th[0], th[1]);
  if (thMag > 0) {
    const thAng = Math.atan2(th[1], th[0]);
    const w131 = y ** 3 * thMag / (4 * F * F) * nm * (scope.comaCorrector ? 0.05 : 1);
    wf.coma[0] += w131 * Math.cos(thAng);
    wf.coma[1] += w131 * Math.sin(thAng);
    addAstig(wf, y * y * thMag * thMag / (2 * F) * nm, thAng);
  }

  addEyepieceAberrations(wf, eyepiece, N, fieldMM);
  addFigureErrors(wf, scope.errors);
  return wf;
}

/** Eyepiece field curvature / astigmatism, given in diopters at the field-stop edge. */
function addEyepieceAberrations(wf, eyepiece, N, fieldMM) {
  const nm = 1e6;
  const r = Math.hypot(fieldMM[0], fieldMM[1]);
  const h2 = (r / (fieldStopDiameter(eyepiece) / 2)) ** 2;
  if (h2 > 0) {
    const toW = d => d * eyepiece.f ** 2 * 1e-3 / (8 * N * N) * nm; // diopters -> focal shift -> w020
    wf.w020 += toW(eyepiece.astS * h2);
    addAstig(wf, toW((eyepiece.astT - eyepiece.astS) * h2), Math.atan2(fieldMM[1], fieldMM[0]));
  }
}

/** Mirror figure errors (UI values are waves P-V at the reference wavelength). */
function addFigureErrors(wf, e) {
  const lam = REF_WAVELENGTH;
  addAstig(wf, e.astig * lam, e.astigAngle * DEG);
  wf.w020 -= e.astig * lam / 2; // keep astigmatism centered on the original focus
  const pa = e.pinchAngle * DEG;
  wf.tref[0] += e.pinch * lam / 2 * Math.cos(3 * pa);
  wf.tref[1] += e.pinch * lam / 2 * Math.sin(3 * pa);
  wf.zone = [e.zone * lam, e.zoneR, 0.08];
  wf.edge = [-e.edge * lam, 0.85];
}

/** The eyepiece's aberrations alone at a field position (terms as for wavefront()). */
export function eyepieceWavefront(eyepiece, scope, fieldMM) {
  const wf = emptyWavefront();
  addEyepieceAberrations(wf, eyepiece, scope.F / scope.D, fieldMM);
  return wf;
}

/** The mirror's figure errors alone (terms as for wavefront()). */
export function figureWavefront(errors) {
  const wf = emptyWavefront();
  addFigureErrors(wf, errors);
  return wf;
}

/** Evaluate the wavefront (nm) at normalized pupil coordinates. Mirrors the GLSL version. */
export function evalWavefront(wf, x, y) {
  const r2 = x * x + y * y, rho = Math.sqrt(r2);
  const t = Math.max(0, (rho - wf.edge[1]) / (1 - wf.edge[1]));
  return wf.w020 * r2 + wf.w040 * r2 * r2
    + r2 * (x * wf.coma[0] + y * wf.coma[1])
    + wf.astig[0] * (x * x - y * y) + wf.astig[1] * 2 * x * y
    + wf.tref[0] * (x * x * x - 3 * x * y * y) + wf.tref[1] * (3 * x * x * y - y * y * y)
    + wf.zone[0] * Math.exp(-(((rho - wf.zone[1]) / wf.zone[2]) ** 2))
    + wf.edge[0] * t * t
    + wf.tilt[0] * x + wf.tilt[1] * y;
}

/** Coefficient-wise difference a - b; zone/edge shape parameters are taken from a. */
export function wavefrontDifference(a, b) {
  const d2 = (u, v) => [u[0] - v[0], u[1] - v[1]];
  return {
    w020: a.w020 - b.w020, w040: a.w040 - b.w040, coma: d2(a.coma, b.coma), astig: d2(a.astig, b.astig),
    tref: d2(a.tref, b.tref), zone: [a.zone[0] - b.zone[0], a.zone[1], a.zone[2]], edge: [a.edge[0] - b.edge[0], a.edge[1]],
    tilt: d2(a.tilt, b.tilt),
  };
}

/** Max |grad W| (nm per unit normalized radius) over the clear annulus, sampled. */
export function maxSlope(wf, outer, inner) {
  const h = 1e-3;
  let max = 0;
  for (let i = 0; i <= 24; i++) {
    const r = inner + (outer - inner) * i / 24;
    for (let j = 0; j < 36; j++) {
      const a = 2 * Math.PI * j / 36, x = r * Math.cos(a), y = r * Math.sin(a);
      const gx = (evalWavefront(wf, x + h, y) - evalWavefront(wf, x - h, y)) / (2 * h);
      const gy = (evalWavefront(wf, x, y + h) - evalWavefront(wf, x, y - h)) / (2 * h);
      max = Math.max(max, Math.hypot(gx, gy));
    }
  }
  return max;
}

/**
 * P-V, RMS (tilt removed) and Strehl (on-axis intensity after tilt removal) at lambda, sampled
 * over the clear annulus. outer/inner are normalized radii.
 */
export function wavefrontStats(wf, outer, inner, lambda = REF_WAVELENGTH, n = 96) {
  const pts = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = (2 * (i + 0.5) / n - 1) * outer, y = (2 * (j + 0.5) / n - 1) * outer;
    const r = Math.hypot(x, y);
    if (r <= outer && r >= inner) pts.push([x, y, evalWavefront(wf, x, y)]);
  }
  // Least-squares fit of piston + tilt: W ~ a + b x + c y.
  let sx = 0, sy = 0, sw = 0, sxx = 0, syy = 0, sxy = 0, sxw = 0, syw = 0;
  for (const [x, y, w] of pts) { sx += x; sy += y; sw += w; sxx += x * x; syy += y * y; sxy += x * y; sxw += x * w; syw += y * w; }
  const m = pts.length;
  const A = [[m, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]], bvec = [sw, sxw, syw];
  const [a, b, c] = solve3(A, bvec);
  let min = Infinity, max = -Infinity, ss = 0, re = 0, im = 0;
  for (const [x, y, w0] of pts) {
    const w = w0 - a - b * x - c * y;
    min = Math.min(min, w); max = Math.max(max, w); ss += w * w;
    const ph = 2 * Math.PI * w / lambda;
    re += Math.cos(ph); im += Math.sin(ph);
  }
  return { pv: (max - min) / lambda, rms: Math.sqrt(ss / m) / lambda, strehl: (re * re + im * im) / (m * m) };
}

function solve3(A, b) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) if (r !== c) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[3] / row[i]);
}

/** Defocus coefficient w020 (nm) for a focus shift dz (mm, positive = outward). */
export function defocusNm(scope, dz) {
  const N = scope.F / scope.D;
  return dz / (8 * N * N) * 1e6;
}

/** Axis error (rad) at which collimation-induced coma reaches ~0.035 wave RMS (W131 = 0.3 wave). */
export function comaTolerance(scope) {
  return 0.3 * REF_WAVELENGTH * 1e-6 * 4 * scope.F ** 2 / (scope.D / 2) ** 3;
}

/** Focus position (mm from paraxial focus) that minimizes RMS spherical aberration. */
export function bestFocusSA(scope) {
  const N = scope.F / scope.D;
  const w040mm = (1 + conic(scope)) * (scope.D / 2) ** 4 / (32 * scope.F ** 3);
  return -8 * N * N * w040mm;
}

// ---- Spectral weights -------------------------------------------------------------------

function g(x, mu, s1, s2) { const s = x < mu ? s1 : s2; return Math.exp(-0.5 * ((x - mu) / s) ** 2); }
/** CIE 1931 2-degree colour matching functions (Wyman, Sloan & Shirley 2013 multi-lobe fit). */
export function cmf(l) {
  return [
    1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2),
    0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1),
    1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8),
  ];
}

/** Luminance (Y) weights of linear sRGB. */
export const LUMA = [0.2126, 0.7152, 0.0722];

export function xyzToLinearSRGB([X, Y, Z]) {
  return [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.2040 * Y + 1.0570 * Z];
}

function planck(lnm, T) {
  const l = lnm * 1e-9;
  return 1 / (l ** 5 * (Math.exp(1.4388e-2 / (l * T)) - 1));
}

const SUN_T = 5800; // K: sunlight as a black body

/** Johnson-Cousins U, B, V, Rc, Ic effective wavelengths (nm; Mallama et al. 2017, table 1). */
export const ALBEDO_BANDS = [360, 436, 549, 641, 798];

/** Hat-function weights of x on ascending nodes xs: linear between nodes, constant beyond the ends. */
function hatWeights(xs, x) {
  const w = xs.map(() => 0);
  if (x <= xs[0]) w[0] = 1;
  else if (x >= xs.at(-1)) w[xs.length - 1] = 1;
  else {
    const i = xs.findIndex((v, k) => x < xs[k + 1]);
    const t = (x - xs[i]) / (xs[i + 1] - xs[i]);
    w[i] = 1 - t;
    w[i + 1] = t;
  }
  return w;
}

/**
 * True colour of an image whose channels record reflectance at wavelengths channelNm (nm) with
 * unknown gains. Each pixel's reflectance spectrum is the object's disc-integrated geometric albedo
 * (`albedo` at ALBEDO_BANDS) times the pixel's channel values relative to the channel totals,
 * interpolated across the channel wavelengths, so that the whole image reflects exactly the
 * object's albedo spectrum; it is lit by sunlight and seen by the CIE 1931 observer. Returns M
 * (rows: linear sRGB, columns: channels; arbitrary overall scale): rgb_j = sum_k M[j][k] c_k.
 */
export function reflectanceMatrix(channelNm, totals, albedo) {
  if (albedo.length !== ALBEDO_BANDS.length) throw new Error(`albedo has ${albedo.length} bands, not ${ALBEDO_BANDS.length}`);
  if (totals.length !== channelNm.length) throw new Error(`${totals.length} channel totals for ${channelNm.length} channels`);
  const order = channelNm.map((_, k) => k).sort((a, b) => channelNm[a] - channelNm[b]);
  const nodes = order.map(k => channelNm[k]);
  const xyz = channelNm.map(() => [0, 0, 0]);
  for (let l = 380; l <= 780; l += 5) {
    const A = hatWeights(ALBEDO_BANDS, l).reduce((s, w, b) => s + w * albedo[b], 0);
    const h = hatWeights(nodes, l), c = cmf(l), E = A * planck(l, SUN_T);
    order.forEach((k, i) => { for (let j = 0; j < 3; j++) xyz[k][j] += E * h[i] * c[j] / totals[k]; });
  }
  const cols = xyz.map(xyzToLinearSRGB);
  return [0, 1, 2].map(j => cols.map(col => col[j]));
}

// Spectral samples (nm). The sparse set suffices when diffraction detail is far below a display pixel.
export const WAVELENGTHS = { sparse: [460, 520, 575, 630], full: [430, 465, 500, 535, 570, 605, 640, 675] };

/**
 * Per-wavelength RGB weights for a sunlike (SUN_T) source, clipped to non-negative sRGB and
 * normalized so each channel's weights sum to 1. Also returns each channel's mean wavelength.
 */
export function spectralWeights(lambdas) {
  const w = lambdas.map(l => xyzToLinearSRGB(cmf(l)).map(c => Math.max(0, c) * planck(l, SUN_T)));
  const sums = [0, 1, 2].map(c => w.reduce((s, v) => s + v[c], 0));
  const weights = w.map(v => v.map((c, i) => c / sums[i]));
  const channelLambda = [0, 1, 2].map(c => weights.reduce((s, v, k) => s + v[c] * lambdas[k], 0));
  return { weights, channelLambda };
}
