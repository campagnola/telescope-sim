import { wavefront, wavefrontStats, bestFocusSA, spectralWeights, WAVELENGTHS } from '../js/optics.js';
const base = { scope: { D: 150, F: 600, mirror: 'sphere', K: 0, secondary: 35, vanes: 4, vaneWidth: 1, comaCorrector: false,
  errors: { astig: 0, astigAngle: 0, pinch: 0, pinchAngle: 0, zone: 0, zoneR: 0.7, edge: 0 } },
  eyepiece: { f: 10, afov: 52, astT: 0, astS: 0 }, focus: 0 };
const s = structuredClone(base);
let wf = wavefront(s, [0, 0], [0, 0]); console.log('w040 waves', wf.w040 / 550, 'paraxial', wavefrontStats(wf, 1, 0));
s.focus = bestFocusSA(s.scope); wf = wavefront(s, [0, 0], [0, 0]); console.log('best focus mm', s.focus, wavefrontStats(wf, 1, 0));
const p = structuredClone(base); p.scope.mirror = 'parabola';
console.log('150/600 parabola: coma at 0.5 deg', wavefrontStats(wavefront(p, [600 * Math.tan(0.5 * Math.PI / 180), 0], [0, 0]), 1, 0));
const s8 = structuredClone(base); s8.scope.F = 1200; s8.focus = bestFocusSA(s8.scope);
console.log('150 f/8 sphere best', wavefrontStats(wavefront(s8, [0, 0], [0, 0]), 1, 0));
console.log(JSON.stringify(spectralWeights(WAVELENGTHS.sparse)));
