import { bestFocusSA } from './optics.js';
import { alignedCollimation, mirrorPose } from './collimation.js';
import { EYEPIECE_CATALOG } from './eyepiece_catalog.js';

// Application state: defaults, presets, A/B telescope slots and URL-hash persistence.

export const SCOPE_PRESETS = {
  '114/900 sphere (f/7.9)': { D: 114, F: 900, mirror: 'sphere', secondary: 28, vanes: 4, vaneWidth: 0.8 },
  '130/650 parabola (f/5)': { D: 130, F: 650, mirror: 'parabola', secondary: 35, vanes: 4, vaneWidth: 0.8 },
  '150/600 sphere (f/4)': { D: 150, F: 600, mirror: 'sphere', secondary: 42, vanes: 4, vaneWidth: 1.0 },
  '150/600 parabola (f/4)': { D: 150, F: 600, mirror: 'parabola', secondary: 42, vanes: 4, vaneWidth: 1.0 },
  '150/750 parabola (f/5)': { D: 150, F: 750, mirror: 'parabola', secondary: 35, vanes: 4, vaneWidth: 1.0 },
  '150/1200 sphere (f/8)': { D: 150, F: 1200, mirror: 'sphere', secondary: 30, vanes: 4, vaneWidth: 1.0 },
  '200/1200 parabola (f/6)': { D: 200, F: 1200, mirror: 'parabola', secondary: 50, vanes: 4, vaneWidth: 1.2 },
  '250/1250 parabola (f/5)': { D: 250, F: 1250, mirror: 'parabola', secondary: 58, vanes: 4, vaneWidth: 1.5 },
  '300/1500 parabola (f/5)': { D: 300, F: 1500, mirror: 'parabola', secondary: 70, vanes: 4, vaneWidth: 1.5 },
};

// Eyepiece aberrations at the field-stop edge: tangential / sagittal focus error (diopters),
// lateral colour (arcmin apparent, F-C) and distortion (% at edge). Values are representative
// of each design class, not of any specific product.
export const EYEPIECE_PRESETS = {
  'Perfect (no aberrations)': { afov: 52, astT: 0, astS: 0, lateral: 0, distortion: 0 },
  'Kellner 45°': { afov: 45, astT: 1.5, astS: 0.4, lateral: 2.0, distortion: 3 },
  'Plössl 50°': { afov: 50, astT: 1.2, astS: 0.3, lateral: 1.0, distortion: 4 },
  'Orthoscopic 42°': { afov: 42, astT: 0.6, astS: 0.2, lateral: 0.6, distortion: 2 },
  'Budget wide 66°': { afov: 66, astT: 2.5, astS: 0.8, lateral: 3.0, distortion: 8 },
  'Premium wide 68°': { afov: 68, astT: 0.4, astS: 0.2, lateral: 0.6, distortion: 5 },
  'Budget ultra-wide 82°': { afov: 82, astT: 3.0, astS: 1.0, lateral: 4.0, distortion: 10 },
  'Premium ultra-wide 82°': { afov: 82, astT: 0.5, astS: 0.25, lateral: 1.0, distortion: 7 },
  'Hyper-wide 100°': { afov: 100, astT: 0.7, astS: 0.3, lateral: 1.2, distortion: 8 },
};

/** Eyepiece settings of a catalogued product: its published optics and its design class's aberrations. */
export function productEyepiece(model) {
  const { afov, ...aberrations } = EYEPIECE_PRESETS[model.design];
  return { ...aberrations, preset: model.design, f: model.f, afov: model.afov, fieldStop: model.fieldStop };
}

/** Key naming a catalogued product: 'line|f'. */
export function productKey(line, model) { return `${line}|${model.f}`; }

/** The catalogued model a product key names. */
export function catalogModel(key) {
  for (const { line, models } of EYEPIECE_CATALOG) for (const m of models) if (productKey(line, m) === key) return m;
  throw new Error(`unknown eyepiece product ${key}`);
}

