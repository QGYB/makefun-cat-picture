import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

type Point = [number, number];
type RGB = [number, number, number];
type Paint = (x: number, y: number) => RGB;
const size = 1024;
const scale = 2;
const canvas = size * scale;
const pixels = new Uint8Array(canvas * canvas * 3);
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const mix = (a: RGB, b: RGB, t: number): RGB =>
  [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
function color(hex: string): RGB {
  const value = Number.parseInt(hex, 16);
  return [value >> 16, value >> 8 & 255, value & 255];
}
function gradient(top: string, bottom: string, y0: number, y1: number, slant = 0): Paint {
  const a = color(top), b = color(bottom);
  return (x, y) => mix(a, b, clamp((y + x * slant - y0) / (y1 - y0)));
}
function raster(bounds: [number, number, number, number], fill: string | Paint,
  coverage: (x: number, y: number) => number, opacity = 1) {
  const [left, top, right, bottom] = bounds;
  const paint = typeof fill === 'string' ? () => solid : fill;
  const solid = typeof fill === 'string' ? color(fill) : color('000000');
  const endX = Math.min(canvas, Math.ceil(right * scale));
  const endY = Math.min(canvas, Math.ceil(bottom * scale));
  for (let j = Math.max(0, Math.floor(top * scale)); j < endY; j++) {
    const y = (j + 0.5) / scale;
    for (let i = Math.max(0, Math.floor(left * scale)); i < endX; i++) {
      const x = (i + 0.5) / scale;
      const alpha = coverage(x, y) * opacity;
      if (alpha <= 0) continue;
      const rgb = paint(x, y);
      const index = (j * canvas + i) * 3;
      for (let channel = 0; channel < 3; channel++) {
        pixels[index + channel] = Math.round(lerp(pixels[index + channel], rgb[channel], alpha));
      }
    }
  }
}
function ellipse(cx: number, cy: number, rx: number, ry: number,
  fill: string | Paint, opacity = 1, feather = 0, angle = 0) {
  const co = Math.cos(angle), si = Math.sin(angle);
  const bx = Math.hypot(rx * co, ry * si), by = Math.hypot(rx * si, ry * co);
  raster([cx - bx, cy - by, cx + bx, cy + by], fill, (x, y) => {
    const u = (x - cx) * co + (y - cy) * si;
    const v = (y - cy) * co - (x - cx) * si;
    const depth = 1 - (u / rx) ** 2 - (v / ry) ** 2;
    return feather ? smooth(depth / feather) : Number(depth >= 0);
  }, opacity);
}
const circle = (x: number, y: number, r: number, fill: string | Paint,
  opacity = 1, feather = 0) => ellipse(x, y, r, r, fill, opacity, feather);
function roundedRect(x: number, y: number, w: number, h: number, r: number,
  fill: string | Paint, opacity = 1) {
  raster([x, y, x + w, y + h], fill, (px, py) => {
    const dx = Math.max(0, x + r - px, px - (x + w - r));
    const dy = Math.max(0, y + r - py, py - (y + h - r));
    return Number(dx * dx + dy * dy <= r * r);
  }, opacity);
}
// Scan-convert polygons using their intersections with each sample row.
function polygon(points: Point[], fill: string | Paint, opacity = 1) {
  const minY = Math.min(...points.map(p => p[1]));
  const maxY = Math.max(...points.map(p => p[1]));
  for (let row = Math.max(0, Math.floor(minY * scale));
    row < Math.min(canvas, Math.ceil(maxY * scale)); row++) {
    const y = (row + 0.5) / scale;
    const crossings: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
      if ((ay > y) !== (by > y)) crossings.push(lerp(ax, bx, (y - ay) / (by - ay)));
    }
    crossings.sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      raster([crossings[i], row / scale, crossings[i + 1], (row + 1) / scale],
        fill, x => Number(x >= crossings[i] && x < crossings[i + 1]), opacity);
    }
  }
}
function spline(points: Point[], closed: boolean): Point[] {
  const result: Point[] = [];
  const n = points.length;
  const get = (i: number) => points[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < n - Number(!closed); i++) {
    const a = get(i - 1), b = get(i), c = get(i + 1), d = get(i + 2);
    for (let step = 0; step < 12; step++) {
      const t = step / 12;
      const at = (k: number) => b[k] + 0.5 * t * (c[k] - a[k] + t *
        (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k])));
      result.push([at(0), at(1)]);
    }
  }
  if (!closed) result.push(points[n - 1]);
  return result;
}
const shape = (points: Point[], fill: string | Paint, opacity = 1) =>
  polygon(spline(points, true), fill, opacity);
