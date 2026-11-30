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
const triangle = (a: Point, b: Point, c: Point, fill: string | Paint) =>
  polygon([a, b, c], fill);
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
let seed = 0x914fe7ab;
function random() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
}

// Afternoon light on a seamless peach backdrop.
const sky = gradient('f8cab0', 'eaa98d', 0, 1024);
const warm = color('fff5d6');
raster([0, 0, size, size], (x, y) => {
  const glow = smooth(1 - Math.hypot((x - 385) / 790, (y - 368) / 710));
  return mix(sky(x, y), warm, glow * 0.94);
}, () => 1);
for (const [x, y, r, alpha] of [
  [124, 234, 28, .56], [168, 185, 9, .61], [104, 538, 22, .27],
  [855, 298, 39, .48], [898, 239, 13, .66], [931, 499, 24, .34],
  [206, 110, 14, .34], [764, 111, 19, .37],
]) {
  circle(x, y, r, 'fff9df', alpha, .7);
}
ellipse(526, 855, 418, 84, '9d5745', .27, 1);
ellipse(490, 847, 303, 37, '9c5139', .31, 1);
ellipse(815, 865, 108, 26, '9c483a', .35, 1);

// Open carton behind the kitten.
polygon([[230, 664], [299, 608], [648, 608], [752, 662], [694, 731], [278, 720]],
  gradient('9b5f49', '683830', 605, 728));
polygon([[230, 664], [173, 627], [268, 581], [333, 620]], gradient('f6cf97', 'd59a63', 580, 670));
polygon([[647, 616], [708, 581], [804, 619], [752, 665]], gradient('f0c391', 'c68658', 578, 669));
stroke([[176, 628], [221, 606], [269, 584]], 3, 'ffe7b5', .72);
stroke([[707, 584], [754, 601], [801, 619]], 3, 'ffe1ae', .6);

// Ears, chest and the broad, slightly tilted silhouette.
const fur = gradient('ffd790', 'd88540', 290, 715, .12);
ellipse(499, 625, 194, 104, gradient('efad62', 'b96135', 530, 717));
shape([[402, 603], [443, 588], [534, 588], [587, 604], [583, 638],
  [565, 656], [568, 667], [549, 663], [534, 684], [484, 686],
  [458, 668], [446, 673], [441, 656], [419, 649]],
  gradient('ffe3aa', 'e9ab66', 602, 700));
shape([[255, 390], [229, 302], [220, 206], [234, 182], [294, 201],
  [375, 258], [404, 322]], gradient('ffd894', 'd98243', 178, 400, .05));
shape([[265, 334], [247, 256], [242, 208], [288, 224], [348, 275], [343, 319]],
  gradient('f9b3a0', 'd47672', 211, 330));
shape([[610, 282], [668, 219], [734, 191], [755, 202], [760, 265],
  [746, 366], [669, 370]], gradient('ffda93', 'cb7844', 192, 378, .04));
shape([[646, 305], [689, 248], [734, 216], [738, 256], [724, 325], [687, 342]],
  gradient('ffd1af', 'd27671', 215, 334));
for (const [x, y, sign] of [[263, 302, 1], [721, 306, -1]]) {
  for (let i = 0; i < 8; i++) {
    stroke([[x + sign * i * 5, y + i], [x + sign * (i * 5 + 7), y - 10 - i],
      [x + sign * (i * 5 + 11), y - 20 - i]], 3.5, 'ffe4ad', .7, .1);
  }
}
const head: Point[] = [[283, 320], [323, 275], [403, 246], [477, 237],
  [552, 247], [637, 275], [703, 324], [740, 390], [751, 443],
  [777, 478], [751, 477], [777, 511], [749, 506], [757, 547],
  [734, 544], [704, 583], [650, 615], [570, 640], [488, 648],
  [405, 638], [325, 613], [270, 578], [241, 548], [217, 551],
  [232, 518], [207, 521], [226, 488], [208, 484], [238, 446], [250, 381]];
