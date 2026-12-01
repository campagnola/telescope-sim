// Renders window.TARGET (default jupiter) with the active slot's eyepiece focal length window.EP_F
// (mm), zoom window.ZOOM and seeing mode window.SEEING_MODE, then returns the readouts and display
// mapping numbers.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  SIM.state.target.type = window.TARGET ?? 'jupiter';
  SIM.state.view.pan = [0, 0];
  SIM.state.sky.seeingMode = window.SEEING_MODE ?? SIM.state.sky.seeingMode;
  SIM.state.view.zoom = +(window.ZOOM ?? SIM.state.view.zoom);
  Object.assign(SIM.state.slots.A.eyepiece, { f: +(window.EP_F ?? 2.3) });
  SIM.update('psf');
  await sleep(500);
  for (let i = 0; i < 1200; i++) {
    if (!document.querySelector('#busy').classList.contains('on') && SIM.shown) break;
    await sleep(250);
  }
  const g = SIM.shown;
  const p = g.display.pools;
  return [document.getElementById('readouts').textContent, document.getElementById('error').hidden ? '' : 'ERROR: ' + document.getElementById('error').textContent,
    `p = ${(g.p / 4.8481e-6).toFixed(3)}"/px  sideCss=${g.sideCss.toFixed(0)} N=${g.N} stars ${g.nStars}`,
    `day weight ${p.day.toFixed(3)} dayGain ${p.dayGain.toExponential(3)} dc ${p.dc.toExponential(3)}`,
  ].join('\n');
})()
