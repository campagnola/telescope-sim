// Converts a SkyView SDSS cutout (FITS, float32, nanomaggies per original SDSS pixel) into a
// sky-subtracted half-float image for the simulator, feathered to zero over its outer 8% so its
// edge does not show, stored as the bits of a 16-bit greyscale PNG (checked by decoding it with
// js/png16.js), and reports its total magnitude.
// usage: node agent_helpers/fits_prep.mjs <in.fits> <out.png> <preview.pgm> [crop WxH]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeGray16 } from '../js/png16.js';

const [inPath, outPath, prevPath, crop] = process.argv.slice(2);
const buf = fs.readFileSync(inPath);
const header = {};
let off = 0;
for (;;) {
  const card = buf.toString('latin1', off, off + 80);
  off += 80;
  const m = card.match(/^(\w+)\s*=\s*('?[^'/]*'?)/);
  if (m) header[m[1]] = m[2].trim().replace(/'/g, '').trim();
  if (card.startsWith('END')) break;
}
off = Math.ceil(off / 2880) * 2880;
const W = +header.NAXIS1, H = +header.NAXIS2;
if (header.BITPIX !== '-32') throw new Error(`BITPIX ${header.BITPIX}`);
const data = new Float32Array(W * H);
for (let i = 0; i < W * H; i++) data[i] = buf.readFloatBE(off + 4 * i);
const arcsecPerPx = Math.abs(+header.CDELT1) * 3600;

let nan = 0;
for (const v of data) if (!Number.isFinite(v)) nan++;
// Sky: 3-sigma-clipped mean of a 40 px border (stars and galaxies clipped).
const border = [];
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  if ((x < 40 || y < 40 || x >= W - 40 || y >= H - 40) && Number.isFinite(data[y * W + x])) border.push(data[y * W + x]);
}
border.sort((a, b) => a - b);
const median = border[border.length >> 1];
const mad = border.map(v => Math.abs(v - median)).sort((a, b) => a - b)[border.length >> 1];
let sky = median;
for (let it = 0; it < 5; it++) {
  const kept = border.filter(v => Math.abs(v - sky) < 3 * 1.4826 * mad);
  sky = kept.reduce((a, v) => a + v, 0) / kept.length;
}

// Crop about the center (FITS rows run bottom to top; output rows run top to bottom).
const [cw, ch] = crop ? crop.split('x').map(Number) : [W, H];
const x0 = (W - cw) >> 1, y0 = (H - ch) >> 1;
const out = new Float32Array(cw * ch);
let total = 0;
for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
  const e = Math.min(x, y, cw - 1 - x, ch - 1 - y) / (0.08 * Math.min(cw, ch));
  const feather = e >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * e);
  const v = (data[(H - 1 - (y0 + y)) * W + x0 + x] - sky) * feather;
  if (!Number.isFinite(v)) throw new Error(`no data at ${x0 + x}, ${y0 + y}`);
  out[y * cw + x] = v;
  total += v;
}

// Float32 -> IEEE half (round to nearest).
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(v) {
  f32[0] = v;
  const x = u32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 127 + 15, m = x & 0x7fffff;
  if (e <= 0) return e < -10 ? sign : sign | ((m | 0x800000) >> (1 - e) + 13);
  if (e >= 31) return sign | 0x7c00;
  return sign | (e << 10) | ((m + 0x1000) >> 13);
}
const half = new Uint16Array(cw * ch);
for (let i = 0; i < out.length; i++) half[i] = toHalf(out[i]);

function png16(width, height, values) {
  const stride = 2 * width + 1, raw = Buffer.alloc(stride * height); // filter byte 0 (none) per row
  for (let i = 0; i < values.length; i++) raw.writeUInt16BE(values[i], Math.floor(i / width) * stride + 1 + 2 * (i % width));
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 16; // greyscale, no interlace
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const png = png16(cw, ch, half);
const back = await decodeGray16(png.buffer.slice(png.byteOffset, png.byteOffset + png.length));
if (back.values.length !== half.length || back.values.some((v, i) => v !== half[i])) throw new Error('PNG does not decode to the half floats');
fs.writeFileSync(outPath, png);

// Preview with an asinh stretch.
const pgm = Buffer.alloc(cw * ch);
const s = 3 * mad;
for (let i = 0; i < out.length; i++) pgm[i] = Math.max(0, Math.min(255, 255 * Math.asinh(out[i] / s) / Math.asinh(2000)));
fs.writeFileSync(prevPath, Buffer.concat([Buffer.from(`P5 ${cw} ${ch} 255\n`), pgm]));

// SkyView keeps SDSS surface brightness per original 0.396" pixel; V ~ r + 0.25 for galaxies.
const rMag = 22.5 - 2.5 * Math.log10(total * (arcsecPerPx / 0.396) ** 2);
console.log(JSON.stringify({ W: cw, H: ch, arcsecPerPx, nan, median, sky, mad, total, rMag, V: rMag + 0.25 }));
