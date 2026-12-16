// Sofa Fluff Denial — an editorial-cartoon scene drawn entirely in code.
//
// The joke, staged for a one-glance read: a terracotta sofa with one cushion
// ripped wide open, a blizzard of white stuffing everywhere, and in the
// middle of the wreckage a golden retriever sitting bolt upright, chin high,
// eyes sliding sideways, one paw resting possessively on the torn cushion
// scrap — plus a single puff of fluff stuck to its nose, which ruins the
// whole performance. A crooked picture frame on the wall sells the blast.
//
// Rendering: a tiny deterministic rasterizer over an RGB buffer at 2x
// supersampling, box-downsampled to 1024x1024, then encoded as PNG by hand
// (CRC32 + zlib from the Node standard library). No network, no assets,
// no randomness beyond a fixed-seed generator, so every run is identical.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const SIZE = 1024; // gate: exactly 1024x1024
const SS = 2; // supersample factor
const W = SIZE * SS;

type RGB = [number, number, number];
const buf = new Uint8Array(W * W * 3);

function put(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= W) return;
  const i = (y * W + x) * 3;
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
}

// All shape coordinates below are in final-image (1024) space; helpers
// scale them up to the supersampled buffer.
function eachPixel(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  inside: (x: number, y: number) => boolean,
  c: RGB,
): void {
  const ax = Math.max(0, Math.floor(x0 * SS));
  const ay = Math.max(0, Math.floor(y0 * SS));
  const bx = Math.min(W - 1, Math.ceil(x1 * SS));
  const by = Math.min(W - 1, Math.ceil(y1 * SS));
  for (let y = ay; y <= by; y++) {
    for (let x = ax; x <= bx; x++) {
      if (inside(x / SS, y / SS)) put(x, y, c);
    }
  }
}

function rect(x: number, y: number, w: number, h: number, c: RGB): void {
  eachPixel(x, y, x + w, y + h, (px, py) => px >= x && px < x + w && py >= y && py < y + h, c);
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, rot = 0): void {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const reach = Math.max(rx, ry) + 2;
  eachPixel(cx - reach, cy - reach, cx + reach, cy + reach, (px, py) => {
    const dx = px - cx;
    const dy = py - cy;
    const u = (dx * cos + dy * sin) / rx;
    const v = (-dx * sin + dy * cos) / ry;
    return u * u + v * v <= 1;
  }, c);
}

// Ellipse with a cartoon ink outline: dark copy underneath, fill on top.
function inkEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB, ink: RGB, rot = 0, line = 5): void {
  ellipse(cx, cy, rx + line, ry + line, ink, rot);
  ellipse(cx, cy, rx, ry, c, rot);
}

function rrect(x: number, y: number, w: number, h: number, r: number, c: RGB): void {
  eachPixel(x, y, x + w, y + h, (px, py) => {
    const qx = Math.max(x + r - px, 0, px - (x + w - r));
    const qy = Math.max(y + r - py, 0, py - (y + h - r));
    return qx * qx + qy * qy <= r * r && px >= x && px <= x + w && py >= y && py <= y + h;
  }, c);
}

function inkRrect(x: number, y: number, w: number, h: number, r: number, c: RGB, ink: RGB, line = 5): void {
  rrect(x - line, y - line, w + 2 * line, h + 2 * line, r + line, ink);
  rrect(x, y, w, h, r, c);
}

function poly(points: [number, number][], c: RGB): void {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  eachPixel(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), (px, py) => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }, c);
}

// Thick round-capped stroke between two points (legs, tail, brows, seams).
function stroke(x0: number, y0: number, x1: number, y1: number, width: number, c: RGB): void {
  const pad = width / 2 + 2;
  eachPixel(
    Math.min(x0, x1) - pad, Math.min(y0, y1) - pad,
    Math.max(x0, x1) + pad, Math.max(y0, y1) + pad,
    (px, py) => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / (dx * dx + dy * dy || 1)));
      const ex = px - (x0 + t * dx);
      const ey = py - (y0 + t * dy);
      return ex * ex + ey * ey <= (width / 2) * (width / 2);
    },
    c,
  );
}

