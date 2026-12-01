import { GLContext } from './gl/glutil.js';
import { EyepieceRenderer, atlasPoints } from './gl/eyepiece.js';
import { planPSF, psfWavelengths, psfRadius } from './gl/psf.js';
import { probeGPU, pairsPerFrame, perSubmission, fftMs, GpuFence, BENCH_N } from './gl/perf.js';
import { loadSource } from './gl/source.js';
import { fftSizes } from './gl/fft.js';
import { Panel, clamp, knob } from './ui.js';
import { loadState, saveState, clearState, opticsState, productEyepiece, eyepieceProduct, productKey, catalogModel, SCOPE_PRESETS, EYEPIECE_PRESETS, SQM_PRESETS } from './state.js';
import { EYEPIECE_CATALOG } from './eyepiece_catalog.js';
import { derived, fieldStopDiameter, apparentField, defocusNm, comaTolerance, spectralWeights, REF_WAVELENGTH } from './optics.js';
import { friedParameter, friedAt, tiltRms, seeingFwhm, seeingHaloRadius, seeingSpillRadius } from './atmosphere.js';
import { makeStars, starColor, FIELD_TARGET_DENSITY } from './sky.js';
import { OBJECTS, objectStars } from './objects.js';
import { mirrorPose, traceLaser, randomMisalignment, alignedCollimation, PRIMARY_PITCH } from './collimation.js';
import { ClassicPupils } from './gl/pupil_classic.js';
import { TracedPupils } from './gl/pupil_traced.js';
import { CheshireRenderer } from './gl/cheshire.js';
import { drawLaser } from './laser.js';
import { ARCSEC, ARCMIN, DEG } from './units.js';
import { starIlluminance, limitingMagnitude, nakedEyeLimit, surfaceMag, eyepieceBackground, adaptationLuminance, eyepieceFieldFactor, thresholdIncrement, visionRegime } from './vision.js';
import { displayMapping } from './display.js';

// Apparent field whose field stop spans the view's larger dimension at zoom 1; the view is scaled
// in proportion to apparent angle.
const VIEW_FIELD = 110 * DEG;
// Light level, as a fraction of a threshold star's peak, below which light is invisible (well
// under one 8-bit display step); it bounds each star's PSF wings and seeing halo.
const HALO_LEVEL = 0.01;
// Light of an extended object, as a fraction of its surface brightness, that may wrap around the
// image window or be cut off at its edge (well under one 8-bit display step near black when the
// eye is adapted to the object).
const SPILL_LEVEL = 1e-4;

// Every uncaught error is shown over the view.
window.addEventListener('error', e => showError(e.error ?? e.message));
window.addEventListener('unhandledrejection', e => showError(e.reason));

const state = loadState();
const canvas = document.getElementById('view');
// ?test keeps canvas contents readable for automated screenshots.
const TEST_MODE = new URLSearchParams(location.search).has('test');
const ctx = new GLContext(canvas, { preserveDrawingBuffer: TEST_MODE });
const renderer = new EyepieceRenderer(ctx);
const toolCanvas = document.getElementById('tool');
const laserCanvas = document.getElementById('laser');
const toolCtx = new GLContext(toolCanvas, { preserveDrawingBuffer: TEST_MODE });
const cheshire = new CheshireRenderer(toolCtx);
const gpu = probeGPU(ctx, renderer.fft);
const fence = new GpuFence(ctx.gl);
const TOOL_MAX_SIDE = 900; // device px; the Cheshire ray tracer is per-pixel
let toolDirty = true;

// The image is made in stages, one job at a time: PSF atlas, then image (stars, object, seeing).
let dirty = { psf: true, stars: true };
let starsCache = { key: '' };
let psfInfo = null;       // geometry and plan of the PSF atlas being computed
let atlasInfo = null;     // ... of the finished atlas
let imageInfo = null;     // ... plus tone and stars of the image being composed
let shown = null;         // ... of the displayed image
let psfPairsPerFrame = 1, imageUnitsPerFrame = 1;
let preparing = false;    // the optics model is preparing the next PSF atlas
const assets = new Map(); // object image or star catalogue url -> loaded asset (null while loading)
const anim = { tilt: [0, 0], logr0: 0, last: performance.now() };
const fps = { frames: 0, since: performance.now(), el: document.getElementById('fps') };
const busy = { el: document.getElementById('busy'), label: document.querySelector('#busy .label'), bar: document.querySelector('#busy .bar > span') };

const slot = () => state.slots[state.active];

// ---------------------------------------------------------------------------------------
// Frame geometry and optics
// ---------------------------------------------------------------------------------------

const RENDER_SIZES = fftSizes(256, 2048);

/**
 * Placement of the image on the canvas (CSS px): a square of side `side` covering the visible
 * part of the field stop, whose radius is fsR * side.
 */
function viewLayout() {
  const r = canvas.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) throw new Error(`Eyepiece canvas has no size (${r.width} x ${r.height})`);
  const R = state.view.zoom * apparentField(slot().eyepiece) / VIEW_FIELD * Math.max(r.width, r.height) / 2;
  const side = Math.max(Math.min(r.width, 2 * R), Math.min(r.height, 2 * R));
  return { side, fsR: R / side, cssWidth: r.width };
}

/** Pixels across the rendered image; Auto matches the display (an FFT size). */
function renderSize() {
  if (state.view.renderSize !== 'auto') return +state.view.renderSize;
  const side = viewLayout().side * window.devicePixelRatio;
  return RENDER_SIZES.find(n => n >= 0.9 * side) ?? RENDER_SIZES.at(-1);
}

function geometry() {
  const o = opticsState(state);
  const d = derived(o.scope, o.eyepiece, o.observer);
  const N = renderSize();
  const { fsR, side } = viewLayout();
  const viewRad = d.tfov / (2 * fsR);
  // Radius (px) of the visible part of the field: the field stop, or the image's corners.
  return { o, d, N, viewRad, p: viewRad / N, fsR, sideCss: side, visibleR: Math.min(N / 2 * Math.SQRT2, fsR * N) };
}

function pose() { return mirrorPose(slot().scope, slot().collimation); }

