// Lateral colour on the Moon's limb (bright: full colour vision): radial R and B half-max
// crossings along rays from the field center, lateral 0 vs 8 arcmin, at zoom 1 and 3.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const st = SIM.state, ep = st.slots[st.active].eyepiece, out = [];
  st.target.type = 'moon';
  Object.assign(st.sky, { seeingMode: 'average', seeing: 1 });
  Object.assign(ep, { astT: 0, astS: 0, distortion: 0 });
  const cv = document.getElementById('view');
  const settle = async () => { await sleep(300); while (document.getElementById('busy').classList.contains('on')) await sleep(200); await sleep(300); };
  const grab = () => { const c2 = document.createElement('canvas'); c2.width = cv.width; c2.height = cv.height;
    const g = c2.getContext('2d'); g.drawImage(cv, 0, 0); return g.getImageData(0, 0, cv.width, cv.height); };
  const toLin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  // Outermost radius (sub-px) along direction a where channel c falls through half its plateau.
  const limb = (img, a, c) => {
    const { width: w, height: h, data } = img, cx = w / 2, cy = h / 2;
    const prof = [];
    for (let r = 0; ; r++) { const x = Math.round(cx + r * Math.cos(a)), y = Math.round(cy + r * Math.sin(a));
      if (x < 0 || y < 0 || x >= w || y >= h) break; prof.push(toLin(data[4 * (y * w + x) + c])); }
    let r = prof.length - 1; while (r > 0 && prof[r] < 0.02) r--;
    const lo = Math.max(0, r - 40), half = (Math.max(...prof.slice(lo, r + 1)) + prof[r + 2]) / 2;
    let k = r; while (k > lo && prof[k] < half) k--;
    return { r: k + (prof[k] - half) / (prof[k] - prof[k + 1]), plateau: 2 * half };
  };
  for (const zoom of [1, 3]) {
    st.view.zoom = zoom; st.view.pan = [0, 0]; SIM.update('psf'); await settle();
    const rect = cv.getBoundingClientRect(), k = cv.width / rect.width;
    const rField = 0.96 * zoom * Math.min(rect.width, rect.height) / 2 * k;
    const res = {};
    for (const lat of [0, 8]) {
      ep.lateral = lat; SIM.update('present'); await settle();
      const img = grab();
      res[lat] = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5].map(a => { const R = limb(img, a, 0), B = limb(img, a, 2); return { rR: R.r, rB: B.r, sep: R.r - B.r, plat: R.plateau }; });
    }
    const n = res[0].length, mean = f => res[0].reduce((s, _, i) => s + f(i), 0) / n;
    const rLimb = mean(i => res[8][i].rB), sep = mean(i => res[8][i].sep - res[0][i].sep);
    const expected = 8 * (rLimb / rField) / (ep.afov * 30 / rField);
    out.push(`zoom ${zoom}: limb at ${rLimb.toFixed(0)} px = ${(rLimb / rField).toFixed(2)} of field radius ${rField.toFixed(0)} px; R-B shift from lateral 8' = ${sep.toFixed(2)} px, expected ${expected.toFixed(2)} px (limb R plateau ${res[8][0].plat.toFixed(2)} linear)`);
  }
  out.push('error: [' + document.getElementById('error').textContent + ']');
  return out.join('\n');
})()
