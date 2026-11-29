// Validation of the ray-traced optics model (js/raytrace.js) against third-order theory and
// against its own geometry, independently of the PSF transform:
//  1. aligned parabola on axis at its focus: W ~ 0
//  2. sphere on axis at the paraxial focus: W040 = -y^4/(32 F^3) (light lags = +)
//  3. parabola, star 0.005 rad off axis: coma W131 = y^3 th/(4F^2) along the field direction,
//     astigmatism W222 = y^2 th^2/(2F) with a flat sagittal surface
//  4. primary screw A tilted a little: the same coma/astigmatism for the axis error, and the
//     geometric spot (rays intersected with the observing plane) flaring away from the optical
//     axis's image
//  5. screw A +1 turn: shadow of the diagonal/holder vs 2 delta zs, and the focus shift
//  6. interpolation error (values and slopes) of the 129-ray grid against a 257-ray trace
//  7. timing
// usage: node agent_helpers/raytrace_check.mjs
import { defaultState } from '../js/state.js';
import { mirrorPose, pupilShadows, focalPoint } from '../js/collimation.js';
import { traceField, opdMap, focuserZero, fit, forNodes, inside, pupilStats, maxSlopeTraced, spotDiagram, bestFocus, GRID } from '../js/raytrace.js';
import { bestFocusSA } from '../js/optics.js';

const scope = (mirror, F = 650) => ({ ...defaultState().slots.A.scope, mirror, F, errors: { ...defaultState().slots.A.scope.errors } });
const col = (primary = [0, 0, 0], secondary = [0, 0, 0]) => ({ primary, secondary, secAxial: 0, secRotation: 0 });
const y = 75, nm = 1e6;
const f = (v, d = 1) => v.toFixed(d);
const rimOnly = tr => (k, x, y) => tr.rim[k] === 1;
const SEIDEL = (x, y) => { const r2 = x * x + y * y; return [1, x, y, r2, x * x - y * y, 2 * x * y, r2 * x, r2 * y, r2 * r2]; };

// 1, 2
for (const mirror of ['parabola', 'sphere']) {
  const sc = scope(mirror), pose = mirrorPose(sc, col());
  const tr = traceField(sc, pose, [0, 0], pose.g.hf);
  const W = opdMap(tr, pose, focalPoint(pose, [0, 0], pose.g.hf));
  const c = fit(tr, W, rimOnly(tr), (x, y) => { const r2 = x * x + y * y; return [1, r2, r2 * r2, r2 * r2 * r2]; });
  let rms = 0, cnt = 0;
  forNodes(tr, (k) => { if (tr.rim[k]) { rms += W[k] ** 2; cnt++; } });
  console.log(`${mirror} on axis, paraxial focus: RMS ${f(Math.sqrt(rms / cnt), 4)} nm; fit r^2 ${f(c[1])} r^4 ${f(c[2])} r^6 ${f(c[3])} nm` +
    (mirror === 'sphere' ? `  (Seidel W040 = ${f(-(y ** 4) / (32 * sc.F ** 3) * nm)} nm)` : ''));
}

// 3
{
  const sc = scope('parabola'), pose = mirrorPose(sc, col()), th = 0.005;
  const tr = traceField(sc, pose, [sc.F * th, 0], pose.g.hf);
  const W = opdMap(tr, pose, focalPoint(pose, [sc.F * th, 0], pose.g.hf));
  const c = fit(tr, W, rimOnly(tr), SEIDEL);
  const w131 = y ** 3 * th / (4 * sc.F ** 2) * nm, w222 = y * y * th * th / (2 * sc.F) * nm;
  console.log(`parabola, star ${th} rad right: coma along x ${f(c[6])} y ${f(c[7])} (Seidel +${f(w131)} along x); ` +
    `tangential curvature ${f(c[3] + c[4])} sagittal ${f(c[3] - c[4])} (Seidel ${f(-w222)}, 0); tilt ${f(c[1], 3)} ${f(c[2], 3)}; r^4 ${f(c[8], 2)}`);
}

// 4
{
  const sc = scope('parabola'), pose = mirrorPose(sc, col([0.1, 0, 0]));
  const th = Math.hypot(...pose.axisTheta), dir = pose.axisTheta.map(t => t / th);
  const x0 = focuserZero(sc, pose) + pose.focusShift;
  const tr = traceField(sc, pose, [0, 0], focuserZero(sc, pose));
  const W = opdMap(tr, pose, focalPoint(pose, [0, 0], x0));
  const c = fit(tr, W, rimOnly(tr), SEIDEL);
  const w131 = y ** 3 * th / (4 * sc.F ** 2) * nm;
  const along = c[6] * dir[0] + c[7] * dir[1], acrossC = -c[6] * dir[1] + c[7] * dir[0];
  console.log(`parabola, screw A +0.1 turn: axis error ${f(th * 3437.75, 2)}' along (${f(dir[0], 3)}, ${f(dir[1], 3)}); coma along it ${f(along)} across ${f(acrossC, 2)} (Seidel +${f(w131)})`);
  // Geometric spot 0.3 mm beyond focus: centroid relative to the chief ray's crossing, and the
  // direction of the optical axis's image (the primary's focus, beyond the diagonal).
  for (const dz of [0, 0.3, -0.3]) {
    const Q = focalPoint(pose, [0, 0], x0 + dz), sp = spotDiagram(tr, pose, Q);
    const cen = sp.reduce((a, p) => [a[0] + p[0] / sp.length, a[1] + p[1] / sp.length], [0, 0]);
    const chief = spotDiagram({ ...tr, clear: tr.clear.map((v, k) => k === (tr.L.length - 1) / 2 ? 1 : -1) }, pose, Q)[0];
    console.log(`  spot ${dz >= 0 ? '+' : ''}${dz} mm: centroid - chief = (${f((cen[0] - chief[0]) * 1000, 2)}, ${f((cen[1] - chief[1]) * 1000, 2)}) um; ` +
      `optical axis's image at (${f(-pose.axisTheta[0] * sc.F * 1000, 1)}, ${f(-pose.axisTheta[1] * sc.F * 1000, 1)}) um`);
  }
}