/**
 * Optics models: the one place where they differ is the pupil function of the PSF at each atlas
 * tile; everything downstream (PSF transform, atlas, image, seeing, display) is shared.
 * model.label names it; model.view({ o, d, pose }) gives, for the active telescope:
 *   pupil                     nominal aperture (normalizes the PSF's energy)
 *   differs(mmA, mmB)         whether the PSF differs noticeably between two focal-plane points
 *   tiles(mms)                per point: { key, slopeNm (max wavefront slope), field() }
 *   probe(mm)                 readouts: { pv, rms, strehl, fromBest (mm), vignetted, note }
 *   focusTargets()            focuser positions { best, paraxial } (mm)
 * differs and tiles return null while the model is still preparing (it then continues on the
 * next call); model.progress is the fraction prepared.
 */
const OPTICS = { classic: new ClassicPupils(ctx), traced: new TracedPupils(ctx) };
const opticsModel = () => OPTICS[state.view.optics];
function opticsView() {
  const o = opticsState(state);
  return opticsModel().view({ o, d: derived(o.scope, o.eyepiece, o.observer), pose: pose() });
}

/** Stars and planets span a tiny field: one PSF, computed where they are, serves them. */
function compactTarget() {
  const t = state.target.type;
  return t === 'star' || t === 'double' || OBJECTS[t]?.compact === true;
}

/**
 * Start the PSF atlas for the current settings; returns the geometry and plan it is for, or null
 * while the optics model prepares.
 */
function beginPSF() {
  const g = geometry();
  const { o, d, N, p } = g;
  const optics = opticsView();
  const toMM = px => [px[0] * p * o.scope.F, px[1] * p * o.scope.F];
  const pArc = p / ARCSEC;
  const anchor = compactTarget() ? [-state.view.pan[0] / pArc, -state.view.pan[1] / pArc] : null;
  // Other targets get a field-dependent atlas when the PSF changes noticeably across the field.
  const edgePx = g.visibleR;
  const differs = anchor === null && optics.differs(toMM([edgePx, 0]), toMM([0, 0]));
  if (differs === null) return null;
  // Atlas tiles beyond the field stop stand for the field edge in their direction.
  const inField = ([x, y]) => { const k = Math.min(1, edgePx / Math.hypot(x, y)); return [x * k, y * k]; };
  const lambdas = psfWavelengths(o.scope.D, p);
  const { weights, channelLambda } = spectralWeights(lambdas);
  // The tiles hold the brightest star's wings down to its visibility level.
  // (Against the sky: the adaptation luminance is not known until the image is composed.)
  const sky = eyepieceBackground(o.sky, d, o.scope, o.eyepiece, o.observer);
  const { stars } = sceneStars(o, d, sky);
  const brightest = stars.reduce((m, st) => Math.min(m, st.mag), Infinity);
  const level = wingLevel(o, d, p, sky, starIlluminance(brightest, d, o.scope, o.eyepiece, o.observer, o.sky));
  const atlas = G => {
    const points = anchor ? [anchor] : atlasPoints(G, N).map(inField);
    const tiles = optics.tiles(points.map(toMM));
    if (tiles === null) return null;
    const slopeNm = Math.max(...tiles.map(t => t.slopeNm));
    return { G, tiles, plan: planPSF({ D: o.scope.D, pixelRad: p, lambdas, weights, slopeNm, pupil: optics.pupil, level, Tmax: G > 3 ? 256 : 512 }) };
  };
  // The finest atlas whose tiles hold the PSF (5x5 atlas tiles are limited to 256 px).
  let job;
  for (const G of differs ? [5, 3, 1] : [1]) {
    job = atlas(G);
    if (job === null) return null;
    if (job.plan.sampled) break;
  }
  renderer.beginPSF({ N, plan: job.plan, tiles: job.tiles, G: job.G });
  psfPairsPerFrame = pairsPerFrame(gpu, job.plan);
  return { ...g, plan: job.plan, G: job.G, channelLambda, anchor, opticsLabel: opticsModel().label,
    probe: optics.probe(toMM(anchor ?? [0, 0])) }; // shown in the readouts
}

function seeingRad() { return state.sky.seeing * ARCSEC; }

/** Loaded asset at url, or null while load() loads it; a finished load re-renders from stage `kind`. */
function asset(url, load, kind) {
  if (!assets.has(url)) {
    assets.set(url, null);
    load().then(a => { assets.set(url, a); onChange(kind); });
  }
  return assets.get(url);
}

/** Colour (linear sRGB, unit luminance) of an image's light: a monochrome image's B-V, or white. */
function imageColor(spec, source) {
  if (spec.bv === undefined) return [1, 1, 1];
  if (!source.mono) throw new Error(`${spec.url}: bv is for monochrome images`);
  return starColor(spec.bv);
}

/** Loaded source of an object's image, or null while it loads. */
function imageSource(obj) { return asset(obj.image.url, () => loadSource(ctx.gl, obj.image, obj.albedo), 'stars'); }

/** Loaded star catalogue (objects.js obj.catalog), or null while it loads; its stars bound the PSF wings. */
function starCatalog(url) {
  return asset(url, async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }, 'psf');
}

/**
 * The target's stars (and a cluster's glow), drawn individually down to a magnitude below the
 * limit against the sky luminance `sky` alone.
 */
function sceneStars(o, d, sky) {
  const region = { center: [...state.view.pan], radius: d.tfov / 2 / ARCSEC };
  const magLimit = Math.min(17, limitingMagnitude(d, o.scope, o.eyepiece, o.observer, o.sky, sky) + 1);
  const obj = OBJECTS[state.target.type];
  const catalog = obj?.catalog && starCatalog(obj.catalog);
  if (catalog === null) return { stars: [], glow: null }; // still loading: beginImage waits for it
  const key = JSON.stringify([state.target, region, magLimit.toFixed(1)]);
  if (starsCache.key !== key) {
    starsCache = { key, ...(obj ? objectStars(obj, magLimit, region, catalog) : { stars: makeStars(state.target, region, magLimit), glow: null }) };
  }
  return starsCache;
}

/**
 * Fraction of a star's light (illuminance E) per display pixel below which it is invisible:
 * HALO_LEVEL of the threshold increment of a one-pixel target against background luminance B.
 */
function wingLevel(o, d, p, B, E) {
  const omega = (p * d.mag) ** 2; // apparent solid angle of an image pixel
  return HALO_LEVEL * thresholdIncrement(B, omega, eyepieceFieldFactor(o.observer)) * omega / E;
}

