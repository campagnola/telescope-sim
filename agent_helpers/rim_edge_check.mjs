// Edge of the traced clear aperture around the rim, as the PSF's pupil pass interpolates it
// (bilinear between rays): the radius where the interpolated edge distance crosses zero, by angle,
// for the 150/650 sphere with screw A +1. A rim scalloped at the ray spacing would diffract into
// spikes; the rim of the mirror is a circle (radius ~1 in pupil units).
// usage: node agent_helpers/rim_edge_check.mjs
import { defaultState } from '../js/state.js';
import { mirrorPose } from '../js/collimation.js';
import { traceField, focuserZero, HALF } from '../js/raytrace.js';

const sc = { ...defaultState().slots.A.scope, mirror: 'sphere', F: 650 };
const pose = mirrorPose(sc, { primary: [1, 0, 0], secondary: [0, 0, 0], secAxial: 0, secRotation: 0 });
pose.g = { ...pose.g, clipReach: 0 };
const tr = traceField(sc, pose, [0, 0], focuserZero(sc, pose));
const n = tr.n;
const edgeAt = (x, y) => {
  const cx = (x / HALF * 0.5 + 0.5) * (n - 1), cy = (y / HALF * 0.5 + 0.5) * (n - 1);
  const i = Math.min(Math.floor(cx), n - 2), j = Math.min(Math.floor(cy), n - 2), fx = cx - i, fy = cy - j;
  const v = (a, b) => tr.clear[(j + b) * n + i + a];
  return (v(0, 0) * (1 - fx) + v(1, 0) * fx) * (1 - fy) + (v(0, 1) * (1 - fx) + v(1, 1) * fx) * fy;
};
const radii = [];
for (let a = 0; a < 360; a += 0.25) {
  const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
  let lo = 0.9, hi = 1.05;
  for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (edgeAt(m * c, m * s) > 0) lo = m; else hi = m; }
  radii.push([a, lo]);
}
const rs = radii.map(r => r[1]), mean = rs.reduce((s, v) => s + v, 0) / rs.length;
console.log(`edge radius: mean ${mean.toFixed(5)} min ${Math.min(...rs).toFixed(5)} max ${Math.max(...rs).toFixed(5)}`);
console.log(radii.filter((_, k) => k % 8 === 0).slice(0, 24).map(([a, r]) => `${a}:${r.toFixed(4)}`).join(' '));
// Edge distance values of the rays near the rim along the +x axis, with the exact 1 - r.
const j0 = (n - 1) / 2;
const row = [];
for (let i = n - 12; i < n; i++) row.push(`${(-HALF + i * tr.step).toFixed(3)}:${tr.clear[j0 * n + i].toFixed(4)}`);
console.log(row.join(' '));
