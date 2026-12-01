// Focus limit on wheel/[ ] keys, unclamped typed focus, and shortcut keys with panel controls focused.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, slot = () => st.slots[st.active];
  const key = (el, code) => el.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
  const out = {};
  // A focused (closed) select passes shortcut keys through.
  const sel = document.querySelector('#panel select');
  sel.focus();
  const p0 = slot().collimation.primary[0];
  const ev = new KeyboardEvent('keydown', { code: 'KeyQ', key: 'q', bubbles: true, cancelable: true });
  sel.dispatchEvent(ev);
  out.selectQ = { screwDelta: slot().collimation.primary[0] - p0, prevented: ev.defaultPrevented, active: document.activeElement.tagName };
  // Keys stop at +3 mm.
  slot().defocus = 2.99;
  for (let i = 0; i < 400; i++) key(document.body, 'BracketRight');
  out.keysCapped = slot().defocus;
  // Typed focus beyond the range is kept; keys move it inward but not further out.
  const row = [...document.querySelectorAll('#panel .row')].find(r => r.querySelector('label')?.textContent === 'Focuser');
  const box = row.querySelector('input.value');
  box.focus(); box.value = '5000'; box.dispatchEvent(new Event('change'));
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  out.typed = slot().defocus;
  out.afterEnterActive = document.activeElement.tagName;
  key(document.body, 'BracketRight'); out.typedOut = slot().defocus;
  key(document.body, 'BracketLeft'); out.typedIn = slot().defocus;
  // A focused text box keeps the keys.
  box.focus(); const ev2 = new KeyboardEvent('keydown', { code: 'KeyQ', key: 'q', bubbles: true, cancelable: true });
  const p1 = slot().collimation.primary[0]; box.dispatchEvent(ev2);
  out.textQ = { screwDelta: slot().collimation.primary[0] - p1, prevented: ev2.defaultPrevented };
  box.blur();
  return JSON.stringify(out, null, 1) + document.getElementById('error').textContent;
})()
