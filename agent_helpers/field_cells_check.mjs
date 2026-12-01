// Checks the cell-drawn random field: mean density, and stars keep their places and magnitudes across regions and limits.
import { randomField } from '../js/sky.js';

const DEG = 3600;
const big = randomField(10, 1, 14.5, { center: [0, 0], radius: 3 * DEG });
const inR = (s, r) => Math.hypot(s.x, s.y) <= r;
const n1 = big.filter(s => inR(s, 1 * DEG)).length;
const expected = Math.PI * 10 * 10 ** (-0.9 + 0.42 * 8.5);
console.log(`stars within 1 deg: ${n1}, expected ${expected.toFixed(0)}`);
const n3 = big.filter(s => inR(s, 3 * DEG)).length;
console.log(`stars within 3 deg: ${n3}, expected ${(9 * expected).toFixed(0)}`);
const small = randomField(10, 1, 14.5, { center: [0, 0], radius: 0.4 * DEG });
const key = s => `${s.x},${s.y},${s.mag}`;
const bigKeys = new Set(big.map(key));
console.log(`small-region stars also in big region: ${small.filter(s => bigKeys.has(key(s))).length} / ${small.length}`);
const panned = randomField(10, 1, 14.5, { center: [2 * DEG, -1.5 * DEG], radius: 0.4 * DEG });
console.log(`panned-region stars also in big region: ${panned.filter(s => bigKeys.has(key(s))).length} / ${panned.length}`);
const near = panned.filter(s => Math.hypot(s.x - 2 * DEG, s.y + 1.5 * DEG) <= 0.4 * DEG).length;
console.log(`panned stars inside its disc: ${near}, expected ${(0.16 * expected).toFixed(0)}`);
// A brighter magLimit gives exactly the stars of a fainter one that are brighter than it.
const bright = randomField(10, 1, 12.5, { center: [0, 0], radius: 0.4 * DEG });
const smallKeys = new Set(small.map(key));
const subset = small.filter(s => s.mag < 12.5).length;
console.log(`limit 12.5: ${bright.length} stars, ${bright.filter(s => smallKeys.has(key(s))).length} also at limit 14.5, which has ${subset} brighter than 12.5`);
