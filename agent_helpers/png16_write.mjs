// Writes half-float images as the bits of a 16-bit greyscale PNG (the simulator's 'half'
// encoding, decoded by js/png16.js), checked by decoding the result.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeGray16 } from '../js/png16.js';

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
/** Float32 -> IEEE half bits (round to nearest). */
function toHalf(v) {
  f32[0] = v;
  const x = u32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 127 + 15, m = x & 0x7fffff;
  if (e <= 0) return e < -10 ? sign : sign | ((m | 0x800000) >> (1 - e) + 13);
  if (e >= 31) return sign | 0x7c00;
  return sign | (e << 10) | ((m + 0x1000) >> 13);
}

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

/** Write float values (rows top to bottom) to `path` as a half-float 16-bit PNG. */
export async function writeHalfPNG(path, width, height, values) {
  const half = Uint16Array.from(values, toHalf);
  const png = png16(width, height, half);
  const back = await decodeGray16(png.buffer.slice(png.byteOffset, png.byteOffset + png.length));
  if (back.values.length !== half.length || back.values.some((v, i) => v !== half[i])) throw new Error('PNG does not decode to the half floats');
  fs.writeFileSync(path, png);
}