/**
 * Start composing the image on the finished atlas; returns the image's geometry, display mapping and stars,
 * or null while the object's image loads.
 */
function beginImage(a) {
  const { o, d, N, p } = a;
  const obj = OBJECTS[state.target.type];
  const image = obj?.image ? imageSource(obj) : null;
  if (obj?.image && !image) return null;
  if (obj?.catalog && !starCatalog(obj.catalog)) return null;
  const sky = eyepieceBackground(o.sky, d, o.scope, o.eyepiece, o.observer);
  const { stars, glow } = sceneStars(o, d, sky);
  const E0 = starIlluminance(0, d, o.scope, o.eyepiece, o.observer, o.sky);
  // Extended light: the object's image, or the glow of a cluster's undrawn stars. `surface` is
  // the eyepiece luminance per unit source value (source pixels of `scale` arcsec).
  const ext = image ? { source: image, mag: obj.mag, color: imageColor(obj.image, image) } : glow;
  const surface = ext && E0 * 10 ** (-0.4 * ext.mag) / (ext.source.sum * (ext.source.scale * ARCSEC * d.mag) ** 2);
  const Ba = adaptationLuminance(sky, Math.PI * (d.tfov / 2) ** 2, d.mag, ext && { surface, source: ext.source });
  const lim = limitingMagnitude(d, o.scope, o.eyepiece, o.observer, o.sky, Ba);
  const Eth = E0 * 10 ** (-0.4 * lim); // threshold illuminance of a star
  const display = displayMapping({ Ba, phi: eyepieceFieldFactor(o.observer), sky, pixelRad: p, mag: d.mag, pxCss: a.sideCss / N,
    poolMax: 2 * a.visibleR, brightness: state.view.brightness });
  const pArc = p / ARCSEC;
  const { T } = renderer.atlasInfo;
  const set = seeingSet(a);
  const fwhmPx = Math.max(...set.flatMap(s => s.r0.map((r0, c) => seeingFwhm(r0, s.lam[c])))) / p;
  const omega = (p * d.mag) ** 2; // apparent solid angle of an image pixel
  const list = [];
  for (const s of stars) {
    const px = (s.x - state.view.pan[0]) / pArc + N / 2, py = (s.y - state.view.pan[1]) / pArc + N / 2;
    const E = E0 * Math.pow(10, -0.4 * s.mag);
    const ratio = E / Eth;
    const radius = psfRadius(a.plan, wingLevel(o, d, p, Ba, E));
    const reach = radius + fwhmPx * seeingHaloRadius(HALO_LEVEL / ratio);
    if (px < -reach || py < -reach || px > N + reach || py > N + reach) continue;
    list.push({ px, py, flux: E / omega, color: s.color, radius, reach });
  }
  const object = ext && { source: ext.source, gain: ext.color.map(c => c * surface), pArc, pan: [...state.view.pan] };
  // The object's light reaches the image from as far as its PSF tile and seeing spill extend.
  const win = imageWindow(list, object ? T / 2 + fwhmPx * seeingSpillRadius(SPILL_LEVEL) : 0, N);
  renderer.beginImage({ N, win, stars: list, object, display: { pools: display.pools, sky, seeing: seeingRad() / p }, seeing: set, pixelRad: p, D: d.effAperture });
  imageUnitsPerFrame = perSubmission(2 * fftMs(gpu, win.W));
  return { ...a, display, sky, adaptation: Ba, limit: lim, nStars: list.length,
    splatPan: [...state.view.pan], seeingImages: set.length };
}


const WINDOW_SIZES = fftSizes(64, 4096);

/**
 * FFT-sized window of the N x N image for the image job, whose convolutions wrap around it: the
 * smallest holding every star's reach when that is smaller than the image; otherwise one covering
 * the image, sized so that light wrapping past an edge lands beyond the image's opposite edge. An
 * object fills the window, so the window extends objectReach (px) past the image on every side.
 */
function imageWindow(stars, objectReach, N) {
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const s of stars) {
    lo[0] = Math.min(lo[0], s.px - s.reach); hi[0] = Math.max(hi[0], s.px + s.reach);
    lo[1] = Math.min(lo[1], s.py - s.reach); hi[1] = Math.max(hi[1], s.py + s.reach);
  }
  if (!objectReach) {
    if (!stars.length) return { W: WINDOW_SIZES[0], origin: [0, 0] };
    const W = WINDOW_SIZES.find(n => n >= Math.max(hi[0] - lo[0], hi[1] - lo[1]));
    if (W < N) return { W, origin: [Math.round((lo[0] + hi[0] - W) / 2), Math.round((lo[1] + hi[1] - W) / 2)] };
  }
  const need = Math.max(N + 2 * objectReach, hi[0], hi[1], N - lo[0], N - lo[1]);
  const W = WINDOW_SIZES.find(n => n >= need);
  if (W === undefined) throw new Error(`image window of ${Math.ceil(need)} px exceeds the largest FFT size`);
  const o = -Math.floor((W - N) / 2);
  return { W, origin: [o, o] };
}

// ---------------------------------------------------------------------------------------
// Seeing animation
// ---------------------------------------------------------------------------------------

function gauss() { return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()); }

function stepSeeing(now) {
  const dt = Math.min(0.1, Math.max(0, (now - anim.last) / 1000));
  anim.last = now;
  const ou = (x, tau) => x - x * dt / tau + Math.sqrt(2 * dt / tau) * gauss();
  anim.tilt = [ou(anim.tilt[0], 0.15), ou(anim.tilt[1], 0.15)];
  anim.logr0 = ou(anim.logr0, 0.7);
}

/**
 * Seeing images to precompute: averaged = long exposure; animated = better and worse moments
 * (one image when the seeing is steady).
 */
function seeingSet(g) {
  const r0 = friedParameter(seeingRad());
  const lam = g.channelLambda.map(l => l * 1e-9);
  const at = (r, short) => ({ r0: lam.map(l => friedAt(r, l)), lam, short });
  if (state.sky.seeingMode !== 'animated') return [at(r0, false)];
  const v = state.sky.variability;
  return v < 0.01 ? [at(r0, true)] : [at(r0 * Math.exp(v), true), at(r0 * Math.exp(-v), true)];
}

