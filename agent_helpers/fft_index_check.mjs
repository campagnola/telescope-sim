// Verify the Stockham pass indexing used by the GPU FFT shader against a direct DFT (1D).
const N = 16;
const x = Array.from({ length: N }, (_, i) => [Math.sin(i * 1.3) + 0.2 * i, Math.cos(i * 0.7)]);
let cur = x.map(v => v.slice());
for (let sub = 2; sub <= N; sub *= 2) {
  const half = sub / 2, next = [];
  for (let index = 0; index < N; index++) {
    const ev = Math.floor(index / sub) * half + (index % half);
    const e = cur[ev], o = cur[ev + N / 2];
    const ang = -2 * Math.PI * (index % sub) / sub;
    const tw = [Math.cos(ang), Math.sin(ang)];
    next.push([e[0] + tw[0] * o[0] - tw[1] * o[1], e[1] + tw[0] * o[1] + tw[1] * o[0]]);
  }
  cur = next;
}
let err = 0;
for (let k = 0; k < N; k++) {
  let re = 0, im = 0;
  for (let n = 0; n < N; n++) { const a = -2 * Math.PI * k * n / N; re += x[n][0] * Math.cos(a) - x[n][1] * Math.sin(a); im += x[n][0] * Math.sin(a) + x[n][1] * Math.cos(a); }
  err = Math.max(err, Math.hypot(re - cur[k][0], im - cur[k][1]));
}
console.log('max error vs DFT:', err);