// 5
for (const mirror of ['parabola', 'sphere']) {
  const sc = scope(mirror), aligned = mirrorPose(sc, col()), pose = mirrorPose(sc, col([1, 0, 0]));
  const ref = focuserZero(sc, pose), tr = traceField(sc, pose, [0, 0], ref);
  let sx = 0, sy = 0, cnt = 0;
  forNodes(tr, (k, x, y) => { if (x * x + y * y < 0.4 * 0.4 && !(tr.clear[k] > 0)) { sx += x; sy += y; cnt++; } });
  const classic = pupilShadows(sc, pose, [0, 0]).shadow;
  // Best focus by the RMS wavefront, iterated from the collimated one.
  const best = p => bestFocus(traceField(sc, p, [0, 0], focuserZero(sc, p)), sc, defaultState().slots.A.eyepiece, p, [0, 0], focuserZero(sc, p), 1);
  const shift = best(pose) - best(aligned);
  console.log(`${mirror}, screw A +1 turn: obstruction centroid (${f(sx / cnt, 4)}, ${f(sy / cnt, 4)}), classic shadow (${f(classic[0], 4)}, ${f(classic[1], 4)}); ` +
    `best focus moved ${f(shift * 1000)} um (classic ${f(pose.focusShift * 1000)}); vignetted ${f(100 * pupilStats(tr, opdMap(tr, pose, focalPoint(pose, [0, 0], ref)), 1, sc).vignetted, 2)}%`);
}

// 6: the pupil shader's interpolation of the wavefront (Keys cubic convolution, as in
// js/gl/pupil_traced.js) between the 129-ray grid's rays, against a 257-ray trace: value errors,
// and slope errors as image displacement (slope / (D/2), arcsec), at the coarse cells' midpoints.
const keys = t => { const t2 = t * t, t3 = t2 * t; return [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2]; };
for (const [label, mirror, primary, dz] of [['sphere, -3 mm', 'sphere', [0, 0, 0], -3], ['sphere, screw A +2, +3 mm', 'sphere', [2, 0, 0], 3], ['parabola, screw A +2', 'parabola', [2, 0, 0], 0]]) {
  const sc = scope(mirror), pose = mirrorPose(sc, col(primary)), ref = focuserZero(sc, pose), Q = focalPoint(pose, [0, 0], ref + dz);
  const coarse = traceField(sc, pose, [0, 0], ref), fine = traceField(sc, pose, [0, 0], ref, 2 * GRID - 1);
  const Wc = opdMap(coarse, pose, Q), Wf = opdMap(fine, pose, Q), n = GRID, nf = 2 * GRID - 1;
  const at = (i, j) => Wc[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
  const cubic = (ci, cj) => {
    const i0 = Math.min(Math.floor(ci), n - 2), j0 = Math.min(Math.floor(cj), n - 2), wx = keys(ci - i0), wy = keys(cj - j0);
    let w = 0;
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) w += wx[a] * wy[b] * at(i0 + a - 1, j0 + b - 1);
    return w;
  };
  let maxV = 0, maxS = 0;
  const use = inside(fine, 1), h = 0.25; // slope by central difference over +-h fine spacings
  forNodes(fine, (k, x, yy, i, j) => {
    if (!use(k, x, yy) || i % 2 === 0 || j % 2 === 0 || i < 2 || j < 2 || i > nf - 3 || j > nf - 3) return;
    maxV = Math.max(maxV, Math.abs(cubic(i / 2, j / 2) - Wf[k]));
    const gx = (cubic((i + h) / 2, j / 2) - cubic((i - h) / 2, j / 2)) / (2 * h * fine.step), gy = (cubic(i / 2, (j + h) / 2) - cubic(i / 2, (j - h) / 2)) / (2 * h * fine.step);
    const fx = (Wf[k + 1] - Wf[k - 1]) / (2 * fine.step), fy = (Wf[k + nf] - Wf[k - nf]) / (2 * fine.step);
    maxS = Math.max(maxS, Math.hypot(gx - fx, gy - fy));
  });
  console.log(`interpolation (${label}): max error ${f(maxV, 2)} nm = ${f(maxV / 550, 4)} wave; max slope error ${f(maxS, 1)} nm/unit = ${f(maxS * 1e-6 / 75 / 4.848e-6, 3)}"; max slope ${f(maxSlopeTraced(coarse, Wc, 1), 0)} nm/unit`);
}

// 7
{
  const sc = scope('sphere'), pose = mirrorPose(sc, col([1, 0.3, 0], [0.2, 0, 0])), ref = focuserZero(sc, pose);
  let t0 = performance.now();
  for (let i = 0; i < 10; i++) traceField(sc, pose, [i, 0], ref);
  const tTrace = (performance.now() - t0) / 10;
  const tr = traceField(sc, pose, [0, 0], ref);
  t0 = performance.now();
  for (let i = 0; i < 20; i++) opdMap(tr, pose, focalPoint(pose, [0, 0], ref + i * 0.01));
  console.log(`timing: trace ${f(tTrace, 1)} ms, OPD for a new focus ${f((performance.now() - t0) / 20, 2)} ms (${GRID}^2 rays)`);
}