/** Pan (arcsec) made since the stars were last rendered. */
function unrenderedPan(g) { return [state.view.pan[0] - g.splatPan[0], state.view.pan[1] - g.splatPan[1]]; }

/**
 * Per-frame blend weight of the worse-seeing image, and image shift (px): seeing image motion
 * plus any pan not yet re-rendered, so dragging moves the view immediately.
 */
function frameMotion(g) {
  const pArc = g.p / ARCSEC;
  const pan = unrenderedPan(g).map(a => -a / pArc);
  if (state.sky.seeingMode !== 'animated') return { blend: 0, shift: pan };
  const sigma = tiltRms(g.d.effAperture * 1e-3, friedParameter(seeingRad())) / g.p;
  return {
    blend: g.seeingImages < 2 ? 0 : 0.5 - 0.5 * Math.tanh(1.5 * anim.logr0),
    shift: [pan[0] + anim.tilt[0] * sigma, pan[1] + anim.tilt[1] * sigma],
  };
}

// ---------------------------------------------------------------------------------------
// Render loop
// ---------------------------------------------------------------------------------------

let needPresent = true;
let pumping = false;

/**
 * Submit the next batch of work (PSF pairs, image units) once the GPU has finished the previous
 * batch, so it never queues up more than one batch ahead of the display.
 */
function work() {
  if (fence.busy()) return;
  // A running job completes before the next starts, so continuous changes still show a stream
  // of finished images.
  const idle = () => !psfInfo && !imageInfo;
  if (idle() && dirty.psf) { psfInfo = beginPSF(); dirty.psf = preparing = psfInfo === null; }
  if (psfInfo && renderer.stepPSF(psfPairsPerFrame)) { atlasInfo = psfInfo; psfInfo = null; dirty.stars = true; }
  if (idle() && dirty.stars && atlasInfo) { imageInfo = beginImage(atlasInfo); dirty.stars = imageInfo === null; }
  if (imageInfo && renderer.stepImage(imageUnitsPerFrame)) { shown = imageInfo; imageInfo = null; needPresent = true; updateReadouts(); }
  fence.mark();
}

/** Keeps a job going between display frames, submitting as soon as the GPU is free. */
function pump() {
  work();
  pumping = psfInfo !== null || imageInfo !== null || preparing;
  if (pumping) setTimeout(pump, 0);
}

function frame(now) {
  requestAnimationFrame(frame);
  if (state.view.tool !== 'eyepiece') { showBusy(null); renderTool(); return; }
  // A new canvas size can change the Auto render size.
  if (resizeCanvas(canvas, 1.25 * renderSize())) { needPresent = true; dirty.psf = true; }
  work();
  if ((psfInfo || imageInfo || preparing) && !pumping) { pumping = true; setTimeout(pump, 0); }
  if (preparing) showBusy('Preparing optics', opticsModel().progress);
  else if (psfInfo) showBusy('Computing PSF', renderer.psfProgress());
  else if (imageInfo) showBusy('Computing image', renderer.imageProgress());
  else if (dirty.psf || dirty.stars) showBusy([...assets.values()].includes(null) ? 'Loading' : 'Computing', 0);
  else showBusy(null);
  const animated = state.sky.seeingMode === 'animated';
  if (animated) stepSeeing(now);
  if (shown && (animated || needPresent)) {
    const g = shown;
    const layout = viewLayout();
    const side = layout.side * canvas.width / layout.cssWidth;
    renderer.present({
      view: { center: [canvas.width / 2, canvas.height / 2], side, fsR: g.fsR,
        lateral: g.o.eyepiece.lateral / (g.o.eyepiece.afov * 30), distortion: g.o.eyepiece.distortion / 100 },
      tone: g.display, ...frameMotion(g),
    });
    needPresent = false;
    fps.frames++;
  }
  updateFps(now);
}

/** Size the backing store to the element, at most maxSide device px on its shorter side. */
function resizeCanvas(c, maxSide) {
  const r = c.getBoundingClientRect();
  const scale = Math.min(window.devicePixelRatio, maxSide / Math.min(r.width, r.height));
  const w = Math.round(r.width * scale), h = Math.round(r.height * scale);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; return true; }
  return false;
}

/** Progress indicator for the image not yet shown: stage and fraction done; null hides it. */
function showBusy(label, fraction) {
  busy.el.classList.toggle('on', label !== null);
  if (label === null) return;
  busy.label.textContent = label;
  busy.bar.style.width = `${(100 * fraction).toFixed(0)}%`;
}

function updateFps(now) {
  if (now - fps.since < 500) return;
  const rate = fps.frames * 1000 / (now - fps.since);
  fps.frames = 0;
  fps.since = now;
  const accel = gpu.software
    ? '✗ NO GPU: WebGL is running in software; enable hardware acceleration in the browser (see chrome://gpu)'
    : '✓ GPU accelerated';
  fps.el.textContent = `${accel} · ${rate.toFixed(0)} fps · ${gpu.name} (${BENCH_N}² FFT ${gpu.fftMs.toFixed(1)} ms)`;
  fps.el.classList.toggle('warn', gpu.software);
}

function renderTool() {
  const tool = state.view.tool;
  const c = tool === 'laser' ? laserCanvas : toolCanvas;
  if (resizeCanvas(c, TOOL_MAX_SIDE)) toolDirty = true;
  if (!toolDirty) return;
  toolDirty = false;
  const s = slot();
  if (tool === 'cheshire') cheshire.render(s.scope, pose());
  else {
    const t = state.view.laserError * ARCMIN;
    drawLaser(laserCanvas, s.scope, traceLaser(s.scope, pose(), [t, 0]));
  }
  updateReadouts();
}

function setTool(tool) {
  state.view.tool = tool;
  document.getElementById('view').hidden = tool !== 'eyepiece';
  toolCanvas.hidden = tool !== 'cheshire';
  laserCanvas.hidden = tool !== 'laser';
  for (const k of document.querySelectorAll('.knobs')) k.hidden = tool === 'eyepiece';
  for (const b of document.querySelectorAll('#toolSwitch button')) b.classList.toggle('on', b.dataset.tool === tool);
  document.getElementById('hint').textContent = tool === 'eyepiece'
    ? 'Drag: move telescope · Wheel or [ ]: focus · Q–I / A–K: collimation · Shift: coarse · 1/2: telescope A/B'
    : 'Wheel over a knob or its keys: turn a screw · Shift: coarse · Then check on a defocused star in the eyepiece view';
  toolDirty = true;
  needPresent = true;
  saveState(state);
  updateReadouts();
}

