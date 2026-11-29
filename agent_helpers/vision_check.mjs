import { defaultState, opticsState } from '../js/state.js';
import { derived } from '../js/optics.js';
import { limitingMagnitude, nakedEyeLimit, eyepieceBackground } from '../js/vision.js';
const st = defaultState();
for (const sqm of [22, 21.5, 20.3, 18]) {
  st.sky.sqm = sqm;
  const row = [`SQM ${sqm} NELM ${nakedEyeLimit(st.sky, st.observer).toFixed(2)}`];
  for (const [preset, D, F, sec] of [['150/600', 150, 600, 42], ['250/1250', 250, 1250, 58]]) {
    for (const f of [25, 10, 5]) {
      const o = opticsState(st); o.scope = { ...o.scope, D, F, secondary: sec }; o.eyepiece = { ...o.eyepiece, f };
      const d = derived(o.scope, o.eyepiece, o.observer);
      const Ba = eyepieceBackground(o.sky, d, o.scope, o.eyepiece, o.observer); // dark sky: the eye adapts to it
      row.push(`${preset} ${d.mag.toFixed(0)}x: ${limitingMagnitude(d, o.scope, o.eyepiece, o.observer, o.sky, Ba).toFixed(2)}`);
    }
  }
  console.log(row.join(' | '));
}