function stroke(points: Point[], width: number, fill: string, opacity = 1, taper = 1) {
  const path = spline(points, false);
  const left: Point[] = [], right: Point[] = [];
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
    const [x, y] = path[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const radius = width * 0.5 * lerp(1, taper, i / (path.length - 1));
    const length = Math.hypot(dx, dy) || 1;
    left.push([x - dy * radius / length, y + dx * radius / length]);
    right.push([x + dy * radius / length, y - dx * radius / length]);
  }
  polygon([...left, ...right.reverse()], fill, opacity);
}
let seed = 0x6b39d421;
function random() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
}

// A hazy garden outside a deep, sunlit window.
roundedRect(0, 0, 1024, 1024, 0, gradient('c3dccc', '708e84', 0, 880));
roundedRect(77, -70, 870, 784, 150, gradient('728c79', 'ebd8a8', 0, 700));
roundedRect(99, -63, 826, 735, 132, gradient('c3e1cc', 'fcf0bb', 38, 580));
for (let i = 0; i < 72; i++) {
  const x = 147 + random() * 730, y = 125 + random() * 510;
  const r = Math.min(15 + random() * 68, x - 104, 920 - x);
  circle(x, y, r, ['fff9d7', '75a689', 'd1e1a2'][i % 3], .17 + random() * .25, .86);
}
roundedRect(661, 0, 16, 634, 3, gradient('e7edd3', 'aabca0', 0, 570), .82);
roundedRect(99, 286, 825, 13, 3, 'f9f0ce', .64);
polygon([[112, 679], [912, 679], [1024, 824], [1024, 1024], [0, 1024], [0, 824]],
  gradient('fcdfab', 'bf8f6e', 668, 1024, .04));
polygon([[80, 841], [192, 691], [372, 691], [283, 910], [0, 941], [0, 861]],
  'fff1bf', .28);
stroke([[0, 949], [340, 947], [681, 950], [1024, 946]], 3, '93664f', .32);
ellipse(530, 846, 422, 98, '795443', .49, 1);

// Woven basket. The front lip is drawn over the kitten's lower body.
ellipse(511, 664, 386, 115, gradient('dda56e', 'ab6d4e', 550, 755));
ellipse(511, 663, 368, 99, gradient('775743', 'a17c5d', 560, 730));
ellipse(510, 690, 344, 94, gradient('c3d3aa', '779b8e', 596, 768));
stroke([[182, 673], [260, 621], [487, 600], [745, 621], [839, 664]], 4, 'e1e7bd', .77);

// The back and haunches make a crescent around the oversized, tilted head.
const silver = gradient('a8aeb6', '666d85', 380, 735, .024);
shape([[371, 561], [453, 479], [571, 409], [689, 400], [785, 444],
  [846, 533], [848, 625], [811, 690], [723, 728], [558, 733], [432, 697]],
  silver);
ellipse(664, 501, 183, 107, 'd7dad1', .69, 1, -.07);
stroke([[453, 491], [542, 433], [633, 407], [715, 408], [776, 438]],
  5, 'f8edcc', .74, .25);
ellipse(715, 592, 100, 104, '525a73', .27, .72, .18);
ellipse(710, 574, 94, 88, 'b8bbc4', .51, 1, .18);
for (let i = 0; i < 220; i++) {
  const a = random() * Math.PI * 2, r = Math.sqrt(random());
  const x = 662 + 163 * r * Math.cos(a), y = 545 + 128 * r * Math.sin(a);
  stroke([[x, y], [x + 5, y + 1], [x + 10, y + 4]], .85,
    i % 3 ? 'f6ead6' : '50586e', .19, .13);
}

// Two ivory paws are folded below the chin. The tail wraps around them.
shape([[577, 616], [625, 581], [684, 584], [699, 611], [687, 635],
  [665, 640], [646, 655], [603, 661]], gradient('fff6e1', 'c9c0c6', 582, 668));
shape([[764, 579], [806, 589], [818, 632], [789, 685], [727, 714],
  [649, 720], [592, 700], [586, 679], [607, 666], [671, 671],
  [731, 650], [756, 620]], gradient('aeb2bf', '727a93', 598, 732));
stroke([[796, 624], [775, 660], [719, 690], [663, 696]], 5, 'd6d3d4', .55, .18);
shape([[588, 666], [614, 665], [640, 671], [633, 687], [641, 704], [610, 710],
  [584, 694]], gradient('f8eee2', 'c3bac3', 665, 713));

