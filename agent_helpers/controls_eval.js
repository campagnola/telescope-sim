// Tests the panel sliders (range ends, defaults, typed values) and keyboard shortcuts.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, out = [];
  const rows = [...document.querySelectorAll('#panel .row')];
  const row = label => rows.find(r => r.querySelector('label')?.textContent === label && r.querySelector('input[type=range]'));
  const drag = (label, pos) => { const i = row(label).querySelector('input[type=range]'); i.value = pos === 'min' ? i.min : pos === 'max' ? i.max : pos; i.dispatchEvent(new Event('input')); };
  const type = (label, text) => { const o = row(label).querySelector('input.value'); o.focus(); o.value = text; o.dispatchEvent(new Event('change')); o.blur(); return o.value; };
  const readout = label => row(label).querySelector('input.value').value;
  st.target.type = 'double'; SIM.update('stars');
  const checks = [['Separation', () => st.target.doubleSep, 'double'], ['Spacing', () => st.target.gridSpacing, 'grid'], ['Star density', () => st.target.fieldDensity, 'field'],
    ['Zoom', () => st.view.zoom], ['Brightness', () => st.view.brightness], ['From best focus', () => st.slots[st.active].defocus]];
  for (const [label, get, tt] of checks) {
    if (tt) { st.target.type = tt; SIM.update('stars'); }
    const range = row(label).querySelector('input[type=range]');
    const def = get();
    drag(label, 'min'); const lo = get();
    drag(label, 'max'); const hi = get();
    // Sweep the thumb across 2000 positions; is the default hit exactly?
    let hits = 0;
    for (let k = 0; k <= 2000; k++) { drag(label, +range.min + (range.max - range.min) * k / 2000); if (Math.abs(get() - def) < 1e-9) hits++; }
    out.push(`${label}: default ${def} min ${lo} max ${hi} default-hit ${hits} positions; readout at max '${readout(label)}'`);
    type(label, String(def));
  }
  out.push('typed focus "250" -> ' + type('From best focus', '250') + ' stored ' + st.slots[st.active].defocus);
  out.push('typed focus "-9999 µm" -> ' + type('From best focus', '-9999 µm') + ' stored ' + st.slots[st.active].defocus);
  out.push('typed focus "abc" -> ' + type('From best focus', 'abc') + ' stored ' + st.slots[st.active].defocus);
  out.push('typed zoom "3.3x" -> ' + type('Zoom', '3.3x') + ' stored ' + st.view.zoom);
  out.push('typed aperture "203 mm" -> ' + type('Aperture', '203 mm') + ' stored ' + st.slots[st.active].scope.D);
  out.push('typed screw A "+0.5" -> ' + type('Primary screw A (top)', '+0.5') + ' stored ' + st.slots[st.active].collimation.primary[0]);
  type('From best focus', '0'); type('Zoom', '1'); type('Aperture', '150');
  // Keyboard
  const key = (code, opts = {}, target = window) => target.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, ...opts }));
  const c = () => st.slots[st.active].collimation;
  const snap = () => JSON.stringify([...c().primary, ...c().secondary, c().secAxial, c().secRotation].map(v => +v.toFixed(4)));
  Object.assign(c(), { primary: [0, 0, 0], secondary: [0, 0, 0], secAxial: 0, secRotation: 0 }); SIM.update('collimation');
  for (const k of 'QWERTYUI') key('Key' + k);
  out.push('after QWERTYUI: ' + snap() + ' readout A ' + readout('Primary screw A (top)'));
  for (const k of 'ASDFGHJK') key('Key' + k, { shiftKey: true });
  out.push('after Shift+ASDFGHJK: ' + snap());
  for (let n = 0; n < 30; n++) key('KeyI', { shiftKey: true });
  out.push('rotation after 30 Shift+I (clamp 5): ' + c().secRotation);
  Object.assign(c(), { primary: [0, 0, 0], secondary: [0, 0, 0], secAxial: 0, secRotation: 0 }); SIM.update('collimation');
  const f0 = st.slots[st.active].defocus;
  key('BracketRight'); const f1 = st.slots[st.active].defocus;
  key('BracketLeft', { shiftKey: true }); const f2 = st.slots[st.active].defocus;
  const cv = document.getElementById('view');
  cv.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true })); const f3 = st.slots[st.active].defocus;
  out.push(`focus: ] ${(f1 - f0) * 1000} µm, Shift+[ ${(f2 - f1) * 1000} µm, wheel up ${(f3 - f2) * 1000} µm; focus readout '${readout('From best focus')}'`);
  st.slots[st.active].defocus = 0; SIM.update('psf');
  key('Digit2'); const a2 = st.active; key('Digit1'); const a1 = st.active; key('KeyB');
  out.push(`keys 2,1 -> ${a2},${a1}; KeyB moved nothing? active ${st.active}`);
  // Ignored while typing in a readout or select; not ignored on a focused range.
  const o = row('Zoom').querySelector('input.value'); o.focus(); key('KeyQ', {}, o); out.push('Q in readout: screw A ' + c().primary[0]); o.blur();
  const sel = document.querySelector('#panel select'); sel.focus(); key('KeyQ', {}, sel); out.push('Q in select: screw A ' + c().primary[0]); sel.blur();
  const rg = row('Zoom').querySelector('input[type=range]'); rg.focus(); key('KeyQ', {}, rg); out.push('Q on range: screw A ' + c().primary[0]); rg.blur();
  Object.assign(c(), { primary: [0, 0, 0] }); SIM.update('collimation');
  out.push('hint: ' + document.getElementById('hint').textContent);
  out.push('screw A title: ' + row('Primary screw A (top)').title);
  await sleep(1500);
  out.push('readouts: ' + document.getElementById('readouts').textContent.split('\n').slice(0, 2).join(' | '));
  out.push('error: [' + document.getElementById('error').textContent + ']');
  return out.join('\n');
})()
