// Star targets. Positions are sky offsets in arcsec (x right, y up) from the target origin.
import { cmf, xyzToLinearSRGB, LUMA } from './optics.js';
import { DEG } from './units.js';

export function mulberry32(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const colorCache = new Map();

/** Linear sRGB colour of a star with colour index B-V, normalized to unit luminance. */
export function starColor(bv) {
  if (colorCache.has(bv)) return colorCache.get(bv);
  const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)); // Ballesteros 2012
  const xyz = [0, 0, 0];
  for (let l = 380; l <= 720; l += 5) {
    const B = 1 / ((l * 1e-9) ** 5 * (Math.exp(1.4388e-2 / (l * 1e-9 * T)) - 1));
    cmf(l).forEach((v, i) => { xyz[i] += v * B; });
  }
  const rgb = xyzToLinearSRGB(xyz.map(v => v / xyz[1])).map(c => Math.max(0, c));
  const Y = LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2];
  const out = rgb.map(c => c / Y);
  colorCache.set(bv, out);
  return out;
}

// Cumulative star counts per square degree brighter than V = m: log10 N = A + B (m - 6).
const COUNT_A = -0.9, COUNT_B = 0.42;
const FIELD_RADIUS_DEG = 1.6;

/**
 * Stars for the current target. `fieldRadiusArcsec` bounds the generated grid, `magLimit` the
 * faintest generated random-field star.
 */
export function makeStars(target, fieldRadiusArcsec, magLimit) {
  switch (target.type) {
    case 'star':
      return [{ x: 0, y: 0, mag: target.starMag, color: starColor(target.starBV) }];
    case 'double': {
      const pa = target.doublePA * DEG;
      // Position angle is measured from north (up) through east (left on the sky).
      const dx = -Math.sin(pa) * target.doubleSep, dy = Math.cos(pa) * target.doubleSep;
      return [
        { x: -dx / 2, y: -dy / 2, mag: target.doubleMagA, color: starColor(target.doubleBVA) },
        { x: dx / 2, y: dy / 2, mag: target.doubleMagB, color: starColor(target.doubleBVB) },
      ];
    }
    case 'grid': {
      const sp = target.gridSpacing * 60, n = Math.ceil(fieldRadiusArcsec / sp) + 1, out = [];
      const col = starColor(0.6);
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        if (Math.hypot(i, j) * sp <= fieldRadiusArcsec + sp) out.push({ x: i * sp, y: j * sp, mag: target.gridMag, color: col });
      }
      return out;
    }
    case 'field': return randomField(target.fieldDensity, target.fieldSeed, magLimit);
    default: throw new Error(`unknown target type ${target.type}`);
  }
}

/** Random field stars brighter than magLimit; density 1 = average sky. */
export function randomField(density, seed, magLimit) {
  const rnd = mulberry32(seed * 7919);
  const area = Math.PI * FIELD_RADIUS_DEG ** 2;
  const count = Math.round(area * density * 10 ** (COUNT_A + COUNT_B * (magLimit - 6)));
  const out = [];
  for (let i = 0; i < count; i++) {
    const r = FIELD_RADIUS_DEG * 3600 * Math.sqrt(rnd()), th = 2 * Math.PI * rnd();
    const mag = magLimit + Math.log10(1 - rnd()) / COUNT_B;
    const bv = Math.min(2, Math.max(-0.3, 0.7 + 0.4 * gauss(rnd)));
    out.push({ x: r * Math.cos(th), y: r * Math.sin(th), mag, color: starColor(Math.round(bv * 10) / 10) });
  }
  return out;
}

function gauss(rnd) { return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()); }
