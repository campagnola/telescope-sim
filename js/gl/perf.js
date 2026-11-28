// GPU probe: renderer identification and a quick FFT benchmark for the cost model that spreads
// image work (PSF pairs, image units) over submissions, plus fence-based backpressure so heavy
// work never queues up behind the UI.
import { fftRadices } from './fft.js';

export const BENCH_N = 512; // FFT size of the benchmark
const FRAME_BUDGET_MS = 12; // estimated GPU time of one submission of image work

function rendererName(gl) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
}

function isSoftwareRenderer(name) { return /swiftshader|llvmpipe|softpipe|software/i.test(name); }

/** Milliseconds for one BENCH_N x BENCH_N FFT (fastest of several runs: page loading competes). */
function benchmarkFFT(ctx, fft) {
  const gl = ctx.gl;
  const t = ctx.target(BENCH_N, BENCH_N);
  const px = new Float32Array(4);
  const sync = () => { ctx.bindTarget(t); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px); };
  fft.transform(t.tex, t, BENCH_N); // warm-up (shader compilation, allocation)
  sync();
  let ms = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    fft.transform(t.tex, t, BENCH_N);
    sync();
    ms = Math.min(ms, performance.now() - t0);
  }
  ctx.deleteTarget(t);
  return ms;
}

/** Identify the renderer and benchmark it. */
export function probeGPU(ctx, fft) {
  const name = rendererName(ctx.gl);
  return { name, software: isSoftwareRenderer(name), fftMs: benchmarkFFT(ctx, fft) };
}

const passes = n => 2 * fftRadices(n).length;

/** Estimated ms for one n x n FFT. */
export function fftMs(gpu, n) { return gpu.fftMs * passes(n) / passes(BENCH_N) * (n / BENCH_N) ** 2; }

/** Work units of `ms` each to submit at once. */
export function perSubmission(ms) { return Math.max(1, Math.floor(FRAME_BUDGET_MS / ms)); }

/** Wavelength pairs of PSF work to submit at once (each: pupil pass, 2D FFT, binning). */
export function pairsPerFrame(gpu, plan) { return perSubmission(fftMs(gpu, plan.K) * (passes(plan.K) + 2) / passes(plan.K)); }

/** Tracks whether the GPU has finished the last submitted batch of work. */
export class GpuFence {
  constructor(gl) { this.gl = gl; this.sync = null; }

  busy() {
    const gl = this.gl;
    if (!this.sync) return false;
    if (gl.getSyncParameter(this.sync, gl.SYNC_STATUS) !== gl.SIGNALED) return true;
    gl.deleteSync(this.sync);
    this.sync = null;
    return false;
  }

  mark() {
    const gl = this.gl;
    if (this.sync) gl.deleteSync(this.sync);
    this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }
}
