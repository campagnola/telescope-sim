// GPU time of the star display-gain passes (box energies + gain per atlas tile) for the shown
// image: median of 9 runs of 5, synchronized by reading a pixel back. Renders the default star,
// then a star at maximum defocus and an M13 view (5 x 5 atlas) first.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, slot = st.slots[st.active], R = SIM.renderer, gl = R.ctx.gl;
  const render = async () => {
    const t0 = performance.now(), before = SIM.shown;
    SIM.update('psf');
    while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
      await sleep(50);
      if (performance.now() - t0 > 90000) throw new Error('no image after 90 s');
    }
    await sleep(200);
  };
  const time = () => {
    const g = SIM.shown, display = { pools: g.display.pools, sky: g.sky, seeing: st.sky.seeing * Math.PI / 648000 / g.p };
    const sync = t => { R.ctx.bindTarget(t); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array(4)); };
    const runs = [];
    for (let r = 0; r < 9; r++) {
      const t0 = performance.now();
      for (let i = 0; i < 5; i++) { const t = R.starGains(display); if (i === 4) sync(t); R.ctx.deleteTarget(t); }
      runs.push((performance.now() - t0) / 5);
    }
    runs.sort((a, b) => a - b);
    return `T=${R.atlasInfo.T} G=${R.atlasInfo.G}: ${runs[4].toFixed(2)} ms`;
  };
  const out = [];
  st.target.type = 'star'; st.sky.seeingMode = 'average'; slot.defocus = 0;
  await render(); out.push('star at focus ' + time());
  slot.defocus = 3; await render(); out.push('star at +3 mm ' + time());
  slot.defocus = 0; st.target.type = 'm13'; await render(); out.push('M13 ' + time());
  return out.join('\n');
})()
