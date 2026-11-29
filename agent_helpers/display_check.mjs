// Checks of the display mapping (js/display.js) on a CPU image grid, for several telescopes:
//  1. Uniform discs from 2 x 2 px to 2 degrees apparent, at the observer's threshold for their
//     size (vision.js thresholdIncrement), shown through the extended-light gain: their visibility
//     to the screen viewer should be 1 (the observer's visibility of the disc, with the same
//     square-pool measure, is printed too).
//  2. Stars at the point-source threshold, as Gaussian images of FWHM 1 to 16 px, shown with their
//     star gain: their visibility to the screen viewer should equal the observer's, which is 1 for
//     images within the eye's summation area and less for larger (blurred) ones.
//  3. Halo: a star shown through the extended-light gain instead (as a frequency-dependent gain for
//     all light would show it): its light outside the star image, as a fraction of its peak.
// usage: node agent_helpers/display_check.mjs
import { displayMapping, extendedGain } from '../js/display.js';
import { thresholdIncrement, pointThreshold, eyepieceFieldFactor, eyepieceBackground } from '../js/vision.js';
import { derived } from '../js/optics.js';
import { DEG } from '../js/units.js';

const n = 512; // grid (px)

/** In-place 2D FFT of re, im (n x n, n a power of 2); sign -1 forward, +1 inverse (unscaled). */
function fft2(re, im, sign) {
  const line = (get, set) => {
    const r = new Float64Array(n), i = new Float64Array(n);
    for (let k = 0; k < n; k++) [r[k], i[k]] = get(k);
    for (let a = 1, b = 0; a < n; a++) { // bit reversal
      let bit = n >> 1;
      for (; b & bit; bit >>= 1) b ^= bit;
      b ^= bit;
      if (a < b) { [r[a], r[b]] = [r[b], r[a]]; [i[a], i[b]] = [i[b], i[a]]; }
    }
    for (let len = 2; len <= n; len *= 2) {
      const ang = sign * 2 * Math.PI / len;
      for (let s = 0; s < n; s += len) for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const a = s + k, b = a + len / 2;
        const tr = r[b] * wr - i[b] * wi, ti = r[b] * wi + i[b] * wr;
        r[b] = r[a] - tr; i[b] = i[a] - ti; r[a] += tr; i[a] += ti;
      }
    }
    for (let k = 0; k < n; k++) set(k, r[k], i[k]);
  };
  for (let y = 0; y < n; y++) line(k => [re[y * n + k], im[y * n + k]], (k, a, b) => { re[y * n + k] = a; im[y * n + k] = b; });
  for (let x = 0; x < n; x++) line(k => [re[k * n + x], im[k * n + x]], (k, a, b) => { re[k * n + x] = a; im[k * n + x] = b; });
}

/** Image shown through the extended-light gain (display levels). */
function showExtended(img, pools) {
  const re = Float64Array.from(img), im = new Float64Array(n * n);
  fft2(re, im, -1);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const g = extendedGain(pools, (x < n / 2 ? x : x - n) / n, (y < n / 2 ? y : y - n) / n);
    re[y * n + x] *= g / (n * n); im[y * n + x] *= g / (n * n);
  }
  fft2(re, im, 1);
  return re;
}

/**
 * Largest ratio, over square pools centred on the grid centre (a pixel corner), of the pooled mean
 * (pixels weighted by their overlap with the pool) to the pool's threshold.
 */
function visibility(img, side, thresholds) {
  let v = 0;
  side.forEach((L, k) => {
    const lo = n / 2 - L / 2, hi = n / 2 + L / 2;
    const overlap = i => Math.max(0, Math.min(i + 1, hi) - Math.max(i, lo));
    let s = 0;
    for (let y = Math.floor(lo); y < Math.ceil(hi); y++) for (let x = Math.floor(lo); x < Math.ceil(hi); x++) s += img[y * n + x] * overlap(x) * overlap(y);
    v = Math.max(v, s / (L * L) / thresholds[k]);
  });
  return v;
}

const erf = x => { const t = 1 / (1 + 0.3275911 * Math.abs(x)); return Math.sign(x) * (1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x)); };

