// Ray-traced optics model: the PSF's pupil function from tracing the starlight through the
// Newtonian's geometry (collimation.js, the same one the Cheshire and laser views use), in double
// precision. For a grid of rays across the starlight's cross-section: past the tube opening, the
// spider, the diagonal and its holder; off the primary (a conic at the pose its screws give it,
// with its figure errors, held by its clips); off the diagonal and into the drawtube. Then the
// optical path to a reference sphere about the image point on the observing plane.
//
// Pupil coordinates: the starlight's cross-section, normalized to D/2, centred on the chief ray
// (the ray meeting the primary's vertex), with axes eR along tube +y (the view's right) and eU
// along tube +x (which the diagonal turns into the view's up).
// Optical path difference W (nm): optical path to the reference sphere minus the chief ray's, so
// positive where the light lags. A ray leaving pupil point p then reaches the plane of the
// sphere's centre at +R grad W from it (R the sphere's radius) along the pupil axes, i.e. the
// view's axes; beyond focus, for example, W falls toward the edge and the pupil appears inverted.
import { mirrorPoint, starDirection, focalPoint } from './collimation.js';
import { conic, figureWavefront, eyepieceWavefront, evalWavefront, bestFocusSA, defocusNm, NOTICEABLE_RMS, REF_WAVELENGTH } from './optics.js';
import { sub, mul, dot, cross, norm } from './vec3.js';
import { DEG } from './units.js';

export const GRID = 129;  // rays per axis (odd: the centre ray is the chief ray)
export const HALF = 1.06; // half-extent of the grid in pupil units: past the rim, for edge sampling

/** Focuser position (x, mm) of the focuser scale's zero: the collimated telescope's best focus. */
export function focuserZero(scope, pose) { return pose.g.hf + bestFocusSA(scope); }

const len2 = (x, y) => Math.sqrt(x * x + y * y);

/** Signed distance (pupil units) to the zero level of g over an n x n grid: g / |grad g|. */
function levelDistance(g, n, step) {
  const out = new Float64Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i;
    const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(n - 1, j + 1);
    const gx = (g[j * n + i1] - g[j * n + i0]) / ((i1 - i0) * step), gy = (g[j1 * n + i] - g[j0 * n + i]) / ((j1 - j0) * step);
    out[k] = g[k] / len2(gx, gy);
  }
  return out;
}

/**
 * Trace the starlight imaged at focal-plane position fieldMM when the focuser is at refX (the
 * pointing: its chief ray meets that point), with n x n rays over [-HALF, HALF]^2. Returns the
 * grid (n, step) and, per ray (row-major, rows along eU):
 *  P, d     hit point on the primary and direction after it (x, y, z each)
 *  L        optical path from the entrance plane to P (mm), with the figure error's change
 *  clear    signed distance (pupil units) to the edge of the clear aperture, positive inside
 *  rim      1 inside the primary's rim
 *  vignetted 1 where only the diagonal or the drawtube blocks light the primary reflects
 * and vanes: per vane, the shadow's centre line { line: [x, y, ux, uy], size: [half width,
 * extent of the inner end before the point] } in pupil units.
 */
