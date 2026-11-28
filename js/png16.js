// Decoder for 16-bit greyscale, non-interlaced PNGs, which carry the half-float object images
// losslessly (browsers decode PNGs to 8 bits). Runs in browsers and in Node.

/** Decode a 16-bit greyscale PNG: { width, height, values: Uint16Array (row 0 = top) }. */
export async function decodeGray16(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  let width, height;
  const idat = [];
  for (let off = 8; off < bytes.length;) {
    const len = view.getUint32(off), type = String.fromCharCode(...bytes.subarray(off + 4, off + 8));
    if (type === 'IHDR') {
      width = view.getUint32(off + 8);
      height = view.getUint32(off + 12);
      const [depth, color, , , interlace] = bytes.subarray(off + 16, off + 21);
      if (depth !== 16 || color !== 0 || interlace !== 0) throw new Error(`PNG is not 16-bit greyscale non-interlaced (depth ${depth}, colour ${color}, interlace ${interlace})`);
    } else if (type === 'IDAT') idat.push(bytes.subarray(off + 8, off + 8 + len));
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (width === undefined) throw new Error('PNG has no IHDR chunk');
  const raw = new Uint8Array(await new Response(new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  // Undo the per-row filters (2 bytes per pixel).
  const stride = 2 * width, out = new Uint8Array(stride * height);
  if (raw.length !== (stride + 1) * height) throw new Error(`PNG data is ${raw.length} bytes, expected ${(stride + 1) * height} for ${width}x${height}`);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1);
    const row = out.subarray(y * stride, (y + 1) * stride), prev = y ? out.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= 2 ? row[i - 2] : 0, b = prev[i], c = i >= 2 ? prev[i - 2] : 0;
      let p;
      switch (filter) {
        case 0: p = 0; break;
        case 1: p = a; break;
        case 2: p = b; break;
        case 3: p = (a + b) >> 1; break;
        case 4: {
          const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
          p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default: throw new Error(`PNG row filter ${filter}`);
      }
      row[i] = (src[i] + p) & 255;
    }
  }
  const values = new Uint16Array(width * height);
  for (let i = 0; i < values.length; i++) values[i] = (out[2 * i] << 8) | out[2 * i + 1]; // big-endian samples
  return { width, height, values };
}
