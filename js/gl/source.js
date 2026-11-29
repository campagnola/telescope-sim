// Object images as mipmapped GPU textures, with the pixel sums that scale them to a total
// magnitude: an sRGB picture (colour), or half floats carried by a 16-bit PNG (monochrome).
import { LUMA } from '../optics.js';
import { decodeGray16 } from '../png16.js';
import { pooledMoments } from '../vision.js';

const SRGB_TO_LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function halfToFloat(h) {
  const e = (h >> 10) & 0x1f, m = h & 0x3ff, s = h & 0x8000 ? -1 : 1;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

function mipmapped(gl, upload) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  upload();
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/**
 * Load `image` ({ url, scale, encoding: 'half' for half floats }). Returns { id, tex,
 * size: [w, h], scale, mono, sum, area, pooled }: sum = total pixel luminance in texture units
 * (linear), area in arcsec^2, pooled = vision.js pooledMoments of the pixel luminances.
 */
export async function loadSource(gl, image) {
  const res = await fetch(image.url);
  if (!res.ok) throw new Error(`${image.url}: HTTP ${res.status}`);
  let tex, size, lum, mono;
  if (image.encoding === 'half') {
    const { width, height, values } = await decodeGray16(await res.arrayBuffer());
    size = [width, height];
    tex = mipmapped(gl, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, width, height, 0, gl.RED, gl.HALF_FLOAT, values));
    lum = Float64Array.from(values, halfToFloat);
    mono = true;
  } else {
    const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    size = [bmp.width, bmp.height];
    tex = mipmapped(gl, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp));
    const c2d = new OffscreenCanvas(size[0], size[1]).getContext('2d');
    c2d.drawImage(bmp, 0, 0);
    const px = c2d.getImageData(0, 0, size[0], size[1]).data;
    lum = new Float64Array(size[0] * size[1]);
    for (let i = 0; i < lum.length; i++) {
      lum[i] = LUMA[0] * SRGB_TO_LINEAR[px[4 * i]] + LUMA[1] * SRGB_TO_LINEAR[px[4 * i + 1]] + LUMA[2] * SRGB_TO_LINEAR[px[4 * i + 2]];
    }
    mono = false;
  }
  const sum = lum.reduce((a, v) => a + v, 0);
  // A NaN or empty image would otherwise scale to an invisible object.
  if (!(sum > 0)) throw new Error(`${image.url}: total pixel luminance is ${sum}`);
  return { id: image.url, tex, size, scale: image.scale, mono, sum, area: size[0] * size[1] * image.scale ** 2,
    pooled: pooledMoments(lum, size[0], size[1], image.scale) };
}