export function traceField(scope, pose, fieldMM, refX, n = GRID) {
  const g = pose.g, D2 = scope.D / 2, R = 2 * scope.F, kappa = 1 + conic(scope), b = scope.secondary;
  const s = starDirection(pose, focalPoint(pose, fieldMM, refX));
  const eR = norm(sub([0, 1, 0], mul(s, s[1]))), eU = cross(eR, s);
  const { a, V, C, Ce, n: nD, u, v } = pose;
  const ex = norm(cross([0, 1, 0], a)), ey = cross(a, ex); // the primary's own frame
  const fig = figureWavefront(scope.errors);
  // Elliptical radius about the diagonal's outline centre of a point of its plane (1 on the outline).
  const Au = b * Math.SQRT1_2, Av = b / 2;
  const diagonalRadius = (x, y, z) => {
    const rx = x - Ce[0], ry = y - Ce[1], rz = z - Ce[2];
    return len2((rx * u[0] + ry * u[1] + rz * u[2]) / Au, (rx * v[0] + ry * v[1] + rz * v[2]) / Av);
  };
  const clipCos = g.clipAngles.map(Math.cos), clipSin = g.clipAngles.map(Math.sin);
  // Entrance plane: perpendicular to the starlight, above the tube.
  const E = [V[0] + s[0] * (g.zTop + 100 - V[2]) / s[2], V[1] + s[1] * (g.zTop + 100 - V[2]) / s[2], g.zTop + 100];
  const dx = -s[0], dy = -s[1], dz = -s[2];
  const dn = dx * nD[0] + dy * nD[1] + dz * nD[2];
  // The incoming direction in the primary's frame.
  const lx = dx * ex[0] + dy * ex[1] + dz * ex[2], ly = dx * ey[0] + dy * ey[1] + dz * ey[2], lz = dx * a[0] + dy * a[1] + dz * a[2];
  const kx = dx / dz, ky = dy / dz; // lateral drift of the incoming ray per unit height

  const step = 2 * HALF / (n - 1), m = n * n;
  const P = new Float64Array(3 * m), d = new Float64Array(3 * m), L = new Float64Array(m);
  const rim = new Uint8Array(m), vignetted = new Uint8Array(m);
  // Level functions of the clear aperture's edges, positive where the light passes.
  const tube = new Float64Array(m), diagonal = new Float64Array(m), holder = new Float64Array(m), rimLevel = new Float64Array(m),
    clips = new Float64Array(m), face = new Float64Array(m), drawtube = new Float64Array(m);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, pr = -HALF + i * step, pu = -HALF + j * step;
    const ox = E[0] + D2 * (pr * eR[0] + pu * eU[0]), oy = E[1] + D2 * (pr * eR[1] + pu * eU[1]), oz = E[2] + D2 * (pr * eR[2] + pu * eU[2]);

    // Incoming light: within the tube opening, past the diagonal and its holder (positive = clear).
    const tT = (g.zTop - oz) / dz;
    tube[k] = g.Rt - len2(ox + tT * dx, oy + tT * dy);
    const tS = ((C[0] - ox) * nD[0] + (C[1] - oy) * nD[1] + (C[2] - oz) * nD[2]) / dn;
    diagonal[k] = diagonalRadius(ox + tS * dx, oy + tS * dy, oz + tS * dz) - 1;
    // Holder: cylinder of radius b/2 about the tube axis, behind the diagonal (above its plane)
    // up to the spider; the ray's least distance from the axis over that height range.
    const zHi = C[2] + g.holderLen, zLo = Math.min(Math.max(oz + tS * dz, C[2] - b), zHi);
    const kk = kx * kx + ky * ky;
    const zc = Math.min(zHi, Math.max(zLo, kk > 0 ? oz - (ox * kx + oy * ky) / kk : zLo));
    holder[k] = len2(ox + (zc - oz) * kx, oy + (zc - oz) * ky) - b / 2;

    // Primary: x^2 + y^2 - 2 R z + kappa z^2 = 0 in its frame (vertex V, axis a).
    const rx = ox - V[0], ry = oy - V[1], rz = oz - V[2];
    const qx = rx * ex[0] + ry * ex[1] + rz * ex[2], qy = rx * ey[0] + ry * ey[1] + rz * ey[2], qz = rx * a[0] + ry * a[1] + rz * a[2];
    const A = lx * lx + ly * ly + kappa * lz * lz, B = 2 * (qx * lx + qy * ly + kappa * qz * lz) - 2 * R * lz;
    const Cq = qx * qx + qy * qy + kappa * qz * qz - 2 * R * qz;
    const q = -(B + Math.sign(B) * Math.sqrt(B * B - 4 * A * Cq)) / 2;
    const t1 = q / A, t2 = Cq / q;
    const t = t1 > 0 && (t1 < t2 || t2 <= 0) ? t1 : t2; // first hit ahead
    if (!(t > 0)) throw new Error(`ray at pupil (${pr.toFixed(3)}, ${pu.toFixed(3)}) misses the primary`);
    const hx = qx + t * lx, hy = qy + t * ly, hz = qz + t * lz;
    const r = len2(hx, hy);
    rimLevel[k] = D2 - r;
    rim[k] = r < D2 ? 1 : 0;
    let clip = Infinity;
    for (let c = 0; c < clipCos.length; c++) {
      const cx = clipCos[c], cy = clipSin[c];
      clip = Math.min(clip, Math.max(D2 - g.clipReach - r, Math.abs(hx * cy - hy * cx) - g.clipHalfWidth, -(hx * cx + hy * cy)));
    }
    clips[k] = clip;
    // Surface normal toward the incoming light; figure error as a height h along it, which
    // shortens the path by 2 h cos(incidence).
    const gx = -hx, gy = -hy, gz = R - kappa * hz, gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
    const nx = gx / gl, ny = gy / gl, nz = gz / gl;
    const cosI = -(lx * nx + ly * ny + lz * nz);
    const h = evalWavefront(fig, -hy / D2, -hx / D2) / 2 * 1e-6; // mm; figure errors are optics.js wavefront terms (axes: the view's rotated 180°)
    L[k] = t - 2 * h * cosI;
    const fx = lx + 2 * cosI * nx, fy = ly + 2 * cosI * ny, fz = lz + 2 * cosI * nz; // reflected, primary frame
    const px = V[0] + hx * ex[0] + hy * ey[0] + hz * a[0], py = V[1] + hx * ex[1] + hy * ey[1] + hz * a[1], pz = V[2] + hx * ex[2] + hy * ey[2] + hz * a[2];
    const ux = fx * ex[0] + fy * ey[0] + fz * a[0], uy = fx * ex[1] + fy * ey[1] + fz * a[1], uz = fx * ex[2] + fy * ey[2] + fz * a[2];
    P[3 * k] = px; P[3 * k + 1] = py; P[3 * k + 2] = pz;
    d[3 * k] = ux; d[3 * k + 1] = uy; d[3 * k + 2] = uz;

    // Reflected light: onto the diagonal's face, then into the drawtube.
    const un = ux * nD[0] + uy * nD[1] + uz * nD[2];
    const t3 = ((C[0] - px) * nD[0] + (C[1] - py) * nD[1] + (C[2] - pz) * nD[2]) / un;
    const wx = px + t3 * ux, wy = py + t3 * uy, wz = pz + t3 * uz;
    face[k] = 1 - diagonalRadius(wx, wy, wz);
    const ox2 = ux - 2 * un * nD[0], oy2 = uy - 2 * un * nD[1], oz2 = uz - 2 * un * nD[2];
    const t4 = (g.xDrawtube - wx) / ox2;
    drawtube[k] = g.rDrawtube - len2(wy + t4 * oy2, wz + t4 * oz2 - g.zs);
    const incoming = tube[k] > 0 && diagonal[k] > 0 && holder[k] > 0 && clips[k] > 0;
    vignetted[k] = rim[k] && incoming && (face[k] <= 0 || drawtube[k] <= 0) ? 1 : 0;
  }
  const clear = new Float32Array(m).fill(Infinity);
  for (const lev of [tube, diagonal, holder, rimLevel, clips, face, drawtube]) {
    const dist = levelDistance(lev, n, step);
    for (let k = 0; k < m; k++) clear[k] = Math.min(clear[k], dist[k]);
  }

  // Spider vanes: boxes from the hub to the tube wall; the shadow of each is the projection of
  // its box along the starlight, a strip about the projected centre line.
  const onPupil = X => [dot(sub(X, V), eR) / D2, dot(sub(X, V), eU) / D2];
  const across = w => [dot(w, eR) / D2, dot(w, eU) / D2];
  const vanes = [];
  for (let k = 0; k < scope.vanes; k++) {
    const ang = scope.vaneAngle * DEG + 2 * Math.PI * k / scope.vanes, c = Math.cos(ang), sn = Math.sin(ang);
    const c0 = onPupil([g.vaneInner * c, g.vaneInner * sn, pose.zVane]), c1 = onPupil([g.Rt * c, g.Rt * sn, pose.zVane]);
    const len = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]), ux = (c1[0] - c0[0]) / len, uy = (c1[1] - c0[1]) / len;
    const edges = [across([-sn * scope.vaneWidth, c * scope.vaneWidth, 0]), across([0, 0, 2 * g.vaneHalfHeight])];
    const perp = edges.reduce((sum, e) => sum + Math.abs(e[0] * uy - e[1] * ux), 0) / 2;
    const end = edges.reduce((sum, e) => sum + Math.abs(e[0] * ux + e[1] * uy), 0) / 2;
    vanes.push({ line: [c0[0], c0[1], ux, uy], size: [perp, end] });
  }
  return { n, step, P, d, L, clear, rim, vignetted, vanes };
}

