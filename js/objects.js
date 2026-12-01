// Catalogued targets. Solar-system bodies and galaxies are real images (north up, east left)
// scaled to their total V magnitude; star clusters are catalogued stars, or synthesized from
// their published structure (King profile) and luminosity function, with the light of stars too
// faint to draw spread over the same profile. Angles in arcsec, magnitudes V.
import { starColor, roundedStarColor, mulberry32, randomField } from './sky.js';
import { pooledMoments } from './vision.js';

// Galaxy images: SDSS DR16 r band via NASA SkyView, sky-subtracted half floats feathered at the
// edges, in 16-bit PNGs (agent_helpers/fits_prep.mjs); V from their SDSS photometry, V = r + 0.25.
// Planet images are Hubble filter composites: `channels` gives the filter wavelength (nm) each of
// R, G, B records, and the image is converted to true colour (gl/source.js) using the planet's
// geometric albedo in U, B, V, Rc, Ic (Mallama, Krobusek & Pavlov 2017, Icarus 282, 19, table 7;
// Saturn's is its globe's). Saturn's four filters were shown as blue (F439W), cyan (F502N), green
// (F550W) and red (F658N); cyan is taken as half blue, half green, so those channels record the
// weighted mean wavelengths (439 + 502 / 2) / 1.5 and (550 + 502 / 2) / 1.5.
// The published Jupiter and Saturn pictures are not sRGB-encoded. Jupiter's values are linear in
// intensity: the Red Spot's contrast in each channel matches the calibrated OPAL maps of the same
// day (agent_helpers/opal_grs_contrast.mjs), and so does its limb darkening, about mu^1 (the maps'
// Minnaert law; agent_helpers/limb_profile_check.mjs). Saturn's limb darkening (mu^0.51, 0.28,
// 0.13 in R, G, B) matches the Minnaert law of the OPAL 2018 maps (mu^0.72, 0.44, 0.2) with
// intensity ~ value^1.5. Mars is built from calibrated frames (agent_helpers/mars_prep.mjs).
// A monochrome image's light has colour index `bv` (B-V), or is white without one.
// Planet moons: plausible elongations (Jupiter equatorial radius 22", Saturn 10.4"). Mars's
// moons are left out: next to the planet they are lost in its glare, which is not modelled.
export const OBJECTS = {
  moon: {
    name: 'Moon (first quarter)', mag: -10.1,
    image: { url: 'assets/moon.jpg', scale: 0.913 },
    credit: 'Moon: NASA Scientific Visualization Studio, from LRO data',
  },
  // Mars on 2003 Aug 27 at 10 UT: diameter 25.13", V -2.94, phase 5.0° (JPL Horizons).
  mars: {
    name: 'Mars (2003 opposition)', mag: -2.94, compact: true,
    image: { url: 'assets/mars.jpg', scale: 0.04554, channels: [673, 502, 410] },
    albedo: [0.060, 0.088, 0.170, 0.250, 0.285],
    credit: 'Mars: NASA/ESA Hubble WFPC2 frames, 2003 Aug 27 (program 10065, J. Bell), converted to true colour',
  },
  jupiter: {
    name: 'Jupiter', mag: -2.4, compact: true,
    image: { url: 'assets/jupiter.jpg', scale: 0.0815, channels: [631, 502, 395], gamma: 1 },
    albedo: [0.358, 0.443, 0.538, 0.513, 0.389],
    moons: [[-95, 1, 5.0, 1.17], [160, -2, 5.3, 0.87], [-290, 3, 4.6, 0.83], [470, -5, 5.6, 0.86]], // Io, Europa, Ganymede, Callisto: x, y, V, B-V
    credit: 'Jupiter: NASA, ESA, A. Simon (GSFC); Hubble 2017, filters converted to true colour',
  },
  saturn: {
    name: 'Saturn (rings open 26°)', mag: -0.4, compact: true,
    image: { url: 'assets/saturn.jpg', scale: 0.0361, channels: [658, (550 + 502 / 2) / 1.5, (439 + 502 / 2) / 1.5], gamma: 1.5 },
    albedo: [0.203, 0.339, 0.499, 0.646, 0.543],
    moons: [[-180, 45, 8.4, 1.28], [70, -25, 9.7, 0.76], [-55, 15, 10.4, 0.71], [40, 16, 10.2, 0.73]], // Titan, Rhea, Dione, Tethys
    credit: 'Saturn: NASA, ESA, E. Karkoschka (U. Arizona); Hubble 2004, filters converted to true colour',
  },
  // Every Gaia DR3 star to V 17 within 2° (agent_helpers/pleiades_prep.mjs), and the reflection
  // nebula from the DSS2 Red plate with the stars removed, its photographic response inverted
  // and its brightness scaled to photoelectric photometry (agent_helpers/pleiades_nebula_prep.mjs);
  // its colour is the mean nebular B-V of that photometry (Johnson 1960, PASP 72, 10).
  m45: {
    name: 'M45 Pleiades', mag: 3.20,
    image: { url: 'assets/pleiades_nebula.png', encoding: 'half', scale: 9, bv: -0.31 },
    catalog: 'assets/pleiades.json',
    credit: 'Pleiades: stars ESA/Gaia/DPAC, Gaia DR3 via MAST; nebula Digitized Sky Survey (POSS-II, Caltech/STScI)',
  },
  m51: {
    name: 'M51 Whirlpool Galaxy', mag: 8.0,
    image: { url: 'assets/m51.png', encoding: 'half', scale: 0.75 },
    credit: 'M51: Sloan Digital Sky Survey DR16 via NASA SkyView (CC BY)',
  },
  m81: {
    name: 'M81 and M82', mag: 6.4,
    image: { url: 'assets/m81_m82.png', encoding: 'half', scale: 2 },
    credit: 'M81/M82: Sloan Digital Sky Survey DR16 via NASA SkyView (CC BY)',
  },
  m104: {
    name: 'M104 Sombrero Galaxy', mag: 8.1,
    image: { url: 'assets/m104.png', encoding: 'half', scale: 0.72 },
    credit: 'M104: Sloan Digital Sky Survey DR16 via NASA SkyView (CC BY)',
  },
  // M13: Harris (2010) structure and distance; giant branch slope 0.27 dex/mag from the tip at
  // V 11.9, horizontal branch from the R-parameter (N_HB / N_RGB above it = 1.3).
  m13: {
    name: 'M13 globular cluster (synthetic stars)',
    cluster: {
      mag: 5.8, rc: 37, rt: 1260, glowBV: 0.68, fieldDensity: 1,
      parts: [
        { n: 5480, V: [11.9, 18.5], slope: 0.27, bv: [1.45, 0.75] }, // red giant branch
        { n: 60, V: [12.6, 14.8], slope: 0, bv: [1.1, 0.9] },        // asymptotic giant branch
        { n: 700, V: [14.8, 16.5], slope: 0, bv: [0.15, -0.05] },    // (blue) horizontal branch
      ],
    },
    credit: 'M13: synthetic stars from published structure and luminosity function',
  },
  // M11: distance modulus (V) 12.7 with E(B-V) 0.43, age ~250 Myr (turnoff V ~11).
  m11: {
    name: 'M11 Wild Duck Cluster (synthetic stars)',
    cluster: {
      mag: 5.8, rc: 60, rt: 960, glowBV: 0.9, fieldDensity: 8,
      parts: [
        { n: 3, V: [8.5, 10], slope: 0, bv: [0.3, 0.3] },          // bright blue members
        { n: 30, V: [11, 11.8], slope: 0, bv: [1.55, 1.45] },      // red giants
        { n: 1900, V: [11, 18], slope: 0.2, bv: [0.5, 1.4] },      // main sequence
      ],
    },
    credit: 'M11: synthetic stars from published structure and luminosity function',
  },
};

