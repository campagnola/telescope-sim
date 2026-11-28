// First-quarter Moon filling the field (scope F 650, X-Cel LX 5 mm): sRGB values along the row
// through the view centre, to show light near the field-stop edge on the Moon's dark side.
// Set window.EVAL_OPTS = { F, f, zoom, seeing } to change the defaults.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const opts = { F: 650, f: 5, zoom: 1, seeing: 2, ...(window.EVAL_OPTS ?? {}) };
  const st = SIM.state, slot = st.slots[st.active];
  slot.scope.F = opts.F;
  Object.assign(slot.eyepiece, { preset: 'Budget wide 66°', f: opts.f, afov: 60, fieldStop: null });
  st.sky.seeingMode = 'average';
  st.sky.seeing = opts.seeing;
  st.view.zoom = opts.zoom; st.view.pan = [0, 0];
  st.target.type = 'moon';
  const t0 = performance.now(), before = SIM.shown;
  SIM.update('psf');
  while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
    await sleep(50);
    if (performance.now() - t0 > 60000) throw new Error('no image after 60 s');
  }
  const ms = performance.now() - t0;
  await sleep(300);
  const c = document.getElementById('view');
  const g = document.createElement('canvas');
  g.width = c.width; g.height = c.height;
  const c2 = g.getContext('2d');
  c2.drawImage(c, 0, 0);
  const y = c.height >> 1, row = c2.getImageData(0, y, c.width, 1).data;
  const vals = [];
  for (let x = 0; x < c.width; x++) vals.push(row[4 * x + 1]);
  // Field-stop extent: first and last non-black-surround columns are found from the values.
  const lit = vals.map((v, x) => [x, v]).filter(([, v]) => v > 0);
  const x0 = lit[0]?.[0], x1 = lit.at(-1)?.[0];
  const sample = Array.from({ length: 41 }, (_, i) => Math.round(x0 + (x1 - x0) * i / 40)).map(x => `${x}:${vals[x]}`).join(' ');
  return `${(ms / 1000).toFixed(1)} s  canvas ${c.width}x${c.height}  field cols ${x0}..${x1}\n` +
    `left-edge 12 px: ${vals.slice(x0, x0 + 12).join(' ')}\n` +
    `right-edge 12 px: ${vals.slice(x1 - 11, x1 + 1).join(' ')}\nrow: ${sample}\n` +
    document.getElementById('readouts').textContent + '\n' + document.getElementById('error').textContent;
})()