const configs = [
  ['150/600, 10 mm, SQM 21', { D: 150, F: 600, secondary: 42, vanes: 4, vaneWidth: 1, reflectivity: 0.9 }, 10, 21],
  ['300/1500, 15 mm, SQM 21', { D: 300, F: 1500, secondary: 70, vanes: 4, vaneWidth: 1.5, reflectivity: 0.9 }, 15, 21],
  ['150/600, 10 mm, SQM 18', { D: 150, F: 600, secondary: 42, vanes: 4, vaneWidth: 1, reflectivity: 0.9 }, 10, 18],
];
const observer = { pupil: 6, skill: 'average' };
for (const [label, scope, f, sqm] of configs) {
  const eyepiece = { f, afov: 50, fieldStop: null, transmission: 0.95 };
  const sky = { sqm, transparency: 0.2 };
  const d = derived(scope, eyepiece, observer);
  const N = 768, p = d.tfov / N, phi = eyepieceFieldFactor(observer);
  const Ba = eyepieceBackground(sky, d, scope, eyepiece, observer);
  const m = displayMapping({ Ba, phi, sky: Ba, pixelRad: p, mag: d.mag, pxCss: 824 / N, poolMax: n, brightness: 1 });
  const { side, obs, view, scale } = m.pools;
  const toDisplayCd = img => img.map(v => v / scale);
  console.log(`\n== ${label}: x${d.mag.toFixed(0)}, pixel ${(p * d.mag / DEG * 60).toFixed(2)}' apparent, eye adapted to ${Ba.toExponential(2)} cd/m^2, sky shown at level ${m.level.toFixed(4)}`);
  console.log('  thresholds per pool (eyepiece cd/m^2 | display cd/m^2): ' + side.map((L, k) => `${L}px ${obs[k].toExponential(1)}|${view[k].toPrecision(2)}`).join('  '));
  // 1. Discs at threshold.
  for (const diamDeg of [0, 0.25, 0.5, 1, 2]) {
    const r = Math.max(0.75, diamDeg * DEG / (p * d.mag) / 2); // px; at least the 2 x 2 px about the centre
    const img = new Float64Array(n * n);
    let area = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) <= r) { img[y * n + x] = 1; area++; }
    const amp = thresholdIncrement(Ba, area * (p * d.mag) ** 2, phi);
    const eyepieceImg = img.map(v => v * amp);
    const shown = toDisplayCd(showExtended(eyepieceImg, m.pools));
    console.log(`  disc ${(2 * r * p * d.mag / DEG).toFixed(2)} deg (${area} px) at threshold: observer visibility ${visibility(eyepieceImg, side, obs).toFixed(2)}, screen viewer ${visibility(shown, side, view).toFixed(2)}`);
  }
  // 2. Stars at threshold with Gaussian images; 3. the halo of the frequency-dependent gain.
  const E = pointThreshold(Ba, phi), omega = (p * d.mag) ** 2, peakL = E / omega; // luminance of the star's light in one pixel
  for (const fwhm of [1, 2, 4, 8, 16]) {
    const s = fwhm / 2.3548;
    const box = L => erf(L / 2 / (Math.SQRT2 * s)) ** 2;
    const star = new Float64Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const fx = 0.5 * (erf((x + 1 - n / 2) / (Math.SQRT2 * s)) - erf((x - n / 2) / (Math.SQRT2 * s)));
      const fy = 0.5 * (erf((y + 1 - n / 2) / (Math.SQRT2 * s)) - erf((y - n / 2) / (Math.SQRT2 * s)));
      star[y * n + x] = peakL * fx * fy;
    }
    // Pools are centred between pixels n/2 - 1 and n/2; the star is centred on that corner.
    const gain = m.starGain(side.map(box));
    const shownStar = toDisplayCd(star.map(v => v * gain));
    const viaFreq = showExtended(star, m.pools).map(v => v / gain); // in the star's luminance as the star gain shows it
    // Halo: light beyond 3 FWHM, relative to the star's own peak, both shown as the star gain would show the star.
    let haloMax = 0, haloSum = 0, total = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = viaFreq[y * n + x];
      total += v;
      if (Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) > 3 * fwhm) { haloMax = Math.max(haloMax, v); haloSum += v; }
    }
    const peak = star.reduce((a, v) => Math.max(a, v), 0);
    console.log(`  star FWHM ${fwhm} px at threshold: observer visibility ${visibility(star, side, obs).toFixed(2)}, screen viewer ${visibility(shownStar, side, view).toFixed(2)} (gain ${(gain / m.dc).toFixed(3)} x uniform)` +
      ` | via the frequency gain: halo beyond 3 FWHM peaks at ${(haloMax / peak * 100).toFixed(1)}% of the star's peak, holds ${(haloSum / total * 100).toFixed(0)}% of its light`);
  }
}