/** Key of the catalogued product an eyepiece setting is, or 'custom'. */
export function eyepieceProduct(ep) {
  for (const { line, models } of EYEPIECE_CATALOG) {
    for (const m of models) {
      const p = productEyepiece(m);
      if (Object.keys(p).every(k => p[k] === ep[k])) return productKey(line, m);
    }
  }
  return 'custom';
}

export const SQM_PRESETS = {
  'Pristine (Bortle 1)': 22.0, 'Rural (Bortle 3)': 21.5, 'Rural/suburban (Bortle 4)': 21.0,
  'Suburban (Bortle 5)': 20.3, 'Bright suburban (Bortle 6)': 19.5, 'City (Bortle 8)': 18.0,
};

function scopeSlot(presetName, eyepieceName, eyepieceF) {
  const slot = {
    scope: {
      preset: presetName, ...SCOPE_PRESETS[presetName], K: -1, vaneAngle: 0, reflectivity: 0.9,
      comaCorrector: false,
      errors: { astig: 0, astigAngle: 0, pinch: 0, pinchAngle: 0, zone: 0, zoneR: 0.7, edge: 0 },
    },
    eyepiece: { preset: eyepieceName, f: eyepieceF, ...EYEPIECE_PRESETS[eyepieceName], fieldStop: null, transmission: 0.95 }, // fieldStop: mm, null = estimate
    defocus: 0, // focuser position (mm) from the collimated telescope's best focus; positive = outward
    collimation: alignedCollimation(),
  };
  return slot;
}

export function defaultState() {
  return {
    slots: {
      A: scopeSlot('150/600 sphere (f/4)', 'Plössl 50°', 10),
      B: scopeSlot('150/600 parabola (f/4)', 'Plössl 50°', 10),
    },
    active: 'A',
    target: {
      type: 'star', // star | double | grid | field
      starMag: 2.0, starBV: 0.3,
      doubleSep: 2.5, doublePA: 30, doubleMagA: 4.5, doubleMagB: 5.5, doubleBVA: 0.0, doubleBVB: 0.2,
      gridSpacing: 4, gridMag: 6,
      fieldDensity: 1, fieldSeed: 1,
    },
    sky: { sqm: 21.0, seeing: 2.0, seeingMode: 'animated', variability: 0.25, transparency: 0.2 },
    observer: { pupil: 6, skill: 'average' },
    view: { zoom: 1, pan: [0, 0], renderSize: 'auto', brightness: 1, tool: 'eyepiece', laserError: 0, optics: 'traced' },
  };
}

/** Flattened per-telescope view of the state used by the optics code. */
export function opticsState(state, slot = state.active) {
  const s = state.slots[slot];
  const focus = bestFocusSA(s.scope) + s.defocus - mirrorPose(s.scope, s.collimation).focusShift;
  return { scope: s.scope, eyepiece: s.eyepiece, focus, defocus: s.defocus, collimation: s.collimation, observer: state.observer, sky: state.sky };
}

export function getPath(obj, path) { return path.split('.').reduce((o, k) => o[k], obj); }
export function setPath(obj, path, v) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => o[k], obj)[last] = v;
}

const STORAGE_KEY = 'telescope-sim-state';

// Settings are remembered in localStorage where the browser allows it; sandboxed frames may
// refuse storage, in which case the simulator runs with defaults each visit.
function storage() {
  try { return window.localStorage; } catch (e) { console.warn('Settings will not be remembered:', e); return null; }
}

export function saveState(state) {
  try { storage()?.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { console.warn('Could not save settings:', e); }
}

export function clearState() {
  try { storage()?.removeItem(STORAGE_KEY); } catch (e) { console.warn('Could not clear settings:', e); }
}

/** Saved state merged over defaults, so fields added since it was saved keep their defaults. */
export function loadState() {
  const saved = storage()?.getItem(STORAGE_KEY);
  return saved ? merge(defaultState(), JSON.parse(saved)) : defaultState();
}

function merge(base, over) {
  for (const [k, v] of Object.entries(over)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') merge(base[k], v);
    else if (k in base) base[k] = v;
  }
  return base;
}
