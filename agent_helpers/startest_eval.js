(async () => {
  const st = SIM.state;
  st.view.resolution = 512; st.sky.seeingMode = 'average'; st.sky.seeing = 1.0;
  st.slots.A.eyepiece.f = 4; st.slots.B.eyepiece.f = 4; st.view.zoom = 6;
  const shots = [];
  for (const [slot, dz] of [['A', -0.6], ['A', 0.6], ['B', -0.6], ['B', 0.6]]) {
    st.active = slot;
    st.slots[slot].defocus = dz;
    SIM.update('psf');
    await new Promise(r => setTimeout(r, 9000));
    const c = document.getElementById('view');
    const w = c.width, h = c.height, s = 300;
    const tmp = document.createElement('canvas'); tmp.width = s; tmp.height = s;
    tmp.getContext('2d').drawImage(c, (w - s) / 2, (h - s) / 2, s, s, 0, 0, s, s);
    shots.push(tmp.toDataURL());
  }
  const out = document.createElement('div');
  out.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9;display:flex;gap:8px;padding:8px';
  for (const [i, u] of shots.entries()) { const im = new Image(); im.src = u; const d = document.createElement('div'); d.style.color = '#ccc'; d.textContent = ['sphere inside', 'sphere outside', 'parabola inside', 'parabola outside'][i]; d.appendChild(document.createElement('br')); d.appendChild(im); out.appendChild(d); }
  document.body.appendChild(out);
  await new Promise(r => setTimeout(r, 500));
  return document.getElementById('readouts').textContent;
})()
