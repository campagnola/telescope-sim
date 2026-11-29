// Photometry and the observer's eye: sky background, star illuminance, adaptation, and detection
// thresholds from the visibility model of Crumey (2014, MNRAS 442, 2600), which covers uniform
// targets of any size, from point sources to large discs, against any background luminance.
// Luminances in cd/m^2, illuminances in lux, solid angles in sr.
import { ARCSEC, DEG } from './units.js';

const LUX_MAG0 = 2.54e-6; // illuminance of a V = 0 star outside the atmosphere (lux)
// Field factor F (Crumey 2014, section 3.1): typical observers lie between 1.4 and 2.4 (naked-eye
// limits 6.57 to 5.98 at 21.83 mag/arcsec^2); 2 is his notional value.
const FIELD_FACTOR = { expert: 1.4, average: 2, novice: 2.4 };
const MONOCULAR = Math.SQRT2; // F_T: a telescope is used with one eye (Crumey section 1.6.4)
// Below this background the eye's thresholds stop falling (Crumey's zero-background cut-off, eq 70).
const DARK_LIMIT = 1e-5;
// Fits to Blackwell's (1946) data, valid from darkness to daylight: Ricco constant R(B) (sr; eqs 25,
// 28) and large-target contrast threshold C_inf(B) (eqs 39, 40).
const R_FIT = [5.949e-8, -2.389e-7, 2.459e-7, 4.120e-4, -4.225e-4];
const C_FIT = [9.606e-6, -4.112e-5, 5.019e-5, 4.837e-3, -4.884e-3];
// Apparent angle over which the eye adapts to what it looks at: the fovea, about 1-2 degrees.
const ADAPT_POOL = 1 * DEG;

export function mag2lux(m) { return LUX_MAG0 * Math.pow(10, -0.4 * m); }
export function lux2mag(e) { return -2.5 * Math.log10(e / LUX_MAG0); }
/** Luminance of a surface brightness (mag/arcsec^2): the illuminance of 1 arcsec^2 per its solid angle. */
export function skyLuminance(sqm) { return mag2lux(sqm) / ARCSEC ** 2; }
export function surfaceMag(cdm2) { return lux2mag(cdm2 * ARCSEC ** 2); }

/** Optical throughput: two mirror reflections and the eyepiece. */
export function throughput(scope, eyepiece) { return scope.reflectivity ** 2 * eyepiece.transmission; }

/** Fraction of the aperture used by the eye (effAperture) that the secondary and vanes leave clear. */
function clearFraction(d) { return d.clearArea / (Math.PI / 4 * d.effAperture ** 2); }

/** Sky luminance seen in the eyepiece (cd/m^2). */
export function eyepieceBackground(sky, d, scope, eyepiece, observer) {
  const dim = Math.min(1, (d.exitPupil / observer.pupil) ** 2);
  return skyLuminance(sky.sqm) * throughput(scope, eyepiece) * clearFraction(d) * dim;
}

/** Atmospheric extinction (magnitudes) — transparency setting is extinction at the zenith. */
export function extinction(sky) { return sky.transparency; }

/**
 * Equivalent naked-eye illuminance at the eye (lux) for a star of magnitude m: the light of the
 * clear part of the aperture that the eye pupil admits (effAperture), spread over the eye pupil.
 */
export function starIlluminance(m, d, scope, eyepiece, observer, sky) {
  return mag2lux(m + extinction(sky)) * throughput(scope, eyepiece) * d.clearArea / (Math.PI / 4 * observer.pupil ** 2);
}

/** Crumey's model parameters at background B: Ricco constant R (sr), C_inf and exponent q (eqs 42-44). */
function crumey(B) {
  const b = Math.max(B, DARK_LIMIT), s = b ** -0.25, h = b ** -0.5;
  const R = (Math.sqrt(R_FIT[0] * h + R_FIT[1] * s + R_FIT[2]) + R_FIT[3] * s + R_FIT[4]) ** 2;
  const C = Math.sqrt(C_FIT[0] * h + C_FIT[1] * s + C_FIT[2]) + C_FIT[3] * s + C_FIT[4];
  const q = b >= 3.4 ? 1.146 - 0.0885 * Math.log10(b) : b >= 0.193 ? 0.8861 + 0.4 * Math.log10(b) : 0.6;
  return { b, R, C, q };
}

/**
 * Threshold luminance increment of a uniform target of solid angle A against background B, for
 * field factor phi (Crumey eqs 41, 58): Ricco's law (fixed illuminance) for small targets, a fixed
 * contrast for large ones.
 */