/** King (1962) surface density at radius r (unnormalized). */
export function kingProfile(r, rc, rt) {
  if (r >= rt) return 0;
  return (1 / Math.sqrt(1 + (r / rc) ** 2) - 1 / Math.sqrt(1 + (rt / rc) ** 2)) ** 2;
}

/** Integral of the King profile over the plane (same units as kingProfile * arcsec^2). */
function kingTotal(rc, rt) {
  const n = 4000;
  let s = 0;
  for (let i = 0; i < n; i++) { const r = (i + 0.5) * rt / n; s += kingProfile(r, rc, rt) * 2 * Math.PI * r * rt / n; }
  return s;
}

/** vision.js pooledMoments of the King profile, sampled on a 256 x 256 grid across its tidal diameter. */
function kingPooled(rc, rt) {
  const n = 256, cell = 2 * rt / n;
  const values = Float64Array.from({ length: n * n }, (_, i) => kingProfile(Math.hypot((i % n + 0.5) * cell - rt, (Math.floor(i / n) + 0.5) * cell - rt), rc, rt));
  return pooledMoments(values, n, n, cell);
}

/** Radii drawn from a King profile. */
function kingRadii(rc, rt, count, rnd) {
  const n = 4000, cdf = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { const r = (i + 0.5) * rt / n; cdf[i + 1] = cdf[i] + kingProfile(r, rc, rt) * r; }
  const out = [];
  for (let k = 0; k < count; k++) {
    const u = rnd() * cdf[n];
    let lo = 0, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cdf[m] < u) lo = m; else hi = m; }
    out.push((lo + (u - cdf[lo]) / (cdf[hi] - cdf[lo])) * rt / n);
  }
  return out;
}

