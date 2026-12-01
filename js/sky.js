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

/** starColor at B-V rounded to 0.1, for the many stars of a field or cluster (keeps the cache small). */
export function roundedStarColor(bv) { return starColor(Math.round(bv * 10) / 10); }

// Cumulative star counts per square degree brighter than V = m: log10 N = A + B (m - 6).
const COUNT_A = -0.9, COUNT_B = 0.42;
const FIELD_CELL = 900; // arcsec: side of the sky cells random fields are drawn in
/** Star density of the random-field target at setting 1, relative to average sky. */
export const FIELD_TARGET_DENSITY = 10;

/**
 * Stars for the current target. `region` ({ center: [x, y], radius }, arcsec) is the part of the
 * sky in view: it bounds the random field; the grid fills its radius about the origin.
 * `magLimit` is the faintest generated random-field star.
 */
export function makeStars(target, region, magLimit) {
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
      const sp = target.gridSpacing * 60, n = Math.ceil(region.radius / sp) + 1, out = [];
      const col = starColor(0.6);
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        if (Math.hypot(i, j) * sp <= region.radius + sp) out.push({ x: i * sp, y: j * sp, mag: target.gridMag, color: col });
      }
      return out;
    }
    case 'field': return randomField(FIELD_TARGET_DENSITY * target.fieldDensity, target.fieldSeed, magLimit, region);
    default: throw new Error(`unknown target type ${target.type}`);
  }
}

/**
 * Random field stars brighter than magLimit, density 1 = average sky, in the sky cells that meet
 * `region` ({ center: [x, y], radius }, arcsec). Each cell draws its stars from its own seed,
 * brightest first, so a star keeps its place and magnitude whatever region and magLimit are drawn.
 */
export function randomField(density, seed, magLimit, { center: [cx, cy], radius }) {
  // Expected stars per cell brighter than V = 6, and brighter than magLimit.
  const n6 = (FIELD_CELL / 3600) ** 2 * density * 10 ** COUNT_A;
  const nLimit = n6 * 10 ** (COUNT_B * (magLimit - 6));
  const out = [];
  for (let i = Math.floor((cx - radius) / FIELD_CELL); i * FIELD_CELL <= cx + radius; i++) {
    for (let j = Math.floor((cy - radius) / FIELD_CELL); j * FIELD_CELL <= cy + radius; j++) {
      const x0 = i * FIELD_CELL, y0 = j * FIELD_CELL;
      const nearX = Math.min(Math.max(cx, x0), x0 + FIELD_CELL), nearY = Math.min(Math.max(cy, y0), y0 + FIELD_CELL);
      if (Math.hypot(nearX - cx, nearY - cy) > radius) continue;
      const rnd = mulberry32(seed * 7919 ^ Math.imul(i, 0x9E3779B1) ^ Math.imul(j, 0x85EBCA77));
      // A Poisson process in the expected cumulative count n, which sets each star's magnitude.
      for (let n = -Math.log(1 - rnd()); n < nLimit; n -= Math.log(1 - rnd())) {
        const x = x0 + FIELD_CELL * rnd(), y = y0 + FIELD_CELL * rnd();
        const mag = 6 + Math.log10(n / n6) / COUNT_B;
        const bv = Math.min(2, Math.max(-0.3, 0.7 + 0.4 * gauss(rnd)));
        out.push({ x, y, mag, color: roundedStarColor(bv) });
      }
    }
  }
  return out;
}

function gauss(rnd) { return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()); }
