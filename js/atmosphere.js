// Kolmogorov turbulence: Fried parameter and image motion. Lengths in m, angles in rad.

const REF_LAMBDA = 500e-9;

/** Fried parameter r0 at 500 nm for a long-exposure seeing FWHM. */
export function friedParameter(seeingFwhm) { return 0.98 * REF_LAMBDA / seeingFwhm; }

/** r0 scaled to another wavelength. */
export function friedAt(r0, lambda) { return r0 * Math.pow(lambda / REF_LAMBDA, 1.2); }

/** Long-exposure seeing FWHM for Fried parameter r0 at wavelength lambda. */
export function seeingFwhm(r0, lambda) { return 0.98 * lambda / r0; }

/**
 * Radius (in FWHM) beyond which the long-exposure seeing profile stays below `level` of its peak:
 * P/P0 <= 0.05 (r / FWHM)^(-11/3) from 2 FWHM out (agent_helpers/seeing_halo.mjs). The
 * short-exposure profile has the same wings.
 */
export function seeingHaloRadius(level) { return Math.max(2, (0.05 / level) ** (3 / 11)); }

/**
 * Distance (in FWHM) past the edge of a uniform half-plane of light beyond which the seeing
 * spills less than `level` of its surface brightness: <= 0.025 (x / FWHM)^(-5/3) from 5 FWHM out
 * (agent_helpers/seeing_halo.mjs).
 */
export function seeingSpillRadius(level) { return Math.max(5, (0.025 / level) ** (3 / 5)); }

/** One-axis RMS image motion for aperture D. */
export function tiltRms(D, r0) { return Math.sqrt(0.182 * REF_LAMBDA ** 2 * D ** (-1 / 3) * r0 ** (-5 / 3)); }
