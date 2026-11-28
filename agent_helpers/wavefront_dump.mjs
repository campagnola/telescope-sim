// Wavefront coefficients at the view centre for a collimation state and focuser positions.
// usage: node agent_helpers/wavefront_dump.mjs
import { defaultState, opticsState } from '../js/state.js';
import { wavefront, wavefrontStats } from '../js/optics.js';
import { mirrorPose } from '../js/collimation.js';
const state = defaultState();
const s = state.slots.A;
Object.assign(s.scope, { mirror: 'parabola', F: 650 });
s.eyepiece.f = 5;
s.collimation.primary = [1, 0, 0];
const pose = mirrorPose(s.scope, s.collimation);
for (const dz of [-0.592, 0.208, 1.008]) {
  s.defocus = dz;
  const o = opticsState(state);
  const wf = wavefront(o, [0, 0], pose.axisTheta);
  console.log(dz, JSON.stringify({ focus: o.focus, w020: wf.w020, w040: wf.w040, coma: wf.coma, astig: wf.astig }), wavefrontStats(wf, 1, 0.28).rms.toFixed(3));
}
