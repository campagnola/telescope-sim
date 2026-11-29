// Newtonian collimation geometry (mm). Tube axis = +z (toward the sky), primary vertex at the
// origin, focuser on the +x side with its axis along +x through the nominal secondary center.
// The eyepiece/tool view looks down the focuser (-x) with right = +y and up = +z.

import { DEG } from './units.js';
import { add, sub, mul, dot, cross, norm } from './vec3.js';

export const PRIMARY_PITCH = 0.7;    // mm per turn of a primary collimation screw
export const SECONDARY_PITCH = 0.5;  // mm per turn of a secondary tilt screw
const SCREW_ANGLES = [90, 210, 330].map(a => a * DEG);

/** Rotate v about unit axis k by angle (Rodrigues). */
function rotate(v, k, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}
/** Rotate by a rotation vector (axis * angle). */
function rotvec(v, w) {
  const ang = Math.hypot(...w);
  return ang < 1e-12 ? v : rotate(v, mul(w, 1 / ang), ang);
}

export function tubeGeometry(scope) {
  const Rt = scope.D / 2 + 15;          // tube inner radius
  const hf = Rt + 70;                    // focal plane distance from the tube axis
  const zs = scope.F - hf;               // nominal secondary center / focuser axis height
  return {
    Rt, hf, zs,
    xDrawtube: Rt + 8, rDrawtube: 25,    // bottom of the 2" drawtube
    xToolBottom: Rt + 18, rTool: 15.5,   // bottom of the cheshire / sight tube (1.25")
    xEye: hf + 30, rPeep: 1.5,           // peephole
    holderLen: scope.secondary * 0.9,
    zTop: scope.F + scope.D * 0.6,      // tube opening
    vaneInner: scope.secondary * 0.45, vaneHalfHeight: 10, // vanes: boxes from the hub to the wall
    // Three mirror clips: reach in from the rim, half width, angles in the mirror's frame.
    clipReach: 4, clipHalfWidth: 6, clipAngles: [150, 270, 30].map(a => a * DEG),
  };
}

/**
 * Pose of the mirrors for the current screw settings.
 * col: { primary: [turns x3], secondary: [turns x3], secAxial: mm, secRotation: deg }
 */
export function mirrorPose(scope, col) {
  const g = tubeGeometry(scope);
  const b = scope.secondary;

  // Primary: three screws at radius rp push the mirror up (+z).
  const rp = 0.35 * scope.D;
  const pts = SCREW_ANGLES.map((a, i) => [rp * Math.cos(a), rp * Math.sin(a), col.primary[i] * PRIMARY_PITCH]);
  const nrm = norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
  const a = nrm[2] < 0 ? mul(nrm, -1) : nrm; // primary optical axis
  const V = [0, 0, (pts[0][2] + pts[1][2] + pts[2][2]) / 3]; // mirror vertex, lifted by the screws

  // Secondary: holder rotated by psi about z; tilt screws push the holder top down (-z) at their
  // positions, pivoting about the holder top; common-mode extension moves the holder down.
  const psi = col.secRotation * DEG;
  const rs = 0.35 * b;
  let w = [0, 0, 0];
  SCREW_ANGLES.forEach((ang, i) => {
    const th = ang + psi, s = col.secondary[i] * SECONDARY_PITCH;
    w = add(w, mul([-Math.sin(th), Math.cos(th), 0], s / rs));
  });
  const common = -(col.secondary[0] + col.secondary[1] + col.secondary[2]) / 3 * SECONDARY_PITCH;
  const zc = g.zs + col.secAxial + common;
  const pivot = [0, 0, zc + g.holderLen];
  const s2 = Math.SQRT1_2;
  const base = { n: [s2, 0, -s2], u: [s2, 0, s2], v: [0, 1, 0] }; // normal, major, minor axes
  const zrot = x => rotate(x, [0, 0, 1], psi);
  const n = rotvec(zrot(base.n), w), u = rotvec(zrot(base.u), w), v = rotvec(zrot(base.v), w);
  const C = add(pivot, rotvec(sub([0, 0, zc], pivot), w));
  // Standard offset: the outline is slid along its own plane toward the primary and away from
  // the focuser by minor/(4 f-ratio), so the on-axis cone is centered on it.
  const Ce = sub(C, mul(u, Math.SQRT2 * b / (4 * scope.F / scope.D)));

  // Primary focus reflected by the secondary: its offset from the focuser axis gives the field
  // angle of the eyepiece axis relative to the optical axis, and its distance along the axis
  // the shift of focus (mm, + = outward).
  const Pf = add(V, mul(a, scope.F));
  const Pf2 = sub(Pf, mul(n, 2 * dot(sub(Pf, C), n)));
  const axisTheta = [-Pf2[1] / scope.F, -(Pf2[2] - g.zs) / scope.F]; // eyepiece frame (y, z)
  return { g, a, V, C, Ce, n, u, v, b, axisTheta, focusShift: Pf2[0] - g.hf, zVane: C[2] + g.holderLen };
}

/** Reflect point p across the secondary plane. */
export function mirrorPoint(p, pose) { return sub(p, mul(pose.n, 2 * dot(sub(p, pose.C), pose.n))); }