/**
 * Optical path difference (nm) of each traced ray to the reference sphere about point Q
 * (beyond the diagonal) through the primary's vertex, minus the chief ray's.
 */
export function opdMap(trace, pose, Q) {
  const Qu = mirrorPoint(Q, pose); // unfolded across the diagonal
  const rho = Math.hypot(pose.V[0] - Qu[0], pose.V[1] - Qu[1], pose.V[2] - Qu[2]);
  const { P, d, L } = trace, m = L.length, W = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const wx = P[3 * k] - Qu[0], wy = P[3 * k + 1] - Qu[1], wz = P[3 * k + 2] - Qu[2];
    const bq = wx * d[3 * k] + wy * d[3 * k + 1] + wz * d[3 * k + 2], w = Math.sqrt(wx * wx + wy * wy + wz * wz);
    const cq = (w - rho) * (w + rho);
    W[k] = L[k] + cq / (-bq + Math.sqrt(bq * bq - cq)); // path along the ray to the sphere (the near crossing)
  }
  const chief = W[(m - 1) / 2];
  for (let k = 0; k < m; k++) W[k] = (W[k] - chief) * 1e6;
  return W;
}

/**
 * Where the clear rays cross the observing plane through Q (perpendicular to the focuser), as
 * offsets from Q along the view's axes (mm): geometric optics, independent of the wavefront.
 */
