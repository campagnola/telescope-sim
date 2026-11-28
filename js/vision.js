// Photometry and the observer's eye: sky background, star illuminance, detection threshold
// (Hecht/Schaefer 1990 model) and limiting magnitude.
import { REF_WAVELENGTH } from './optics.js';
import { ARCSEC } from './units.js';

const LUX_MAG0 = 2.54e-6;      // illuminance of a V = 0 star outside the atmosphere (lux)
const NL_PER_CDM2 = 1 / 3.183e-6;
const LUX_PER_FTCD = 10.764;
// Magnitude offset relative to the Hecht/Schaefer threshold; average gives a naked-eye limit
// of ~6.4 at SQM 21.5 (zenith extinction 0.2).
const SKILL_LOSS = { expert: -0.6, average: -0.2, novice: 0.3 };
const MONOCULAR = 1.41; // telescope uses one eye

export function skyLuminance(sqm) { return 10.8e4 * Math.pow(10, -0.4 * sqm); }
export function mag2lux(m) { return LUX_MAG0 * Math.pow(10, -0.4 * m); }
export function lux2mag(e) { return -2.5 * Math.log10(e / LUX_MAG0); }
export function surfaceMag(cdm2) { return -2.5 * Math.log10(cdm2 / 10.8e4); }

/** Optical throughput: two mirror reflections and the eyepiece. */
export function throughput(scope, eyepiece) { return scope.reflectivity ** 2 * eyepiece.transmission; }

/** Sky luminance seen in the eyepiece (cd/m^2). */
export function eyepieceBackground(sky, d, scope, eyepiece, observer) {
  const dim = Math.min(1, (d.exitPupil / observer.pupil) ** 2);
  return skyLuminance(sky.sqm) * throughput(scope, eyepiece) * dim;
}

/** Atmospheric extinction (magnitudes) — transparency setting is extinction at the zenith. */
export function extinction(sky) { return sky.transparency; }

/** Equivalent naked-eye illuminance at the eye (lux) for a star of magnitude m. */
export function starIlluminance(m, d, scope, eyepiece, observer, sky) {
  const eyeArea = Math.PI / 4 * observer.pupil ** 2;
  const spill = Math.min(1, (observer.pupil / d.exitPupil) ** 2); // light outside the eye pupil is lost
  return mag2lux(m + extinction(sky)) * throughput(scope, eyepiece) * d.clearArea / eyeArea * spill;
}

/** Threshold illuminance (lux) for a point source against background B (cd/m^2), one eye. */
export function thresholdIlluminance(B, observer) {
  const nL = B * NL_PER_CDM2;
  const [c1, c2] = nL < 1479 ? [10 ** -9.8, 10 ** -1.9] : [10 ** -8.35, 10 ** -5.9];
  const ftcd = c1 * (1 + Math.sqrt(c2 * nL)) ** 2;
  return ftcd * LUX_PER_FTCD * MONOCULAR * Math.pow(10, 0.4 * SKILL_LOSS[observer.skill]);
}

/**
 * Factor by which a star's threshold rises once its apparent image exceeds the eye's spatial
 * summation area (~15 arcmin dark-adapted). starDiamRad: star image diameter on the sky.
 */
export function sizeFactor(starDiamRad, mag) {
  const apparentArcsec = starDiamRad * mag / ARCSEC;
  return Math.sqrt(Math.max(1, apparentArcsec / 900));
}

/** Seeing-disc plus Airy core diameter (rad) at the reference wavelength. */
export function starDiameter(sky, D) {
  const seeing = sky.seeing * ARCSEC;
  const airy = 2.44 * REF_WAVELENGTH * 1e-9 / (D * 1e-3);
  return Math.hypot(seeing, airy);
}

/** Threshold illuminance (lux) for a star seen in the eyepiece against background B. */
function telescopeThreshold(B, d, observer, sky) {
  return thresholdIlluminance(B, observer) * sizeFactor(starDiameter(sky, d.effAperture), d.mag);
}

export function limitingMagnitude(d, scope, eyepiece, observer, sky) {
  const B = eyepieceBackground(sky, d, scope, eyepiece, observer);
  const Eth = telescopeThreshold(B, d, observer, sky);
  const E0 = starIlluminance(0, d, scope, eyepiece, observer, sky);
  return -2.5 * Math.log10(Eth / E0);
}

export function nakedEyeLimit(sky, observer) {
  const Eth = thresholdIlluminance(skyLuminance(sky.sqm), observer) / MONOCULAR;
  return lux2mag(Eth) - extinction(sky);
}

/**
 * Display mapping calibrated on the detection threshold: a star at the limiting magnitude,
 * focused, has image peak luminance Lth and is shown as a just-visible increment jnd above the
 * displayed sky level bgDisp. omega is the apparent solid angle of one image pixel (sr). On a
 * bright object (adaptLum > 0, cd/m^2) the eye is light adapted instead, and the display maps
 * luminance relative to that level.
 */
export function displayTone(d, scope, eyepiece, observer, sky, pixelRad, seeingFwhm, brightness, adaptLum) {
  const bgLum = eyepieceBackground(sky, d, scope, eyepiece, observer);
  const Eth = telescopeThreshold(bgLum, d, observer, sky);
  const omega = (pixelRad * d.mag) ** 2;
  const fwhmPx = Math.hypot(seeingFwhm, 1.03 * REF_WAVELENGTH * 1e-9 / (d.effAperture * 1e-3)) / pixelRad;
  const peakFrac = 1 / (1 + 1.133 * fwhmPx * fwhmPx);
  const bgDisp = Math.min(0.3, 0.004 * Math.pow(bgLum / 1e-4, 0.7));
  return { bgLum, Eth, omega, Lth: Eth * peakFrac / omega, bgDisp, jnd: (0.008 + 0.04 * bgDisp) * brightness, adapt: adaptLum / brightness };
}
