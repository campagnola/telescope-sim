// Responsiveness: idle fps, then simulated wheel-focus drags near best focus and near maximum
// defocus (UI rAF rate, PSF image updates per second), then panning.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, slot = st.slots[st.active];
  const out = {};
  await sleep(3000);
  out.idle = document.getElementById('fps').textContent;
  let n = 0, running = true;
  const count = () => { n++; if (running) requestAnimationFrame(count); };
  requestAnimationFrame(count);
  const drag = async (label, start) => {
    slot.defocus = start;
    SIM.update('psf');
    await sleep(1500);
    let updates = 0, last = SIM.shown;
    const t0 = performance.now(), n0 = n;
    // 20 wheel focus steps, 50 ms apart.
    for (let i = 0; i < 20; i++) {
      slot.defocus += 0.01;
      document.getElementById('view').dispatchEvent(new WheelEvent('wheel', { deltaY: -1, cancelable: true }));
      await sleep(50);
      if (SIM.shown !== last) { last = SIM.shown; updates++; }
    }
    const s = (performance.now() - t0) / 1000;
    out[label] = `ui ${((n - n0) / s).toFixed(0)} rAF/s, psf ${(updates / s).toFixed(1)} updates/s, ${document.getElementById('readouts').textContent.split('\n').at(-1)}`;
    await sleep(1500);
  };
  await drag('nearFocus', 0);
  await drag('maxDefocus', 2.6);
  n = 0; const t2 = performance.now();
  for (let i = 0; i < 10; i++) { st.view.pan[0] += 2; SIM.update('stars'); await sleep(100); }
  out.panRafPerSec = (n / ((performance.now() - t2) / 1000)).toFixed(1);
  running = false;
  out.err = document.getElementById('error').textContent;
  return JSON.stringify(out, null, 1);
})()
