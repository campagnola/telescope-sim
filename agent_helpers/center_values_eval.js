// Values at a bright star's centre along the end of the pipeline: the seeing image (display
// levels) around the image centre and the tone mapping's parameters, to find where the
// composite's input or arithmetic stops being finite. Run after bright_star_eval.js.
(() => {
  const R = SIM.renderer, { ctx } = R, win = R.shown, N = R.N;
  const px = ctx.readFloat(R.imgs.imgA), W = win.W;
  const cx = N / 2 - win.origin[0], cy = N / 2 - win.origin[1];
  const rows = [];
  for (let y = cy - 2; y <= cy + 1; y++) {
    const row = [];
    for (let x = cx - 2; x <= cx + 1; x++) row.push([0, 1, 2].map(c => px[4 * (y * W + x) + c].toExponential(2)).join('/'));
    rows.push(row.join('  '));
  }
  return JSON.stringify({ W, origin: win.origin, N, tone: (({ level, offset, span }) => ({ level, offset, span }))(SIM.shown.display) }) + '\n' + rows.join('\n');
})()
