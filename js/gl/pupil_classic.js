// Classic optics model: the PSF's pupil function from third-order (Seidel) aberration
// coefficients (optics.js) and a pupil whose obstruction and vanes sit where the secondary's and
// spider's shadows fall (collimation.js), vignetted by the secondary's on-axis mask.
import { pupilProgram } from './psf.js';
import { LRU } from '../lru.js';
import { wavefront, wavefrontStats, wavefrontDifference, maxSlope, pupilGeometry, bestFocusSA, NOTICEABLE_RMS } from '../optics.js';
import { pupilShadows, vignettingMask } from '../collimation.js';

const WAVEFRONT_GLSL = `
uniform float u_w020, u_w040;
uniform vec2 u_coma, u_astig, u_tref, u_tilt, u_edge;
uniform vec3 u_zone;
float wave(vec2 p) {
  float r2 = dot(p, p), rho = sqrt(r2);
  float t = max(0.0, (rho - u_edge.y) / (1.0 - u_edge.y));
  float zr = (rho - u_zone.y) / u_zone.z;
  return u_w020 * r2 + u_w040 * r2 * r2
    + r2 * dot(p, u_coma)
    + u_astig.x * (p.x * p.x - p.y * p.y) + u_astig.y * 2.0 * p.x * p.y
    + u_tref.x * (p.x * p.x * p.x - 3.0 * p.x * p.y * p.y) + u_tref.y * (3.0 * p.x * p.x * p.y - p.y * p.y * p.y)
    + u_zone.x * exp(-zr * zr)
    + u_edge.x * t * t
    + dot(p, u_tilt);
}`;

const CLASSIC_GLSL = WAVEFRONT_GLSL + `
uniform float u_outer, u_inner;
uniform vec2 u_shadow, u_hub; // centers of the secondary's shadow and of the vanes
uniform int u_vanes;
uniform float u_vaneHW, u_vaneAngle;
uniform sampler2D u_vig;  // vignetting by the secondary over pupil coords [-1, 1]^2

float viewAmplitude(vec2 p, float dx) {
  float r = length(p);
  float a = cover(u_outer - r, dx) * cover(length(p - u_shadow) - u_inner, dx);
  if (a == 0.0) return 0.0;
  a *= texture(u_vig, p * 0.5 + 0.5).r;
  for (int k = 0; k < 8; k++) {
    if (k >= u_vanes) break;
    float ang = u_vaneAngle + 6.283185307 * float(k) / float(u_vanes);
    vec2 dir = vec2(cos(ang), sin(ang));
    vec2 q = p - u_hub;
    float cov = stripCover(abs(q.x * dir.y - q.y * dir.x), u_vaneHW, dx);
    cov *= cover(dot(q, dir), dx); // each vane is a ray from the hub
    a *= 1.0 - clamp(cov, 0.0, 1.0);
  }
  return a;
}

// The pupil's features (shadows, vignetting) are given in the view's axes. The wavefront's axes
// are those rotated by 180°: the transform sends pupil point p toward image direction +grad W,
// whereas rays cross at focus (inside focus, the image of a pupil feature is on its side of the
// view).
float amplitude(vec2 p, float dx) { return viewAmplitude(-p, dx); }
`;

function wavefrontUniforms(wf) {
  return { u_w020: wf.w020, u_w040: wf.w040, u_coma: wf.coma, u_astig: wf.astig, u_tref: wf.tref,
    u_tilt: wf.tilt, u_zone: wf.zone, u_edge: wf.edge };
}

export class ClassicPupils {
  constructor(ctx) {
    this.ctx = ctx;
    this.label = 'Classic (Seidel)';
    this.prog = pupilProgram(ctx, CLASSIC_GLSL);
    this.progress = 1; // nothing to prepare
    // The secondary's on-axis vignetting per collimation state; a few are kept, so the atlas
    // cache recognizes their textures.
    this.vignettings = new LRU(4, v => ctx.gl.deleteTexture(v.tex)); // key -> { tex, blocked }
    this.textureIds = new WeakMap();
    this.nextTextureId = 0;
  }

  /** The secondary's vignetting of the on-axis beam: texture and blocked fraction. */
  vignetting(scope, collimation, pose) {
    const key = JSON.stringify([scope.D, scope.F, scope.secondary, collimation]);
    let v = this.vignettings.get(key);
    if (!v) {
      const { mask, res, blocked } = vignettingMask(scope, pose);
      const data = new Uint8Array(res * res * 4);
      mask.forEach((m, i) => data.fill(Math.round(m * 255), 4 * i, 4 * i + 4));
      v = { tex: this.ctx.texture(res, res, { internal: 'RGBA8', filter: 'LINEAR', data }), blocked: blocked / (res * res * Math.PI / 4) };
      this.vignettings.set(key, v);
    }
    return v;
  }

  textureId(tex) {
    if (!this.textureIds.has(tex)) this.textureIds.set(tex, this.nextTextureId++);
    return this.textureIds.get(tex);
  }

  /** Pupil-field program and uniforms for pupil geometry `pupil` and wavefront `wf`. */
  field(pupil, wf) {
    return { prog: this.prog, uniforms: {
      ...wavefrontUniforms(wf),
      u_outer: pupil.outer, u_inner: pupil.inner, u_shadow: pupil.shadow, u_hub: pupil.hub, u_vanes: pupil.vanes,
      u_vaneHW: pupil.vaneHW, u_vaneAngle: pupil.vaneAngle, u_vig: pupil.vignetting,
    } };
  }

  /** The model for optics state o (opticsState), derived quantities d and mirror pose (see main.js). */
  view({ o, d, pose }) {
    const vig = this.vignetting(o.scope, o.collimation, pose);
    const pupil = { ...pupilGeometry(o.scope, d), vignetting: vig.tex };
    const wavefrontAt = mm => wavefront(o, mm, pose.axisTheta);
    return {
      pupil,
      differs: (a, b) => wavefrontStats(wavefrontDifference(wavefrontAt(a), wavefrontAt(b)), pupil.outer, pupil.inner).rms >= NOTICEABLE_RMS,
      tiles: mms => mms.map(mm => {
        const wf = wavefrontAt(mm), pu = { ...pupil, ...pupilShadows(o.scope, pose, mm) };
        return { key: JSON.stringify([wf, { ...pu, vignetting: this.textureId(pu.vignetting) }]),
          slopeNm: maxSlope(wf, pupil.outer, pupil.inner), field: () => this.field(pu, wf) };
      }),
      probe: mm => ({ ...wavefrontStats(wavefrontAt(mm), pupil.outer, pupil.inner),
        fromBest: o.focus - bestFocusSA(o.scope), vignetted: vig.blocked, note: '' }),
      focusTargets: () => ({ best: pose.focusShift, paraxial: pose.focusShift - bestFocusSA(o.scope) }),
    };
  }
}