export function thresholdIncrement(B, A, phi) {
  const { b, R, C, q } = crumey(B);
  return phi * b * ((R / A) ** q + C ** q) ** (1 / q);
}

/** Threshold illuminance (lux) of a point source against background B (Crumey eq 34). */
export function pointThreshold(B, phi) {
  const { b, R } = crumey(B);
  return phi * b * R;
}

/** Field factor of the observer at the eyepiece (Crumey eq 77, F_M = 1). */
export function eyepieceFieldFactor(observer) { return MONOCULAR * FIELD_FACTOR[observer.skill]; }

/** Faintest star (V) at threshold in the eyepiece, the eye adapted to luminance Ba. */
export function limitingMagnitude(d, scope, eyepiece, observer, sky, Ba) {
  const E0 = starIlluminance(0, d, scope, eyepiece, observer, sky);
  return -2.5 * Math.log10(pointThreshold(Ba, eyepieceFieldFactor(observer)) / E0);
}

export function nakedEyeLimit(sky, observer) {
  return lux2mag(pointThreshold(skyLuminance(sky.sqm), FIELD_FACTOR[observer.skill])) - extinction(sky);
}

/**
 * Luminance-weighted mean (sum P^2 / sum P) of an image's values P pooled over squares of 2^k
 * cells, for k = 0, 1, ... up to the whole image: [{ side (arcsec), moment }] for cells of
 * `cell` arcsec.
 */
export function pooledMoments(values, w, h, cell) {
  let sums = Float64Array.from(values), counts = new Float64Array(w * h).fill(1);
  const total = sums.reduce((a, v) => a + v, 0);
  const out = [];
  for (let side = 1; ; side *= 2) {
    let m = 0;
    for (let i = 0; i < sums.length; i++) m += sums[i] * sums[i] / counts[i];
    out.push({ side: side * cell, moment: m / total });
    if (w === 1 && h === 1) return out;
    const w2 = Math.ceil(w / 2), h2 = Math.ceil(h / 2);
    const s2 = new Float64Array(w2 * h2), c2 = new Float64Array(w2 * h2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const j = (y >> 1) * w2 + (x >> 1);
      s2[j] += sums[y * w + x];
      c2[j] += counts[y * w + x];
    }
    [sums, counts, w, h] = [s2, c2, w2, h2];
  }
}

/**
 * Luminance the eye adapts to: the luminance-weighted mean, over the field of view, of the
 * extended light (sky plus object) pooled over ADAPT_POOL of apparent angle; the eye adapts to
 * what it looks at, and looks at what is bright. Stars are left out: a star's image covers too few
 * receptors to change the eye's adaptation (its glare is not modelled).
 *  sky: eyepiece sky luminance; fieldArea: true-sky solid angle of the field; mag: magnification
 *  object: null, or { surface (eyepiece luminance per source unit), source: { sum, scale (arcsec
 *          per source unit), area (arcsec^2), pooled (pooledMoments) } }
 */
export function adaptationLuminance(sky, fieldArea, mag, object) {
  if (!object) return sky;
  const { surface, source } = object;
  // Pooled moment at the pool size, interpolated in log size between the computed levels.
  const pool = ADAPT_POOL / mag / ARCSEC, levels = source.pooled;
  const k = Math.min(levels.length - 1, Math.max(0, Math.log2(pool / levels[0].side)));
  const k0 = Math.min(levels.length - 2, Math.floor(k)), t = k - k0;
  const moment = levels[k0].moment * (levels[k0 + 1].moment / levels[k0].moment) ** t;
  // The object's light inside the field: all of it, or the field's share of a larger object.
  const pxArea = (source.scale * ARCSEC) ** 2;
  const share = Math.min(1, fieldArea / (source.area * ARCSEC ** 2));
  const I = share * surface * source.sum * pxArea; // integral of the object's luminance over the field
  const J = I * surface * moment;                  // ... of its square, pooled
  return (fieldArea * sky ** 2 + 2 * sky * I + J) / (fieldArea * sky + I);
}

/** Mesopic range (cd/m^2), between night (scotopic) and day (photopic) vision (CIE 2010, cited by Crumey). */
export const MESOPIC = [0.005, 5];

/** Kind of vision when adapted to luminance B. */
export function visionRegime(B) { return B < MESOPIC[0] ? 'scotopic' : B < MESOPIC[1] ? 'mesopic' : 'photopic'; }