/**
 * Every star of a cluster (seeded, so the same each time), from its luminosity function parts:
 * n stars with dN/dV ~ 10^(slope V) over V, colour varying linearly over V.
 */
export function clusterStars(cluster, seed) {
  const rnd = mulberry32(seed);
  const out = [];
  for (const part of cluster.parts) {
    const [V0, V1] = part.V;
    const radii = kingRadii(cluster.rc, cluster.rt, part.n, rnd);
    for (const r of radii) {
      const u = rnd();
      const V = part.slope ? V0 + Math.log10(1 + u * (10 ** (part.slope * (V1 - V0)) - 1)) / part.slope : V0 + u * (V1 - V0);
      const bv = part.bv[0] + (part.bv[1] - part.bv[0]) * (V - V0) / (V1 - V0);
      const th = 2 * Math.PI * rnd();
      out.push({ x: r * Math.cos(th), y: r * Math.sin(th), mag: V, color: roundedStarColor(bv) });
    }
  }
  return out;
}

/**
 * Point sources of an object brighter than magLimit, and for a cluster its glow: the light left
 * over (fainter members and unlisted ones) spread over the King profile, as an extended source
 * { source: { id, king: [rc, rt], sum, scale, area, pooled }, mag, color } (sum: profile integral
 * over arcsec^2, so scale is 1 arcsec per unit; area and pooled as for image sources, gl/source.js);
 * glow is null otherwise. A cluster's field stars fill `region` (sky.js randomField). `catalog`
 * is the loaded star catalogue of an object that has one (obj.catalog).
 */
export function objectStars(obj, magLimit, region, catalog) {
  if (obj.moons) return { stars: obj.moons.map(([x, y, mag, bv]) => ({ x, y, mag, color: starColor(bv) })), glow: null };
  if (obj.catalog) {
    return { stars: catalog.stars.filter(([, , V]) => V < magLimit).map(([x, y, mag, bv]) => ({ x, y, mag, color: roundedStarColor(bv) })),
      glow: null };
  }
  if (!obj.cluster) return { stars: [], glow: null };
  const c = obj.cluster;
  const members = clusterStars(c, 1);
  const shown = members.filter(s => s.mag < magLimit);
  const shownFlux = shown.reduce((f, s) => f + 10 ** (-0.4 * s.mag), 0);
  const glowFlux = 10 ** (-0.4 * c.mag) - shownFlux;
  if (!(glowFlux > 0)) throw new Error(`cluster members outshine the cluster's total magnitude ${c.mag}`);
  const field = randomField(c.fieldDensity, 1, magLimit, region);
  const glow = {
    source: { id: `king ${c.rc} ${c.rt}`, king: [c.rc, c.rt], sum: kingTotal(c.rc, c.rt), scale: 1, area: (2 * c.rt) ** 2,
      pooled: kingPooled(c.rc, c.rt) },
    mag: -2.5 * Math.log10(glowFlux), color: starColor(c.glowBV),
  };
  return { stars: [...shown, ...field], glow };
}
