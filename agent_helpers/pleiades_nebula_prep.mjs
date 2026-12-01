// Builds assets/pleiades_nebula.png, the Pleiades reflection nebula with the stars taken out, from a
// SkyView DSS2 Red cutout centred on the catalogue's centre (assets/pleiades.json); on the blue
// plate the bright nebula is near saturation, on the red one it is about twice the sky.
//   Plate response: plate values are taken as proportional to density above fog, D = p / alpha,
//   and exposure follows from the IIIa-F characteristic curve (Reid et al. 1991, PASP 103, 661,
//   table 1). alpha puts the sky at D_SKY, the survey's exposure level (Reid et al.: D 1.1-1.3).
//   The red-plate intensity, taken as proportional to V across the nebula, is scaled to Johnson's
//   (1960, PASP 72, 10, tables III-IV) photoelectric V surface brightnesses 3' from Maia, Electra
//   and Merope (2.5' diaphragm). Printed checks: the fit's residuals, the implied sky brightness
//   (the F sky at Palomar was 20.5-21.5 mag/arcsec^2, their fig. 4), and how the results move with
//   D_SKY.
//   In intensity:
//   1. Bright stars (V < HALO_V): their halos are subtracted as the low-percentile (HALO_PCT)
//      radial profile about each star above its level at the outer radius; their cores (out to
//      where the plate's median falls below CORE_SKY times the sky) and diffraction spikes (along
//      the plate's axes) are masked.
//   2. Every other catalogued star is masked (radius growing with brightness), and so is a
//      satellite trail on the plate (TRAIL, cutout pixels with rows top down).
//   3. Masked pixels are filled from their surroundings (normalized Gaussian convolution, finest
//      scale first), the sky (clipped mean beyond SKY_R) is subtracted and the edges feathered,
//      down to zero at the catalogue's radius (stars beyond it are not masked).
//   The image is written in units of a V = UNIT_V mag/arcsec^2 surface (values near 1, within
//   half-float range); its total V magnitude and Johnson's mean nebular B-V are printed.
// usage: node agent_helpers/pleiades_nebula_prep.mjs <dss2red.fits> <out.png> <preview.pgm>
import fs from 'node:fs';
import path from 'node:path';
import { writeHalfPNG } from './png16_write.mjs';

const [inPath, outPath, prevPath] = process.argv.slice(2);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'assets/pleiades.json'), 'utf8'));
const CORE_SKY = 3;
const HALO_V = 7.5, HALO_PCT = 0.2, SKY_R = 0.9; // SKY_R: fraction of the half-width
// Johnson (1960): star, offset (arcmin; +x west, +y north), V mag/arcsec^2, nebular B-V.
const JOHNSON = [
  ['Maia', [0, -3], 21.4, -0.62], ['Maia', [-3, 0], 21.5, -0.42], ['Electra', [-3, 0], 21.2, -0.30],
  ['Merope', [0, 3], 21.4, -0.16], ['Merope', [0, -3], 20.9, -0.13], ['Merope', [3, 0], 20.7, -0.21],
];
const TRAIL = { from: [212, 0], to: [0, 357], halfWidth: 8 };
const STARS_V = { Electra: 3.73, Maia: 3.89, Merope: 4.20 }; // their catalogue V, to find them
const APERTURE = 1.25; // arcmin radius
const D_SKY = 1.2, UNIT_V = 21;
// IIIa-F characteristic curve: log10 relative exposure, density above fog.
const HD_LOGE = [0, 0.18, 0.35, 0.54, 0.79, 0.96, 1.16, 1.34, 1.57, 1.75, 1.94, 2.11, 2.28, 2.44, 2.59, 2.72];
const HD_D = [0.04, 0.05, 0.08, 0.12, 0.20, 0.32, 0.50, 0.73, 1.14, 1.56, 2.01, 2.53, 3.10, 3.54, 3.87, 4.06];
/** Relative exposure of density D (above fog); beyond the curve's ends, those ends. */
function exposure(D) {
  if (D <= HD_D[0]) return 10 ** HD_LOGE[0];
  if (D >= HD_D.at(-1)) return 10 ** HD_LOGE.at(-1);
  const i = HD_D.findIndex((d, k) => D < HD_D[k + 1]);
  return 10 ** (HD_LOGE[i] + (HD_LOGE[i + 1] - HD_LOGE[i]) * (D - HD_D[i]) / (HD_D[i + 1] - HD_D[i]));
}

