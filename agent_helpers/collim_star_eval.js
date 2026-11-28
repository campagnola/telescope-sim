(async () => {
  const st = SIM.state, A = st.slots.A;
  Object.assign(A.scope, { mirror: 'parabola' });
  A.eyepiece.f = 4; st.view.zoom = 5; st.view.resolution = 512; st.sky.seeingMode = 'average'; st.sky.seeing = 0.8;
  const shots = [];
  const grab = async (label, canvasId) => {
    await new Promise(r => setTimeout(r, 9000));
    const c = document.getElementById(canvasId);
    const s = Math.min(c.width, c.height), k = canvasId === 'view' ? 0.45 : 1;
    const tmp = document.createElement('canvas'); tmp.width = tmp.height = 300;
    tmp.getContext('2d').drawImage(c, (c.width - s * k) / 2, (c.height - s * k) / 2, s * k, s * k, 0, 0, 300, 300);
    shots.push([label, tmp.toDataURL(), document.getElementById('readouts').textContent.split('\n')[1]]);
  };
  for (const [label, prim, dz] of [['collimated, -0.5mm', [0, 0, 0], -0.5], ['primary A +0.4, -0.5mm', [0.4, 0, 0], -0.5], ['primary A +0.4, +0.5mm', [0.4, 0, 0], 0.5], ['primary A +0.4, focus', [0.4, 0, 0], 0]]) {
    A.collimation.primary = prim; A.defocus = dz;
    SIM.update('collimation');
    await grab(label, 'view');
  }
  document.querySelector('#toolSwitch button[data-tool=laser]').click();
  await grab('laser view', 'laser');
  const out = document.createElement('div');
  out.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9;display:flex;gap:8px;padding:8px;font:11px monospace;color:#ccc';
  for (const [n, u, r] of shots) { const d = document.createElement('div'); d.textContent = n + ' | ' + r; d.style.width = '300px'; const im = new Image(); im.src = u; d.appendChild(im); out.appendChild(d); }
  document.body.appendChild(out);
  await new Promise(r => setTimeout(r, 300));
  return 'ok';
})()
