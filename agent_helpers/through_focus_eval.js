// Through-focus contact sheet of the test star with a collimation error: one 1:1 crop of the view
// centre per focus offset. window.EVAL_OPTS = { mirror, F, f, zoom, primary: [turns x3],
// secondary: [turns x3], focus: [um...], seeing, crop (device px) } overrides the defaults.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const opts = { mirror: 'sphere', F: 650, f: 5, zoom: 2, primary: [1, 0, 0], secondary: [0, 0, 0], focus: [-400, -200, 0, 200, 400],
    seeing: 0.5, crop: 300, ...(window.EVAL_OPTS ?? {}) };
  const st = SIM.state, slot = st.slots[st.active];
  Object.assign(slot.scope, { mirror: opts.mirror, F: opts.F });
  slot.eyepiece.f = opts.f;
  Object.assign(slot.collimation, { primary: opts.primary, secondary: opts.secondary });
  Object.assign(st.sky, { seeingMode: 'average', seeing: opts.seeing });
  st.view.zoom = opts.zoom; st.view.pan = [0, 0];
  st.target.type = 'star';
  const shots = [];
  for (const um of opts.focus) {
    slot.defocus = um / 1000;
    const t0 = performance.now(), before = SIM.shown;
    SIM.update('collimation');
    while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
      await sleep(50);
      if (performance.now() - t0 > 60000) throw new Error(`${um} um: no image after 60 s`);
    }
    await sleep(300);
    const c = document.getElementById('view'), k = opts.crop;
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = 300;
    tmp.getContext('2d').drawImage(c, (c.width - k) / 2, (c.height - k) / 2, k, k, 0, 0, 300, 300);
    shots.push([`${um > 0 ? '+' : ''}${um} µm`, tmp.toDataURL()]);
  }
  const out = document.createElement('div');
  out.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9;display:flex;flex-wrap:wrap;gap:6px;padding:6px;color:#ccc;font:11px monospace';
  for (const [label, url] of shots) {
    const d = document.createElement('div'); d.style.width = '300px';
    const im = new Image(); im.src = url;
    d.append(label, document.createElement('br'), im);
    out.appendChild(d);
  }
  const info = document.createElement('div'); info.style.width = '100%';
  info.textContent = `${opts.mirror} F${opts.F} f${opts.f} primary ${opts.primary} secondary ${opts.secondary} | ` + document.getElementById('readouts').textContent.split('\n').slice(1, 6).join(' | ');
  out.appendChild(info);
  document.body.appendChild(out);
  await sleep(300);
  return info.textContent + '\n' + document.getElementById('error').textContent;
})()