// Ears and a soft white blaze. The cheek settles into the cushion.
const headFur = gradient('b8bec2', '767d94', 357, 690, .10);
shape([[217, 499], [184, 435], [177, 353], [184, 321], [211, 325],
  [282, 372], [320, 423]], headFur);
shape([[212, 440], [196, 386], [194, 345], [228, 360], [268, 401], [260, 428]],
  gradient('eeb0a9', 'a87789', 337, 438));
shape([[423, 404], [473, 339], [524, 312], [548, 323], [561, 381],
  [564, 467], [513, 480]], headFur);
shape([[478, 402], [504, 355], [531, 335], [540, 369], [543, 436], [519, 449]],
  gradient('efb5ad', '9f7187', 331, 444));
for (const [x, y, direction] of [[208, 414, 1], [530, 420, -1]]) {
  for (let i = 0; i < 7; i++) {
    stroke([[x + direction * i * 5, y + i], [x + direction * (i * 5 + 3), y - 8],
      [x + direction * (i * 5 + 1), y - 16 - i]], 2.6, 'fff0d9', .57, .1);
  }
}
ellipse(377, 648, 221, 60, '506963', .46, 1);
shape([[224, 458], [270, 416], [336, 393], [412, 394], [485, 419],
  [543, 463], [572, 519], [579, 559], [595, 582], [576, 584], [584, 611],
  [563, 611], [540, 650], [486, 679], [413, 690], [328, 685], [247, 661],
  [199, 629], [188, 600], [171, 600], [186, 577], [173, 568], [192, 545]],
  headFur);
stroke([[192, 523], [220, 467], [271, 421], [342, 399], [403, 398]],
  5, 'f5eacb', .75, .18);
shape([[373, 421], [397, 451], [415, 502], [449, 531], [501, 546],
  [545, 571], [552, 608], [524, 646], [473, 670], [413, 683], [336, 676],
  [264, 652], [216, 623], [212, 594], [247, 565], [305, 546],
  [345, 511], [360, 457]], gradient('fff8e8', 'e3d5d3', 421, 697));
ellipse(281, 596, 66, 36, 'ebadaa', .57, .96, .14);
ellipse(500, 586, 62, 35, 'e7a3a5', .54, .96, -.15);
ellipse(397, 635, 108, 40, 'fff8eb', .65, .77, -.04);
for (let i = 0; i < 250; i++) {
  const a = random() * Math.PI * 2, r = Math.sqrt(random());
  const x = 381 + 174 * r * Math.cos(a), y = 534 + 122 * r * Math.sin(a);
  const dx = (x - 381) / 37, dy = 4 + random() * 4;
  stroke([[x, y], [x + dx * .4, y + dy * .48], [x + dx, y + dy]], .9,
    i % 4 ? 'fff9ec' : '655f76', .15, .15);
}

// Closed lids, a rose nose, and the small smile pressed into the cheek.
const face = '484253';
for (const points of [
  [[241, 527], [260, 548], [284, 558], [307, 556], [328, 544]],
  [[440, 539], [461, 551], [484, 549], [504, 539], [519, 519]],
] as Point[][]) {
  stroke(points, 7, face, .97, .35);
  circle(points[0][0], points[0][1], 3.2, face);
}
stroke([[251, 542], [241, 543], [234, 538]], 3.2, face, .82, .18);
stroke([[508, 535], [518, 534], [524, 528]], 3.2, face, .82, .18);
shape([[368, 582], [381, 576], [404, 575], [416, 580], [412, 590],
  [393, 602], [376, 594]], gradient('eaa4aa', 'a26078', 574, 603));
ellipse(387, 581, 10, 2.5, 'ffded5', .88, 0, -.14);
stroke([[393, 598], [394, 611], [383, 620], [369, 621], [357, 614]], 4, face, .87, .33);
stroke([[394, 611], [405, 619], [420, 618], [430, 610]], 4, face, .87, .28);
for (const [x, y, direction] of [[318, 592, -1], [456, 586, 1]]) {
  for (let i = 0; i < 3; i++) {
    circle(x + direction * i * 9, y + (i % 2) * 8, 2.1, '987988', .76);
    const whisker: Point[] = [[x + direction * 10, y + i * 10],
      [x + direction * 58, y - 7 + i * 15], [x + direction * (130 - i * 11), y - 18 + i * 25]];
    stroke(whisker.map(([px, py]) => [px, py + 1.6]), 2.1, '5a5874', .29, .09);
    stroke(whisker, 2, 'fff5e0', .94, .11);
  }
}
shape([[468, 665], [491, 642], [532, 631], [566, 641], [577, 657],
  [568, 677], [546, 687], [503, 690], [472, 680]],
  gradient('fff8e8', 'd1c5ca', 632, 688));
