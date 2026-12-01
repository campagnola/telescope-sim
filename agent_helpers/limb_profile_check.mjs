// Limb-darkening test of an image's encoding: along the disc's horizontal centre row, fits the
// exponent p of v = v0 mu^p (mu = cos of the emission angle = sqrt(1 - (x/a)^2)) to each channel,
// with v the raw 8-bit value (linear encoding) and with v decoded as sRGB. Compare p with the
// planet's Minnaert law at zero phase, I/F ~ mu^(2k - 1).
// usage: node agent_helpers/limb_profile_check.mjs <raw.rgb> <width> <cx> <cy> <a> [rows] [muMin]
import fs from 'node:fs';
const [file, wS, cxS, cyS, aS, rowsS = '3', muMinS = '0.3'] = process.argv.slice(2);
const [W, cx, cy, a, rows, muMin] = [wS, cxS, cyS, aS, rowsS, muMinS].map(Number);
const px = fs.readFileSync(file);
const srgb = v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
for (const [label, dec] of [['raw', v => v / 255], ['sRGB-decoded', srgb]]) {
  const fits = [0, 1, 2].map(k => {
    let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
    for (let x = Math.ceil(cx - a); x <= cx + a; x++) {
      const mu = Math.sqrt(Math.max(0, 1 - ((x - cx) / a) ** 2));
      if (mu < muMin) continue;
      let v = 0;
      for (let dy = -rows; dy <= rows; dy++) v += dec(px[3 * ((cy + dy) * W + x) + k]);
      v /= 2 * rows + 1;
      if (!(v > 0)) continue;
      const X = Math.log(mu), Y = Math.log(v);
      sx += X; sy += Y; sxx += X * X; sxy += X * Y; n++;
    }
    return (n * sxy - sx * sy) / (n * sxx - sx * sx);
  });
  console.log(`${label}: exponent p per channel R G B = ${fits.map(p => p.toFixed(2)).join(' ')}`);
}