export function spotDiagram(trace, pose, Q) {
  const out = [], { n, C } = pose;
  forNodes(trace, k => {
    if (!(trace.clear[k] > 0)) return;
    const [px, py, pz] = trace.P.subarray(3 * k, 3 * k + 3), [ux, uy, uz] = trace.d.subarray(3 * k, 3 * k + 3);
    const un = ux * n[0] + uy * n[1] + uz * n[2];
    const t = ((C[0] - px) * n[0] + (C[1] - py) * n[1] + (C[2] - pz) * n[2]) / un;
    const ex = ux - 2 * un * n[0], ey = uy - 2 * un * n[1], ez = uz - 2 * un * n[2];
    const t2 = (Q[0] - px - t * ux) / ex;
    out.push([py + t * uy + t2 * ey - Q[1], pz + t * uz + t2 * ez - Q[2]]);
  });
  return out;
}

/**
 * The PSF's wavefront (nm) for the trace at focal-plane position fieldMM, focuser at x: the
 * traced OPD plus the eyepiece's aberrations (optics.js terms: axes rotated 180°, opposite sign).
 */
export function pupilWave(trace, scope, eyepiece, pose, fieldMM, x) {
  const W = opdMap(trace, pose, focalPoint(pose, fieldMM, x));
  const ep = eyepieceWavefront(eyepiece, scope, fieldMM);
  forNodes(trace, (k, pr, pu) => { W[k] -= evalWavefront(ep, -pr, -pu); });
  return W;
}

/** Calls fn(k, x, y, i, j) for each node of the trace's grid (index, pupil position, column, row). */
export function forNodes(trace, fn) {
  const { n, step } = trace;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) fn(j * n + i, -HALF + i * step, -HALF + j * step, i, j);
}

/** Least-squares coefficients of W over the trace's nodes where use(k, x, y), in the basis fns(x, y). */
export function fit(trace, W, use, fns) {
  const nb = fns(0, 0).length, M = Array.from({ length: nb }, () => new Float64Array(nb + 1));
  forNodes(trace, (k, x, y) => {
    if (!use(k, x, y)) return;
    const f = fns(x, y);
    for (let r = 0; r < nb; r++) {
      for (let c = 0; c < nb; c++) M[r][c] += f[r] * f[c];
      M[r][nb] += f[r] * W[k];
    }
  });
  for (let c = 0; c < nb; c++) { // Gauss-Jordan with partial pivoting
    let p = c;
    for (let r = c + 1; r < nb; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < nb; r++) if (r !== c) {
      const f = M[r][c] / M[c][c];
      for (let q = c; q <= nb; q++) M[r][q] -= f * M[c][q];
    }
  }
  return M.map((row, i) => row[nb] / row[i]);
}

export const inside = (trace, outer) => (k, x, y) => trace.clear[k] > 0 && x * x + y * y < outer * outer;

/** W minus its least-squares piston and tilt over the nodes where use(k, x, y). */
function detilted(trace, W, use) {
  const [c0, cx, cy] = fit(trace, W, use, (x, y) => [1, x, y]);
  const out = new Float64Array(W.length);
  forNodes(trace, (k, x, y) => { out[k] = W[k] - c0 - cx * x - cy * y; });
  return out;
}

