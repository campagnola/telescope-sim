// Traced wavefront minus the classic one (in the traced frame and sign) for the 150/650 sphere with
// screw A +1 at focuser +400 um: low-order fit of the difference (piston, tilt, defocus,
// astigmatism, coma, spherical) and the residual's RMS and largest value, i.e. whether the traced
// wavefront carries any fine structure beyond smooth low-order differences.
// usage: node agent_helpers/wavefront_residual_check.mjs
import { defaultState, opticsState } from '../js/state.js';
import { mirrorPose } from '../js/collimation.js';
import { traceField, pupilWave, focuserZero, forNodes, fit, inside } from '../js/raytrace.js';
import { wavefront, evalWavefront } from '../js/optics.js';

const state = defaultState(), s = state.slots.A;
Object.assign(s.scope, { mirror: 'sphere', F: 650 });
s.collimation.primary = [1, 0, 0];
s.defocus = 0.4;
const o = opticsState(state), pose = mirrorPose(o.scope, o.collimation), ref = focuserZero(o.scope, pose);
const tr = traceField(o.scope, pose, [0, 0], ref);
const Wt = pupilWave(tr, o.scope, o.eyepiece, pose, [0, 0], ref + o.defocus);
const wf = wavefront(o, [0, 0], pose.axisTheta), diff = new Float64Array(Wt.length);
forNodes(tr, (k, x, y) => { diff[k] = Wt[k] + evalWavefront(wf, -x, -y); });
const use = inside(tr, 1), names = ['piston', 'tilt x', 'tilt y', 'defocus', 'astig 0', 'astig 45', 'coma x', 'coma y', 'spherical', '5th sph', '5th coma x'];
const basis = (x, y) => { const r2 = x * x + y * y; return [1, x, y, r2, x * x - y * y, 2 * x * y, r2 * x, r2 * y, r2 * r2, r2 * r2 * r2, r2 * r2 * x]; };
const c = fit(tr, diff, use, basis);
let ss = 0, max = 0, cnt = 0;
forNodes(tr, (k, x, y) => {
  if (!use(k, x, y)) return;
  const b = basis(x, y), r = diff[k] - b.reduce((sum, v, i) => sum + v * c[i], 0);
  ss += r * r; max = Math.max(max, Math.abs(r)); cnt++;
});
console.log('traced - classic (nm): ' + names.map((n, i) => `${n} ${c[i].toFixed(1)}`).join(', '));
console.log(`residual after these terms: RMS ${Math.sqrt(ss / cnt).toFixed(3)} nm, max ${max.toFixed(3)} nm`);
