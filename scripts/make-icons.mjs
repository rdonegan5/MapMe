// Draws the app icons (PNG) with no dependencies: a pale stone pin with a mint centre on dark slate,
// and a short dashed route. Usage: node scripts/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const SLATE = hex('#2b3640');
const STONE = hex('#e7e3db');
const MINT = hex('#34d399');

// Shapes in a 0..1 square. `pad` shrinks the drawing toward the centre (maskable icons need a safe zone).
function colourAt(x, y, { rounded, pad }) {
  if (rounded) {
    const r = 0.22;
    const qx = Math.max(Math.abs(x - 0.5) - (0.5 - r), 0);
    const qy = Math.max(Math.abs(y - 0.5) - (0.5 - r), 0);
    if (Math.hypot(qx, qy) > r) return null; // transparent outside the rounded square
  }
  const s = 1 - 2 * pad;
  const u = (x - 0.5) / s + 0.5;
  const v = (y - 0.5) / s + 0.5;
  // Pin: a circle plus the two tangent lines meeting at the tip.
  const cx = 0.5, cy = 0.4, R = 0.22, tipY = 0.82;
  const d = Math.hypot(u - cx, v - cy);
  let inPin = d <= R;
  if (!inPin && v > cy && v <= tipY) {
    const L = tipY - cy;
    const half = Math.asin(R / L); // half-angle of the cone that touches the circle
    const angle = Math.atan2(Math.abs(u - cx), tipY - v);
    inPin = angle <= half && Math.hypot(u - cx, tipY - v) <= Math.sqrt(L * L - R * R);
  }
  if (inPin) return d <= R * 0.45 ? MINT : STONE;
  // A dashed mint route from bottom-left toward the pin's tip.
  const ax = 0.16, ay = 0.88, bx = 0.42, by = 0.86;
  const t = Math.max(0, Math.min(1, ((u - ax) * (bx - ax) + (v - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  const dist = Math.hypot(u - (ax + t * (bx - ax)), v - (ay + t * (by - ay)));
  if (dist < 0.022 && Math.floor(t * 4.999) % 2 === 0) return MINT;
  return SLATE;
}

function png(size, opts) {
  const S = 4; // 4×4 samples per pixel for smooth edges
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const c = colourAt((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size, opts);
          if (!c) continue;
          r += c[0]; g += c[1]; b += c[2]; a++;
        }
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = a ? Math.round(r / a) : 0;
      raw[o + 1] = a ? Math.round(g / a) : 0;
      raw[o + 2] = a ? Math.round(b / a) : 0;
      raw[o + 3] = Math.round((a / (S * S)) * 255);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

mkdirSync(join(root, 'icons'), { recursive: true });
writeFileSync(join(root, 'icons/icon-192.png'), png(192, { rounded: true, pad: 0.08 }));
writeFileSync(join(root, 'icons/icon-512.png'), png(512, { rounded: true, pad: 0.08 }));
writeFileSync(join(root, 'icons/icon-maskable-512.png'), png(512, { rounded: false, pad: 0.16 }));
console.log('Wrote icons/icon-192.png, icon-512.png, icon-maskable-512.png');
