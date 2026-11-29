// Galaxy visibility from the simulator's photometry and vision model (js/vision.js, Crumey 2014):
//  1. Surface brightness of each galaxy image (its pixels, scale and catalogue V): core box means,
//     half-light area and mean, and a check against RC3 photometry.
//  2. For several telescopes: the eye's adaptation, and the observer's visibility of each galaxy
//     in two ways: with the display's measure (display.js: largest ratio of the mean luminance in a
//     square pool centred on the core (brightest 30" box) to the threshold for the pool's area, pools of 1, 2,
//     4, ... render pixels of a 768 px view), and by Crumey's method for M33 (the brightest area
//     alpha against the threshold for that area, best alpha), as a magnitude margin.
//  3. The sky brightness (SQM) at which each galaxy is just visible in the 150 mm.
// The source images are not blurred by the PSF or seeing here (pools of a few pixels or more are
// little affected).
// usage: node agent_helpers/galaxy_visibility.mjs
import fs from 'node:fs';
import { decodeGray16 } from '../js/png16.js';
import { OBJECTS } from '../js/objects.js';
import { derived } from '../js/optics.js';
import { starIlluminance, eyepieceBackground, adaptationLuminance, thresholdIncrement, eyepieceFieldFactor, pooledMoments, surfaceMag } from '../js/vision.js';
import { ARCSEC, ARCMIN } from '../js/units.js';