function inEllipse(p, pose) {
  const r = sub(p, pose.Ce);
  const x = dot(r, pose.u) / (pose.b * Math.SQRT2 / 2), y = dot(r, pose.v) / (pose.b / 2);
  return x * x + y * y <= 1;
}

/**
 * Whether each pupil sample's light reaches the eyepiece-axis image, i.e. hits the secondary
 * on its way to focus. Returns res x res values over pupil coords [-1, 1]^2 in the eyepiece
 * frame (pupil right = tube +y, pupil up = tube +x after the diagonal).
 */
export function vignettingMask(scope, pose, res = 96) {
  const out = new Float32Array(res * res);
  // Image point (before the secondary) of the star centered in the eyepiece.
  const I = mirrorPoint(focalPoint(pose, [0, 0], pose.g.hf), pose);
  let blocked = 0;
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const py = (2 * (i + 0.5) / res - 1) * scope.D / 2, px = (2 * (j + 0.5) / res - 1) * scope.D / 2;
    const P = add(pose.V, [px, py, (px * px + py * py) / (4 * scope.F)]);
    const dir = sub(I, P);
    const t = dot(sub(pose.C, P), pose.n) / dot(dir, pose.n);
    const hit = add(P, mul(dir, t));
    const ok = t > 0 && t < 1 && inEllipse(hit, pose);
    out[j * res + i] = ok ? 1 : 0;
    if (!ok && Math.hypot(px, py) <= scope.D / 2) blocked++;
  }
  return { mask: out, res, blocked };
}

/** Point of the observing plane at focuser position x for focal-plane position fieldMM (eyepiece frame). */
export function focalPoint(pose, fieldMM, x) { return [x, fieldMM[0], pose.g.zs + fieldMM[1]]; }

/**
 * Direction toward the star whose chief ray (reflected at the primary's vertex) meets point Q
 * beyond the secondary.
 */
export function starDirection(pose, Q) {
  const r = norm(sub(mirrorPoint(Q, pose), pose.V)); // chief ray after the primary, unfolded
  return sub(mul(pose.a, 2 * dot(r, pose.a)), r);
}

/**
 * Centers of the secondary's shadow and of the spider's hub on the primary, in normalized pupil
 * coordinates, for the star imaged at focal-plane position fieldMM (eyepiece frame). The star's
 * light arrives along its direction, so the shadows move with it.
 */
export function pupilShadows(scope, pose, fieldMM) {
  const s = starDirection(pose, focalPoint(pose, fieldMM, pose.g.hf));
  const onPupil = p => {
    const t = (p[2] - pose.V[2]) / s[2];
    return [(p[1] - s[1] * t) / (scope.D / 2), (p[0] - s[0] * t) / (scope.D / 2)];
  };
  return { shadow: onPupil(pose.Ce), hub: onPupil([0, 0, pose.zVane]) };
}

/**
 * Trace a laser collimator beam. Returns the hit point on the primary (mm, relative to the
 * mirror center in the mirror frame) and the return-beam offset on the laser face (y, z mm).
 */
export function traceLaser(scope, pose, laserTilt) {
  const g = pose.g;
  let p = [g.xEye, 0, g.zs];
  let d = norm([-1, laserTilt[0], laserTilt[1]]);
  const reflectAt = (pt, dir) => {
    const t = dot(sub(pose.C, pt), pose.n) / dot(dir, pose.n);
    const hit = add(pt, mul(dir, t));
    return { hit, ok: t > 0 && inEllipse(hit, pose), dir: sub(dir, mul(pose.n, 2 * dot(dir, pose.n))) };
  };
  const r1 = reflectAt(p, d);
  if (!r1.ok) return { missedSecondary: true };
  // Primary: sphere of radius 2F centered on its axis (adequate near the vertex).
  const Rc = 2 * scope.F, cc = add(pose.V, mul(pose.a, Rc));
  const oc = sub(r1.hit, cc), bq = dot(r1.dir, oc), cq = dot(oc, oc) - Rc * Rc;
  const t = -bq + Math.sqrt(bq * bq - cq); // ray starts inside the sphere of curvature
  const hitP = add(r1.hit, mul(r1.dir, t));
  const nP = norm(sub(cc, hitP));
  const dir2 = sub(r1.dir, mul(nP, 2 * dot(r1.dir, nP)));
  // Hit position in the primary frame: project onto the plane perpendicular to its axis.
  const ex = norm(cross([0, 1, 0], pose.a)), ey = cross(pose.a, ex);
  const onPrimary = [dot(hitP, ex), dot(hitP, ey)];
  const r2 = reflectAt(hitP, dir2);
  if (!r2.ok) return { onPrimary, missedReturn: true };
  const tf = (g.xEye - r2.hit[0]) / r2.dir[0];
  const face = add(r2.hit, mul(r2.dir, tf));
  return { onPrimary, onFace: [face[1], face[2] - g.zs] };
}

/** Screw settings of a perfectly collimated telescope. */
export function alignedCollimation() {
  return { primary: [0, 0, 0], secondary: [0, 0, 0], secAxial: 0, secRotation: 0 };
}

export function randomMisalignment(scale = 1) {
  const r = () => (Math.random() * 2 - 1) * scale;
  return {
    primary: [r() * 1.5, r() * 1.5, r() * 1.5], secondary: [r() * 0.8, r() * 0.8, r() * 0.8],
    secAxial: r() * 3, secRotation: r() * 6,
  };
}
