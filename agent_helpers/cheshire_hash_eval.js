// Hashes the Cheshire view's pixels for a few collimation states, to check that refactoring
// leaves it bit-identical.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, A = st.slots.A;
  document.querySelector('#toolSwitch button[data-tool=cheshire]').click();
  const out = [];
  for (const [label, prim, sec] of [['aligned', [0, 0, 0], [0, 0, 0]], ['primary A +1', [1, 0, 0], [0, 0, 0]], ['secondary tilt', [0, 0, 0], [0.4, -0.2, 0]]]) {
    A.collimation.primary = prim; A.collimation.secondary = sec;
    SIM.update('collimation');
    await sleep(800);
    const c = document.getElementById('tool');
    const g = document.createElement('canvas');
    g.width = c.width; g.height = c.height;
    const c2 = g.getContext('2d');
    c2.drawImage(c, 0, 0);
    const px = c2.getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261;
    for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i], 16777619);
    out.push(`${label}: ${(h >>> 0).toString(16)}`);
  }
  return out.join('\n') + '\n' + document.getElementById('error').textContent;
})()