function halfToFloat(h) {
  const e = (h >> 10) & 0x1f, m = h & 0x3ff, s = h & 0x8000 ? -1 : 1;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

// ---- 1. Galaxy surface brightness from the images ----------------------------------------
const galaxies = {};
for (const key of ['m51', 'm81', 'm104']) {
  const obj = OBJECTS[key];
  const buf = fs.readFileSync(obj.image.url);
  const { width: W, height: H, values } = await decodeGray16(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const v = Float64Array.from(values, halfToFloat);
  const S = v.reduce((a, b) => a + b, 0), s = obj.image.scale;
  const mu = val => obj.mag - 2.5 * Math.log10(val / (S * s * s)); // mag/arcsec^2 of a pixel value
  // Summed-area table: box sums.
  const sat = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sat[(y + 1) * (W + 1) + x + 1] = v[y * W + x] + sat[y * (W + 1) + x + 1] + sat[(y + 1) * (W + 1) + x] - sat[y * (W + 1) + x];
  const boxSum = (x0, y0, b) => sat[(y0 + b) * (W + 1) + x0 + b] - sat[y0 * (W + 1) + x0 + b] - sat[(y0 + b) * (W + 1) + x0] + sat[y0 * (W + 1) + x0];
  /** Largest mean over boxes of side `arcsec`, and the centre (px) of that box. */
  const boxMax = arcsec => {
    const b = Math.max(1, Math.round(arcsec / s));
    let best = { mean: -Infinity };
    for (let y = 0; y + b <= H; y++) for (let x = 0; x + b <= W; x++) {
      const mean = boxSum(x, y, b) / (b * b);
      if (mean > best.mean) best = { mean, c: [x + b / 2, y + b / 2] };
    }
    return best;
  };
  const core = boxMax(30).c;
  /** Mean value in the square of side `arcsec` centred on the core (clipped to the image). */
  const centred = arcsec => {
    const b = Math.min(W, H, Math.max(1, Math.round(arcsec / s)));
    const x0 = Math.min(W - b, Math.max(0, Math.round(core[0] - b / 2))), y0 = Math.min(H - b, Math.max(0, Math.round(core[1] - b / 2)));
    return boxSum(x0, y0, b) / (b * b);
  };
  const sorted = Float64Array.from(v).sort().reverse();
  const cum = new Float64Array(sorted.length);
  sorted.reduce((a, x, i) => (cum[i] = a + x), 0);
  const pxArcmin2 = s * s / 3600;
  const enclosed = alpha => { const n = Math.min(sorted.length, Math.max(1, Math.round(alpha / pxArcmin2))); return cum[n - 1] / n; };
  const half = cum.findIndex(c => c >= 0.5 * S) + 1;
  galaxies[key] = { obj, S, s, W, H, mu, centred, enclosed, source: { sum: S, scale: s, area: W * H * s * s, pooled: pooledMoments(v, W, H, s) } };
  const rc3 = { m51: [8.36, 11.2, 6.9], m81: [6.94, 26.9, 14.1], m104: [8.00, 8.7, 3.5] }[key]; // V_T, D25 axes (arcmin)
  const d25 = Math.PI / 4 * rc3[1] * rc3[2];
  console.log(`${key}: ${(W * s / 60).toFixed(1)}' x ${(H * s / 60).toFixed(1)}' at ${s}"/px, V ${obj.mag}; core SB (10"/30"/60" box) ` +
    `${[10, 30, 60].map(b => mu(boxMax(b).mean).toFixed(2)).join(' / ')} at sky offset (${((core[0] - W / 2) * s).toFixed(0)}, ${((H / 2 - core[1]) * s).toFixed(0)})"; half-light ${(half * pxArcmin2).toFixed(1)} arcmin^2 at ${mu(cum[half - 1] / half).toFixed(2)}; ` +
    `D25-area mean ${mu(enclosed(d25)).toFixed(2)} vs RC3 ${(rc3[0] + 2.5 * Math.log10(d25 * 3600)).toFixed(2)} mag/arcsec^2`);
}

// ---- 2/3. Visibility per telescope ------------------------------------------------------------
const observer = { pupil: 6, skill: 'average' };
const phi = eyepieceFieldFactor(observer);
const scopes = {
  '150/600 f/4, 10 mm': [{ D: 150, F: 600, secondary: 42, vanes: 4, vaneWidth: 1, reflectivity: 0.9 }, 10],
  '250/1250 f/5, 12 mm': [{ D: 250, F: 1250, secondary: 58, vanes: 4, vaneWidth: 1.5, reflectivity: 0.9 }, 12],
  '300/1500 f/5, 15 mm': [{ D: 300, F: 1500, secondary: 70, vanes: 4, vaneWidth: 1.5, reflectivity: 0.9 }, 15],
};
/** Observer visibility of galaxy g, both measures, for a telescope and sky. */
function visibility(g, scope, f, sqm) {
  const eyepiece = { f, afov: 50, fieldStop: null, transmission: 0.95 };
  const sky = { sqm, transparency: 0.2 };
  const d = derived(scope, eyepiece, observer);
  const E0 = starIlluminance(0, d, scope, eyepiece, observer, sky);
  const surface = E0 * 10 ** (-0.4 * g.obj.mag) / (g.S * (g.s * ARCSEC * d.mag) ** 2);
  const bg = eyepieceBackground(sky, d, scope, eyepiece, observer);
  const Ba = adaptationLuminance(bg, Math.PI * (d.tfov / 2) ** 2, d.mag, { surface, source: g.source });
  const p = d.tfov / 768; // render pixel (rad), field stop across a 768 px view
  let pool = 0;
  for (let L = 1; L <= 768; L *= 2) pool = Math.max(pool, surface * g.centred(L * p / ARCSEC) / thresholdIncrement(Ba, (L * p * d.mag) ** 2, phi));
  let crumey = -Infinity;
  for (let la = -2; la <= 2; la += 0.02) {
    const alpha = 10 ** la; // arcmin^2
    if (alpha > g.W * g.H * g.s * g.s / 3600 / 2) break;
    crumey = Math.max(crumey, 2.5 * Math.log10(surface * g.enclosed(alpha) / thresholdIncrement(Ba, alpha * (ARCMIN * d.mag) ** 2, phi)));
  }
  return { d, bg, Ba, pool, crumey };
}
for (const [label, [scope, f]] of Object.entries(scopes)) {
  const rows = Object.entries(galaxies).map(([key, g]) => {
    const v = visibility(g, scope, f, 21);
    return `${key} visibility ${v.pool.toFixed(2)} (Crumey margin ${v.crumey.toFixed(2)} mag = x${(10 ** (0.4 * v.crumey)).toFixed(1)}), eye at ${v.Ba.toExponential(2)}`;
  });
  const { d, bg } = visibility(galaxies.m51, scope, f, 21);
  console.log(`\n${label}: x${d.mag.toFixed(0)}, sky in eyepiece ${surfaceMag(bg).toFixed(2)} mag/arcsec^2 (SQM 21)\n  ${rows.join('\n  ')}`);
}
console.log('\nSky brightness at which each galaxy is just visible in the 150/600 (10 mm):');
for (const [key, g] of Object.entries(galaxies)) {
  const [scope, f] = scopes['150/600 f/4, 10 mm'];
  const at = measure => { let lo = 12, hi = 23; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (measure(visibility(g, scope, f, m)) > 0) hi = m; else lo = m; } return hi; };
  console.log(`  ${key}: SQM ${at(v => Math.log(v.pool)).toFixed(2)} (display measure), ${at(v => v.crumey).toFixed(2)} (Crumey's method)`);
}
