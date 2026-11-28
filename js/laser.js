// Laser collimator view: the beam's spot on the primary (seen from the front of the tube) and
// the return spot on the laser's target face.

function drawDot(g, x, y, r) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r * 3);
  grad.addColorStop(0, 'rgba(255,80,60,1)');
  grad.addColorStop(0.35, 'rgba(255,30,20,0.8)');
  grad.addColorStop(1, 'rgba(255,0,0,0)');
  g.fillStyle = grad;
  g.beginPath(); g.arc(x, y, r * 3, 0, 2 * Math.PI); g.fill();
}

export function drawLaser(canvas, scope, result) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.fillStyle = '#0d0f12';
  g.fillRect(0, 0, W, H);
  const R = Math.min(W / 2, H) * 0.38;
  const dpr = window.devicePixelRatio;
  g.font = `${13 * dpr}px system-ui, sans-serif`;
  g.fillStyle = '#9aa4ae';
  g.textAlign = 'center';

  // Primary, looking down the tube (laser spot vs centre mark). Zoomed to the central 40 mm.
  const cx1 = W * 0.27, cy = H * 0.52, view1 = 20; // mm radius shown
  const s1 = R / view1;
  g.fillText('Primary mirror centre (from the front)', cx1, cy - R - 16 * dpr);
  g.fillStyle = '#2a3038';
  g.beginPath(); g.arc(cx1, cy, R, 0, 2 * Math.PI); g.fill();
  g.strokeStyle = '#0a0a10'; g.lineWidth = (6.5 - 3.2) * s1;
  g.beginPath(); g.arc(cx1, cy, (6.5 + 3.2) / 2 * s1, 0, 2 * Math.PI); g.stroke();
  if (result.missedSecondary) {
    g.fillStyle = '#f88'; g.fillText('Beam misses the secondary', cx1, cy + R + 22 * dpr);
  } else {
    const [px, py] = result.onPrimary;
    const inView = Math.hypot(px, py) < view1;
    if (inView) drawDot(g, cx1 + py * s1, cy - px * s1, 1.2 * s1);
    g.fillStyle = '#9aa4ae';
    g.fillText(inView ? `offset ${Math.hypot(px, py).toFixed(1)} mm` : `off by ${Math.hypot(px, py).toFixed(0)} mm`, cx1, cy + R + 22 * dpr);
  }

  // Target face (return beam vs the central hole), as seen looking at the laser body.
  const cx2 = W * 0.73, view2 = 15;
  const s2 = R / view2;
  g.fillStyle = '#9aa4ae';
  g.fillText('Laser target face (return beam)', cx2, cy - R - 16 * dpr);
  g.fillStyle = '#c9c2b0';
  g.beginPath(); g.arc(cx2, cy, R, 0, 2 * Math.PI); g.fill();
  g.strokeStyle = '#8a8476'; g.lineWidth = 1 * dpr;
  for (const rr of [3, 6, 9, 12]) { g.beginPath(); g.arc(cx2, cy, rr * s2, 0, 2 * Math.PI); g.stroke(); }
  g.fillStyle = '#111';
  g.beginPath(); g.arc(cx2, cy, 1.5 * s2, 0, 2 * Math.PI); g.fill();
  if (result.onFace) {
    const [fy, fz] = result.onFace;
    if (Math.hypot(fy, fz) < view2) drawDot(g, cx2 + fy * s2, cy - fz * s2, 0.8 * s2);
    g.fillStyle = '#9aa4ae';
    g.fillText(`offset ${Math.hypot(fy, fz).toFixed(1)} mm`, cx2, cy + R + 22 * dpr);
  } else if (!result.missedSecondary) {
    g.fillStyle = '#f88'; g.fillText('Return beam misses the secondary', cx2, cy + R + 22 * dpr);
  }
}