// Fixed-seed generator so the fluff lands in the same place every run.
let seed = 0x5eed1234;
function rnd(): number {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}

// One puff of cushion stuffing: a cluster of overlapping soft circles with
// a pale shadow crescent underneath, so piles read as volume, not polka dots.
function puff(cx: number, cy: number, r: number): void {
  ellipse(cx, cy + r * 0.35, r * 0.95, r * 0.55, [216, 205, 188]);
  const lobes = 5;
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + rnd() * 0.8;
    const d = r * (0.35 + rnd() * 0.3);
    ellipse(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.7, r * (0.45 + rnd() * 0.25), r * (0.38 + rnd() * 0.2), [252, 248, 240]);
  }
  ellipse(cx, cy, r * 0.62, r * 0.5, [255, 252, 246]);
}

// ---- palette -------------------------------------------------------------
const INK: RGB = [74, 44, 30];
const WALL_TOP: RGB = [246, 228, 196];
const WALL_BOT: RGB = [238, 205, 164];
const FLOOR: RGB = [146, 96, 58];
const FLOOR_DARK: RGB = [122, 78, 46];
const SOFA: RGB = [184, 74, 50];
const SOFA_DARK: RGB = [152, 56, 38];
const SOFA_LIGHT: RGB = [205, 98, 70];
const GOLD: RGB = [232, 169, 76];
const GOLD_DARK: RGB = [199, 123, 45];
const GOLD_PALE: RGB = [248, 210, 140];
const CREAM: RGB = [255, 240, 214];

// ---- room ----------------------------------------------------------------
// Wall with a soft vertical falloff, then floorboards below the skirting.
for (let y = 0; y < 760; y++) {
  const t = y / 760;
  const c: RGB = [
    Math.round(WALL_TOP[0] + (WALL_BOT[0] - WALL_TOP[0]) * t),
    Math.round(WALL_TOP[1] + (WALL_BOT[1] - WALL_TOP[1]) * t),
    Math.round(WALL_TOP[2] + (WALL_BOT[2] - WALL_TOP[2]) * t),
  ];
  rect(0, y, SIZE, 1.6, c);
}
rect(0, 752, SIZE, 14, [214, 178, 138]);
rect(0, 766, SIZE, SIZE - 766, FLOOR);
for (let i = 0; i < 7; i++) rect(0, 790 + i * 36, SIZE, 4, FLOOR_DARK);
for (let i = 0; i < 9; i++) rect(60 + i * 118 + (i % 2) * 40, 766, 4, SIZE - 766, FLOOR_DARK);

// Teal rug anchors the scene and contrasts both sofa and dog.
ellipse(512, 905, 430, 105, [52, 110, 108]);
ellipse(512, 905, 392, 88, [68, 132, 128]);
ellipse(512, 905, 330, 66, [52, 110, 108]);

// Crooked picture frame, knocked askew by the explosion: a tiny landscape
// (sun, hills) inside a tilted wooden border.
poly([[118, 92], [330, 62], [356, 252], [142, 284]], [110, 72, 44]);
poly([[140, 112], [312, 88], [332, 234], [160, 260]], [176, 216, 228]);
ellipse(282, 128, 26, 26, [250, 205, 84]);
poly([[146, 256], [226, 168], [300, 240], [334, 228], [332, 234], [160, 260]], [96, 158, 96]);
stroke(237, 62, 246, 96, 5, INK); // the nail it hangs from, barely

// A floor lamp on the right, shade tipped by the blast, still glowing.
stroke(884, 742, 884, 330, 12, [90, 70, 54]);
ellipse(884, 752, 52, 14, [90, 70, 54]);
poly([[818, 330], [950, 318], [922, 214], [846, 226]], [250, 196, 96]);
poly([[818, 330], [950, 318], [944, 344], [824, 356]], [232, 168, 70]);
ellipse(884, 352, 34, 12, [252, 224, 150]); // bulb glow under the shade

