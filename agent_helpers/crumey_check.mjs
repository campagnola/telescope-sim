// js/vision.js against numbers published in Crumey (2014, MNRAS 442, 2600). Crumey's own
// formulas there mostly use his two-branch (scotopic) fits; vision.js uses the full fits valid
// at all luminances (his eqs 25/28 and 39/40), so small differences are expected.
// usage: node agent_helpers/crumey_check.mjs
import { thresholdIncrement, pointThreshold, skyLuminance, surfaceMag, lux2mag, limitingMagnitude, eyepieceBackground } from '../js/vision.js';
import { derived } from '../js/optics.js';
import { ARCMIN } from '../js/units.js';

const row = (label, ours, his) => console.log(`${label.padEnd(46)} vision.js ${ours.toFixed(2).padStart(7)}   Crumey ${his.toFixed(2).padStart(7)}   diff ${(ours - his).toFixed(2)}`);

console.log('Naked eye, F = 1 (point source limit, eqs 53-55; large-target limit, eq 57; Ricco radius, eq 63):');
for (const mu of [20, 21, 21.83, 22]) {
  const B = skyLuminance(mu);
  row(`  mu ${mu}: point limit m0`, lux2mag(pointThreshold(B, 1)), mu === 21.83 ? 6.93 : mu < 21 ? 0.3834 * mu - 1.44 : 0.4260 * mu - 2.365);
  row(`  mu ${mu}: large-target limit mu_inf`, surfaceMag(thresholdIncrement(B, 1e3, 1)), 0.6864 * mu + 9.9325);
  if (mu >= 21) row(`  mu ${mu}: Ricco radius (arcmin)`, Math.sqrt(pointThreshold(B, 1) / thresholdIncrement(B, 1e3, 1) / Math.PI) / ARCMIN, 5.21 * mu - 76.2);
}

// Telescope of Fig. 13: 100 mm, transmittance 1/1.33, F_M F_T F = 3.77 / 1.33 (= sqrt2 x 2.0, the
// 'average' observer), eye pupil 7 mm; eq 69 (and the zero-background cut-off, eq 73).
console.log('\n100 mm telescope of Crumey Fig. 13 (eq 69; cut-off eq 73 = 12.70):');
const scope = { D: 100, F: 1000, secondary: 0, vanes: 0, vaneWidth: 0, reflectivity: 1 };
const observer = { pupil: 7, skill: 'average' };
for (const M of [25, 50, 100, 200]) for (const mu of [18, 20, 22]) {
  const eyepiece = { f: scope.F / M, afov: 50, fieldStop: null, transmission: 1 / 1.33 };
  const sky = { sqm: mu, transparency: 0 };
  const d = derived(scope, eyepiece, observer);
  const dmin = Math.min(d.exitPupil, 7), dmax = Math.max(d.exitPupil, 7);
  const eq69 = 0.426 * mu - 2.365 + 5 * Math.log10(100 / dmax) - 2.131 * Math.log10(dmin / 7) - 1.435 * Math.log10(1.33) - 2.5 * Math.log10(3.77 / 1.33);
  const Ba = eyepieceBackground(sky, d, scope, eyepiece, observer);
  row(`  x${M} mu ${mu} (B_a ${Ba.toExponential(1)})`, limitingMagnitude(d, scope, eyepiece, observer, sky, Ba), Ba > 1e-5 ? eq69 : 12.70);
}

// Herschel's 18.7-inch at x157 (section 3.3, eq 89): threshold surface brightness against target
// area alpha (arcmin^2); exit pupil 3.03 mm, eye pupil 5.08 mm, F_t 1.6, F 2.36, sky 21.83.
console.log('\nHerschel, x157 (eq 89):');
const B = skyLuminance(21.83), Ba = (3.03 / 5.08) ** 2 * B / 1.6, phi = Math.SQRT2 * 2.36;
for (const alpha of [0.1, 1, 10, 100, 1000]) {
  const A = 157 ** 2 * alpha * ARCMIN ** 2;
  const C = thresholdIncrement(Ba, A, phi) / Ba;
  row(`  alpha ${alpha} arcmin^2: mu_lim`, 21.83 - 2.5 * Math.log10(C), 23.18 - 4.167 * Math.log10(0.468 * alpha ** -0.6 + 1));
}