// --- FITS (SkyView: TAN projection about the catalogue centre, rows bottom to top) ---
const buf = fs.readFileSync(inPath);
const hdr = {};
let off = 0;
for (;; off += 80) {
  const card = buf.toString('latin1', off, off + 80);
  const m = card.match(/^([\w-]+)\s*=\s*('?[^/']*'?)/);
  if (m) hdr[m[1]] = m[2].trim().replace(/'/g, '').trim();
  if (card.startsWith('END ')) break;
}
off = Math.ceil((off + 80) / 2880) * 2880;
const W = +hdr.NAXIS1, H = +hdr.NAXIS2, pxArc = Math.abs(+hdr.CDELT1) * 3600;
if (hdr.BITPIX !== '-32' || hdr.CTYPE1 !== 'RA---TAN' || +hdr.CRVAL1 !== catalog.center[0] || +hdr.CRVAL2 !== catalog.center[1]) {
  throw new Error('cutout is not a TAN image about the catalogue centre');
}
const plate = new Float64Array(W * H); // rows top (north) to bottom; x right = west
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) plate[y * W + x] = buf.readFloatBE(off + 4 * ((H - 1 - y) * W + x));
const c0 = [+hdr.CRPIX1 - 1, H - +hdr.CRPIX2]; // 0-based pixel of the centre, top-down rows
const toPx = (xArc, yArc) => [c0[0] + xArc / pxArc, c0[1] - yArc / pxArc];
const px = arcsec => arcsec / pxArc;

const stars = catalog.stars.map(([x, y, V]) => ({ p: toPx(x, y), V }))
  .filter(({ p }) => p[0] > -100 && p[1] > -100 && p[0] < W + 100 && p[1] < H + 100);
const bright = stars.filter(s => s.V < HALO_V).sort((a, b) => a.V - b.V);
const disc = (p, r, fn) => {
  for (let y = Math.max(0, Math.floor(p[1] - r)); y <= Math.min(H - 1, Math.ceil(p[1] + r)); y++) {
    for (let x = Math.max(0, Math.floor(p[0] - r)); x <= Math.min(W - 1, Math.ceil(p[0] + r)); x++) {
      const d = Math.hypot(x - p[0], y - p[1]);
      if (d <= r) fn(y * W + x, d);
    }
  }
};

// --- masks: saturated cores and spikes of bright stars, and every other star ---
const haloR = V => px(450 * 10 ** (-0.1 * (V - 6.5))); // outer radius of a halo, measured on the plate
const starR = V => px(Math.max(18, 36 * 10 ** (-0.2 * (V - 9))));
const mask = new Uint8Array(W * H);
const plateSkyRaw = (() => {
  const v = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - c0[0], y - c0[1]) > SKY_R * W / 2) v.push(plate[y * W + x]);
  return v.sort((a, b) => a - b)[v.length >> 1];
})();
for (const s of bright) {
  const R = haloR(s.V);
  let core = 0;
  for (let r = 0; r < R; r++) {
    const v = [];
    for (let a = 0; a < 360; a += 2) {
      const x = Math.round(s.p[0] + r * Math.cos(a * Math.PI / 180)), y = Math.round(s.p[1] + r * Math.sin(a * Math.PI / 180));
      if (x >= 0 && y >= 0 && x < W && y < H) v.push(plate[y * W + x]);
    }
    if (v.length && v.sort((p, q) => p - q)[v.length >> 1] < CORE_SKY * plateSkyRaw) { core = r + 1; break; }
  }
  disc(s.p, core, i => { mask[i] = 1; });
  const L = 0.8 * R, w = 1.5;
  for (let t = -L; t <= L; t += 0.5) for (let u = -w; u <= w; u += 0.5) {
    for (const [x, y] of [[s.p[0] + t, s.p[1] + u], [s.p[0] + u, s.p[1] + t]]) {
      const xi = Math.round(x), yi = Math.round(y);
      if (xi >= 0 && yi >= 0 && xi < W && yi < H) mask[yi * W + xi] = 1;
    }
  }
}
for (const s of stars.filter(s => s.V >= HALO_V)) disc(s.p, starR(s.V), i => { mask[i] = 1; });
{
  const [a, b] = [TRAIL.from, TRAIL.to], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let t = 0; t <= L; t += 0.5) disc([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L], TRAIL.halfWidth, i => { mask[i] = 1; });
}

