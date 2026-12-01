// Times the eyepiece render of a target (default the random field) at a given apparent field, logging busy stages.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const afov = +(window.AFOV ?? 110), optics = window.OPTICS ?? SIM.state.view.optics;
  SIM.state.view.optics = optics;
  SIM.state.target.type = window.TARGET ?? 'field';
  Object.assign(SIM.state.slots.A.eyepiece, { afov, fieldStop: null, f: +(window.EP_F ?? SIM.state.slots.A.eyepiece.f) });
  SIM.update('psf');
  const t0 = performance.now(), log = [];
  let last = '';
  for (let i = 0; i < 1200; i++) {
    const el = document.querySelector('.busy, #busy');
    const on = el?.classList.contains('on');
    const txt = on ? el.textContent.trim() + ' ' + (el.querySelector('.bar > span').style.width) : 'idle';
    if (txt !== last) { log.push(`${((performance.now() - t0) / 1000).toFixed(1)}s ${txt}`); last = txt; }
    if (!on && i > 5) break;
    await sleep(250);
  }
  return log.join('\n');
})()
