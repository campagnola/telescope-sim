// Cases for display_render_eval.js: a star at the limiting magnitude, sphere and parabola, both
// optics models, and seeing 1", 2", 4" (default 150/600 scope, 10 mm eyepiece, SQM 21).
window.EVAL_OPTS = { cases: [
  { label: 'sphere, ray-traced, seeing 2', scope: { mirror: 'sphere' }, target: { type: 'star' }, sky: { seeing: 2, sqm: 21 }, optics: 'traced', limitStar: true },
  { label: 'parabola, ray-traced, seeing 2', scope: { mirror: 'parabola' }, optics: 'traced', limitStar: true },
  { label: 'sphere, classic, seeing 2', scope: { mirror: 'sphere' }, optics: 'classic', limitStar: true },
  { label: 'parabola, classic, seeing 2', scope: { mirror: 'parabola' }, optics: 'classic', limitStar: true },
  { label: 'parabola, ray-traced, seeing 1', scope: { mirror: 'parabola' }, sky: { seeing: 1 }, optics: 'traced', limitStar: true },
  { label: 'parabola, ray-traced, seeing 4', scope: { mirror: 'parabola' }, sky: { seeing: 4 }, optics: 'traced', limitStar: true },
  { label: 'sphere, ray-traced, seeing 4', scope: { mirror: 'sphere' }, sky: { seeing: 4 }, optics: 'traced', limitStar: true },
] };
