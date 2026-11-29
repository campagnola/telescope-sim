// Renders a fixed set of states with the classic optics model and returns a hash of the eyepiece
// canvas pixels for each, to check that refactoring leaves the classic output bit-identical.
// Time-averaged seeing keeps the images deterministic.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, A = st.slots.A;
  if ('optics' in st.view) st.view.optics = 'classic';
  st.sky.seeingMode = 'average';
  const cases = [
    ['star defocused, primary A +1', () => { st.target.type = 'star'; A.collimation.primary = [1, 0, 0]; A.defocus = 0.4; st.view.zoom = 2; }],
    ['star in focus, secondary tilt', () => { A.collimation.primary = [0, 0, 0]; A.collimation.secondary = [0.3, 0, 0]; A.defocus = 0; st.view.zoom = 4; }],
    ['double, parabola', () => { A.collimation.secondary = [0, 0, 0]; A.scope.mirror = 'parabola'; st.target.type = 'double'; st.view.zoom = 3; }],
    ['grid, sphere, figure errors', () => { A.scope.mirror = 'sphere'; Object.assign(A.scope.errors, { astig: 0.3, pinch: 0.2, zone: 0.1, edge: 0.2 }); st.target.type = 'grid'; st.view.zoom = 1; }],
    ['moon', () => { Object.assign(A.scope.errors, { astig: 0, pinch: 0, zone: 0, edge: 0 }); st.target.type = 'moon'; }],
    ['m13', () => { st.target.type = 'm13'; }],
  ];
  const out = [];
  for (const [label, set] of cases) {
    set();
    st.view.pan = [0, 0];
    const t0 = performance.now(), before = SIM.shown;
    SIM.update('psf');
    while (SIM.shown === before || document.getElementById('busy').classList.contains('on')) {
      await sleep(50);
      if (performance.now() - t0 > 60000) throw new Error(`${label}: no image after 60 s`);
    }
    await sleep(200);
    const c = document.getElementById('view');
    const g = document.createElement('canvas');
    g.width = c.width; g.height = c.height;
    const c2 = g.getContext('2d');
    c2.drawImage(c, 0, 0);
    const px = c2.getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261, sum = 0;
    for (let i = 0; i < px.length; i++) { h = Math.imul(h ^ px[i], 16777619); sum += px[i]; }
    out.push(`${label}: hash ${(h >>> 0).toString(16)} sum ${sum} canvas ${c.width}x${c.height}`);
  }
  return out.join('\n') + '\n' + document.getElementById('error').textContent;
})()
