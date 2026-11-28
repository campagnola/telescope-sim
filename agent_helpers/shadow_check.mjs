// Shadow centers and focus shift for a few collimation states (150/650 sphere).
// usage: node agent_helpers/shadow_check.mjs
import { mirrorPose, pupilShadows, alignedCollimation } from '../js/collimation.js';
const scope = { D: 150, F: 650, secondary: 42, mirror: 'sphere' };
const fmt = v => v.map(x => x.toFixed(4)).join(', ');
for (const [label, col] of [
  ['aligned', alignedCollimation()],
  ['primary A +1', { ...alignedCollimation(), primary: [1, 0, 0] }],
  ['primary B +1', { ...alignedCollimation(), primary: [0, 1, 0] }],
  ['secondary bolt +2 mm', { ...alignedCollimation(), secAxial: 2 }],
]) {
  const pose = mirrorPose(scope, col);
  const on = pupilShadows(scope, pose, [0, 0]);
  const edge = pupilShadows(scope, pose, [0, 3]); // 3 mm up the focal plane (~16')
  console.log(`${label.padEnd(22)} axisTheta ${fmt(pose.axisTheta.map(t => t * 3437.75))}' focusShift ${(pose.focusShift * 1000).toFixed(0)} um` +
    `  shadow ${fmt(on.shadow)} hub ${fmt(on.hub)} | field +3 mm up: shadow ${fmt(edge.shadow)}`);
}
