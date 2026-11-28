(async () => {
  const shots = [];
  const cases = [['perfect', { primary: [0, 0, 0], secondary: [0, 0, 0], secAxial: 0, secRotation: 0 }],
    ['primary A +0.5', { primary: [0.5, 0, 0], secondary: [0, 0, 0], secAxial: 0, secRotation: 0 }],
    ['secondary tilt', { primary: [0, 0, 0], secondary: [0.4, -0.2, 0], secAxial: 0, secRotation: 0 }],
    ['sec bolt +3mm, rot 2', { primary: [0, 0, 0], secondary: [0, 0, 0], secAxial: 3, secRotation: 2 }]];
  document.querySelector('#toolSwitch button[data-tool=cheshire]').click();
  for (const [name, col] of cases) {
    Object.assign(SIM.state.slots.A.collimation, col);
    SIM.update('collimation');
    await new Promise(r => setTimeout(r, 1500));
    const c = document.getElementById('tool');
    const s = Math.min(c.width, c.height);
    const tmp = document.createElement('canvas'); tmp.width = tmp.height = 300;
    tmp.getContext('2d').drawImage(c, (c.width - s) / 2, (c.height - s) / 2, s, s, 0, 0, 300, 300);
    shots.push([name, tmp.toDataURL(), document.getElementById('readouts').textContent.split('\n')[1]]);
  }
  const out = document.createElement('div');
  out.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9;display:flex;gap:8px;padding:8px;font:11px monospace;color:#ccc';
  for (const [n, u, r] of shots) { const d = document.createElement('div'); d.textContent = n + ' | ' + r; d.style.width = '300px'; const im = new Image(); im.src = u; d.appendChild(im); out.appendChild(d); }
  document.body.appendChild(out);
  await new Promise(r => setTimeout(r, 300));
  return 'ok';
})()
