// Builds assets/mars.jpg from calibrated Hubble WFPC2/PC frames of 2003 Aug 27 (program 10065,
// c0f files from MAST): F673N, F502N and F410M as R, G, B. Each frame is resampled (bilinear)
// north up, east left, at its PC pixel scale, centred on its disc centroid (which registers the
// three); each channel is scaled to its brightest 3 x 3 mean (the simulator recalibrates the
// channel gains, gl/source.js) and written sRGB-encoded. Prints the pixel scale.
// usage: node agent_helpers/mars_prep.mjs <dir with u8ta0207m_c0f.fits, u8ta0205m_c0f.fits, u8ta0204m_c0f.fits> <out.ppm>
import fs from 'node:fs';
import path from 'node:path';

const [dir, out] = process.argv.slice(2);
const FRAMES = ['u8ta0207m', 'u8ta0205m', 'u8ta0204m']; // F673N, F502N, F410M
const N = 800, OUT = 640;

function readFrame(id) {
  const buf = fs.readFileSync(path.join(dir, `${id}_c0f.fits`));
  const hdr = {};
  let off = 0;
  for (;; off += 80) {
    const card = buf.toString('latin1', off, off + 80);
    const m = card.match(/^([\w-]+)\s*=\s*('?[^/']*'?)/);
    if (m) hdr[m[1]] = m[2].trim().replace(/'/g, '').trim();
    if (card.startsWith('END ')) break;
  }
  off = Math.ceil((off + 80) / 2880) * 2880;
  if (hdr.BITPIX !== '-32' || +hdr.NAXIS1 !== N || hdr.DETECTOR !== '1') throw new Error(`${id}: unexpected header`);
  const data = new Float32Array(N * N); // plane 0: the PC chip
  for (let i = 0; i < N * N; i++) data[i] = buf.readFloatBE(off + 4 * i);
  return { data, cd: ['CD1_1', 'CD1_2', 'CD2_1', 'CD2_2'].map(k => +hdr[k]), filter: hdr.FILTNAM1 };
}

const frames = FRAMES.map(readFrame);
const scales = frames.map(({ cd }) => Math.sqrt(cd[0] ** 2 + cd[2] ** 2) * 3600);
const channels = frames.map(({ data, cd }) => {
  const sorted = Float32Array.from(data).sort();
  const thr = 0.1 * sorted[Math.floor(0.995 * N * N)];
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < N * N; i++) if (data[i] > thr) { sx += i % N; sy += Math.floor(i / N); n++; }
  const [cx, cy] = [sx / n, sy / n], rDisc = Math.sqrt(n / Math.PI);
  // Pixel offsets for a sky offset (xi east, eta north, deg): inverse of the CD matrix.
  const det = cd[0] * cd[3] - cd[1] * cd[2], s = scales[0] / 3600;
  const img = new Float32Array(OUT * OUT);
  for (let v = 0; v < OUT; v++) for (let u = 0; u < OUT; u++) {
    const xi = -(u + 0.5 - OUT / 2) * s, eta = -(v + 0.5 - OUT / 2) * s; // output: x right = west, rows downward
    const x = cx + (cd[3] * xi - cd[1] * eta) / det, y = cy + (-cd[2] * xi + cd[0] * eta) / det;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    if (x0 < 0 || y0 < 0 || x0 + 1 >= N || y0 + 1 >= N) {
      // Off the chip: dark sky, provided it is clear of the disc.
      if (Math.hypot(x - cx, y - cy) < 1.1 * rDisc) throw new Error('disc too close to the chip edge');
      continue;
    }
    const p = (i, j) => data[(y0 + j) * N + x0 + i];
    img[v * OUT + u] = (1 - fy) * ((1 - fx) * p(0, 0) + fx * p(1, 0)) + fy * ((1 - fx) * p(0, 1) + fx * p(1, 1));
  }
  // Scale to the brightest 3 x 3 mean (the polar cap), which a single hot pixel cannot set.
  let top = 0;
  for (let v = 1; v < OUT - 1; v++) for (let u = 1; u < OUT - 1; u++) {
    let m = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) m += img[(v + j) * OUT + u + i];
    top = Math.max(top, m / 9);
  }
  const clipped = img.filter(v => v > top).length;
  console.log(`channel scaled to ${top.toExponential(3)}; ${clipped} pixels above it (clipped)`);
  return img.map(v => Math.max(0, v) / top);
});
const enc = c => Math.round(255 * Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
const px = Buffer.alloc(3 * OUT * OUT);
for (let i = 0; i < OUT * OUT; i++) for (let k = 0; k < 3; k++) px[3 * i + k] = enc(channels[k][i]);
fs.writeFileSync(out, Buffer.concat([Buffer.from(`P6 ${OUT} ${OUT} 255\n`), px]));
console.log(`filters ${frames.map(f => f.filter).join(' ')}; pixel scale ${scales.map(s => s.toFixed(5)).join(' ')} arcsec`);
