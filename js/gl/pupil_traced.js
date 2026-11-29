// Ray-traced optics model (see raytrace.js): each atlas tile's traced pupil function as a texture
// of the rays' wavefront and distance to the clear aperture's edge, interpolated by the PSF's
// pupil-field pass (the wavefront cubically, for continuous slopes); the spider's shadows as exact
// strips; the eye pupil as a circle about the chief ray. Ray traces run in time slices, so the
// display keeps up while an atlas is prepared.
import { pupilProgram } from './psf.js';
import { LRU } from '../lru.js';
import { pupilGeometry, eyepieceWavefront } from '../optics.js';
import { HALF, traceField, pupilWave, pupilStats, pupilsDiffer, maxSlopeTraced, paraxialFocusOffset, bestFocus, focuserZero } from '../raytrace.js';

const TRACED_GLSL = `
uniform sampler2D u_map;     // traced rays: (wavefront nm, signed distance to the clear aperture's edge)
uniform int u_n;             // rays per axis, spanning [-u_half, u_half]^2
uniform float u_half;
uniform float u_outer;       // eye pupil radius, about the chief ray
uniform int u_vanes;
uniform vec4 u_vaneLine[8];  // vane shadows: point and unit direction of the centre line
uniform vec2 u_vaneSize[8];  // half width; extent of the inner end before the point

vec2 ray(ivec2 i) { return texelFetch(u_map, clamp(i, ivec2(0), ivec2(u_n - 1)), 0).rg; }

// Position of p among the rays: lower ray index and fraction; false beyond the rays.
bool cell(vec2 p, out ivec2 i, out vec2 f) {
  vec2 c = (p / u_half * 0.5 + 0.5) * float(u_n - 1);
  if (any(lessThan(c, vec2(0.0))) || any(greaterThan(c, vec2(float(u_n - 1))))) return false;
  vec2 fl = min(floor(c), vec2(float(u_n - 2)));
  i = ivec2(fl); f = c - fl;
  return true;
}

// Keys cubic convolution weights (a = -0.5) of rays -1..2 at fraction t.
vec4 keys(float t) {
  float t2 = t * t, t3 = t2 * t;
  return vec4(-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1.0, -1.5 * t3 + 2.0 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2);
}

float amplitude(vec2 p, float dx) {
  ivec2 i; vec2 f;
  if (!cell(p, i, f)) return 0.0;
  // The edge distance is linear near the edge: bilinear suffices.
  float edge = mix(mix(ray(i).y, ray(i + ivec2(1, 0)).y, f.x), mix(ray(i + ivec2(0, 1)).y, ray(i + ivec2(1, 1)).y, f.x), f.y);
  float a = cover(edge, dx) * cover(u_outer - length(p), dx);
  if (a == 0.0) return 0.0;
  for (int k = 0; k < 8; k++) {
    if (k >= u_vanes) break;
    vec4 l = u_vaneLine[k];
    vec2 q = p - l.xy;
    float cov = stripCover(abs(q.x * l.w - q.y * l.z), u_vaneSize[k].x, dx) * cover(dot(q, l.zw) + u_vaneSize[k].y, dx);
    a *= 1.0 - clamp(cov, 0.0, 1.0);
  }
  return a;
}

// The wavefront needs continuous slopes (they place the light in an aberrated image): cubic.
float wave(vec2 p) {
  ivec2 i; vec2 f;
  cell(p, i, f);
  vec4 wx = keys(f.x), wy = keys(f.y);
  float w = 0.0;
  for (int b = 0; b < 4; b++) {
    vec4 row = vec4(ray(i + ivec2(-1, b - 1)).x, ray(i + ivec2(0, b - 1)).x, ray(i + ivec2(1, b - 1)).x, ray(i + ivec2(2, b - 1)).x);
    w += wy[b] * dot(wx, row);
  }
  return w;
}
`;

const SLICE_MS = 12; // tracing per call while an atlas is prepared

export class TracedPupils {
  constructor(ctx) {
    this.ctx = ctx;
    this.label = 'Ray-traced';
    this.prog = pupilProgram(ctx, TRACED_GLSL);
    this.traces = new LRU(48);       // (geometry, field point) -> trace, ~1 MB each
    this.slopes = new LRU(1024);     // tile key -> max wavefront slope
    this.stats = new LRU(64);        // tile key -> readout statistics
    this.differences = new LRU(256); // pair of tile keys -> whether their PSFs differ
    this.textures = [];              // per tile of the atlas being computed
    this.progress = 1;               // fraction of the traces the last request needed that exist
  }