function showError(e) {
  const el = document.getElementById('error');
  el.hidden = false;
  el.textContent = String(e.stack || e);
}

// ---------------------------------------------------------------------------------------
// Readouts
// ---------------------------------------------------------------------------------------

function updateReadouts() {
  const scope = slot().scope;
  const { axisTheta, focusShift } = pose();
  const shiftUm = Math.round(focusShift * 1000);
  const g = state.view.tool === 'eyepiece' ? shown : null;
  const lines = [
    `Telescope ${state.active}: ${scope.D} mm f/${(scope.F / scope.D).toFixed(1)} ${scope.mirror}`,
    `Collimation error ${(Math.hypot(...axisTheta) / ARCMIN).toFixed(1)}' (tolerance ≈ ${(comaTolerance(scope) / ARCMIN).toFixed(1)}')`
      + (shiftUm ? `  focus moved ${shiftUm > 0 ? '+' : ''}${shiftUm} µm` : '')
      + (g && g.probe.vignetted > 0.002 ? `  vignetting ${(g.probe.vignetted * 100).toFixed(0)}%` : ''),
  ];
  if (g) {
    const { o, d, probe } = g;
    const dz = probe.fromBest;
    const w020 = defocusNm(o.scope, dz) / REF_WAVELENGTH;
    lines.push(
      `Optics model: ${g.opticsLabel}${probe.note ? ` (${probe.note})` : ''}`,
      `Mag ${d.mag.toFixed(0)}×  TFOV ${(d.tfov / ARCMIN).toFixed(1)}'  exit pupil ${d.exitPupil.toFixed(2)} mm`,
      `Resolution (Dawes) ${(116 / d.effAperture).toFixed(2)}"  obstruction ${(d.obstruction * 100).toFixed(0)}%`,
      `Focus ${dz >= 0 ? '+' : ''}${(dz * 1000).toFixed(0)} µm from best (${w020 >= 0 ? '+' : ''}${w020.toFixed(1)} λ defocus)`,
      `Wavefront (${g.anchor ? 'at star' : 'center'}) P-V ${probe.pv.toFixed(2)} λ  RMS ${probe.rms.toFixed(3)} λ  Strehl ${probe.strehl.toFixed(2)}`,
      `Sky in eyepiece ${surfaceMag(g.sky).toFixed(1)} mag/arcsec²  eye adapted to ${g.adaptation.toPrecision(2)} cd/m² (${visionRegime(g.adaptation)})`,
      `Limiting mag ≈ ${g.limit.toFixed(1)} (naked eye ${nakedEyeLimit(o.sky, o.observer).toFixed(1)})`,
      `Render ${g.N}px  PSF K=${g.plan.K} s=${g.plan.s} T=${g.plan.T} atlas ${g.G}×${g.G}${g.plan.sampled ? '' : ' (undersampled)'}${g.plan.wingsHeld ? '' : ' (wings cut)'}`,
    );
  }
  document.getElementById('readouts').textContent = lines.join('\n');
}

// ---------------------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------------------

function onChange(kind) {
  if (kind === 'collimation') { toolDirty = true; kind = 'psf'; }
  if (kind === 'psf') dirty.psf = true;
  if (kind === 'stars') dirty.stars = true;
  if (kind === 'present') needPresent = true;
  saveState(state);
  panel.refresh();
  for (const r of knobs) r();
}

const panel = new Panel(document.getElementById('panel'), onChange);
const knobs = []; // re-sync functions of the collimation knobs
const fmtN = (dig, unit = '') => v => `${(+v).toFixed(dig)}${unit}`;

const col = () => slot().collimation;
const turns = v => `${v >= 0 ? '+' : ''}${v.toFixed(2)} turn`;
/**
 * The mirror adjustments: their sliders, the knob group of the screws, and key pairs (physical
 * QWERTY positions; the first key increases) that change them by `press` (x10 with Shift).
 */
const MIRROR_ADJUSTMENTS = [
  ...['A (top)', 'B (lower left)', 'C (lower right)'].map((name, i) => ({ knob: 'primary', press: 1 / 48, slider: {
    label: `Primary screw ${name}`, min: -2, max: 2, step: 1 / 144, fmt: turns,
    get: () => col().primary[i], set: v => { col().primary[i] = v; }, title: `${PRIMARY_PITCH} mm per turn` } })),
  ...['A', 'B', 'C'].map((name, i) => ({ knob: 'secondary', press: 1 / 48, slider: {
    label: `Secondary tilt ${name}`, min: -1.5, max: 1.5, step: 1 / 144, fmt: turns,
    get: () => col().secondary[i], set: v => { col().secondary[i] = v; } } })),
  { press: 0.1, slider: { label: 'Secondary bolt', min: -6, max: 6, step: 0.05, fmt: fmtN(2, ' mm'),
    get: () => col().secAxial, set: v => { col().secAxial = v; }, title: 'Center bolt: moves the secondary along the tube' } },
  { press: 0.05, slider: { label: 'Secondary rotation', min: -5, max: 5, step: 0.02, fmt: fmtN(2, '°'),
    get: () => col().secRotation, set: v => { col().secRotation = v; } } },
].map((a, i) => ({ ...a, keys: ['QA', 'WS', 'ED', 'RF', 'TG', 'YH', 'UJ', 'IK'][i] }));

/** Change a mirror adjustment by `presses` key presses, within its slider range. */
function adjustMirror({ press, slider }, presses) {
  slider.set(clamp(slider.get() + presses * press, slider.min, slider.max));
  onChange('collimation');
}

const FOCUS_RANGE = 3; // mm either side of best focus reached by the focus slider, wheel and keys

/** Move the focus by `notches` focus steps of lambda/4 defocus each, stopping at ±FOCUS_RANGE (or at a typed focus already beyond it). */
function nudgeFocus(notches) {
  const d = slot().defocus;
  slot().defocus = clamp(d + notches * REF_WAVELENGTH / 4 / defocusNm(slot().scope, 1), Math.min(-FOCUS_RANGE, d), Math.max(FOCUS_RANGE, d));
  onChange('psf');
}

