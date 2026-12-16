'use strict';

// Generates the PWA / home-screen PNG icons from the same heart + play mark
// as public/favicon.svg, with no image dependencies. Runs at build time
// (Netlify) and before local start/dev; output is gitignored.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BG = [0x07, 0x08, 0x0a];
const TILE = [0xf4, 0xf6, 0xf8];
const HEART = [0x0a, 0x0b, 0x0d];
const PLAY = [0xf4, 0xf6, 0xf8];

// Heart outline from the classic parametric curve, normalized to a
// roughly [-1, 1] x [-1, 1] box.
function heartPolygon() {
  const points = [];
  for (let i = 0; i < 240; i++) {
    const t = (i / 240) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y =
      13 * Math.cos(t) -
      5 * Math.cos(2 * t) -
      2 * Math.cos(3 * t) -
      Math.cos(4 * t);
    points.push([x / 17, -y / 17]);
  }
  return points;
}

function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// padding: fraction of the canvas left empty around the mark. Maskable
// icons need a larger safe zone because the OS crops them into shapes.
function renderIcon(size, padding) {
  const ss = 4; // supersampling for antialiased edges
  const big = size * ss;
  const heart = heartPolygon();
  const scale = (1 - padding * 2) / 2;
  const play = [
    [-0.16, -0.24],
    [-0.16, 0.24],
    [0.26, 0],
  ].map(([x, y]) => [x * scale * 2 * 0.8, y * scale * 2 * 0.8]);

  const accum = new Float64Array(size * size * 3);
  for (let py = 0; py < big; py++) {
    const ny = (py / big) * 2 - 1;
    for (let px = 0; px < big; px++) {
      const nx = (px / big) * 2 - 1;
      const hx = nx / (scale * 2) * 2 * 0.5 + 0;
      const hy = ny / (scale * 2) * 2 * 0.5 - 0.04;
      let color = BG;
      const tileHalf = 1 - padding;
      const corner = tileHalf * 0.5;
      const qx = Math.max(Math.abs(nx) - (tileHalf - corner), 0);
      const qy = Math.max(Math.abs(ny) - (tileHalf - corner), 0);
      if (qx * qx + qy * qy <= corner * corner && Math.abs(nx) <= tileHalf && Math.abs(ny) <= tileHalf) {
        color = TILE;
      }
      if (pointInPolygon(hx / 0.78, hy / 0.78, heart)) {
        color = pointInPolygon(nx, ny, play) ? PLAY : HEART;
      }
      const idx = (Math.floor(py / ss) * size + Math.floor(px / ss)) * 3;
      accum[idx] += color[0];
      accum[idx + 1] += color[1];
      accum[idx + 2] += color[2];
    }
  }

  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 3 + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 3;
      const dst = rowStart + 1 + x * 3;
      raw[dst] = Math.round(accum[src] / (ss * ss));
      raw[dst + 1] = Math.round(accum[src + 1] / (ss * ss));
      raw[dst + 2] = Math.round(accum[src + 2] / (ss * ss));
    }
  }
  return encodePng(size, size, raw);
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

// Rendering takes several seconds; prestart/predev run this on every
// launch, so skip when the icons are already generated and up to date.
// Pass --force to regenerate anyway.
const force = process.argv.includes('--force');

const icons = [
  ['icon-192.png', 192, 0.14],
  ['icon-512.png', 512, 0.14],
  ['icon-maskable-512.png', 512, 0.24],
  ['apple-touch-icon.png', 180, 0.14],
];

const scriptMtime = fs.statSync(__filename).mtimeMs;
for (const [name, size, padding] of icons) {
  const target = path.join(outDir, name);
  if (!force && fs.existsSync(target) && fs.statSync(target).mtimeMs >= scriptMtime) {
    continue;
  }
  fs.writeFileSync(target, renderIcon(size, padding));
  console.log('generated public/icons/' + name);
}
