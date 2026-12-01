// Collimation knobs: visibility per tool, wheel turns the right screw, Shift-wheel (horizontal) is coarse.
(() => {
  const col = () => SIM.state.slots[SIM.state.active].collimation;
  document.querySelector('[data-tool="eyepiece"]').click();
  const out = { hiddenInEyepiece: [...document.querySelectorAll('.knobs')].map(k => k.hidden) };
  document.querySelector('[data-tool="cheshire"]').click();
  out.hiddenInCheshire = [...document.querySelectorAll('.knobs')].map(k => k.hidden);
  Object.assign(col(), { primary: [0, 0, 0], secondary: [0, 0, 0] });
  SIM.update('collimation');
  const knobs = [...document.querySelectorAll('.knob')];
  out.captions = knobs.map(k => k.querySelector('.keys').textContent);
  const wheel = (el, init) => { const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init }); el.dispatchEvent(e); return e.defaultPrevented; };
  out.prevented = wheel(knobs[1], { deltaY: -100 });           // primary B up 1 step
  wheel(knobs[4], { deltaY: 100 });                             // secondary B down 1 step
  wheel(knobs[5], { deltaX: 100, deltaY: 0, shiftKey: true });  // secondary C down 10 steps
  out.primary = col().primary.map(v => +(v * 48).toFixed(3));    // in key presses
  out.secondary = col().secondary.map(v => +(v * 48).toFixed(3));
  out.transforms = knobs.map(k => k.querySelector('.dial').style.transform);
  out.title = knobs[5].title;
  return JSON.stringify(out);
})()
