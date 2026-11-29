// Ray-traced view through a combination Cheshire / sight tube in the focuser.
import { GLSL_HEADER } from './glutil.js';
import { DEG } from '../units.js';

const FS = GLSL_HEADER + `
uniform vec2 u_res;
uniform float u_F, u_D, u_Rt, u_zs;
uniform float u_xEye, u_xTool, u_rTool, u_xDt, u_rDt, u_rPeep;
uniform vec3 u_a, u_V;            // primary axis and vertex
uniform vec3 u_C, u_Ce, u_n, u_u, u_v;  // secondary plane point, outline center, normal, major, minor
uniform float u_b, u_holderLen;
uniform int u_vanes;
uniform float u_vaneW, u_vaneAngle, u_zVane, u_vaneInner, u_vaneHalfHeight;
uniform float u_zTop, u_clipReach, u_clipHalfWidth;
uniform vec3 u_clipAngles;
uniform float u_ambient;
out vec4 o;

const float INF = 1e9;
const vec3 SKY = vec3(0.55, 0.58, 0.62);
const vec3 FACE = vec3(1.0, 0.97, 0.9);

// --- primitive intersections (return t > 1e-3 or INF) ---
float hitPlane(vec3 ro, vec3 rd, vec3 p, vec3 n) {
  float dn = dot(rd, n);
  if (abs(dn) < 1e-9) return INF;
  float t = dot(p - ro, n) / dn;
  return t > 1e-3 ? t : INF;
}
// Inside of a z-aligned cylinder (ray starts inside): exit distance.
float cylExit(vec3 ro, vec3 rd, float R) {
  float A = dot(rd.xy, rd.xy);
  if (A < 1e-12) return INF;
  float B = dot(ro.xy, rd.xy), Cq = dot(ro.xy, ro.xy) - R * R;
  float disc = B * B - A * Cq;
  if (disc < 0.0) return INF;
  float t = (-B + sqrt(disc)) / A;
  return t > 1e-3 ? t : INF;
}
// Outside of a z-aligned cylinder: entry distance.
float cylEnter(vec3 ro, vec3 rd, float R) {
  float A = dot(rd.xy, rd.xy);
  if (A < 1e-12) return INF;
  float B = dot(ro.xy, rd.xy), Cq = dot(ro.xy, ro.xy) - R * R;
  float disc = B * B - A * Cq;
  if (disc < 0.0) return INF;
  float t = (-B - sqrt(disc)) / A;
  return t > 1e-3 ? t : INF;
}
// Paraboloid z' = r'^2 / 4F in the primary frame (vertex u_V, axis u_a).
float hitPrimary(vec3 ro, vec3 rd, out vec3 nrm, out vec2 local) {
  vec3 ex = normalize(cross(vec3(0.0, 1.0, 0.0), u_a)), ey = cross(u_a, ex);
  vec3 rv = ro - u_V;
  vec3 o2 = vec3(dot(rv, ex), dot(rv, ey), dot(rv, u_a)), d2 = vec3(dot(rd, ex), dot(rd, ey), dot(rd, u_a));
  float A = d2.x * d2.x + d2.y * d2.y;
  float B = 2.0 * (o2.x * d2.x + o2.y * d2.y) - 4.0 * u_F * d2.z;
  float Cq = o2.x * o2.x + o2.y * o2.y - 4.0 * u_F * o2.z;
  float t = INF;
  if (A < 1e-12) t = -Cq / B;
  else {
    float disc = B * B - 4.0 * A * Cq;
    if (disc < 0.0) return INF;
    float s = sqrt(disc);
    float t1 = (-B - s) / (2.0 * A), t2 = (-B + s) / (2.0 * A);
    t = t1 > 1e-3 ? t1 : t2;
  }
  if (t <= 1e-3) return INF;
  vec3 p = o2 + t * d2;
  local = p.xy;
  vec3 nl = normalize(vec3(-p.x, -p.y, 2.0 * u_F));
  nrm = nl.x * ex + nl.y * ey + nl.z * u_a;
  return t;
}
bool inEllipse(vec3 p) {
  vec3 r = p - u_Ce;
  float x = dot(r, u_u) / (u_b * 0.70710678), y = dot(r, u_v) / (u_b * 0.5);
  return x * x + y * y <= 1.0;
}
// Spider vanes: thin radial boxes at height u_zVane.
float hitVanes(vec3 ro, vec3 rd) {
  float best = INF;
  for (int k = 0; k < 8; k++) {
    if (k >= u_vanes) break;
    float ang = u_vaneAngle + 6.283185307 * float(k) / float(u_vanes);
    vec2 dir = vec2(cos(ang), sin(ang)), perp = vec2(-dir.y, dir.x);
    vec3 o2 = vec3(dot(ro.xy, dir), dot(ro.xy, perp), ro.z - u_zVane);
    vec3 d2 = vec3(dot(rd.xy, dir), dot(rd.xy, perp), rd.z);
    vec3 lo = vec3(u_vaneInner, -0.5 * u_vaneW, -u_vaneHalfHeight), hi = vec3(u_Rt, 0.5 * u_vaneW, u_vaneHalfHeight);
    vec3 inv = 1.0 / d2;
    vec3 t0 = (lo - o2) * inv, t1 = (hi - o2) * inv;
    vec3 tmin = min(t0, t1), tmax = max(t0, t1);
    float tn = max(max(tmin.x, tmin.y), tmin.z), tf = min(min(tmax.x, tmax.y), tmax.z);
    if (tn < tf && tn > 1e-3) best = min(best, tn);
  }
  return best;
}

bool crosshair(vec2 q) { return min(abs(q.x), abs(q.y)) < 0.15; }

// Light arriving through the focuser from inside the tube, as seen through the tool.
vec3 focuserSide(vec3 ro, vec3 rd) {
  if (rd.x <= 0.0) return vec3(0.02);
  vec3 p = ro + rd * ((u_xDt - ro.x) / rd.x);
  if (length(p.yz - vec2(0.0, u_zs)) > u_rDt) return vec3(0.02);
  p = ro + rd * ((u_xTool - ro.x) / rd.x);
  vec2 q = p.yz - vec2(0.0, u_zs);
  if (length(q) > u_rTool) return vec3(0.06);
  if (crosshair(q)) return vec3(0.01);
  p = ro + rd * ((u_xEye - ro.x) / rd.x);
  float r = length(p.yz - vec2(0.0, u_zs));
  if (r < u_rPeep) return vec3(0.0);
  if (r < u_rTool) return FACE * u_ambient;
  return vec3(0.05);
}

vec3 trace(vec3 ro, vec3 rd) {
  vec3 att = vec3(1.0);
  for (int bounce = 0; bounce < 6; bounce++) {
    float tSec = hitPlane(ro, rd, u_C, u_n);
    vec3 pSec = ro + rd * tSec;
    bool secHit = tSec < INF && inEllipse(pSec);
    if (!secHit) tSec = INF;
    // Holder: cylinder of radius b/2 behind the mirror up to the spider.
    float tHold = cylEnter(ro, rd, u_b * 0.5);
    vec3 pH = ro + rd * tHold;
    if (tHold < INF && (dot(pH - u_C, u_n) > 0.0 || pH.z > u_C.z + u_holderLen || pH.z < u_C.z - u_b)) tHold = INF;
    float tVane = hitVanes(ro, rd);
    float tWall = cylExit(ro, rd, u_Rt);
    vec3 nP; vec2 loc;
    float tPri = hitPrimary(ro, rd, nP, loc);
    float tTop = rd.z > 0.0 ? (u_zTop - ro.z) / rd.z : INF;
    float tBot = rd.z < 0.0 ? (-25.0 - ro.z) / rd.z : INF;

    float t = min(min(min(tSec, tHold), min(tVane, tWall)), min(min(tPri, tTop), tBot));
    if (t >= INF) return att * 0.02;
    vec3 p = ro + rd * t;
    if (t == tSec) {
      if (dot(rd, u_n) > 0.0) return att * 0.04;  // back of the mirror
      att *= 0.88;
      ro = p; rd = reflect(rd, u_n);
      continue;
    }
    if (t == tHold) return att * 0.05;
    if (t == tVane) return att * 0.07 * u_ambient;
    if (t == tPri) {
      float r = length(loc);
      if (r > u_D * 0.5) return att * 0.03;
      if (r > 3.2 && r < 6.5) return att * vec3(0.03, 0.03, 0.05);  // dark centre-mark donut
      // Mirror clips at the edge.
      for (int k = 0; k < 3; k++) {
        vec2 cdir = vec2(cos(u_clipAngles[k]), sin(u_clipAngles[k]));
        if (r > u_D * 0.5 - u_clipReach && abs(loc.x * cdir.y - loc.y * cdir.x) < u_clipHalfWidth && dot(loc, cdir) > 0.0) return att * 0.08;
      }
      att *= 0.9;
      ro = p; rd = reflect(rd, nP);
      continue;
    }
    if (t == tWall) {
      // Through the focuser hole?
      if (p.x > 0.0 && length(p.yz - vec2(0.0, u_zs)) < u_rDt) return att * focuserSide(p, rd);
      return att * 0.035;
    }
    if (t == tTop) return att * SKY * u_ambient;
    return att * 0.02;
  }
  return att * 0.02;
}

float toSRGB(float x) { return x <= 0.0031308 ? 12.92 * x : 1.055 * pow(x, 1.0 / 2.4) - 0.055; }

void main() {
  vec3 eye = vec3(u_xEye, 0.0, u_zs);
  float tanH = 1.08 * u_rTool / (u_xEye - u_xTool);
  float side = min(u_res.x, u_res.y);
  vec3 col = vec3(0.0);
  for (int sy = 0; sy < 2; sy++) for (int sx = 0; sx < 2; sx++) {
    vec2 frag = gl_FragCoord.xy + (vec2(float(sx), float(sy)) - 0.5) * 0.5;
    vec2 uv = (frag - 0.5 * u_res) / (0.5 * side);
    vec3 rd = normalize(vec3(-1.0, uv.x * tanH, uv.y * tanH));
    vec3 c;
    // Through the tool: its bottom aperture, crosshair, the drawtube, then the tube.
    vec3 pb = eye + rd * ((u_xTool - eye.x) / rd.x);
    vec2 q = pb.yz - vec2(0.0, u_zs);
    if (length(q) > u_rTool) c = vec3(0.1) * u_ambient;
    else if (crosshair(q)) c = vec3(0.015);
    else {
      vec3 pd = eye + rd * ((u_xDt - eye.x) / rd.x);
      if (length(pd.yz - vec2(0.0, u_zs)) > u_rDt) c = vec3(0.025);
      else c = trace(pd, rd);
    }
    col += c * 0.25;
  }
  o = vec4(toSRGB(col.r), toSRGB(col.g), toSRGB(col.b), 1.0);
}`;

