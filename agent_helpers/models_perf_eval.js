// Speed of both optics models on the default telescope: time to the new image after a primary
// screw step on the star test; wheel-focus drag image rate near focus and at large defocus (as
// perf_eval.js: 20 steps 50 ms apart); sky objects (full field atlas) before and after a screw
// step, which makes the ray-traced model trace its field points again.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, slot = st.slots[st.active];
  st.sky.seeingMode = 'average';
  const settle = async () => {
    const t0 = performance.now(), before = SIM.shown;
    while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
      await sleep(5);
      if (performance.now() - t0 > 90000) throw new Error('no image after 90 s');
    }
    return performance.now() - t0;
  };
  const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];
  const out = [];
  for (const model of ['classic', 'traced']) {
    st.view.optics = model;
    st.target.type = 'star'; st.view.zoom = 2; st.view.pan = [0, 0]; slot.defocus = 0;
    slot.collimation.primary = [0, 0, 0];
    SIM.update('collimation'); await settle();
    const steps = [];
    for (let i = 0; i < 5; i++) { slot.collimation.primary[0] += 1 / 48; SIM.update('collimation'); steps.push(await settle()); }
    const drag = async start => {
      slot.defocus = start; SIM.update('psf'); await settle(); await sleep(300);
      let updates = 0, last = SIM.shown;
      const t0 = performance.now();
      for (let i = 0; i < 20; i++) {
        document.getElementById('view').dispatchEvent(new WheelEvent('wheel', { deltaY: -1, cancelable: true }));
        await sleep(50);
        if (SIM.shown !== last) { last = SIM.shown; updates++; }
      }
      return updates / ((performance.now() - t0) / 1000);
    };
    const near = await drag(0), far = await drag(2.6);
    slot.defocus = 0;
    const objects = [];
    for (const type of ['moon', 'm51', 'm13']) {
      st.target.type = type; st.view.zoom = 1; st.view.pan = [0, 0];
      SIM.update('psf');
      const first = await settle();
      slot.collimation.primary[0] += 1 / 48; SIM.update('collimation');
      const again = await settle();
      objects.push(`${type} ${(first / 1000).toFixed(2)} s, after a screw step ${(again / 1000).toFixed(2)} s (atlas ${SIM.shown.G}x${SIM.shown.G})`);
    }
    out.push(`${model}: screw step on the star ${median(steps).toFixed(0)} ms (median of 5); focus drag ${near.toFixed(1)} images/s near focus, ` +
      `${far.toFixed(1)} at 2.6 mm; ${objects.join('; ')}`);
  }
  return out.join('\n') + '\n' + document.getElementById('error').textContent;
})()
