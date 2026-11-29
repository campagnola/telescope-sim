// Photometric consistency of vision.js / main.js: an extended object with the sky's own surface
// brightness must have the eyepiece sky's luminance times the atmospheric transmission (object
// light and sky light pass the same aperture, obstruction, mirrors and eye pupil). Prints the
// ratio (object luminance via the main.js `surface` chain) / (eyepieceBackground x 10^-0.4 ext),
// which should be 1 at every exit pupil.
// usage: node agent_helpers/photometry_consistency.mjs
import { derived } from '../js/optics.js';
import { starIlluminance, eyepieceBackground, mag2lux, throughput, extinction } from '../js/vision.js';
import { ARCSEC } from '../js/units.js';

const scope = { D: 150, F: 600, secondary: 42, vanes: 4, vaneWidth: 1, reflectivity: 0.9 };
const observer = { pupil: 6, skill: 'average' };
const sky = { sqm: 21.0, transparency: 0.2 };
for (const f of [5, 10, 25, 32, 40]) {
  const ep = { f, afov: 50, fieldStop: null, transmission: 0.95 };
  const d = derived(scope, ep, observer);
  const E0 = starIlluminance(0, d, scope, ep, observer, sky);
  // Luminance of a uniform source of surface brightness sqm: illuminance of 1 arcsec^2 / its apparent solid angle.
  const L = E0 * 10 ** (-0.4 * sky.sqm) / (ARCSEC * d.mag) ** 2;
  const bg = eyepieceBackground(sky, d, scope, ep, observer);
  // Direct: light from the clear part of the aperture that enters the eye, per apparent solid angle.
  const eyeArea = Math.PI / 4 * observer.pupil ** 2;
  const direct = mag2lux(sky.sqm + extinction(sky)) * throughput(scope, ep) * d.clearArea / eyeArea / (ARCSEC * d.mag) ** 2;
  console.log(`f ${String(f).padStart(2)} mm: exit pupil ${d.exitPupil.toFixed(2)} mm, effAperture ${d.effAperture.toFixed(0)} mm | ` +
    `object/sky ratio ${(L / (bg * 10 ** (-0.4 * extinction(sky)))).toFixed(3)} | object/direct ${(L / direct).toFixed(3)} | ` +
    `clear fraction of the used pupil ${(d.clearArea / (Math.PI / 4 * d.effAperture ** 2)).toFixed(3)}`);
}
