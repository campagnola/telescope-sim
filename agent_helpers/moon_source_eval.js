// Values of the Moon source image (assets/moon.jpg, sRGB) along its middle row: min/max over
// 16 px bins across the dark half, to see whether the dark limb is visible in the source.
(async () => {
  const bmp = await createImageBitmap(await (await fetch('assets/moon.jpg')).blob());
  const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
  c.drawImage(bmp, 0, 0);
  const y = bmp.height >> 1, row = c.getImageData(0, y, bmp.width, 1).data;
  const out = [];
  for (let x0 = 0; x0 < bmp.width / 2; x0 += 50) {
    let hi = 0;
    for (let x = x0; x < x0 + 50; x++) hi = Math.max(hi, row[4 * x], row[4 * x + 1], row[4 * x + 2]);
    out.push(`${x0}:${hi}`);
  }
  return `${bmp.width}x${bmp.height} ` + out.join(' ');
})()