  /** Pupil-field program and uniforms of atlas tile i from its trace and wavefront W. */
  field(i, trace, W, outer) {
    const { gl } = this.ctx, n = trace.n, data = new Float32Array(2 * n * n);
    for (let k = 0; k < n * n; k++) { data[2 * k] = W[k]; data[2 * k + 1] = trace.clear[k]; }
    if (this.textures[i]) {
      gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RG, gl.FLOAT, data);
    } else this.textures[i] = this.ctx.texture(n, n, { internal: 'RG32F', data });
    const line = new Float32Array(32), size = new Float32Array(16);
    trace.vanes.forEach((v, k) => { line.set(v.line, 4 * k); size.set(v.size, 2 * k); });
    return { prog: this.prog, uniforms: { u_map: this.textures[i], u_n: n, u_half: HALF, u_outer: outer,
      u_vanes: trace.vanes.length, u_vaneLine: line, u_vaneSize: size } };
  }

  /** The model for optics state o (opticsState), derived quantities d and mirror pose (see main.js). */
  view({ o, d, pose }) {
    const { scope, eyepiece } = o;
    const outer = d.effAperture / scope.D;
    const ref = focuserZero(scope, pose), x = ref + o.defocus;
    const geometry = JSON.stringify([scope.D, scope.F, scope.mirror, scope.K, scope.secondary, scope.vanes, scope.vaneWidth,
      scope.vaneAngle, scope.errors, o.collimation]);
    const deadline = performance.now() + SLICE_MS;
    // The trace for a field point; null if it is not traced yet and this call's slice is used up.
    const traceAt = (mm, now = false) => {
      const key = JSON.stringify([geometry, mm]);
      let t = this.traces.get(key);
      if (!t && (now || performance.now() < deadline)) { t = traceField(scope, pose, mm, ref); this.traces.set(key, t); }
      return t ?? null;
    };
    const waveAt = (t, mm, at = x) => pupilWave(t, scope, eyepiece, pose, mm, at);
    const tileKey = mm => JSON.stringify([geometry, mm, x, eyepieceWavefront(eyepiece, scope, mm), outer]);
    return {
      pupil: pupilGeometry(scope, d),
      differs: (a, b) => {
        const key = JSON.stringify([tileKey(a), tileKey(b)]);
        if (!this.differences.has(key)) {
          const ta = traceAt(a), tb = traceAt(b);
          if (!ta || !tb) { this.progress = 0; return null; }
          this.differences.set(key, pupilsDiffer(ta, waveAt(ta, a), tb, waveAt(tb, b), outer));
        }
        return this.differences.get(key);
      },
      tiles: mms => {
        const tiles = mms.map((mm, i) => {
          const key = tileKey(mm);
          let W = null;
          if (!this.slopes.has(key)) {
            const t = traceAt(mm);
            if (!t) return null;
            W = waveAt(t, mm);
            this.slopes.set(key, maxSlopeTraced(t, W, outer));
          }
          return { key, slopeNm: this.slopes.get(key), field: () => {
            const t = traceAt(mm, true);
            return this.field(i, t, W ?? waveAt(t, mm), outer);
          } };
        });
        this.progress = tiles.filter(t => t).length / mms.length;
        return tiles.every(t => t) ? tiles : null;
      },
      probe: mm => {
        const key = tileKey(mm);
        if (!this.stats.has(key)) {
          const t = traceAt(mm, true);
          this.stats.set(key, pupilStats(t, waveAt(t, mm), outer, scope));
        }
        // The coma corrector has no optical prescription to trace.
        return { ...this.stats.get(key), note: scope.comaCorrector ? 'coma corrector not modelled' : '' };
      },
      focusTargets: () => {
        const t = traceAt([0, 0], true);
        return { best: bestFocus(t, scope, eyepiece, pose, [0, 0], x, outer) - ref,
          paraxial: o.defocus - paraxialFocusOffset(t, waveAt(t, [0, 0]), scope) };
      },
    };
  }
}
