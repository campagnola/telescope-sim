// Ray-trace cost in the browser: one field point's trace (129^2 rays) and the wavefront for a new
// focuser position from an existing trace, on the 150/650 sphere with screw A +1.
(async () => {
  const { traceField, pupilWave, focuserZero } = await import('/js/raytrace.js');
  const { mirrorPose } = await import('/js/collimation.js');
  const { defaultState } = await import('/js/state.js');
  const s = defaultState().slots.A, sc = { ...s.scope, mirror: 'sphere', F: 650 };
  const pose = mirrorPose(sc, { ...s.collimation, primary: [1, 0, 0] }), ref = focuserZero(sc, pose);
  for (let i = 0; i < 3; i++) traceField(sc, pose, [i, 0], ref); // warm-up
  let t0 = performance.now();
  for (let i = 0; i < 25; i++) traceField(sc, pose, [i * 0.1, 0], ref);
  const trace = (performance.now() - t0) / 25;
  const tr = traceField(sc, pose, [0, 0], ref);
  t0 = performance.now();
  for (let i = 0; i < 50; i++) pupilWave(tr, sc, s.eyepiece, pose, [0, 0], ref + i * 0.01);
  return `trace ${trace.toFixed(1)} ms per field point; wavefront at a new focus ${((performance.now() - t0) / 50).toFixed(2)} ms`;
})()
