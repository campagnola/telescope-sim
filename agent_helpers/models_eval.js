// Both optics models side by side: for each focuser position, the classic and the ray-traced
// image (1:1 crops of the view centre) with numeric differences: relative L1 difference of the
// canvas (linear light), centroid shift between the two (px), and each model's readout line.
// window.EVAL_OPTS = { mirror, F, f, zoom, primary, secondary, secAxial, focus: [um...], target,
// seeing, crop } overrides the defaults.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const opts = { mirror: 'sphere', F: 650, f: 5, zoom: 2, primary: [1, 0, 0], secondary: [0, 0, 0], secAxial: 0,
    focus: [-400, 0, 400], target: 'star', seeing: 0.5, crop: 200, ...(window.EVAL_OPTS ?? {}) };
  const st = SIM.state, slot = st.slots[st.active];
  Object.assign(slot.scope, { mirror: opts.mirror, F: opts.F });
  slot.eyepiece.f = opts.f;
  Object.assign(slot.collimation, { primary: opts.primary, secondary: opts.secondary, secAxial: opts.secAxial });
  Object.assign(st.sky, { seeingMode: 'average', seeing: opts.seeing });
  st.view.zoom = opts.zoom; st.view.pan = [0, 0];
  st.target.type = opts.target;
  const toLin = v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const render = async () => {
    const t0 = performance.now(), before = SIM.shown;
    SIM.update('psf');
    while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
      await sleep(30);
      if (performance.now() - t0 > 90000) throw new Error('no image after 90 s');
    }
    const ms = performance.now() - t0;
    await sleep(200);
    const c = document.getElementById('view'), k = opts.crop;
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = k;
    tmp.getContext('2d').drawImage(c, (c.width - k) / 2, (c.height - k) / 2, k, k, 0, 0, k, k);
    const px = tmp.getContext('2d').getImageData(0, 0, k, k).data, lin = new Float64Array(k * k);
    for (let i = 0; i < k * k; i++) lin[i] = toLin(px[4 * i + 1]);
    const ro = document.getElementById('readouts').textContent.split('\n');
    return { url: tmp.toDataURL(), lin, ms, readout: ro.filter(l => /Focus|Wavefront|Optics/.test(l)).join(' | ') };
  };
  const stats = img => {
    let s = 0, sx = 0, sy = 0;
    const k = opts.crop;
    img.forEach((v, i) => { s += v; sx += v * (i % k); sy += v * Math.floor(i / k); });
    return { s, cx: sx / s, cy: sy / s };
  };
  const rows = [], text = [];
  for (const um of opts.focus) {
    slot.defocus = um / 1000;
    const pair = [];
    for (const model of ['classic', 'traced']) { st.view.optics = model; pair.push(await render()); }
    const [a, b] = pair.map(p => p.lin), sa = stats(a), sb = stats(b);
    let l1 = 0;
    a.forEach((v, i) => { l1 += Math.abs(v - b[i]); });
    const line = `${um > 0 ? '+' : ''}${um} µm: L1 diff ${(l1 / Math.max(sa.s, sb.s)).toFixed(3)}, centroid shift traced-classic (${(sb.cx - sa.cx).toFixed(1)}, ${(sa.cy - sb.cy).toFixed(1)}) px; ` +
      `times ${(pair[0].ms / 1000).toFixed(2)} / ${(pair[1].ms / 1000).toFixed(2)} s\n   classic: ${pair[0].readout}\n   traced:  ${pair[1].readout}`;
    text.push(line);
    rows.push([um, pair]);
  }
  const out = document.createElement('div');
  out.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9;display:flex;flex-wrap:wrap;gap:6px;padding:6px;color:#ccc;font:11px monospace;align-content:flex-start';
  for (const [um, pair] of rows) {
    for (const [i, p] of pair.entries()) {
      const d = document.createElement('div'); d.style.width = `${opts.crop}px`;
      const im = new Image(); im.src = p.url;
      d.append(`${um > 0 ? '+' : ''}${um} µm ${i ? 'traced' : 'classic'}`, document.createElement('br'), im);
      out.appendChild(d);
    }
  }
  const info = document.createElement('div'); info.style.width = '100%';
  info.textContent = JSON.stringify(opts);
  out.appendChild(info);
  document.body.appendChild(out);
  await sleep(300);
  return text.join('\n') + '\n' + document.getElementById('error').textContent;
})()