stroke([[557, 669], [557, 678], [551, 684]], 2.4, 'a395a5', .68, .3);
stroke([[569, 661], [569, 670], [565, 675]], 2.1, 'a395a5', .64, .3);

// Interlaced willow strands follow the bowl's taper and curved front.
shape([[129, 654], [195, 683], [321, 716], [510, 725], [702, 716], [828, 684],
  [894, 654], [874, 736], [830, 807], [751, 855], [617, 879], [416, 879],
  [274, 852], [196, 808], [152, 738]], gradient('e1ad78', '986042', 673, 887, .045));
function weavePoint(u: number, v: number): Point {
  return [511 + lerp(371, 266, v) * u,
    lerp(719, 878, v) - lerp(62, 40, v) * Math.abs(u) ** 2.6];
}
for (let row = 0; row < 11; row++) {
  const v = (row + .32) / 11;
  const course = Array.from({length: 13}, (_, i) => weavePoint(i / 6 - 1, v));
  stroke(course, 12, '906047', .75);
  stroke(course.map(([x, y]) => [x, y - 3]), 4, 'f6cf95', .70);
  for (let column = -17; column < 17; column++) {
    const u = (column + .27 + row % 2 * .5) / 17.5;
    const strand = [weavePoint(u - .018, v - .020), weavePoint(u, v),
      weavePoint(u + .018, v + .023)];
    stroke(strand, 7, 'b37e53');
    stroke(strand.map(([x, y]) => [x - 1, y - 2]), 2.4, 'f8d39b', .75);
  }
}
const rim = Array.from({length: 17}, (_, i) => weavePoint(i / 8 - 1, 0));
stroke(rim, 25, 'a87451');
stroke(rim.map(([x, y]) => [x, y - 5]), 13, 'efc58f');
for (let i = 0; i < 61; i++) {
  const [x, y] = weavePoint(i / 30 - 1, 0);
  stroke([[x - 7, y - 10], [x, y - 2], [x + 6, y + 9]], 4.5, 'bd875b', .74);
  stroke([[x - 9, y - 10], [x - 2, y - 3], [x + 4, y + 8]], 2, 'ffe0a9', .82);
}

// A small butterfly has found the same patch of afternoon sun.
ellipse(711, 348, 66, 55, 'fff2bf', .51, 1);
shape([[717, 354], [687, 358], [665, 342], [677, 328], [704, 339]],
  gradient('ffd78b', 'e99769', 323, 364));
shape([[714, 350], [684, 337], [667, 309], [675, 283], [696, 290],
  [717, 319], [724, 342]], gradient('fff0af', 'd98a63', 285, 356));
shape([[719, 350], [725, 330], [750, 310], [767, 313], [761, 336],
  [741, 352]], gradient('ffefaa', 'd88a61', 308, 358));
shape([[721, 353], [743, 342], [755, 349], [744, 366], [728, 367]],
  gradient('f8bd80', 'ce805c', 345, 367));
stroke([[678, 293], [684, 318], [706, 339]], 3.1, 'fff5c7', .87, .23);
stroke([[760, 317], [744, 322], [729, 340]], 2.7, 'fff5c7', .85, .16);
stroke([[713, 337], [720, 351], [724, 366]], 4.4, '8b654e', .97, .56);
stroke([[713, 339], [705, 329], [703, 322]], 1.6, '8b654e', .86, .36);
stroke([[713, 337], [715, 326], [720, 321]], 1.6, '8b654e', .86, .36);

function crc32(data: Buffer) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer) {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length);
  result.write(type, 4, 'ascii');
  data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}
function encodePng() {
  const stride = size * 3 + 1;
  const rows = Buffer.alloc(size * stride);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  for (let y = 0; y < size; y++) {
    const row = y * stride;
    rows[row] = 1; // Sub predicts each channel from the previous pixel.
    for (let x = 0; x < size; x++) {
      const i = (y * scale * canvas + x * scale) * 3;
      for (let c = 0; c < 3; c++) {
        const p = i + c, q = p + canvas * 3;
        rows[row + 1 + x * 3 + c] =
          (pixels[p] + pixels[p + 3] + pixels[q] + pixels[q + 3] + 2) >> 2;
      }
    }
    for (let i = stride - 1; i >= 4; i--) rows[row + i] -= rows[row + i - 3];
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('/output', { recursive: true });
writeFileSync('/output/entry.png', encodePng());