// ---- the sofa ------------------------------------------------------------
// Backrest, arms and seat in terracotta; the right seat cushion is the
// crime scene, so it gets the rip, the dark cavity and the stuffing burst.
inkRrect(96, 330, 832, 330, 56, SOFA, INK, 6);
inkRrect(128, 362, 350, 250, 40, SOFA_LIGHT, SOFA_DARK, 4); // intact back cushion
inkRrect(546, 362, 350, 250, 40, SOFA_LIGHT, SOFA_DARK, 4); // its doomed twin
inkRrect(70, 500, 150, 250, 48, SOFA_DARK, INK, 6); // left arm
inkRrect(804, 500, 150, 250, 48, SOFA_DARK, INK, 6); // right arm
inkRrect(196, 596, 300, 118, 34, SOFA_LIGHT, SOFA_DARK, 4); // left seat cushion
inkRrect(528, 596, 300, 118, 34, SOFA_LIGHT, SOFA_DARK, 4); // right seat cushion
rect(120, 742, 36, 44, [90, 58, 38]);
rect(868, 742, 36, 44, [90, 58, 38]);

// The rip: a jagged starburst cavity across the right cushions, fabric
// flaps peeling back, stuffing erupting out of it.
const ripCx = 712;
const ripCy = 520;
const jag: [number, number][] = [];
for (let i = 0; i < 14; i++) {
  const a = (i / 14) * Math.PI * 2;
  const r = i % 2 === 0 ? 150 + rnd() * 46 : 74 + rnd() * 30;
  jag.push([ripCx + Math.cos(a) * r, ripCy + Math.sin(a) * r * 0.82]);
}
poly(jag, [96, 40, 30]);
const innerJag = jag.map(([x, y]): [number, number] => [
  ripCx + (x - ripCx) * 0.72,
  ripCy + (y - ripCy) * 0.72,
]);
poly(innerJag, [64, 26, 20]);
// Peeling fabric flaps around the tear.
poly([[596, 430], [664, 492], [588, 520]], SOFA_DARK);
poly([[838, 436], [772, 500], [852, 536]], SOFA_DARK);
poly([[660, 640], [724, 566], [790, 648]], SOFA_DARK);
// Stuffing still boiling out of the hole.
for (let i = 0; i < 11; i++) {
  puff(ripCx + (rnd() - 0.5) * 260, ripCy + (rnd() - 0.5) * 190, 26 + rnd() * 30);
}
// A spring escapes too, for cartoon completeness.
for (let i = 0; i < 5; i++) {
  stroke(806 + i * 4, 452 - i * 16, 846 - i * 4, 436 - i * 16, 6, [120, 124, 132]);
}

// ---- fluff everywhere ----------------------------------------------------
// Piles burying the rug and sofa base; the dog will sit in the biggest one.
for (let i = 0; i < 46; i++) {
  const x = 60 + rnd() * 904;
  const y = 700 + rnd() * 260;
  puff(x, y, 26 + rnd() * 46);
}
for (let i = 0; i < 14; i++) puff(120 + rnd() * 780, 620 + rnd() * 90, 20 + rnd() * 30);
// Airborne puffs drifting across the whole frame.
for (let i = 0; i < 26; i++) {
  puff(40 + rnd() * 944, 60 + rnd() * 560, 12 + rnd() * 26);
}

// ---- the culprit ---------------------------------------------------------
// Sitting proud in the middle of the pile: chest out, chin up.
const dogX = 470;
// Tail curled around the left side, tip thumping with barely-contained pride.
stroke(dogX - 120, 812, dogX - 216, 792, 52, GOLD_DARK);
stroke(dogX - 216, 792, dogX - 244, 706, 46, GOLD);
ellipse(dogX - 246, 696, 27, 38, GOLD_PALE, -0.35);
// Haunches and body.
inkEllipse(dogX - 108, 796, 92, 78, GOLD, INK, 0.25);
inkEllipse(dogX + 112, 796, 92, 78, GOLD, INK, -0.25);
inkEllipse(dogX, 700, 138, 168, GOLD, INK);
ellipse(dogX, 724, 92, 128, GOLD_PALE); // pale chest bib
// Front legs planted straight, like a statue of innocence.
inkRrect(dogX - 86, 742, 52, 138, 24, GOLD, INK, 5);
inkRrect(dogX + 34, 742, 52, 138, 24, GOLD, INK, 5);
inkEllipse(dogX - 60, 888, 46, 24, GOLD_PALE, INK); // left paw
// Right paw rests on the torn cushion scrap in front — evidence, claimed.
poly([[dogX + 40, 848], [dogX + 226, 822], [dogX + 254, 914], [dogX + 66, 940]], SOFA);
poly([[dogX + 98, 856], [dogX + 198, 842], [dogX + 212, 896], [dogX + 116, 912]], [96, 40, 30]);
puff(dogX + 168, 880, 30);
puff(dogX + 112, 910, 24);
inkEllipse(dogX + 96, 876, 50, 26, GOLD_PALE, INK, -0.15); // the incriminating paw
stroke(dogX + 82, 862, dogX + 84, 886, 5, GOLD_DARK);
stroke(dogX + 104, 860, dogX + 106, 884, 5, GOLD_DARK);