/** Intensity (relative) when the sky's plate value is density dSky, with bright-star halos subtracted. */
function intensity(dSky) {
  const alpha = plateSky / dSky;
  const I = plate.map(v => exposure(v / alpha));
  for (const s of bright) {
    const R = haloR(s.V), nb = Math.ceil(R) + 1;
    const bins = Array.from({ length: nb }, () => []);
    disc(s.p, R, (i, d) => { if (!mask[i]) bins[Math.floor(d)].push(I[i]); });
    const prof = bins.map(b => b.length ? b.sort((a, c) => a - c)[Math.floor(HALO_PCT * (b.length - 1))] : null);
    // Bins without data (masked, or off the cutout) take the nearest bin's level; a star whose
    // halo has no data in the cutout is left alone.
    const have = prof.flatMap((v, k) => v === null ? [] : [k]);
    if (!have.length) continue;
    const outer = have.slice(-5).map(k => prof[k]);
    const base = outer.reduce((a, v) => a + v, 0) / outer.length;
    for (let k = 0; k < nb; k++) if (prof[k] === null) prof[k] = prof[have.reduce((m, j) => Math.abs(j - k) < Math.abs(m - k) ? j : m)];
    const halo = prof.map(v => Math.max(0, v - base));
    disc(s.p, R, (i, d) => {
      const k = Math.min(nb - 2, Math.floor(d)), t = d - k;
      I[i] -= halo[k] * (1 - t) + halo[k + 1] * t;
    });
  }
  return I;
}

function skyLevel(I) {
  const v = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x] && Math.hypot(x - c0[0], y - c0[1]) > SKY_R * W / 2) v.push(I[y * W + x]);
  }
  v.sort((a, b) => a - b);
  let sky = v[v.length >> 1];
  const mad = v.map(u => Math.abs(u - sky)).sort((a, b) => a - b)[v.length >> 1];
  for (let it = 0; it < 5; it++) {
    const kept = v.filter(u => Math.abs(u - sky) < 3 * 1.4826 * mad);
    sky = kept.reduce((a, u) => a + u, 0) / kept.length;
  }
  return sky;
}

// --- calibration ---
const plateSky = skyLevel(plate);
{
  let off = 0;
  for (let i = 0; i < W * H; i++) if (!mask[i] && plate[i] / plateSky * D_SKY >= HD_D.at(-1)) off++;
  console.log(`plate sky ${plateSky.toFixed(0)}; unmasked pixels past the curve's top: ${off}`);
}
const named = Object.fromEntries(Object.entries(STARS_V).map(([n, V]) => {
  const c = catalog.stars.filter(s => Math.abs(s[2] - V) < 0.005 && Math.hypot(s[0], s[1]) < 3600);
  if (c.length !== 1) throw new Error(`${n}: ${c.length} catalogue matches`);
  return [n, c[0]];
}));
const points = JOHNSON.map(([star, [dx, dy], V]) => ({ star, dx, dy, V,
  at: toPx(named[star][0] + 60 * dx, named[star][1] + 60 * dy) }));
