// Fit of the long-exposure Kolmogorov seeing profile (MTF exp(-3.44 (lambda f / r0)^(5/3))) by a
// mixture of three Gaussians: weights and standard deviations (in FWHM), matching the encircled
// energy from 0.1 to 10 FWHM. The mixture is separable in x and y, so the energy of a star's image
// inside a square follows from 1D error functions (gl/eyepiece.js BOXES_FS).
// usage: node agent_helpers/kolmogorov_fit.mjs
function j0(x) {
  if (x < 12) {
    let term = 1, sum = 1;
    for (let k = 1; k < 80; k++) { term *= -(x * x / 4) / (k * k); sum += term; if (Math.abs(term) < 1e-17) break; }
    return sum;
  }
  let P = 1, Q = 0, t = 1;
  for (let k = 1; k < 12; k++) {
    t *= -((2 * k - 1) ** 2) / (k * 8 * x);
    if (k % 2) Q += (k % 4 === 1 ? 1 : -1) * t; else P += (k % 4 === 2 ? -1 : 1) * t;
  }
  const w = x - Math.PI / 4;
  return Math.sqrt(2 / (Math.PI * x)) * (P * Math.cos(w) - Q * Math.sin(w));
}
// Profile P(theta) (theta in lambda / r0) by Hankel transform with u = t^3, Simpson.
function profile(theta) {
  const tMax = 2.2, n = 20000, h = tMax / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const t = i * h, u = t ** 3;
    s += Math.exp(-3.44 * t ** 5) * j0(2 * Math.PI * u * theta) * u * 3 * t * t * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
  }
  return 2 * Math.PI * s * h / 3;
}
const FWHM = 0.9755; // lambda / r0 (agent_helpers/seeing_halo.mjs)
// Encircled energy at radii r (in FWHM) by integrating the profile.
const radii = [], ee = [];
{
  const dr = 0.01, rMax = 10;
  let acc = 0, prev = profile(0) * 0;
  for (let i = 1; i <= rMax / dr; i++) {
    const r = i * dr, p = profile(r * FWHM) * 2 * Math.PI * r * FWHM * FWHM;
    acc += 0.5 * (p + prev) * dr; prev = p;
    if (i % 5 === 0) { radii.push(r); ee.push(acc); }
  }
}
const mixEE = (w, s, r) => w.reduce((a, wi, i) => a + wi * (1 - Math.exp(-r * r / (2 * s[i] * s[i]))), 0);
// Grid over the three sigmas; weights by least squares with sum 1 (two free weights).
let best = { err: Infinity };
for (let s0 = 0.30; s0 <= 0.50; s0 += 0.005) for (let s1 = 0.5; s1 <= 1.5; s1 += 0.02) for (let s2 = 1.5; s2 <= 6; s2 += 0.1) {
  const s = [s0, s1, s2];
  // Minimize sum (EE - g0 - w1 (g1 - g0) - w2 (g2 - g0))^2 with gi = component i's EE.
  let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
  radii.forEach((r, k) => {
    const g = s.map(si => 1 - Math.exp(-r * r / (2 * si * si)));
    const y = ee[k] - g[0], x1 = g[1] - g[0], x2 = g[2] - g[0];
    a11 += x1 * x1; a12 += x1 * x2; a22 += x2 * x2; b1 += x1 * y; b2 += x2 * y;
  });
  const det = a11 * a22 - a12 * a12, w1 = (b1 * a22 - b2 * a12) / det, w2 = (a11 * b2 - a12 * b1) / det;
  const w = [1 - w1 - w2, w1, w2];
  if (w.some(v => v < 0)) continue;
  const err = Math.max(...radii.map((r, k) => Math.abs(mixEE(w, s, r) - ee[k])));
  if (err < best.err) best = { err, w, s };
}
console.log(`Kolmogorov EE at 0.5, 1, 2, 5, 10 FWHM: ${[0.5, 1, 2, 5, 10].map(r => ee[radii.findIndex(x => x >= r - 1e-9)].toFixed(4)).join(' ')}`);
console.log(`3-Gaussian mixture: weights ${best.w.map(v => v.toFixed(4)).join(', ')}, sigma/FWHM ${best.s.map(v => v.toFixed(3)).join(', ')}; max EE error ${best.err.toFixed(4)}`);
console.log(`single Gaussian (sigma = FWHM / 2.3548): max EE error ${Math.max(...radii.map((r, k) => Math.abs(1 - Math.exp(-r * r / (2 / 2.3548 ** 2)) - ee[k]))).toFixed(4)}`);
