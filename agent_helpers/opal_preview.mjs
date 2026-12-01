// Writes a PGM preview (every 4th pixel, FITS row 0 at the top) of an OPAL map, I/F scaled to 0..0.8.
// usage: node agent_helpers/opal_preview.mjs <map.fits> <out.pgm>
import fs from 'node:fs';
const [inp, out] = process.argv.slice(2);
const buf = fs.readFileSync(inp);
let off = 0; while (!buf.toString('latin1', off, off + 80).startsWith('END ')) off += 80;
off = Math.ceil((off + 80) / 2880) * 2880;
const w = 3600, h = 1800, s = 4, W = w / s, H = h / s, px = Buffer.alloc(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = Math.max(0, Math.min(255, buf.readFloatBE(off + 4 * (y * s * w + x * s)) * 0.004 / 0.8 * 255));
fs.writeFileSync(out, Buffer.concat([Buffer.from(`P5 ${W} ${H} 255\n`), px]));
