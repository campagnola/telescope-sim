// Cases for display_render_eval.js: the three galaxies (cores at the view centre) in 150, 250 and
// 300 mm telescopes at SQM 21, and M51 in the 150 mm around the sky brightness where it becomes
// just visible (SQM 18.1 by agent_helpers/galaxy_visibility.mjs). Seeing 2".
const S150 = { preset: 'custom', D: 150, F: 600, secondary: 42, vaneWidth: 1, mirror: 'parabola' };
const S250 = { preset: 'custom', D: 250, F: 1250, secondary: 58, vaneWidth: 1.5, mirror: 'parabola' };
const S300 = { preset: 'custom', D: 300, F: 1500, secondary: 70, vaneWidth: 1.5, mirror: 'parabola' };
const M81 = [53, -1097];
window.EVAL_OPTS = { cases: [
  ...[['150', S150, 10], ['250', S250, 12], ['300', S300, 15]].flatMap(([n, scope, f]) => [
    { label: `${n} mm M51`, scope, f, target: { type: 'm51' }, sky: { seeing: 2, sqm: 21 } },
    { label: `${n} mm M81`, scope, f, target: { type: 'm81' }, pan: M81 },
    { label: `${n} mm M104`, scope, f, target: { type: 'm104' } },
  ]),
  { label: '150 mm M51 SQM 17.6', scope: S150, f: 10, target: { type: 'm51' }, sky: { sqm: 17.6 } },
  { label: '150 mm M51 SQM 18.1', scope: S150, f: 10, target: { type: 'm51' }, sky: { sqm: 18.1 } },
  { label: '150 mm M51 SQM 18.6', scope: S150, f: 10, target: { type: 'm51' }, sky: { sqm: 18.6 } },
  { label: '150 mm M51 SQM 21 seeing 1', scope: S150, f: 10, target: { type: 'm51' }, sky: { sqm: 21, seeing: 1 } },
  { label: '150 mm M51 SQM 21 seeing 4', scope: S150, f: 10, target: { type: 'm51' }, sky: { sqm: 21, seeing: 4 } },
] };