const peach = color('ffbd75');
shape(head, (x, y) => {
  const light = smooth(1 - Math.hypot((x - 354) / 360, (y - 350) / 275));
  return mix(fur(x, y), peach, light * .18);
});
stroke([[257, 407], [284, 330], [349, 278], [421, 253], [470, 247]],
  6, 'fff0b5', .6, .12);
shape([[468, 245], [480, 214], [500, 231], [518, 217], [516, 250]], 'ffce85');
ellipse(381, 541, 139, 81, 'ffcc91', .66, .69, .12);
ellipse(616, 543, 130, 80, 'ffc081', .72, .65, -.17);

// Tapered tabby markings follow the forehead and cheek contours.
const stripes = gradient('b97345', 'cc7944', 243, 537);
for (const points of [
  [[383, 263], [404, 257], [430, 280], [455, 334], [431, 317], [408, 283]],
  [[438, 247], [459, 243], [477, 274], [490, 311], [477, 305], [454, 268]],
  [[511, 244], [533, 247], [512, 273], [492, 320], [489, 294]],
  [[571, 257], [597, 265], [568, 283], [537, 326], [538, 308], [553, 274]],
  [[251, 402], [266, 380], [287, 391], [306, 422], [280, 409]],
  [[236, 448], [252, 428], [279, 441], [303, 464], [273, 454]],
  [[230, 496], [253, 475], [283, 485], [307, 504], [267, 497]],
  [[708, 369], [732, 392], [703, 402], [676, 419], [689, 388]],
  [[740, 421], [752, 445], [719, 451], [687, 468], [707, 440]],
  [[753, 472], [763, 492], [726, 496], [696, 508], [719, 484]],
] as Point[][]) shape(points, stripes, .81);
for (let i = 0; i < 560; i++) {
  const a = random() * Math.PI * 2, r = Math.sqrt(random());
  const x = 494 + 235 * r * Math.cos(a), y = 442 + 175 * r * Math.sin(a);
  const direction = (x - 494) / 240;
  const length = 3 + random() * 9;
  stroke([[x, y], [x + direction * length * .5, y - length * .65],
    [x + direction * length, y - length]], .8 + random(), i % 4 ? 'fff0b7' : 'ad643a',
    .13 + random() * .20, .1);
}

// The gaze is lifted towards the little heart.
stroke([[312, 381], [341, 363], [376, 364]], 8, 'ffe4a8', .84, .45);
stroke([[580, 365], [613, 354], [647, 367]], 8, 'ffdfa4', .84, .4);
function eye(x: number, y: number, tilt: number) {
  ellipse(x, y + 5, 91, 100, '965338', .61, .58, tilt);
  ellipse(x, y, 84, 92, gradient('ffdf9e', 'ffeacc', y - 85, y + 90), 1, 0, tilt);
  ellipse(x, y - 2, 77, 85, gradient('53332a', '302222', y - 85, y + 80), 1, 0, tilt);
  ellipse(x + 1, y + 6, 69, 73, gradient('6b3927', 'e4a644', y - 63, y + 67), 1, 0, tilt);
  ellipse(x + 5, y + 25, 59, 47, 'ffcc62', .69, .8, tilt);
  for (let i = 0; i < 49; i++) {
    const a = lerp(.17, Math.PI - .16, i / 48), r = 63 + random() * 4;
    stroke([[x + Math.cos(a) * r, y + 6 + Math.sin(a) * (r + 4)],
      [x + Math.cos(a) * (r - 8), y + 6 + Math.sin(a) * (r - 8)]],
      1.1, i % 3 ? 'ffe28b' : '824727', .36, .17);
  }
  ellipse(x - 2, y - 10, 53, 61, gradient('241c22', '412621', y - 72, y + 60), 1, 0, tilt);
  ellipse(x - 23, y - 36, 23, 18, 'fff9e9', 1, 0, -.54);
  circle(x + 27, y + 24, 10, 'fff5d7');
  circle(x + 39, y + 12, 3.8, 'ffe8bb', .9);
}
eye(366, 454, -.13);
eye(620, 446, .13);
ellipse(315, 550, 49, 27, 'e8907d', .61, .85, .13);
ellipse(678, 542, 48, 25, 'e68a76', .55, .85, -.15);
ellipse(498, 582, 108, 55, 'f6c08a', .8, .64);
ellipse(495, 594, 62, 33, gradient('ffebc3', 'ffe0b0', 568, 627));
ellipse(453, 551, 76, 49, gradient('fff4d4', 'ffdcab', 515, 600), 1, 0, -.25);
ellipse(545, 546, 76, 48, gradient('fff0c8', 'ffdaaa', 510, 590), 1, 0, .17);
shape([[476, 575], [493, 568], [514, 572], [507, 593], [489, 596]],
  gradient('884640', 'b46460', 567, 599));
