// Visibility of rendered targets, measured on the displayed seeing image: the screen viewer's
// visibility (display.js: largest, over square pools centred on the target, of the pooled display
// luminance over the viewer's threshold), and for stars the observer's visibility of the same
// star from its image's pooled energies (renderer.starEnergies) and the eyepiece thresholds.
// The two should agree. Also the peak screen level above the sky (8-bit, from the canvas).
// window.EVAL_OPTS = { cases: [{ label, scope: {...}, f, target: {...}, sky: {...}, optics, pan, limitStar }] };
// pan: sky offset (arcsec) of the view centre, where the target is measured.
// limitStar: the star's magnitude is set to the limiting magnitude shown for the case.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const vision = await import('./js/vision.js');
  const st = SIM.state, slot = st.slots[st.active];
  const render = async () => {
    const t0 = performance.now(), before = SIM.shown;
    SIM.update('psf');
    while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
      await sleep(50);
      if (performance.now() - t0 > 90000) throw new Error('no image after 90 s');
    }
    await sleep(200);
    return performance.now() - t0;
  };
  const out = [];
  for (const c of window.EVAL_OPTS.cases) {
    Object.assign(slot.scope, c.scope ?? {});
    slot.eyepiece.f = c.f ?? slot.eyepiece.f;
    Object.assign(st.target, c.target ?? {});
    Object.assign(st.sky, { seeingMode: 'average', ...(c.sky ?? {}) });
    st.view.optics = c.optics ?? st.view.optics;
    st.view.zoom = 1; st.view.pan = c.pan ?? [0, 0];
    let ms = await render();
    if (c.limitStar) { st.target.starMag = SIM.shown.limit; ms = await render(); }
    const g = SIM.shown, R = SIM.renderer, { pools } = g.display;
    // Display luminance of the window's pixels (fraction of white -> display cd/m^2 via pools.scale).
    const { W, origin } = R.shown;
    const px = R.ctx.readFloat(R.imgs.imgA);
    const lum = i => (0.2126 * px[4 * i] + 0.7152 * px[4 * i + 1] + 0.0722 * px[4 * i + 2]) / pools.scale;
    const cx = g.N / 2 - origin[0], cy = g.N / 2 - origin[1]; // target at the image centre, in window px
    const pooled = (L, value) => {
      const ov = (i, c) => Math.max(0, Math.min(i + 1, c + L / 2) - Math.max(i, c - L / 2));
      let s = 0;
      for (let y = Math.floor(cy - L / 2); y < Math.ceil(cy + L / 2); y++) for (let x = Math.floor(cx - L / 2); x < Math.ceil(cx + L / 2); x++) {
        if (x >= 0 && y >= 0 && x < W && y < W) s += value(y * W + x) * ov(x, cx) * ov(y, cy);
      }
      return s / (L * L);
    };
    const Vview = Math.max(...pools.side.map((L, k) => pooled(L, lum) / pools.view[k]));
    let line = `${c.label}: ${(ms / 1000).toFixed(1)} s, screen viewer visibility ${Vview.toFixed(2)}`;
    if (st.target.type === 'star') {
      const o = g.o, d = g.d;
      const E = vision.starIlluminance(st.target.starMag, d, o.scope, o.eyepiece, o.observer, o.sky);
      const t = R.starEnergies(st.sky.seeing * Math.PI / 648000 / g.p, pools.side.length), e = R.ctx.readFloat(t).filter((_, i) => i % 4 === 0);
      R.ctx.deleteTarget(t);
      const Vobs = Math.max(...pools.side.map((L, k) => E / (g.p * d.mag) ** 2 * e[k] / (L * L) / pools.obs[k]));
      line += `, observer ${Vobs.toFixed(2)} (mag ${st.target.starMag.toFixed(2)})`;
    }
    // Peak screen level above the sky, from the canvas.
    const cv = document.getElementById('view'), t = document.createElement('canvas');
    t.width = cv.width; t.height = cv.height;
    const c2 = t.getContext('2d', { willReadFrequently: true }); c2.drawImage(cv, 0, 0);
    const box = (x, y, r) => Array.from(c2.getImageData(x - r, y - r, 2 * r, 2 * r).data.filter((_, i) => i % 4 === 1));
    const core = box(cv.width >> 1, cv.height >> 1, 12), skyPx = box((cv.width >> 1) - 160, cv.height >> 1, 12).sort((a, b) => a - b);
    line += ` | screen peak ${Math.max(...core)} vs sky ${skyPx[skyPx.length >> 1]}/255 | ${document.getElementById('readouts').textContent.split('\n').filter(l => /adapted|Limiting|Optics/.test(l)).join(' | ')}`;
    out.push(line + (document.getElementById('error').textContent ? ' ERROR ' + document.getElementById('error').textContent : ''));
  }
  return out.join('\n');
})()
