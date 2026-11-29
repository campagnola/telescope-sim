// A bright star at best focus: 1:1 crops of the view centre per case, plus the green channel
// (0-255) along the row and the diagonal outward from the star, to show where its light ends.
// A second crop multiplies each pixel's difference from the crop's corner by `gain`.
// window.EVAL_OPTS = { cases: [{ label, mirror, F, f, zoom, mag, seeing, optics }], crop, profile, gain }
// overrides the defaults; each case's fields override the base settings.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const base = { mirror: 'parabola', F: 600, f: 10, zoom: 1, mag: 0, seeing: 2, optics: 'traced' };
  const opts = { cases: [{ label: 'default' }], crop: 300, profile: 160, gain: 8, ...(window.EVAL_OPTS ?? {}) };
  const st = SIM.state, slot = st.slots[st.active];
  const shots = [], lines = [];
  for (const c of opts.cases) {
    const k = { ...base, ...c };
    Object.assign(slot.scope, { mirror: k.mirror, F: k.F });
    slot.eyepiece.f = k.f;
    Object.assign(st.sky, { seeingMode: 'average', seeing: k.seeing });
    Object.assign(st.target, { type: 'star', starMag: k.mag });
    st.view.zoom = k.zoom; st.view.pan = [0, 0]; st.view.optics = k.optics;
    slot.defocus = 0;
    const t0 = performance.now(), before = SIM.shown;
    SIM.update('psf');
    while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
      await sleep(50);
      if (performance.now() - t0 > 60000) throw new Error(`${c.label}: no image after 60 s`);
    }
    const ms = performance.now() - t0;
    await sleep(300);
    const cv = document.getElementById('view');
    const g = document.createElement('canvas');
    g.width = cv.width; g.height = cv.height;
    const c2 = g.getContext('2d');
    c2.drawImage(cv, 0, 0);
    const cx = cv.width >> 1, cy = cv.height >> 1, px = c2.getImageData(0, 0, cv.width, cv.height).data;
    const at = (x, y) => px[4 * (y * cv.width + x) + 1];
    const step = Math.max(1, Math.round(opts.profile / 40));
    const row = [], diag = [];
    for (let r = 0; r <= opts.profile; r += step) { row.push(`${r}:${at(cx + r, cy)}`); diag.push(`${r}:${at(cx + r, cy + r)}`); }
    const render = document.getElementById('readouts').textContent.split('\n').find(l => l.startsWith('Render'));
    lines.push(`${c.label} (${(ms / 1000).toFixed(2)} s) ${render}\n  row  ${row.join(' ')}\n  diag ${diag.join(' ')}`);
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = 300;
    const t2 = tmp.getContext('2d');
    t2.imageSmoothingEnabled = false;
    t2.drawImage(cv, cx - opts.crop / 2, cy - opts.crop / 2, opts.crop, opts.crop, 0, 0, 300, 300);
    shots.push([c.label, tmp.toDataURL()]);
    const im = t2.getImageData(0, 0, 300, 300), bg = im.data.slice(0, 3);
    for (let i = 0; i < im.data.length; i += 4) for (let ch = 0; ch < 3; ch++) im.data[i + ch] = Math.max(0, Math.min(255, bg[ch] + (im.data[i + ch] - bg[ch]) * opts.gain));
    t2.putImageData(im, 0, 0);
    shots.push([`${c.label} x${opts.gain}`, tmp.toDataURL()]);
  }
  const out = document.createElement('div');
  out.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9;display:flex;flex-wrap:wrap;gap:6px;padding:6px;color:#ccc;font:11px monospace';
  for (const [label, url] of shots) {
    const d = document.createElement('div'); d.style.width = '300px';
    const im = new Image(); im.src = url;
    d.append(label, document.createElement('br'), im);
    out.appendChild(d);
  }
  document.body.appendChild(out);
  await sleep(300);
  return lines.join('\n') + '\n' + document.getElementById('error').textContent;
})()