// Head held high. Floppy ears, broad muzzle, and the sideways glance.
const headY = 452;
inkEllipse(dogX - 128, headY + 30, 52, 104, GOLD_DARK, INK, 0.28); // left ear
inkEllipse(dogX + 128, headY + 30, 52, 104, GOLD_DARK, INK, -0.28); // right ear
inkEllipse(dogX, headY, 138, 124, GOLD, INK);
ellipse(dogX, headY - 66, 96, 52, [240, 186, 102]); // forehead sheen
// Muzzle pushed slightly forward, chin up.
inkEllipse(dogX + 6, headY + 66, 82, 58, GOLD_PALE, INK);
ellipse(dogX + 6, headY + 34, 34, 25, [52, 38, 34]); // nose
ellipse(dogX - 6, headY + 26, 12, 8, [140, 116, 108]); // nose shine
// Smug little mouth: a flat line with one corner curled up.
stroke(dogX - 34, headY + 96, dogX + 30, headY + 96, 7, INK);
stroke(dogX + 30, headY + 96, dogX + 52, headY + 84, 7, INK);
stroke(dogX + 6, headY + 58, dogX + 6, headY + 94, 6, INK);
// Eyes sliding hard to the left, away from the rip — pupils parked in the
// corners, whites showing, brows raised in theatrical innocence.
for (const side of [-1, 1]) {
  const ex = dogX + side * 58;
  const ey = headY - 18;
  inkEllipse(ex, ey, 27, 31, [255, 252, 246], INK, 0, 4);
  ellipse(ex - 13, ey + 2, 13, 16, [46, 32, 26]); // pupil, fleeing left
  ellipse(ex - 17, ey - 5, 5, 6, [255, 255, 255]);
  // Raised brow arc.
  stroke(ex - 30, ey - 52, ex + 2, ey - 66, 9, GOLD_DARK);
  stroke(ex + 2, ey - 66, ex + 32, ey - 54, 9, GOLD_DARK);
}
// Blush of feigned embarrassment.
ellipse(dogX - 104, headY + 52, 26, 15, [244, 164, 130]);
ellipse(dogX + 116, headY + 52, 26, 15, [244, 164, 130]);

// The evidence that ruins everything: fluff on the nose and on one ear.
puff(dogX + 22, headY + 18, 21);
puff(dogX - 140, headY - 52, 26);
puff(dogX + 96, headY - 104, 20);

// A few last drifting puffs in front, for depth.
puff(150, 880, 40);
puff(900, 920, 46);
puff(856, 150, 24);
puff(96, 420, 22);

// ---- downsample + PNG encode ---------------------------------------------
const raw = Buffer.alloc(SIZE * (SIZE * 3 + 1));
for (let y = 0; y < SIZE; y++) {
  const row = y * (SIZE * 3 + 1);
  raw[row] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          sum += buf[((y * SS + dy) * W + (x * SS + dx)) * 3 + ch];
        }
      }
      raw[row + 1 + x * 3 + ch] = Math.round(sum / (SS * SS));
    }
  }
}

const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type: truecolour RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

// Gate self-check: exactly 1024x1024 (by construction) and at most 1 MiB.
if (png.length > 1048576) {
  throw new Error(`entry.png is ${png.length} bytes, over the 1 MiB gate`);
}
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "entry.png"), png);
console.log(`wrote ${join(OUT, "entry.png")} (${SIZE}x${SIZE}, ${png.length} bytes)`);
