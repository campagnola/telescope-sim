// Images displayed after discrete changes (A/B switch, mirror select): every distinct image
// (SIM.shown) that reaches the screen, with its atlas size, wavelength count and the time until
// it appeared. One entry per change means no intermediate image.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state;
  const watch = async (label, act) => {
    const seen = [];
    let last = SIM.shown, t0 = performance.now(), running = true;
    const poll = () => {
      const g = SIM.shown;
      if (g !== last) { last = g; seen.push(`${(performance.now() - t0).toFixed(0)}ms G=${g.G} λ=${g.plan.lambdas.length} K=${g.plan.K}`); }
      if (running) requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
    act();
    await sleep(6000);
    running = false;
    return `${label}: ${seen.join(' | ')}`;
  };
  const out = [];
  for (const type of ['star', 'grid']) {
    st.target.type = type; SIM.update('psf'); await sleep(3000);
    out.push(await watch(`${type} A→B`, () => document.querySelector('#slotSwitch [data-slot=B]').click()));
    out.push(await watch(`${type} B→A`, () => document.querySelector('#slotSwitch [data-slot=A]').click()));
    out.push(await watch(`${type} parabola`, () => { st.slots.A.scope.mirror = 'parabola'; SIM.update('psf'); }));
    out.push(await watch(`${type} sphere`, () => { st.slots.A.scope.mirror = 'sphere'; SIM.update('psf'); }));
  }
  return out.join('\n') + '\n' + document.getElementById('error').textContent;
})()
