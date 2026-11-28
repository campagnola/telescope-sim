import { mirrorPose, vignettingMask, traceLaser } from '../js/collimation.js';
const scope = { D: 150, F: 600, secondary: 42 };
const col0 = { primary: [0, 0, 0], secondary: [0, 0, 0], secAxial: 0, secRotation: 0 };
for (const [name, col] of [['perfect', col0], ['primary A +0.25 turn', { ...col0, primary: [0.25, 0, 0] }],
  ['secondary axial +2mm', { ...col0, secAxial: 2 }], ['secondary screw A +0.5', { ...col0, secondary: [0.5, 0, 0] }], ['sec rot 5deg', { ...col0, secRotation: 5 }]]) {
  const pose = mirrorPose(scope, col);
  const vm = vignettingMask(scope, pose);
  const L = traceLaser(scope, pose, [0, 0]);
  console.log(name.padEnd(24), 'axisTheta(arcmin)', pose.axisTheta.map(t => (t * 3437.7).toFixed(2)).join(','), 'vignetted samples', vm.blocked,
    'laser primary', L.onPrimary?.map(v => v.toFixed(2)).join(','), 'face', L.onFace?.map(v => v.toFixed(2)).join(','), L.missedSecondary ? 'MISS' : '');
}
