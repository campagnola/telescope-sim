// Checks the true-colour conversion of the planet images (optics.js reflectanceMatrix): the
// matrix, the disc's mean chromaticity and B-V-like colour, and region contrasts before and after.
// usage: node agent_helpers/true_colour_check.mjs <planet> <raw.rgb> <width> [x,y,w,h ...]
import fs from 'node:fs';
import { reflectanceMatrix, LUMA } from '../js/optics.js';
import { OBJECTS } from '../js/objects.js';

const [planet, file, wS, ...regions] = process.argv.slice(2);
const obj = OBJECTS[planet], W = +wS, px = fs.readFileSync(file), n = px.length / 3;
const lin = obj.image.gamma ? v => (v / 255) ** obj.image.gamma : v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const c = Float64Array.from(px, lin);
const totals = [0, 1, 2].map(k => { let s = 0; for (let i = 0; i < n; i++) s += c[3 * i + k]; return s; });
const M = reflectanceMatrix(obj.image.channels, totals, obj.albedo);
const conv = i => [0, 1, 2].map(j => M[j][0] * c[3 * i] + M[j][1] * c[3 * i + 1] + M[j][2] * c[3 * i + 2]);
const Y = v => LUMA[0] * v[0] + LUMA[1] * v[1] + LUMA[2] * v[2];
let min = [Infinity, Infinity, Infinity], sum = [0, 0, 0], neg = 0;
for (let i = 0; i < n; i++) { const v = conv(i); v.forEach((x, j) => { min[j] = Math.min(min[j], x); sum[j] += x; }); if (Math.min(...v) < 0) neg++; }
const norm = v => v.map(x => x / Y(sum)).map(x => x.toFixed(3));
console.log(planet, 'matrix (rows R,G,B; columns channels):', M.map(r => r.map(x => x.toExponential(2)).join(' ')).join(' | '));
console.log('whole image linear rgb / luminance:', norm(sum).join(' '), ` (before: ${totals.map(t => (t / Y(totals)).toFixed(3)).join(' ')})`);
console.log(`pixels with a negative component: ${neg} of ${n}; min ${min.map(x => (x / Y(sum) * n).toExponential(1)).join(' ')} (in units of mean luminance)`);
for (const r of regions) {
  const [x0, y0, w, h] = r.split(',').map(Number);
  let a = [0, 0, 0], b = [0, 0, 0];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const i = y * W + x, v = conv(i);
    for (let k = 0; k < 3; k++) { a[k] += c[3 * i + k]; b[k] += v[k]; }
  }
  console.log(`region ${r}: before rgb ${a.map(v => (v / w / h).toFixed(3)).join(' ')} Y ${(Y(a) / w / h).toFixed(3)};`
    + ` after rgb/Y ${b.map(v => (v / Y(b)).toFixed(2)).join(' ')} Y ${(Y(b) / Y(sum) * n / w / h).toFixed(3)} (mean = 1)`);
}