/** Focus offset (mm, + = beyond) from the focus minimizing the RMS wavefront over the clear aperture. */
function bestFocusOffset(trace, W, outer, scope) {
  const e = fit(trace, W, inside(trace, outer), (x, y) => [1, x, y, x * x + y * y])[3];
  return -e / defocusNm(scope, 1);
}

/**
 * Focuser position (x, mm) of the RMS-best focus for the trace at focal-plane position fieldMM,
 * found from focuser position x (the RMS-best offset is exact only for pure defocus: iterated).
 */
export function bestFocus(trace, scope, eyepiece, pose, fieldMM, x, outer) {
  for (let i = 0; i < 3; i++) x -= pupilStats(trace, pupilWave(trace, scope, eyepiece, pose, fieldMM, x), outer, scope).fromBest;
  return x;
}

/**
 * Focus offset (mm, + = beyond) from the paraxial focus: the curvature of W at the chief ray,
 * from a fit of the low orders over the central part of the pupil (obstructed or not).
 */
export function paraxialFocusOffset(trace, W, scope) {
  const e = fit(trace, W, (k, x, y) => x * x + y * y < 0.36, (x, y) => {
    const r2 = x * x + y * y;
    return [1, x, y, r2, x * x - y * y, 2 * x * y, r2 * r2, r2 * x, r2 * y];
  })[3];
  return -e / defocusNm(scope, 1);
}

/** Max |grad W| (nm per unit pupil) over the clear aperture within the eye pupil's radius outer. */
export function maxSlopeTraced(trace, W, outer) {
  const { n, step } = trace, use = inside(trace, outer);
  let max = 0;
  forNodes(trace, (k, x, y, i, j) => {
    if (!use(k, x, y) || i === 0 || j === 0 || i === n - 1 || j === n - 1) return;
    max = Math.max(max, Math.hypot(W[k + 1] - W[k - 1], W[k + n] - W[k - n]) / (2 * step));
  });
  return max;
}

/**
 * Readout statistics over the clear aperture: P-V, RMS (tilt removed) and Strehl at the
 * reference wavelength, focus offset from best (mm), and the fraction of the primary's light
 * lost to vignetting.
 */
export function pupilStats(trace, W, outer, scope) {
  const use = inside(trace, outer), Wd = detilted(trace, W, use);
  let min = Infinity, max = -Infinity, ss = 0, re = 0, im = 0, count = 0, inRim = 0, lost = 0;
  forNodes(trace, (k, x, y) => {
    if (x * x + y * y < outer * outer) { inRim += trace.rim[k]; lost += trace.vignetted[k]; }
    if (!use(k, x, y)) return;
    const w = Wd[k];
    min = Math.min(min, w); max = Math.max(max, w); ss += w * w; count++;
    const ph = 2 * Math.PI * w / REF_WAVELENGTH;
    re += Math.cos(ph); im += Math.sin(ph);
  });
  return { pv: (max - min) / REF_WAVELENGTH, rms: Math.sqrt(ss / count) / REF_WAVELENGTH, strehl: (re * re + im * im) / (count * count),
    fromBest: bestFocusOffset(trace, W, outer, scope), vignetted: lost / inRim };
}

/**
 * Whether two traced pupils give noticeably different PSFs: wavefronts differing by NOTICEABLE_RMS
 * (tilt removed) over their common clear aperture, or clear apertures differing over 0.5%.
 */
export function pupilsDiffer(ta, Wa, tb, Wb, outer) {
  const ua = inside(ta, outer), ub = inside(tb, outer);
  const diff = new Float64Array(Wa.length);
  let either = 0, one = 0;
  forNodes(ta, (k, x, y) => {
    diff[k] = Wa[k] - Wb[k];
    const a = ua(k, x, y), b = ub(k, x, y);
    either += a || b ? 1 : 0; one += a !== b ? 1 : 0;
  });
  if (one > 0.005 * either) return true;
  const both = (k, x, y) => ua(k, x, y) && ub(k, x, y), d = detilted(ta, diff, both);
  let ss = 0, count = 0;
  forNodes(ta, (k, x, y) => { if (both(k, x, y)) { ss += d[k] * d[k]; count++; } });
  return Math.sqrt(ss / count) / REF_WAVELENGTH >= NOTICEABLE_RMS;
}
