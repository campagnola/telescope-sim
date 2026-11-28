(async () => {
  SIM.state.target.type = 'grid'; SIM.state.target.gridSpacing = 8; SIM.state.target.gridMag = 5; SIM.state.view.resolution = 512;
  SIM.update('psf');
  await new Promise(r => setTimeout(r, 15000));
  const R = SIM.renderer, fi = SIM.shown;
  const sum = t => { const a = SIM.ctx.readFloat(t); let s = [0, 0, 0], mx = 0; for (let i = 0; i < a.length; i += 4) { s[0] += a[i]; s[1] += a[i + 1]; s[2] += a[i + 2]; mx = Math.max(mx, a[i + 1]); } return { s, mx }; };
  return JSON.stringify({ nStars: fi.nStars, atlasInfo: { G: R.atlasInfo.G, T: R.atlasInfo.T, step: R.atlasInfo.step }, atlas: sum(R.atlas), starImg: sum(R.starImg), img: sum(R.img), tone: fi.tone, N: R.N });
})()