function buildPanel() {
  const sc = () => slot().scope, ep = () => slot().eyepiece;
  const other = () => (state.active === 'A' ? 'B' : 'A');

  panel.heading(() => `Telescope ${state.active}`);
  panel.buttons([[() => `Copy settings from ${other()}`, () => {
    state.slots[state.active] = structuredClone(state.slots[other()]);
    onChange('collimation');
  }, 'Copy the telescope, mirror figure, eyepiece, focus and collimation settings of the other telescope']]);

  panel.section('Target');
  const t = state.target;
  panel.select({ label: 'Object', get: () => t.type, set: v => { t.type = v; state.view.pan = [0, 0]; },
    options: [{ group: 'Test targets', options: [['star', 'Single star (star test)'], ['double', 'Double star'], ['grid', 'Grid of stars'], ['field', 'Random star field']] },
      { group: 'Sky objects', options: Object.entries(OBJECTS).map(([k, o]) => [k, o.name]) }] });
  for (const [k, o] of Object.entries(OBJECTS)) panel.note(o.credit, { visible: () => t.type === k });
  const vis = type => () => t.type === type;
  panel.slider({ label: 'Magnitude', kind: 'stars', min: -1, max: 14, step: 0.1, fmt: fmtN(1), get: () => t.starMag, set: v => { t.starMag = v; }, visible: vis('star') });
  panel.slider({ label: 'B-V colour', kind: 'stars', min: -0.3, max: 2, step: 0.1, fmt: fmtN(1), get: () => t.starBV, set: v => { t.starBV = v; }, visible: vis('star') });
  panel.slider({ label: 'Separation', kind: 'stars', min: 0.2, max: 30, step: 0.05, fmt: fmtN(2, '"'), get: () => t.doubleSep, set: v => { t.doubleSep = v; }, visible: vis('double'),
    toSlider: v => Math.log(v), fromSlider: u => Math.exp(u) });
  panel.slider({ label: 'Mag A', kind: 'stars', min: -1, max: 12, step: 0.1, fmt: fmtN(1), get: () => t.doubleMagA, set: v => { t.doubleMagA = v; }, visible: vis('double') });
  panel.slider({ label: 'Mag B', kind: 'stars', min: -1, max: 14, step: 0.1, fmt: fmtN(1), get: () => t.doubleMagB, set: v => { t.doubleMagB = v; }, visible: vis('double') });
  panel.slider({ label: 'Position angle', kind: 'stars', min: 0, max: 360, step: 1, fmt: fmtN(0, '°'), get: () => t.doublePA, set: v => { t.doublePA = v; }, visible: vis('double') });
  panel.slider({ label: 'Spacing', kind: 'stars', min: 0.1, max: 30, step: 0.1, fmt: fmtN(1, "'"), get: () => t.gridSpacing, set: v => { t.gridSpacing = v; }, visible: vis('grid'),
    toSlider: v => Math.log(v), fromSlider: u => Math.exp(u) });
  panel.slider({ label: 'Magnitude', kind: 'stars', min: -1, max: 15, step: 0.1, fmt: fmtN(1), get: () => t.gridMag, set: v => { t.gridMag = v; }, visible: vis('grid') });
  panel.slider({ label: 'Star density', kind: 'stars', min: 0.1, max: 10, step: 0.1, fmt: fmtN(1, '×'), get: () => t.fieldDensity, set: v => { t.fieldDensity = v; }, visible: vis('field'),
    toSlider: v => Math.log(v), fromSlider: u => Math.exp(u), title: `1 = ${FIELD_TARGET_DENSITY}× average sky` });
  panel.buttons([['New random field', () => { t.fieldSeed++; onChange('stars'); }]], { visible: vis('field') });
  panel.buttons([['Re-center', () => { state.view.pan = [0, 0]; onPan(); }]]);

  panel.section('Telescope');
  panel.select({ label: 'Optics model', get: () => state.view.optics, options: Object.entries(OPTICS).map(([key, model]) => [key, model.label]), set: v => { state.view.optics = v; },
    title: 'How the image is computed: third-order (Seidel) aberrations, or a ray trace of the telescope\'s geometry. Key M toggles' });
  panel.select({ label: 'Preset', get: () => sc().preset, options: ['custom', ...Object.keys(SCOPE_PRESETS)],
    set: v => { sc().preset = v; if (v !== 'custom') Object.assign(sc(), SCOPE_PRESETS[v]); } });
  const custom = () => { sc().preset = 'custom'; };
  panel.slider({ label: 'Aperture', min: 60, max: 500, step: 1, fmt: fmtN(0, ' mm'), get: () => sc().D, set: v => { sc().D = v; custom(); } });
  panel.slider({ label: 'Focal length', min: 300, max: 3000, step: 10, fmt: fmtN(0, ' mm'), get: () => sc().F, set: v => { sc().F = v; custom(); } });
  panel.select({ label: 'Mirror', get: () => sc().mirror, options: [['sphere', 'Spherical'], ['parabola', 'Parabolic'], ['custom', 'Custom conic']],
    set: v => { sc().mirror = v; custom(); } });
  panel.slider({ label: 'Conic K', min: -2, max: 1, step: 0.01, fmt: fmtN(2), get: () => sc().K, set: v => { sc().K = v; custom(); },
    visible: () => sc().mirror === 'custom', title: '0 = sphere, -1 = parabola, < -1 overcorrected' });
  panel.slider({ label: 'Secondary', min: 10, max: 120, step: 1, fmt: fmtN(0, ' mm'), get: () => sc().secondary, set: v => { sc().secondary = v; custom(); },
    title: 'Minor axis of the diagonal (sets the central obstruction)' });
  panel.select({ label: 'Spider vanes', get: () => String(sc().vanes), options: ['0', '1', '2', '3', '4'], set: v => { sc().vanes = +v; custom(); } });
  panel.slider({ label: 'Vane width', min: 0.2, max: 4, step: 0.1, fmt: fmtN(1, ' mm'), get: () => sc().vaneWidth, set: v => { sc().vaneWidth = v; custom(); },
    visible: () => sc().vanes > 0 });
  panel.checkbox({ label: 'Coma corrector', get: () => sc().comaCorrector, set: v => { sc().comaCorrector = v; } });

  panel.section('Mirror figure errors', { open: false });
  const err = () => sc().errors;
  panel.slider({ label: 'Astigmatism', min: 0, max: 2, step: 0.05, fmt: fmtN(2, ' λ'), get: () => err().astig, set: v => { err().astig = v; } });
  panel.slider({ label: 'Astig angle', min: 0, max: 180, step: 1, fmt: fmtN(0, '°'), get: () => err().astigAngle, set: v => { err().astigAngle = v; } });
  panel.slider({ label: 'Pinched (trefoil)', min: 0, max: 2, step: 0.05, fmt: fmtN(2, ' λ'), get: () => err().pinch, set: v => { err().pinch = v; },
    title: 'Over-tight mirror clips' });
  panel.slider({ label: 'Zone', min: -1, max: 1, step: 0.05, fmt: fmtN(2, ' λ'), get: () => err().zone, set: v => { err().zone = v; } });
  panel.slider({ label: 'Zone radius', min: 0.2, max: 0.95, step: 0.01, fmt: fmtN(2), get: () => err().zoneR, set: v => { err().zoneR = v; } });
  panel.slider({ label: 'Turned edge', min: -1, max: 1, step: 0.05, fmt: fmtN(2, ' λ'), get: () => err().edge, set: v => { err().edge = v; },
    title: 'Positive = turned down edge' });
  panel.note('All in waves of wavefront error at 550 nm.');

  panel.section('Eyepiece');
  panel.select({ label: 'Product', get: () => eyepieceProduct(ep()),
    options: ['custom', ...EYEPIECE_CATALOG.map(({ line, models }) => ({ group: line, options: models.map(m => [productKey(line, m), `${line} ${m.f} mm`]) }))],
    set: v => {
      if (v !== 'custom') Object.assign(ep(), productEyepiece(catalogModel(v)));
    },
    title: 'Published focal length, apparent field and field stop; aberrations of its design class' });
  panel.select({ label: 'Design', get: () => ep().preset, options: ['custom', ...Object.keys(EYEPIECE_PRESETS)],
    set: v => { ep().preset = v; if (v !== 'custom') Object.assign(ep(), EYEPIECE_PRESETS[v], { fieldStop: null }); } });
  panel.slider({ label: 'Focal length', min: 2, max: 40, step: 0.1, fmt: fmtN(1, ' mm'), get: () => ep().f, set: v => { ep().f = v; ep().fieldStop = null; } });
  panel.slider({ label: 'Apparent field', min: 30, max: 110, step: 1, fmt: fmtN(0, '°'), get: () => ep().afov,
    set: v => { ep().afov = v; ep().preset = 'custom'; ep().fieldStop = null; } });
  panel.note(() => `Field stop ${fieldStopDiameter(ep()).toFixed(1)} mm ${ep().fieldStop === null ? '(estimated as f × AFOV)' : '(published)'}`);
  panel.slider({ label: 'Astig. T (edge)', min: -3, max: 4, step: 0.05, fmt: fmtN(2, ' D'), get: () => ep().astT, set: v => { ep().astT = v; ep().preset = 'custom'; },
    title: 'Tangential focus error at the field edge, diopters' });
  panel.slider({ label: 'Astig. S (edge)', min: -3, max: 4, step: 0.05, fmt: fmtN(2, ' D'), get: () => ep().astS, set: v => { ep().astS = v; ep().preset = 'custom'; },
    title: 'Sagittal focus error at the field edge, diopters' });
  panel.slider({ label: 'Lateral colour', kind: 'present', min: 0, max: 8, step: 0.1, fmt: fmtN(1, "'"), get: () => ep().lateral, set: v => { ep().lateral = v; ep().preset = 'custom'; },
    title: 'Red-blue image separation at the field edge, arcmin apparent' });
  panel.slider({ label: 'Distortion', kind: 'present', min: -5, max: 15, step: 0.5, fmt: fmtN(1, '%'), get: () => ep().distortion, set: v => { ep().distortion = v; ep().preset = 'custom'; },
    title: 'Pincushion (+) / barrel (-) at the field edge' });

  panel.section('Focus');
  panel.slider({ label: 'Focuser', min: -FOCUS_RANGE, max: FOCUS_RANGE, step: 0.001, scale: 1000, fmt: fmtN(0, ' µm'), clampTyped: false,
    title: "Focuser position from the collimated telescope's best focus (collimation screws move the mirror and with it the focus)",
    get: () => slot().defocus, set: v => { slot().defocus = v; },
    toSlider: v => Math.cbrt(v / FOCUS_RANGE), fromSlider: u => FOCUS_RANGE * u ** 3 });
  panel.buttons([['Best focus', () => { slot().defocus = opticsView().focusTargets().best; onChange('psf'); }],
    ['Paraxial focus', () => { slot().defocus = opticsView().focusTargets().paraxial; onChange('psf'); }]]);

  panel.section('Collimation');
  for (const { keys, slider } of MIRROR_ADJUSTMENTS) panel.slider({ ...slider, kind: 'collimation',
    title: `${slider.title ? `${slider.title}. ` : ''}Keys ${keys[0]} (+) / ${keys[1]} (−), Shift: ×10` });
  panel.slider({ label: 'Laser error', kind: 'collimation', min: 0, max: 10, step: 0.1, fmt: fmtN(1, "'"),
    get: () => state.view.laserError, set: v => { state.view.laserError = v; }, visible: () => state.view.tool === 'laser',
    title: 'Miscollimation of the laser collimator itself' });
  panel.buttons([
    ['Perfect', () => { Object.assign(col(), alignedCollimation()); onChange('collimation'); }],
    ['Slightly off', () => { Object.assign(col(), randomMisalignment(0.25)); onChange('collimation'); }],
    ['Badly off', () => { Object.assign(col(), randomMisalignment(1)); onChange('collimation'); }],
  ]);
  panel.note('Use the Cheshire view to center the secondary and primary reflections, then refine on a defocused star at high power.');

  panel.section('Sky & seeing');
  const sky = state.sky;
  panel.select({ label: 'Light pollution', kind: 'stars', get: () => Object.keys(SQM_PRESETS).find(k => SQM_PRESETS[k] === sky.sqm) ?? 'custom',
    options: ['custom', ...Object.keys(SQM_PRESETS)], set: v => { if (v !== 'custom') sky.sqm = SQM_PRESETS[v]; } });
  panel.slider({ label: 'Sky (SQM)', kind: 'stars', min: 16, max: 22.2, step: 0.1, fmt: fmtN(1), get: () => sky.sqm, set: v => { sky.sqm = v; },
    title: 'Zenith sky brightness, mag/arcsec²' });
  panel.slider({ label: 'Seeing', kind: 'stars', min: 0.3, max: 6, step: 0.05, fmt: fmtN(2, '"'), get: () => sky.seeing, set: v => { sky.seeing = v; },
    title: 'FWHM of the long-exposure seeing disc at 500 nm' });
  panel.slider({ label: 'Variability', kind: 'stars', min: 0, max: 0.8, step: 0.01, fmt: fmtN(2), get: () => sky.variability, set: v => { sky.variability = v; },
    visible: () => sky.seeingMode === 'animated', title: 'How much the seeing fluctuates from moment to moment' });
  panel.slider({ label: 'Extinction', kind: 'stars', min: 0, max: 1.5, step: 0.05, fmt: fmtN(2, ' mag'), get: () => sky.transparency, set: v => { sky.transparency = v; } });

  panel.section('Observer & display', { open: false });
  panel.slider({ label: 'Eye pupil', min: 2, max: 8, step: 0.1, fmt: fmtN(1, ' mm'), get: () => state.observer.pupil, set: v => { state.observer.pupil = v; } });
  panel.select({ label: 'Experience', kind: 'stars', get: () => state.observer.skill, set: v => { state.observer.skill = v; }, options: ['novice', 'average', 'expert'] });
  panel.slider({ label: 'Zoom', min: 1, max: 8, step: 0.05, fmt: fmtN(2, '×'), get: () => state.view.zoom, set: v => { state.view.zoom = v; },
    toSlider: v => Math.log(v), fromSlider: u => Math.exp(u), title: 'Digital zoom of the eyepiece view' });
  panel.select({ label: 'Render size', get: () => state.view.renderSize, set: v => { state.view.renderSize = v; },
    options: [['auto', 'Auto (display)'], ...RENDER_SIZES.map(String)], title: 'Pixels across the rendered view; Auto matches the display resolution' });
  panel.slider({ label: 'Brightness', kind: 'stars', min: 0.25, max: 4, step: 0.05, fmt: fmtN(2, '×'), get: () => state.view.brightness, set: v => { state.view.brightness = v; },
    toSlider: v => Math.log(v), fromSlider: u => Math.exp(u), title: 'Adjust until a threshold star is just visible on your display' });

  panel.endSection();
  panel.buttons([['Reset all settings', () => { clearState(); location.reload(); }]]);
  panel.refresh();
}

