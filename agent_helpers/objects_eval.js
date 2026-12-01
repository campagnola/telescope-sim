// Each sky object in the eyepiece view (optionally at a given eyepiece focal length / zoom):
// a contact sheet of the canvas with the readout line and the time each image took.
// Set window.EVAL_OPTS = { f, zoom, types, crop } before evaluating to change the defaults; crop
// (device px) takes a 1:1 crop of the view centre instead of the whole canvas.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const opts = { f: 10, zoom: 1, types: ['moon', 'mars', 'jupiter', 'saturn', 'm45', 'm51', 'm81', 'm104', 'm13', 'm11'], crop: 0, ...(window.EVAL_OPTS ?? {}) };
  const st = SIM.state, slot = st.slots[st.active];
  st.sky.seeingMode = 'average';
  slot.eyepiece.f = opts.f;
  st.view.zoom = opts.zoom;
  const shots = [];
  for (const type of opts.types) {
    st.target.type = type; st.view.pan = [0, 0];
    const t0 = performance.now(), before = SIM.shown;
    SIM.update('psf');
    while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
      await sleep(50);
      if (performance.now() - t0 > 60000) throw new Error(`${type}: no image after 60 s`);
    }
    const ms = performance.now() - t0;
    await sleep(300);
    const c = document.getElementById('view');
    const tmp = document.createElement('canvas');
    if (opts.crop) {
      tmp.width = tmp.height = 360;
      tmp.getContext('2d').drawImage(c, (c.width - opts.crop) / 2, (c.height - opts.crop) / 2, opts.crop, opts.crop, 0, 0, 360, 360);
    } else {
      tmp.width = 360; tmp.height = Math.round(360 * c.height / c.width);
      tmp.getContext('2d').drawImage(c, 0, 0, tmp.width, tmp.height);
    }
    shots.push([`${type} ${(ms / 1000).toFixed(1)} s: ${document.getElementById('readouts').textContent.split('\n').at(-1)}`, tmp.toDataURL()]);
  }
  const out = document.createElement('div');
  out.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9;display:flex;flex-wrap:wrap;gap:6px;padding:6px;color:#ccc;font:10px monospace';
  for (const [label, url] of shots) {
    const d = document.createElement('div'); d.style.width = '360px';
    const im = new Image(); im.src = url;
    d.append(label, document.createElement('br'), im);
    out.appendChild(d);
  }
  document.body.appendChild(out);
  await sleep(300);
  return shots.map(s => s[0]).join('\n') + '\n' + document.getElementById('error').textContent;
})()