ellipse(498, 589, 11, 4.8, 'e99089', .9);
stroke([[494, 542], [494, 555], [485, 569], [471, 573], [460, 568]], 4, '8b5140', 1, .35);
stroke([[494, 555], [500, 567], [515, 570], [528, 562]], 4, '8b5140', 1, .32);
shape([[467, 528], [481, 518], [506, 517], [520, 524], [519, 532],
  [504, 543], [494, 548], [482, 543]], gradient('f7aaa0', 'c46c69', 517, 549));
ellipse(486, 525, 11, 3, 'ffdad0', .81, 0, -.23);
for (const [x, y, direction] of [[413, 552, -1], [581, 545, 1]]) {
  for (let i = 0; i < 6; i++) {
    circle(x + direction * (i % 3) * 10, y + Math.floor(i / 3) * 10 - i % 3 * 3,
      2.45 - i * .13, 'af7659', .83);
  }
  for (let i = 0; i < 3; i++) {
    const start: Point = [x + direction * 13, y + i * 8];
    stroke([start, [x + direction * 57, y + i * 11 - 11],
      [x + direction * 111, y + i * 20 - 27],
      [x + direction * (156 - i * 7), y + i * 31 - 31]], 2.7, '9b674d', .43, .1);
    stroke([[start[0], start[1] - 1.3], [x + direction * 57, y + i * 11 - 13],
      [x + direction * 111, y + i * 20 - 29],
      [x + direction * (156 - i * 7), y + i * 31 - 33]], 2.1, 'fff4d9', .9, .1);
  }
}

// Front panels, fold highlights, and two small signs of a well-loved box.
polygon([[231, 665], [642, 681], [625, 853], [265, 831]],
  gradient('edbd83', 'c88755', 665, 864));
polygon([[642, 681], [751, 662], [716, 809], [625, 853]],
  gradient('c68a5b', 'a36848', 660, 854, .03));
triangle([232, 666], [643, 681], [261, 697], 'e6aa71');
stroke([[240, 671], [398, 680], [530, 684], [639, 688]], 5, 'ffd49d', .84, .45);
stroke([[643, 687], [693, 678], [746, 667]], 3.5, 'ecb37c', .75);
stroke([[640, 692], [634, 762], [627, 848]], 3, 'f4ba83', .54);
stroke([[271, 826], [431, 835], [619, 847]], 2, '9d6348', .4);
polygon([[269, 675], [317, 678], [328, 739], [319, 735], [312, 741], [303, 735],
  [297, 739], [280, 738]], 'f5d498', .76);
for (let i = 0; i < 180; i++) {
  const x = lerp(269, 618, random()), y = lerp(705, 823, random());
  const length = 1 + random() * 6;
  stroke([[x, y], [x + length * .5, y + .1], [x + length, y + .4]],
    .65, i % 2 ? 'fff1c1' : '9f6649', .18, .4);
}
roundedRect(532, 766, 64, 39, 8, 'a36548', .27);
roundedRect(535, 766, 61, 36, 7, 'edc38e');
shape([[553, 782], [548, 774], [541, 777], [542, 785], [553, 794],
  [564, 782], [563, 775], [557, 775]], 'bc745b', .85);
