// Single star across the focus range at the default eyepiece: crops of the view centre plus the
// PSF plan readout for each, laid out side by side for a screenshot.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, slot = st.slots[st.active];
  st.sky.seeingMode = 'average';
  const shots = [];
  for (const dz of [-3, -1, 0, 1, 3]) {
    slot.defocus = dz;
    SIM.update('psf');
    await sleep(2500);
    const c = document.getElementById('view');
    const s = Math.round(c.height * 0.3);
    const tmp = document.createElement('canvas'); tmp.width = tmp.height = 220;
    tmp.getContext('2d').drawImage(c, (c.width - s) / 2, (c.height - s) / 2, s, s, 0, 0, 220, 220);
    shots.push([`${dz} mm: ${document.getElementById('readouts').textContent.split('\n').at(-1)}`, tmp.toDataURL()]);
  }
  const out = document.createElement('div');
  out.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9;display:flex;flex-wrap:wrap;gap:8px;padding:8px;color:#ccc;font:11px monospace';
  for (const [label, url] of shots) {
    const d = document.createElement('div'); d.style.width = '260px';
    const im = new Image(); im.src = url;
    d.append(label, document.createElement('br'), im);
    out.appendChild(d);
  }
  document.body.appendChild(out);
  await sleep(300);
  return shots.map(s => s[0]).join('\n') + '\n' + document.getElementById('fps').textContent + '\n' + document.getElementById('error').textContent;
})()
