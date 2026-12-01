// Fits the encoding exponent g of a planet picture's channel (intensity ~ (value / 255)^g) by
// comparing brightness percentiles across the disc (emission cosine mu > MU_MIN) with a calibrated
// frame of the same filter (WFPC2 c0f cube, plane 0 = PC chip). Percentile ratios need no
// registration between the two.
// usage: node agent_helpers/encoding_fit.mjs <frame_c0f.fits> <raw.rgb> <width> <channel 0-2> <cx> <cy> <radius>
import fs from 'node:fs';
const MU_MIN = 0.5;
const [fits, raw, wS, chS, cxS, cyS, rS] = process.argv.slice(2);
const [W, ch, cx, cy, R] = [wS, chS, cxS, cyS, rS].map(Number);

const buf = fs.readFileSync(fits);
let off = 0; while (!buf.toString('latin1', off, off + 80).startsWith('END ')) off += 80;
off = Math.ceil((off + 80) / 2880) * 2880;
const n = 800, frame = new Float32Array(n * n);
for (let i = 0; i < n * n; i++) frame[i] = buf.readFloatBE(off + 4 * i);
// Disc threshold from a high percentile, robust to hot pixels and cosmic rays.
const max = Float32Array.from(frame).sort()[Math.floor(0.995 * n * n)];
let sx = 0, sy = 0, cnt = 0;
for (let i = 0; i < n * n; i++) if (frame[i] > 0.1 * max) { sx += i % n; sy += Math.floor(i / n); cnt++; }
const fc = [sx / cnt, sy / cnt], fR = Math.sqrt(cnt / Math.PI);

const pick = (get, w, h, c, r) => {
  const out = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = ((x - c[0]) ** 2 + (y - c[1]) ** 2) / r ** 2;
    if (q < 1 - MU_MIN ** 2) out.push(get(x, y));
  }
  return out.sort((a, b) => a - b);
};
const pct = (s, p) => s[Math.floor(p * (s.length - 1))];
const cal = pick((x, y) => frame[y * n + x], n, n, fc, fR);
const px = fs.readFileSync(raw), H = px.length / 3 / W;
const pic = pick((x, y) => px[3 * (y * W + x) + ch] / 255, W, H, [cx, cy], R);
console.log(`frame disc centre ${fc.map(v => v.toFixed(0)).join(',')} radius ${fR.toFixed(0)} px; ${cal.length} and ${pic.length} pixels`);
for (const [lo, hi] of [[0.05, 0.95], [0.1, 0.9], [0.25, 0.75]]) {
  const rc = pct(cal, lo) / pct(cal, hi), rp = pct(pic, lo) / pct(pic, hi);
  console.log(`p${lo * 100}/p${hi * 100}: calibrated ${rc.toFixed(3)}, picture value ${rp.toFixed(3)} -> exponent ${(Math.log(rc) / Math.log(rp)).toFixed(2)}`);
}
