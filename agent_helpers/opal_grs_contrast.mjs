// Visual (photopic) contrast of Jupiter's Great Red Spot in calibrated OPAL maps (Hubble 2017a,
// limb-darkening corrected I/F), to compare with the true-colour planet image (true_colour_check.mjs).
// Each map point's reflectance spectrum is interpolated across the six filters and weighted by
// sunlight and the CIE luminosity function.
// usage: node agent_helpers/opal_grs_contrast.mjs <dir with hlsp_opal_..._2017a_<filter>_v1_globalmap.fits>
import fs from 'node:fs';
import path from 'node:path';
import { cmf } from '../js/optics.js';

const dir = process.argv[2];
// Filter, pivot wavelength (nm), FITS-to-I/F factor (OPAL 2017 readme, rotation 1).
const FILTERS = [['f395n', 395.3, 0.00400], ['f467m', 468.3, 0.00405], ['f502n', 501.0, 0.00393],
  ['f547m', 547.3, 0.00363], ['f631n', 630.4, 0.00421], ['f658n', 658.4, 0.00505]];

function readFits(file) {
  const buf = fs.readFileSync(file);
  let off = 0, hdr = {};
  for (;;) {
    const card = buf.toString('latin1', off, off + 80); off += 80;
    const m = card.match(/^(\w+)\s*=\s*('?[^/']*'?)/);
    if (m) hdr[m[1]] = m[2].trim();
    if (card.startsWith('END ')) break;
  }
  off = Math.ceil(off / 2880) * 2880;
  const [w, h] = [+hdr.NAXIS1, +hdr.NAXIS2];
  if (hdr.BITPIX !== '-32') throw new Error(`${file}: BITPIX ${hdr.BITPIX}`);
  const data = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) data[i] = buf.readFloatBE(off + 4 * i);
  return { w, h, data };
}

const maps = FILTERS.map(([f, , k]) => {
  const m = readFits(path.join(dir, `hlsp_opal_hst_wfc3-uvis_jupiter-2017a_${f}_v1_globalmap.fits`));
  m.data = m.data.map(v => v * k);
  return m;
});
const { w, h } = maps[0];
// Row r of the file is latitude 90 - (r + 0.5) / 10 (the first row is north).
const lat2row = lat => Math.round((90 - lat) * 10 - 0.5);
const at = (m, lon, lat) => maps[m].data[lat2row(lat) * w + ((Math.round((360 - lon) * 10) % w) + w) % w];
const mean = (m, lon, lat, dlon, dlat) => {
  let s = 0, n = 0;
  for (let a = -dlon; a <= dlon; a += 0.1) for (let b = -dlat; b <= dlat; b += 0.1) { const v = at(m, lon + a, lat + b); if (v > 0) { s += v; n++; } }
  return s / n;
};
// The GRS: the 395/631 ratio minimum along 22 deg S (22 N for comparison).
for (const lat of [-22, 22]) {
  let best = { r: Infinity };
  for (let lon = 0; lon < 360; lon += 0.5) {
    const r = mean(0, lon, lat, 2, 1.5) / mean(4, lon, lat, 2, 1.5);
    if (r < best.r) best = { r, lon };
  }
  console.log(`lat ${lat}: min F395N/F631N ${best.r.toFixed(3)} at lon ${best.lon}`);
}
const lum = I => {
  let Y = 0;
  for (let l = 380; l <= 780; l += 5) {
    const x = FILTERS.map(f => f[1]);
    let A;
    if (l <= x[0]) A = I[0]; else if (l >= x.at(-1)) A = I.at(-1);
    else { const i = x.findIndex((v, k) => l < x[k + 1]); const t = (l - x[i]) / (x[i + 1] - x[i]); A = I[i] * (1 - t) + I[i + 1] * t; }
    const lm = l * 1e-9;
    Y += A * cmf(l)[1] / (lm ** 5 * (Math.exp(1.4388e-2 / (lm * 5800)) - 1));
  }
  return Y;
};
const [lonS, latS] = process.argv.slice(3).map(Number);
if (Number.isFinite(lonS)) {
  const grs = FILTERS.map((_, m) => mean(m, lonS, latS, 3, 2));
  for (const d of [-18, 18]) {
    const nb = FILTERS.map((_, m) => mean(m, lonS + d, latS, 3, 2));
    console.log(`GRS (${lonS}, ${latS}) vs ${d > 0 ? '+' : ''}${d} deg lon: I/F ratio per filter ${FILTERS.map((f, m) => `${f[0]} ${(grs[m] / nb[m]).toFixed(2)}`).join(' ')}; photopic luminance ratio ${(lum(grs) / lum(nb)).toFixed(2)}`);
  }
}
