// Builds assets/pleiades.json: every Gaia DR3 star brighter than G = 17 within RADIUS of the
// field centre, from the MAST Gaia TAP service, as [x, y, V, B-V] with x, y the tangent-plane
// offsets (arcsec, x west = right, y north = up) from the centre. V >= G for every colour, so the
// cut keeps every star with V < 17.
//
// Johnson V and B-V from Gaia photometry (Riello et al. 2021, A&A 649, A3, table C.2):
//   G - V = -0.02704 + 0.01424 c - 0.2156 c^2 + 0.01426 c^3,  c = BP-RP  (-0.5 < c < 5)
//   BP-RP = 0.02621 + 1.458 t - 0.6176 t^2 + 0.1817 t^3,      t = BT-VT (-0.3 < t < 2), inverted
// and B-V = 0.850 (BT-VT) (Hipparcos catalogue, ESA 1997, vol. 1 sec. 1.3).
// Stars redder than the BT-VT relation's range (BP-RP > 1.93: M dwarfs) get its reddest B-V, 1.70
// (M dwarfs span about 1.4 to 1.8); stars without BP-RP get the median BP-RP of the stars within
// half a magnitude of their G.
// usage: node agent_helpers/pleiades_prep.mjs
import fs from 'node:fs';
import path from 'node:path';

const CENTER = [56.75, 24.12]; // deg (ICRS): the middle of the cluster, near Alcyone
const RADIUS = 2.0;            // deg
const G_MAX = 17;
const TAP = 'https://mast.stsci.edu/vo-tap/api/v0.1/gaiadr3/sync';
const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../assets/pleiades.json');

const poly = (c, x) => c.reduce((s, a, i) => s + a * x ** i, 0);
const G_V = [-0.02704, 0.01424, -0.2156, 0.01426];
const BPRP_T = [0.02621, 1.458, -0.6176, 0.1817];
const T_RANGE = [-0.3, 2.0];

/** BT-VT whose BP-RP is c (the cubic rises monotonically), by bisection; the range's red end beyond it. */
function tychoColour(c) {
  let [lo, hi] = T_RANGE;
  if (c < poly(BPRP_T, lo)) throw new Error(`BP-RP ${c} is bluer than the BT-VT relation's range`);
  if (c > poly(BPRP_T, hi)) return hi;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (poly(BPRP_T, m) < c) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

const median = v => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

// The service limits circles to 1 deg, so query the box around the circle.
const dra = RADIUS / Math.cos(CENTER[1] * Math.PI / 180);
const query = `SELECT ra, dec, phot_g_mean_mag, bp_rp FROM dbo.gaia_source
  WHERE ra BETWEEN ${CENTER[0] - dra} AND ${CENTER[0] + dra} AND dec BETWEEN ${CENTER[1] - RADIUS} AND ${CENTER[1] + RADIUS}
  AND phot_g_mean_mag < ${G_MAX}`;
const res = await fetch(TAP, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ LANG: 'ADQL', QUERY: query }) });
if (!res.ok) throw new Error(`TAP: HTTP ${res.status}`);
const xml = await res.text();
if (!xml.includes('QUERY_STATUS" value="OK"')) throw new Error(`TAP query failed:\n${xml.slice(0, 2000)}`);
const rows = [...xml.matchAll(/<TR>(.*?)<\/TR>/g)].map(m => [...m[1].matchAll(/<TD>(.*?)<\/TD>/g)].map(t => t[1]));

const d2r = Math.PI / 180, [a0, d0] = CENTER.map(v => v * d2r);
const field = [];
for (const [raS, decS, gS, cS] of rows) {
  const a = +raS * d2r, d = +decS * d2r;
  // Gnomonic projection about the centre.
  const cosc = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(a - a0);
  if (Math.acos(Math.min(1, cosc)) > RADIUS * d2r) continue;
  const xi = Math.cos(d) * Math.sin(a - a0) / cosc;
  const eta = (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(a - a0)) / cosc;
  field.push({ x: -xi / d2r * 3600, y: eta / d2r * 3600, G: +gS, c: cS === '' ? null : +cS });
}
const coloured = field.filter(s => s.c !== null);
const noColour = field.filter(s => s.c === null);
for (const s of noColour) s.c = median(coloured.filter(o => Math.abs(o.G - s.G) < 0.5).map(o => o.c));
const red = field.filter(s => s.c > poly(BPRP_T, T_RANGE[1])).length;
const stars = field.map(({ x, y, G, c }) => [+x.toFixed(1), +y.toFixed(1), +(G - poly(G_V, c)).toFixed(2), +(0.85 * tychoColour(c)).toFixed(2)]);
stars.sort((p, q) => p[2] - q[2]);
console.log(`${rows.length} rows; ${stars.length} stars within ${RADIUS} deg; ${noColour.length} without BP-RP; ${red} redder than the BT-VT range`);
console.log('brightest:', stars.slice(0, 12).map(s => `V ${s[2]} B-V ${s[3]} at ${s[0]},${s[1]}`).join('\n  '));
fs.writeFileSync(out, JSON.stringify({ source: 'Gaia DR3 via MAST', center: CENTER, radius: RADIUS * 3600, stars }));
console.log(`wrote ${out} (${fs.statSync(out).size} bytes)`);