stroke([[571, 778], [580, 778], [589, 778]], 1.5, 'ba885f', .8);
stroke([[571, 784], [579, 784], [585, 784]], 1.5, 'ba885f', .8);

// One paw hangs over the rim, with soft toe creases.
ellipse(384, 693, 90, 49, '9b583d', .42, .72, .14);
shape([[300, 651], [318, 624], [357, 620], [389, 634], [419, 645],
  [445, 665], [453, 691], [438, 714], [416, 715], [401, 724],
  [380, 720], [363, 723], [345, 715], [324, 708], [308, 687]],
  gradient('ffd18b', 'ce7d45', 618, 737, .025));
ellipse(383, 677, 65, 38, 'ffe7a9', .88, .8, .28);
ellipse(422, 686, 25, 23, 'ffdc9e', .83, .64, .4);
for (const points of [
  [[351, 715], [350, 702], [359, 690]],
  [[381, 718], [381, 706], [390, 695]],
  [[414, 713], [416, 703], [421, 697]],
] as Point[][]) stroke(points, 3.5, 'a96343', .72, .16);
stroke([[313, 658], [331, 639], [352, 636]], 4, 'fff0b9', .75, .2);
for (const [x, y, width] of [[316, 647, 32], [309, 662, 35]]) {
  shape([[x, y], [x + 11, y - 3], [x + width, y + 7], [x + 15, y + 5], [x + 1, y + 5]],
    'b97042', .45);
}

// A loose strand curls back towards the hiding place.
const loose: Point[] = [[818, 851], [765, 865], [724, 889], [737, 912],
  [772, 904], [759, 881], [706, 883], [662, 907], [621, 906]];
stroke(loose.map(([x, y]) => [x + 1, y + 3]), 5, '9b5149', .27, .45);
stroke(loose, 4.4, 'ba5155', 1, .46);
const yarnX = 819, yarnY = 806, yarnR = 63;
circle(yarnX, yarnY, yarnR, gradient('ee988b', '9d3b4b', 736, 871));
// Wrap curved bundles around the sphere and shade each little strand.
for (const [angle, from, to] of [[-.57, -.92, 1], [.84, -.9, -.04], [-.71, .43, .89]]) {
  const co = Math.cos(angle), si = Math.sin(angle);
  for (let v = from; v <= to; v += .066) {
    const reach = Math.sqrt(1 - v * v) * .972;
    const points: Point[] = [];
    for (let i = 0; i <= 8; i++) {
      const u = reach * lerp(-1, 1, i / 8);
      const bend = v - .2 * (reach * reach - u * u);
      const length = Math.max(1, Math.hypot(u, bend) / .978);
      points.push([yarnX + yarnR * (u * co - bend * si) / length,
        yarnY + yarnR * (u * si + bend * co) / length]);
    }
    stroke(points, 5.1, 'ac4251', .98, .83);
    stroke(points.map(([x, y]) => [x - .6, y - .9]), 2.8,
      v < .28 ? 'e78880' : 'ce6366', .97, .77);
    stroke(points.slice(2, 6).map(([x, y]) => [x - .9, y - 1.1]), .9, 'ffb39b', .54, .35);
  }
}
ellipse(796, 776, 41, 29, 'ffb19b', .32, .97, -.56);

// The heart is the only floating accent above the face.
ellipse(530, 147, 66, 59, 'fff0d7', .66, 1);
shape([[528, 137], [508, 127], [495, 141], [500, 157], [533, 181],
  [558, 146], [553, 130], [540, 126]], gradient('f7aa9c', 'd96d72', 127, 181));
stroke([[503, 143], [507, 136], [516, 137]], 3.6, 'ffe1c6', .9, .32);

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
