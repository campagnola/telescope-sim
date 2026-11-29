// The display and its viewer. Eyepiece luminances are shown so that each feature is as visible on
// the screen, to someone sitting at it, as it is in the eyepiece to the observer: both viewers'
// thresholds come from the same visibility model (vision.js, Crumey 2014), the observer's at the
// eye's adaptation luminance and the feature's apparent size, the screen viewer's at their own
// adaptation and the feature's size on the screen.
//
// Visibility of a feature, in multiples of threshold: the largest, over square pools of 1, 2, 4,
// ... image pixels centred on it, of its mean luminance in the pool over the threshold for a
// target of the pool's area (Crumey's thresholds already include the eye's spatial summation, so
// a target at its threshold has visibility 1). The display gain is the ratio of the observer's to
// the viewer's visibility, so a feature at the observer's threshold is shown at the viewer's. That
// is the right gain for features near threshold, which is where night vision works; in day vision
// (the Moon, planets) features are far above threshold and seen at their physical contrast
// (contrast constancy, Georgeson & Sullivan 1975), so across the mesopic range the gain moves to
// the one that reproduces contrast about the adaptation level, the same for every scale. It is
// applied per
// star, from the energies of its image in the pools, and per spatial frequency to extended light,
// from a sinusoid's mean over the pools. Stars get one gain each rather than the
// frequency-dependent one, which would spread their light into a halo of the observer's summation
// size (agent_helpers/display_check.mjs).
import { thresholdIncrement, MESOPIC } from './vision.js';

// Viewing conditions, assumed (there are no settings for them):
const VIEW_DISTANCE = 0.6;  // m: a typical desktop viewing distance (ergonomic guidance 0.5-0.75 m)
const CSS_PX = 0.0254 / 96; // m: the CSS reference pixel, which displays approximate
const WHITE = 200;          // cd/m^2: display white at a typical desktop setting
const BLACK = 0.2;          // cd/m^2: black level plus room reflections, for a 1000:1 panel
// Luminance the viewer is adapted to when the view is dark: the screen and room around the view,
// about 20% of white.
const SURROUND = 40;
const VIEWER_F = 2;         // Crumey's notional field factor (binocular, unhurried viewing)
export const MAX_POOLS = 12;

/**
 * Display level (fraction of white) of the luminance the eye is adapted to: a power law that shows
 * the dark-adapted sky near black and brighter skies greyer, up to 0.3 for light-adapted views so
 * that brighter parts keep headroom.
 */
function adaptationLevel(Ba) { return Math.min(0.3, 0.004 * (Ba / 1e-4) ** 0.7); }

/** sin(x) / x */
function sinc(x) { return x === 0 ? 1 : Math.sin(x) / x; }

/**
 * Display mapping, from eyepiece luminance (cd/m^2) to display level (fraction of white).
 *  Ba: luminance the eye is adapted to; phi: observer's field factor; sky: eyepiece sky luminance
 *  pixelRad: image pixel on the sky (rad); mag: magnification; pxCss: CSS px per image pixel
 *  poolMax: largest pool side (px), the visible field; brightness: display brightness factor
 * Returns:
 *  level: display level of Ba; offset: display offset of the sky (shown relative to Ba)
 *  dc: gain for uniform light (display level per cd/m^2); span: dc Ba, the display offset of zero luminance
 *  pools: { side (px), obs (eyepiece cd/m^2), view (display cd/m^2) thresholds, scale (display
 *         level per display cd/m^2), dc (night vision's gain for uniform light), dayGain, day (0 to
 *         1: weight of day vision's gain) } for extendedGain and its GLSL version in gl/eyepiece.js
 *  starGain(energies): gain for a star image with energy fraction energies[k] in centred pool k
 *                     (mirrored in GLSL, gl/eyepiece.js STAR_GAIN_FS)
 */
export function displayMapping({ Ba, phi, sky, pixelRad, mag, pxCss, poolMax, brightness }) {
  const level = adaptationLevel(Ba);
  const Bv = Math.max(SURROUND, BLACK + WHITE * level); // the viewer adapts to a bright view
  const pxApparent = pixelRad * mag, pxScreen = pxCss * CSS_PX / VIEW_DISTANCE;
  const side = [], obs = [], view = [];
  for (let L = 1; side.length < MAX_POOLS && L <= poolMax; L *= 2) {
    side.push(L);
    obs.push(thresholdIncrement(Ba, (L * pxApparent) ** 2, phi));
    view.push(thresholdIncrement(Bv, (L * pxScreen) ** 2, VIEWER_F));
  }
  const day = Math.min(1, Math.max(0, Math.log(Ba / MESOPIC[0]) / Math.log(MESOPIC[1] / MESOPIC[0])));
  const pools = { side, obs, view, scale: brightness / WHITE, day, dayGain: brightness * level / Ba };
  const uniform = side.map(() => 1);
  pools.dc = poolGain(pools, uniform);
  const dc = featureGain(pools, uniform);
  return { level, offset: dc * (sky - Ba), dc, span: dc * Ba, pools,
    starGain: energies => featureGain(pools, energies.map((e, k) => e / side[k] ** 2)) };
}

/**
 * Gain for a feature whose mean in pool k is resp[k] times its amplitude: visibility matching, at
 * most the gain of uniform light (no scale is shown at more than its physical contrast), moved to
 * day vision's contrast-reproducing gain.
 */
function featureGain(pools, resp) {
  return Math.min(pools.dc, poolGain(pools, resp)) ** (1 - pools.day) * pools.dayGain ** pools.day;
}

/** Gain for a feature whose mean in pool k is resp[k] times its amplitude. */
function poolGain(pools, resp) {
  let o = 0, v = 0;
  resp.forEach((r, k) => { o = Math.max(o, Math.abs(r) / pools.obs[k]); v = Math.max(v, Math.abs(r) / pools.view[k]); });
  return pools.scale * o / v;
}

/** Gain for extended light at spatial frequency (fx, fy) (cycles per image px); mirrored in GLSL. */
export function extendedGain(pools, fx, fy) {
  return featureGain(pools, pools.side.map(L => sinc(Math.PI * fx * L) * sinc(Math.PI * fy * L)));
}
