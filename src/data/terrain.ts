// Terrain specs for the bundled outdoor maps, read by eye from each image on a
// percent grid. `s` lists sample points per material; the classifier gives every
// cell the material of the closest sample in colour and texture. `paint` forces a
// material inside a polygon (bridges, docks, tents, ruins). `elev` raises or sinks
// the ground in grid squares (5 ft each). See src/map/terrain.ts.

import type { TerrainSpec } from '../map/terrain';

/** rectangle as a polygon, percent of the image */
export const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

/** ellipse as a polygon around (cx, cy) with radii in percent of width / height */
export function ell(cx: number, cy: number, rx: number, ry: number, n = 28): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
  }
  return out;
}

/** a band of the given width (percent of width) along a polyline: rivers, roads, walls */
export function band(pts: number[], width: number): number[] {
  const n = pts.length / 2;
  const left: number[] = [], right: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2], y = pts[i * 2 + 1];
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let dx = pts[b * 2] - pts[a * 2], dy = pts[b * 2 + 1] - pts[a * 2 + 1];
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    left.push(x - dy * width / 2, y + dx * width / 2);
    right.push(x + dy * width / 2, y - dx * width / 2);
  }
  const out = [...left];
  for (let i = n - 1; i >= 0; i--) out.push(right[i * 2], right[i * 2 + 1]);
  return out;
}