export class CheshireRenderer {
  constructor(ctx) {
    this.ctx = ctx;
    this.prog = ctx.program(FS);
  }

  render(scope, pose, ambient = 1) {
    const g = pose.g;
    const c = this.ctx.canvas;
    this.ctx.run(this.prog, null, {
      u_res: [c.width, c.height], u_F: scope.F, u_D: scope.D, u_Rt: g.Rt, u_zs: g.zs,
      u_xEye: g.xEye, u_xTool: g.xToolBottom, u_rTool: g.rTool, u_xDt: g.xDrawtube, u_rDt: g.rDrawtube, u_rPeep: g.rPeep,
      u_a: pose.a, u_V: pose.V, u_C: pose.C, u_Ce: pose.Ce, u_n: pose.n, u_u: pose.u, u_v: pose.v, u_b: pose.b, u_holderLen: g.holderLen,
      u_vanes: scope.vanes, u_vaneW: scope.vaneWidth, u_vaneAngle: scope.vaneAngle * DEG,
      u_zVane: pose.zVane, u_vaneInner: g.vaneInner, u_vaneHalfHeight: g.vaneHalfHeight,
      u_zTop: g.zTop, u_clipReach: g.clipReach, u_clipHalfWidth: g.clipHalfWidth, u_clipAngles: g.clipAngles, u_ambient: ambient,
    });
  }
}