function setActive(s) {
  state.active = s;
  toolDirty = true;
  for (const b of document.querySelectorAll('#slotSwitch button')) b.classList.toggle('on', b.dataset.slot === s);
  onChange('psf');
}

/** Re-render after a pan; a compact target's PSF follows it across the field. */
function onPan() { onChange(compactTarget() ? 'psf' : 'stars'); }

const count = e => (e.shiftKey ? 10 : 1); // Shift: coarse
/** Steps of a wheel event, + for wheel up. Browsers may send Shift+wheel as a horizontal scroll. */
const wheelSteps = e => -Math.sign(e.deltaY || e.deltaX) * count(e);

function buildKnobs() {
  for (const a of MIRROR_ADJUSTMENTS.filter(a => a.knob)) {
    const { slider, keys } = a;
    knobs.push(knob(document.querySelector(`#${a.knob}Knobs .dials`), {
      keys: `${keys[0]} / ${keys[1]}`, angle: () => 360 * slider.get(), tip: () => `${slider.label}: ${slider.fmt(slider.get())}`,
      onWheel: e => adjustMirror(a, wheelSteps(e)) }));
  }
}

function setupInteraction() {
  for (const b of document.querySelectorAll('#slotSwitch button')) b.addEventListener('click', () => setActive(b.dataset.slot));
  for (const b of document.querySelectorAll('#toolSwitch button')) b.addEventListener('click', () => setTool(b.dataset.tool));
  const animate = document.querySelector('#animateSwitch input');
  animate.checked = state.sky.seeingMode === 'animated';
  animate.addEventListener('change', () => { state.sky.seeingMode = animate.checked ? 'animated' : 'average'; onChange('stars'); });
  // Keys by physical position (e.code), so Shift does not change them.
  const keyActions = new Map([['Digit1', () => setActive('A')], ['Digit2', () => setActive('B')],
    ['KeyM', () => { const keys = Object.keys(OPTICS); state.view.optics = keys[(keys.indexOf(state.view.optics) + 1) % keys.length]; onChange('psf'); }],
    ['BracketLeft', k => nudgeFocus(-k)], ['BracketRight', k => nudgeFocus(k)],
    ...MIRROR_ADJUSTMENTS.flatMap(a => [[`Key${a.keys[0]}`, k => adjustMirror(a, k)], [`Key${a.keys[1]}`, k => adjustMirror(a, -k)]])]);
  window.addEventListener('keydown', e => {
    // Only an open menu or a text box keeps the keys; a merely focused control does not.
    const typing = e.target.closest('select:open') || (e.target.tagName === 'INPUT' && e.target.type === 'text');
    const action = keyActions.get(e.code);
    if (typing || !action || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    action(count(e));
  });
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => { if (drag && drag.moved) onPan(); drag = null; });
  canvas.addEventListener('pointermove', e => {
    if (!drag || !shown) return;
    const viewArcsec = shown.viewRad / ARCSEC;
    const arcPerCss = viewArcsec / viewLayout().side;
    state.view.pan[0] -= (e.clientX - drag.x) * arcPerCss;
    state.view.pan[1] += (e.clientY - drag.y) * arcPerCss;
    drag = { x: e.clientX, y: e.clientY, moved: true };
    // The composite shifts the current image at once; re-render once the shift grows.
    needPresent = true;
    if (Math.hypot(...unrenderedPan(shown)) > 0.15 * viewArcsec) onPan();
  });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    nudgeFocus(wheelSteps(e));
  }, { passive: false });
}

buildPanel();
buildKnobs();
setupInteraction();
setActive(state.active);
setTool(state.view.tool);
requestAnimationFrame(frame);
window.SIM = { state, renderer, ctx, update: kind => onChange(kind), get shown() { return shown; } };
