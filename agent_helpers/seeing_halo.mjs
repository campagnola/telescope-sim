// Long-exposure Kolmogorov seeing profile P(r)/P(0) by numerical Hankel transform of the MTF
// exp(-3.44 u^(5/3)) (u = lambda f / r0), compared with the asymptote 0.0313 (r / FWHM)^(-11/3),
// and the light a uniform half-plane spills past its edge.
// usage: node agent_helpers/seeing_halo.mjs

// Bessel J0: power series for small x, Hankel asymptotic expansion for large x.
function j0(x) {
  if (x < 12) {
    let term = 1, sum = 1;
    for (let k = 1; k < 80; k++) { term *= -(x * x / 4) / (k * k); sum += term; if (Math.abs(term) < 1e-17) break; }
    return sum;
  }
  const mu = 0;
  let P = 1, Q = 0, t = 1;
  for (let k = 1; k < 12; k++) {
    t *= (mu - (2 * k - 1) ** 2) / (k * 8 * x);
    if (k % 2) Q += (k % 4 === 1 ? 1 : -1) * t; else P += (k % 4 === 2 ? -1 : 1) * t;
  }
  const w = x - Math.PI / 4;
  return Math.sqrt(2 / (Math.PI * x)) * (P * Math.cos(w) - Q * Math.sin(w));
}

// P(theta) = 2 pi int MTF(u) J0(2 pi u theta) u du with u = t^3 (smooth integrand), Simpson.
function profile(theta) {
  const tMax = 2.2, n = 200000, h = tMax / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const t = i * h, u = t ** 3;
    const f = Math.exp(-3.44 * t ** 5) * j0(2 * Math.PI * u * theta) * u * 3 * t * t;
    s += f * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
  }
  return 2 * Math.PI * s * h / 3;
}

const P0 = profile(0);
// FWHM in units of lambda / r0 (bisection on P = P0 / 2).
let lo = 0.1, hi = 2;
for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (profile(m / 2) > P0 / 2) lo = m; else hi = m; }
const fwhm = (lo + hi) / 2;
console.log(`P0 = ${P0.toFixed(4)} (analytic 0.7855), FWHM = ${fwhm.toFixed(4)} lambda/r0 (0.98)`);
for (const r of [1, 2, 3, 5, 8, 12, 20, 30]) {
  const v = profile(r * fwhm) / P0;
  console.log(`r = ${String(r).padStart(2)} FWHM  P/P0 = ${v.toExponential(3)}  asymptote ${(0.0313 * r ** (-11 / 3)).toExponential(3)}`);
}

// Light a uniform half-plane spills beyond distance x from its edge (the edge spread function's
// tail): 1/2 - (1/pi) int MTF(u) sin(2 pi u x) / u du, with u = t^3, compared with the
// asymptote 0.0238 (x / FWHM)^(-5/3) from integrating the profile asymptote.
function spill(x) {
  const tMax = 2.2, n = 400000, h = tMax / n;
  let s = 0;
  for (let i = 1; i <= n; i++) {
    const t = i * h;
    const f = Math.exp(-3.44 * t ** 5) * Math.sin(2 * Math.PI * t ** 3 * x) * 3 / t;
    s += f * (i === n ? 1 : i % 2 ? 4 : 2);
  }
  return 0.5 - s * h / 3 / Math.PI;
}
for (const r of [2, 3, 5, 8, 12, 20, 30]) {
  const v = spill(r * fwhm);
  console.log(`x = ${String(r).padStart(2)} FWHM  spill = ${v.toExponential(3)}  asymptote ${(0.0238 * r ** (-5 / 3)).toExponential(3)}`);
}