function fit(dSky) {
  const I = intensity(dSky), sky = skyLevel(I);
  const neb = points.map(pt => {
    let s = 0, n = 0;
    disc(pt.at, px(60 * APERTURE), i => { if (!mask[i]) { s += I[i]; n++; } });
    return s / n - sky;
  });
  // log10 C: mean over the points of log10(I_Johnson / I_plate).
  const r = points.map((pt, k) => -0.4 * pt.V - Math.log10(neb[k]));
  const logC = r.reduce((a, v) => a + v, 0) / r.length;
  const rms = 2.5 * Math.sqrt(r.reduce((a, v) => a + (v - logC) ** 2, 0) / r.length);
  return { I, sky, neb, logC, rms, skyV: -2.5 * (Math.log10(sky) + logC) };
}
/** Total V of the nebula, sky subtracted, unmasked pixels inside the feathered border. */
const totalV = ({ I, sky, logC }) => {
  let t = 0;
  for (let i = 0; i < W * H; i++) if (!mask[i]) t += I[i] - sky;
  return -2.5 * Math.log10(t * W * H / (W * H - mask.reduce((a, m) => a + m, 0)) * 10 ** logC * pxArc ** 2);
};
for (const d of [0.9, 1.1, 1.3, 1.5]) {
  const f = fit(d);
  console.log(`D_SKY ${d}: rms ${f.rms.toFixed(2)} mag, implied sky (V-equivalent) ${f.skyV.toFixed(2)}, total V ${totalV(f).toFixed(2)}`);
}
const { I, sky, neb, logC, rms, skyV } = fit(D_SKY);
for (const [k, pt] of points.entries()) {
  console.log(`${pt.star} ${pt.dx},${pt.dy}': V ${pt.V.toFixed(2)}, model ${(-2.5 * (Math.log10(neb[k]) + logC)).toFixed(2)}`);
}
console.log(`D_SKY ${D_SKY}: rms ${rms.toFixed(2)} mag; implied sky (V-equivalent) ${skyV.toFixed(2)} mag/arcsec^2`);

// --- fill, sky, feather; V intensity in units of a V = 0 mag/arcsec^2 surface ---
function blur(a, sigma) {
  const r = Math.ceil(3 * sigma), k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2));
  const tmp = new Float64Array(W * H), out = new Float64Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let j = -r; j <= r; j++) { const xx = x + j; if (xx >= 0 && xx < W) s += k[j + r] * a[y * W + xx]; }
    tmp[y * W + x] = s;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let j = -r; j <= r; j++) { const yy = y + j; if (yy >= 0 && yy < H) s += k[j + r] * tmp[yy * W + x]; }
    out[y * W + x] = s;
  }
  return out;
}
const known = Float64Array.from(mask, m => 1 - m);
let holes = mask.reduce((a, m) => a + m, 0);
const masked = holes;
for (let sigma = 1; holes > 0; sigma *= 2) {
  if (sigma > W) throw new Error('holes left unfilled');
  const num = blur(I.map((v, i) => v * known[i]), sigma), den = blur(known, sigma);
  for (let i = 0; i < W * H; i++) if (!known[i] && den[i] > 0.2) { I[i] = num[i] / den[i]; known[i] = 1; holes--; }
}
const BV = JOHNSON.reduce((a, j) => a + j[3], 0) / JOHNSON.length;
const out = new Float32Array(W * H);
let total = 0;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const e = Math.min(x, y, W - 1 - x, H - 1 - y, px(catalog.radius) - Math.hypot(x - c0[0], y - c0[1])) / (0.08 * Math.min(W, H));
  const feather = e >= 1 ? 1 : e <= 0 ? 0 : 0.5 - 0.5 * Math.cos(Math.PI * e);
  const v = (I[y * W + x] - sky) * 10 ** (logC + 0.4 * UNIT_V) * feather;
  out[y * W + x] = v;
  total += v;
}
await writeHalfPNG(outPath, W, H, out);
const pgm = Buffer.alloc(W * H), ref = 10 ** (-0.4 * 23);
for (let i = 0; i < W * H; i++) pgm[i] = Math.max(0, Math.min(255, 255 * Math.asinh(out[i] * 10 ** (-0.4 * UNIT_V) / ref) / Math.asinh(30)));
fs.writeFileSync(prevPath, Buffer.concat([Buffer.from(`P5 ${W} ${H} 255\n`), pgm]));
console.log(JSON.stringify({ W, H, pxArc, masked, BV, V: UNIT_V - 2.5 * Math.log10(total * pxArc ** 2) }));
