// Generates assets/icons/icon{16,48,128}.png (the "Hub G" mark) with no dependencies.
// Run: node scripts/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => { let c = ~0; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

// "Hub G" on a 128 grid (same geometry as LOGO in content/multishare.js): a white G whose crossbar
// ends in a yellow hub that sends two spokes to the groups in the G's open gap.
const BLUE = [29, 78, 216], WHITE = [255, 255, 255], YELLOW = [250, 204, 21];
const C = 64, R = 34, HUB = [62, 68.73];
const ring = (deg) => [C + R * Math.cos(deg * Math.PI / 180), C + R * Math.sin(deg * Math.PI / 180)];
const END = ring(8), START = ring(-80), DOTS = [[85.25, 32.5], [98.71, 48.54]];
const segDist = (p, a, b) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const near = (p, q, r) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= r;
function sample(u, v) {
  const x = u * 128, y = v * 128, p = [x, y], rr = 28;
  const qx = Math.max(Math.abs(x - 64) - (64 - rr), 0), qy = Math.max(Math.abs(y - 64) - (64 - rr), 0);
  if (Math.hypot(qx, qy) > rr) return null;
  const hub = Math.hypot(x - HUB[0], y - HUB[1]);
  if (hub <= 8) return YELLOW;
  if (hub <= 11) return BLUE; // ring that separates the hub from the G
  if (DOTS.some((d) => near(p, d, 7) || segDist(p, HUB, d) <= 2.5)) return YELLOW;
  const ang = Math.atan2(y - C, x - C) * 180 / Math.PI;
  const onRing = Math.abs(Math.hypot(x - C, y - C) - R) <= 7.5 && !(ang > -80 && ang < 8);
  if (onRing || near(p, START, 7.5) || near(p, END, 7.5) || segDist(p, END, HUB) <= 7.5) return WHITE;
  return BLUE;
}

// pad: transparent margin in pixels. The Web Store asks for a 96px mark with 16px padding in the 128px icon.
function png(size, pad = 0) {
  const art = size - 2 * pad;
  const ss = 4, rows = [];
  for (let y = 0; y < size; y++) {
    const row = [0];
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const u = (x - pad + (sx + 0.5) / ss) / art, v = (y - pad + (sy + 0.5) / ss) / art;
        const c = u < 0 || v < 0 || u > 1 || v > 1 ? null : sample(u, v);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
      row.push(a ? Math.round(r / a) : 0, a ? Math.round(g / a) : 0, a ? Math.round(b / a) : 0, Math.round((a / (ss * ss)) * 255));
    }
    rows.push(Buffer.from(row));
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const dir = new URL('../assets/icons/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [s, pad] of [[16, 0], [48, 0], [128, 16]]) writeFileSync(new URL(`icon${s}.png`, dir), png(s, pad));
console.log('icons written');