export const TERRAIN: Record<string, TerrainSpec> = {
  'autumn-forest': {
    biome: 'autumn',
    k: 'tttttgggtgtt',
    fill: ['tree'],
    paint: [['water', band([40,44,34,46,27,48,20,52,17,57,18,63,20,69,22,75,26,80,32,82], 2.2)]],
  },
  'badlands-mesas': {
    biome: 'badlands',
    k: 'rrgrgggrrrrg',
    h: { rock: 3.2 }, fill: ['rock'],
    paint: [['water', ell(72, 43, 3, 4)]],
  },
  'bamboo-grove': {
    biome: 'jungle',
    k: 'tgtgtwtwtwtt',
    fill: ['water'],
    paint: [['snag', ell(80, 20, 7, 9)], ['snag', ell(6, 30, 5, 8)], ['snag', ell(24, 70, 6, 9)], ['deck', [64, 56, 72, 50, 75, 66, 68, 70]]],
  },
  'bandit-camp': {
    biome: 'forest',
    k: 'tgtgtgtgggtg',
    paint: [
      ['tent', [30, 28, 36, 22, 43, 33, 37, 39]],
      ['tent', [43, 17, 49, 13, 53, 29, 47, 33]],
      ['tent', [56, 26, 60, 14, 66, 18, 62, 32]],
      ['tent', [66, 40, 72, 32, 77, 40, 71, 47]],
      ['tent', [25, 47, 30, 40, 36, 47, 31, 55]],
      ['built', [28, 60, 31, 56, 38, 63, 35, 69]],
      ['built', [41, 64, 47, 62, 49, 73, 43, 75]],
      ['built', [59, 65, 71, 60, 73, 69, 62, 74]],
      ['built', [72, 53, 78, 49, 80, 55, 74, 58]],
    ],
    h: { built: 0.8 },
  },
  'basalt-column-coast': {
    biome: 'sea',
    k: 'wgrgrgwgrgwg',
    h: { rock: 1.2 },
    paint: [['deck', band([25,70,39,78], 2.5)]],
  },
  'battlefield-aftermath': {
    biome: 'forest',
    k: 'tgtggtggtggg',
    h: { built: 0.9 },
    paint: [['built', box(26,46,44,52)], ['built', box(53,45,71,52)]],
    elev: [{ p: ell(43,10,7,3), h: -0.8 }, { p: ell(49,69,3,3), h: -0.6 }],
  },
  'canyon': {
    biome: 'badlands',
    k: 'ggwgggwggggg',
    elev: [{ p: [0,25,12,24,22,26,32,23,42,19,52,16,62,13,72,9,78,5,84,9,85,20,81,31,73,36,63,38,57,40,66,45,77,48,85,53,88,62,86,73,80,82,70,88,55,90,40,92,28,92,20,86,16,74,17,61,21,52,31,47,43,45,46,41,38,38,28,37,16,38,6,39,0,38], h: -4, soft: 0.5 }],
    paint: [['deck', band([38,42,57,40], 2.5)]],
  },
  'cave-entrance-hillside': {
    biome: 'forest',
    k: 'gggtrrrttrgt',
    h: { rock: 1.4 },
    elev: [{ p: ell(50,25,45,40), h: 3, soft: 6 }],
  },
  'cherry-blossom-path': {
    biome: 'blossom',
    k: 'tggggttbgttg',
    fill: ['tree'],
    paint: [['water', ell(58,66,4,4)], ['deck', ell(45,40,4,2)]],
  },
  'coastal-cliff-beach': {
    biome: 'sea',
    k: 'wgrrggwrtrgr',
    h: { rock: 1.2 },
  },
  'coral-reef-shallows': {
    biome: 'sea',
    k: 'wwwrwgtrwrrr',
    h: { rock: 0.5 }, depth: 0.9, crown: 'palm',
  },
  'crystal-cavern': {
    biome: 'cave',
    k: 'rgcrccwcgggr',
    h: { rock: 3.5 },
    paint: [['void', [26,47,40,48,55,57,53,63,40,62,26,55]], ['deck', band([33,58,56,50], 3)]],
  },
  'cursed-blight-forest': {
    biome: 'dead',
    k: 'tgttgttgggtg',
    fill: ['tree'],
  },
  'dark-haunted-forest': {
    biome: 'dead',
    k: 'gsgtgtggggts',
  },
  'desert-caravan-camp': {
    biome: 'desert',
    k: 'gwTgttTBTggg',
    h: { built: 0.5 }, crown: 'palm',
    paint: [['tent', ell(82,48,5,7)]],
  },
  'desert-oasis': {
    biome: 'desert',
    k: 'ggwtgtggtttt',
    crown: 'palm',
    elev: [{ p: box(0,0,100,17), h: 1.2, soft: 1.5 }],
  },
  'dwarven-quarry': {
    biome: 'badlands',
    k: 'tgggrwggrrgg',
    h: { rock: 0.7 },
    elev: [{ p: ell(52,50,42,42), h: -1.5, soft: 1 }, { p: ell(50,52,32,30), h: -1.5, soft: 1 }, { p: ell(50,58,20,18), h: -1.5, soft: 1 }],
  },
  'enchanted-forest': {
    biome: 'fey',
    k: 'tggbwttbrtgt',
    fill: ['water'],
  },
  'farmland-road': {
    biome: 'forest',
    k: 'Bbtbtwtgbgtg',
    h: { built: 0.45, brush: 0.55 },
  },
  'floating-sky-islands': {
    biome: 'sky',
    k: 'vgtvvttggggg',
  },
  'forest-clearing': {
    biome: 'forest',
    k: 'tgtttttttttg',
    fill: ['tree'],
  },
  'forest-crossroads': {
    biome: 'forest',
    k: 'gwgtttwgtttt',
    fill: ['tree'],
    paint: [['deck', [30,50,36,46,42,54,36,58]]],
  },
  'forest-encampment': {
    biome: 'forest',
    k: 'tggtgtTgtttt',
  },
  'forest-waterfall-isometric': {
    biome: 'forest',
    k: 'ggwwtrtwtrtt',
    fill: ['water'],
    elev: [{ p: box(0,0,100,50), h: 2.5, soft: 0.6 }, { p: box(0,0,100,17), h: 2.5, soft: 0.6 }],
  },
  'frost-giant-boulder-field': {
    biome: 'snow',
    k: 'ggigrrgrgggg',
    h: { rock: 1.6 },
    paint: [['tent', ell(68,30,4,4)]],
  },
  'frozen-lake': {
    biome: 'snow',
    k: 'iggttrgtrtwi',
    crown: 'cone',
    elev: [{ p: box(0,0,100,24), h: 3, soft: 0.8 }],
  },
  'glacier-crevasse': {
    biome: 'snow',
    k: 'ggvTvvwgggvg',
    drop: 6,
  },
  'goblin-thicket': {
    biome: 'swamp',
    k: 'tttsgggggtsg',
  },
  'graveyard-hill': {
    biome: 'dead',
    k: 'ggtBtggtttgg',
    h: { built: 0.55 },
    elev: [{ p: ell(50,50,48,45), h: 1.6, soft: 8 }],
  },
  'highland-lochside': {
    biome: 'moor',
    k: 'ttgwbbgbtbgg',
    paint: [['deck', band([40,22,43,30], 2.5)]],
  },
  'hot-springs-basin': {
    biome: 'snow',
    k: 'tggwggggggtt',
    fill: ['water'],
    elev: [{ p: ell(50,50,40,42), h: -1, soft: 3 }],
    paint: [['deck', band([48,35,46,50,52,60,50,78], 2.5)]],
  },
  'jungle-river': {
    biome: 'jungle',
    k: 'wttbtbwgttgt',
    crown: 'palm',
    paint: [['deck', box(38,45,58,51)]],
  },
  'lakeside-dock': {
    biome: 'forest',
    k: 'tgdwBwBggwgt',
    h: { built: 0.8 },
  },
  'large-forest-path': {
    biome: 'forest',
    k: 'tgtttttgttgt',
  },
  'lavender-vineyard': {
    biome: 'forest',
    k: 'tbgbrbbgggbb',
    h: { brush: 0.7, rock: 0.6 }, crown: 'cone',
  },
  'mangrove-delta': {
    biome: 'swamp',
    k: 'tggwgtwgwgwg',
    fill: ['tree'],
    paint: [['deck', band([72,40,68,62], 3)]],
  },
  'meteor-crater': {
    biome: 'forest',
    k: 'ggrgcgccgggt',
    h: { rock: 0.9 },
    elev: [{ p: ell(50,48,42,46), h: 1, soft: 2 }, { p: ell(50,48,33,38), h: -3, soft: 6 }],
  },
  'misty-fey-glade': {
    biome: 'fey',
    k: 'ttgtttgwggtt',
    fill: ['tree'],
  },
  'moor-stone-circle': {
    biome: 'moor',
    k: 'ggbgbbgbrgrr',
    h: { rock: 2.4, built: 0.6 },
  },
  'mountain-crossroads': {
    biome: 'forest',
    k: 'ggtwtwBrttBt',
    h: { built: 0.35, rock: 0.8 },
  },
  'mountain-pass': {
    biome: 'snow',
    k: 'gtgggrtrtgrt',
    h: { rock: 2.4 }, crown: 'cone',
  },
  'mushroom-forest': {
    biome: 'fey',
    k: 'gtwttBgtbtgt',
    h: { built: 0.6, brush: 0.6 }, crown: 'cap', fill: ['tree'],
  },
  'petrified-forest': {
    biome: 'badlands',
    k: 'rggrgrrwggrr',
    h: { rock: 1.1 },
    paint: [['tent', ell(66,36,5,4)]],
  },
  'reed-marsh-heron-lake': {
    biome: 'swamp',
    k: 'tbwwwbwgwwgd',
    h: { brush: 1.1 }, wet: true,
  },
  'river-ford': {
    biome: 'forest',
    k: 'twgwtggggrtt',
    h: { rock: 0.35 },
  },
  'river-rapids': {
    biome: 'forest',
    k: 'trwtrtwggtwt',
    h: { rock: 0.9 },
  },
  'rocky-island': {
    biome: 'sea',
    k: 'wggrtwtwggrw',
    h: { rock: 2.2 },
    elev: [{ p: ell(50,55,38,40), h: 0.8, soft: 3 }],
  },
  'ruined-bridge-gorge': {
    biome: 'forest',
    k: 'tgrwtgwtgrwg',
    h: { rock: 1.2 },
    elev: [{ p: band([55,0,52,20,45,40,40,60,30,80,25,100], 18), h: -2.5, soft: 1 }],
    paint: [['deck', band([30,48,47,53], 4)], ['deck', band([52,55,68,60], 4)]],
  },
  'salt-flat': {
    biome: 'desert',
    k: 'wgwwwggggwgg',
    depth: 0.4,
  },
  'sand-buried-ruins': {
    biome: 'desert',
    k: 'ggBggBggggBt',
    h: { built: 1.1 }, roll: 0.35,
  },
  'scorched-village-outskirts': {
    biome: 'volcanic',
    k: 'ggggggglggBg',
    h: { built: 1.0 },
  },
  'sinkhole-meadow': {
    biome: 'forest',
    k: 'twgtgtgggggw',
    elev: [{ p: ell(50,52,25,37), h: -2, soft: 3 }, { p: ell(50,52,15,22), h: -3, soft: 3 }],
  },
  'snowy-forest-road': {
    biome: 'snow',
    k: 'tgtgtdisttgt',
    crown: 'cone',
  },
  'sunflower-meadow': {
    biome: 'forest',
    k: 'btbwgbgbggbt',
    h: { brush: 0.7 },
  },
  'swamp': {
    biome: 'swamp',
    k: 'ttgtgwggtgtw',
    wet: true,
  },
  'tide-pool-shore': {
    biome: 'sea',
    k: 'grwwwwwwrwrg',
    h: { rock: 0.8 }, depth: 0.6,
  },
  'troll-bridge-creek': {
    biome: 'forest',
    k: 'ttgwrggtwttr',
    h: { rock: 0.8 },
  },
  'tropical-beach': {
    biome: 'sea',
    k: 'gwwwdwtwwwwg',
    crown: 'palm',
  },
  'volcanic-field': {
    biome: 'volcanic',
    k: 'glgrrglggllg',
  },
};
