// Outdoor battle maps -> 3D terrain.
//
// A building plan is mostly floor and walls; an outdoor map is a landscape: grass and
// paths, rivers and lakes, tree crowns seen from above, boulders and cliffs, tents and
// ruins. Each bundled terrain map comes with a short spec (src/data/terrain.ts):
//  - sample points for each material it shows (water, trees, rock...), read by eye;
//  - optional polygons that force a material (bridges, docks, tents);
//  - optional elevation shapes in grid squares (canyon floors, mesas, quarry terraces).
// From that:
//  1. classify(): every cell takes the material of the nearest sample in a colour and
//     texture feature space, then a majority filter and a small-blob sweep clean it up.
//  2. shapeTerrain(): a heightfield. Ground follows the elevation shapes plus a gentle
//     roll; water and lava sit a little below their banks over a bed that deepens away
//     from the shore; rocks rise as domes, ruins as walls, tents as ridges and crystals
//     as spikes, all from the distance to their outline. Tree crowns are split into
//     single trees (greedy inscribed circles) and lifted onto trunks.
//  3. buildTerrain(): particle buffers. Opaque ground with cliff faces filled in wherever
//     the surface drops, translucent water / lava / ice surfaces with waterfalls where
//     water steps down, and canopies the renderer can thin out over figures.
// Pure functions over plain arrays, so it runs in the browser and in tests.

export const MATS = ['ground', 'water', 'lava', 'tree', 'rock', 'brush', 'built', 'deck', 'void', 'crystal', 'ice', 'tent', 'snag'] as const;
export type MatName = (typeof MATS)[number];
export const M: Record<MatName, number> = Object.fromEntries(MATS.map((m, i) => [m, i])) as Record<MatName, number>;

export type Biome = 'forest' | 'autumn' | 'blossom' | 'jungle' | 'snow' | 'desert' | 'badlands' | 'sea' | 'sky'
  | 'volcanic' | 'swamp' | 'dead' | 'fey' | 'cave' | 'moor';

export interface ElevShape {
  /** polygon, flat [x0, y0, x1, y1, ...] in percent of the image */
  p: number[];
  /** height in grid squares added inside the polygon (negative digs a pit) */
  h: number;
  /** width of the slope at the edge, in squares (0 = a sheer cliff) */
  soft?: number;
}

/** one letter per material, for cluster labels */
export const MAT_CODE: Record<string, MatName> = {
  g: 'ground', w: 'water', l: 'lava', t: 'tree', r: 'rock', b: 'brush', B: 'built', d: 'deck', v: 'void', c: 'crystal', i: 'ice', T: 'tent', s: 'snag',
};

export interface TerrainSpec {
  biome: Biome;
  /**
   * Material of each colour cluster, one letter per cluster (see MAT_CODE). The cluster
   * centres come from tools/terrain_clusters.ts and are stored in src/data/terrainClusters.ts.
   */
  k?: string;
  /** extra sample points per material, [x, y] in percent of the image */
  s?: Partial<Record<MatName, number[][]>>;
  /** polygons forced to a material, applied after classification */
  paint?: [MatName, number[]][];
  /** ground elevation */
  elev?: ElevShape[];
  /** per-material height in squares (rock, built, tent, crystal, brush), or a scale for trees */
  h?: Partial<Record<MatName, number>>;
  /** grid squares across the short side of the art (default 32) */
  squares?: number;
  /** water depth in squares (default 1.2) */
  depth?: number;
  /** how deep chasms (void) drop, in squares (default 7) */
  drop?: number;
  /** ground roll amplitude in squares (default 0.18) */
  roll?: number;
  /** materials that swallow smaller patches they enclose (highlights inside crowns, stripes on mesa tops) */
  fill?: MatName[];
  /** crown shape: round broadleaf (default), cone (pines), cap (giant mushrooms), palm (flat fronds) */
  crown?: 'round' | 'cone' | 'cap' | 'palm';
  /** undergrowth stands in water (reed marsh, swamp) */
  wet?: boolean;
}

// ───────────────────────────── helpers ─────────────────────────────

export function mulberry(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export const fbm = (x: number, y: number) => vnoise(x, y) * 0.55 + vnoise(x * 2.1 + 5.2, y * 2.1 + 1.3) * 0.3 + vnoise(x * 4.3 + 9.7, y * 4.3 + 3.1) * 0.15;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1e-6)));
  return t * t * (3 - 2 * t);
};

/** sRGB bytes -> CIE Lab (D65) */
export function toLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** separable box blur, radius r, clamped edges */
function box(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < w) { s += src[y * w + xx]; n++; } }
    tmp[y * w + x] = s / n;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < h) { s += tmp[yy * w + x]; n++; } }
    out[y * w + x] = s / n;
  }
  return out;
}

/** chamfer distance (in cells) from each cell inside `mask` to the nearest cell outside it */
export function distance(mask: Uint8Array, w: number, h: number, edgeIsOutside = false) {
  const INF = 1e9, D1 = 1, D2 = Math.SQRT2;
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = mask[i] ? INF : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? (edgeIsOutside ? 0 : INF) : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x - 1, y) + D1, at(x, y - 1) + D1, at(x - 1, y - 1) + D2, at(x + 1, y - 1) + D2);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x + 1, y) + D1, at(x, y + 1) + D1, at(x + 1, y + 1) + D2, at(x - 1, y + 1) + D2);
  }
  // a mask with no outside at all: treat as far from everything
  for (let i = 0; i < w * h; i++) if (d[i] >= INF) d[i] = Math.max(w, h);
  return d;
}

/** rasterise a percent polygon to a mask, sampling cell centres (even-odd rule) */
export function polyMask(p: number[], w: number, h: number) {
  const m = new Uint8Array(w * h);
  const n = p.length / 2;
  if (n < 3) return m;
  let x0 = 100, x1 = 0, y0 = 100, y1 = 0;
  for (let k = 0; k < n; k++) { x0 = Math.min(x0, p[k * 2]); x1 = Math.max(x1, p[k * 2]); y0 = Math.min(y0, p[k * 2 + 1]); y1 = Math.max(y1, p[k * 2 + 1]); }
  const cx0 = Math.max(0, Math.floor((x0 / 100) * w) - 1), cx1 = Math.min(w - 1, Math.ceil((x1 / 100) * w) + 1);
  const cy0 = Math.max(0, Math.floor((y0 / 100) * h) - 1), cy1 = Math.min(h - 1, Math.ceil((y1 / 100) * h) + 1);
  for (let y = cy0; y <= cy1; y++) {
    const py = ((y + 0.5) / h) * 100;
    for (let x = cx0; x <= cx1; x++) {
      const px = ((x + 0.5) / w) * 100;
      let inside = false;
      for (let a = 0, b = n - 1; a < n; b = a++) {
        const ax = p[a * 2], ay = p[a * 2 + 1], bx = p[b * 2], by = p[b * 2 + 1];
        if ((ay > py) !== (by > py) && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
      }
      if (inside) m[y * w + x] = 1;
    }
  }
  return m;
}

// ───────────────────────────── 1. classify ─────────────────────────────

interface Proto { mat: number; f: number[] }

export const FEATS = 8;

export function features(rgb: Uint8Array | Uint8ClampedArray, w: number, h: number) {
  const n = w * h;
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n), LL = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [l, a, b] = toLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
    L[i] = l; A[i] = a; B[i] = b; LL[i] = l * l;
  }
  const L1 = box(L, w, h, 1), A1 = box(A, w, h, 1), B1 = box(B, w, h, 1);
  const L4 = box(L, w, h, 4), A4 = box(A, w, h, 4), B4 = box(B, w, h, 4);
  const m2 = box(L, w, h, 2), q2 = box(LL, w, h, 2);
  const tex = new Float32Array(n);
  for (let i = 0; i < n; i++) tex[i] = Math.sqrt(Math.max(0, q2[i] - m2[i] * m2[i]));
  // coarser texture: how busy the neighbourhood is (crowns, rubble) versus smooth (grass, sand, water)
  const tex4 = box(tex, w, h, 3);
  return [L1, A1, B1, L4, A4, B4, tex, tex4];
}

/** weights: fine colour (lightness counts less, the art shades everything), context colour, texture */
export const FEATURE_WEIGHTS = [0.55, 1, 1, 0.2, 0.35, 0.35, 0.5, 1.2];
const W = FEATURE_WEIGHTS;

export function classify(rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, spec: TerrainSpec, centroids: number[][] = []): Uint8Array {
  const F = features(rgb, w, h);
  const protos: Proto[] = [];
  if (spec.k) centroids.forEach((f, k) => { const m = MAT_CODE[spec.k![k]]; if (m) protos.push({ mat: M[m], f }); });
  for (const name of MATS) {
    for (const [px, py] of spec.s?.[name] ?? []) {
      const cx = Math.round((px / 100) * w - 0.5), cy = Math.round((py / 100) * h - 0.5);
      const f = new Array(FEATS).fill(0);
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = Math.min(w - 1, Math.max(0, cx + dx)), y = Math.min(h - 1, Math.max(0, cy + dy));
        for (let j = 0; j < FEATS; j++) f[j] += F[j][y * w + x];
        k++;
      }
      protos.push({ mat: M[name], f: f.map((v) => v / k) });
    }
  }
  const n = w * h;
  let mats = new Uint8Array(n);
  if (protos.length) {
    for (let i = 0; i < n; i++) {
      let best = 1e18, bm = 0;
      for (const p of protos) {
        let d = 0;
        for (let j = 0; j < FEATS; j++) { const e = F[j][i] - p.f[j]; d += W[j] * e * e; }
        if (d < best) { best = d; bm = p.mat; }
      }
      mats[i] = bm;
    }
  }
  mats = majority(mats, w, h, 1);
  sweepSmall(mats, w, h, 8);
  for (const name of spec.fill ?? []) fillEnclosed(mats, w, h, M[name], Math.round(n * 0.04));
  for (const [name, poly] of spec.paint ?? []) {
    const pm = polyMask(poly, w, h);
    for (let i = 0; i < n; i++) if (pm[i]) mats[i] = M[name];
  }
  return mats;
}

function majority(m: Uint8Array, w: number, h: number, r: number) {
  const out = new Uint8Array(m.length);
  const cnt = new Int32Array(MATS.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    cnt.fill(0);
    for (let dy = -r; dy <= r; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx; if (xx < 0 || xx >= w) continue;
        cnt[m[yy * w + xx]]++;
      }
    }
    let best = m[y * w + x], bc = cnt[best];
    for (let k = 0; k < cnt.length; k++) if (cnt[k] > bc) { bc = cnt[k]; best = k; }
    out[y * w + x] = best;
  }
  return out;
}

/** patches of other materials enclosed by `mat` (the image edge doesn't count) and under `max` cells become `mat` */
function fillEnclosed(m: Uint8Array, w: number, h: number, mat: number, max: number) {
  const seen = new Uint8Array(m.length);
  const stack: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (seen[s] || m[s] === mat) continue;
    const comp: number[] = [];
    let enclosed = true;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!; comp.push(i);
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0) continue;
        if (m[j] === mat) continue;
        if (!seen[j]) { seen[j] = 1; stack.push(j); }
      }
      if (comp.length > max) enclosed = false;
    }
    if (enclosed) for (const i of comp) m[i] = mat;
  }
}

/** blobs smaller than `min` cells join the material around them */
function sweepSmall(m: Uint8Array, w: number, h: number, min: number) {
  const seen = new Uint8Array(m.length);
  const stack: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (seen[s]) continue;
    const v = m[s];
    const comp: number[] = [];
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!; comp.push(i);
      const x = i % w, y = (i / w) | 0;
      if (x > 0 && !seen[i - 1] && m[i - 1] === v) { seen[i - 1] = 1; stack.push(i - 1); }
      if (x < w - 1 && !seen[i + 1] && m[i + 1] === v) { seen[i + 1] = 1; stack.push(i + 1); }
      if (y > 0 && !seen[i - w] && m[i - w] === v) { seen[i - w] = 1; stack.push(i - w); }
      if (y < h - 1 && !seen[i + w] && m[i + w] === v) { seen[i + w] = 1; stack.push(i + w); }
    }
    if (comp.length >= min) continue;
    const cnt = new Int32Array(MATS.length);
    for (const i of comp) {
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && m[j] !== v) cnt[m[j]]++;
    }
    let best = v, bc = 0;
    for (let k = 0; k < cnt.length; k++) if (cnt[k] > bc) { bc = cnt[k]; best = k; }
    for (const i of comp) m[i] = best;
  }
}

// ───────────────────────────── 2. shape ─────────────────────────────

export interface Crown {
  /** centre in cell coordinates */
  cx: number; cy: number;
  /** footprint radius (cells) */
  r: number;
  ground: number;
  /** bottom of the crown, its centre height and vertical half-size */
  base: number; mid: number; half: number;
  snag: boolean;
}

export interface TerrainShape {
  w: number; h: number; sq: number;
  mats: Uint8Array;
  /** smooth ground elevation (cells), without the roll */
  base: Float32Array;
  /** ground with the roll */
  ground: Float32Array;
  /** top of whatever is solid in the cell: ground, rock, wall, tent, water bed, chasm floor; NaN over open sky */
  surf: Float32Array;
  /** liquid / ice surface, NaN where there is none */
  liquid: Float32Array;
  /** deck height on bridges and docks, NaN elsewhere */
  deck: Float32Array;
  /** where a figure stands */
  stand: Float32Array;
  /** crown index per tree cell, -1 elsewhere */
  crown: Int32Array;
  crowns: Crown[];
  /** distance into each material region (cells) */
  inner: Float32Array;
  /** undergrowth height (cells) */
  brushH: number;
  minY: number; maxY: number;
}

const DEFAULT_H: Partial<Record<MatName, number>> = { rock: 1.1, built: 1.5, tent: 1.7, crystal: 2.4, brush: 0.45, tree: 1, snag: 1 };

export function shapeTerrain(mats: Uint8Array, w: number, h: number, spec: TerrainSpec, sq: number, seed = 7): TerrainShape {
  const n = w * h;
  const rng = mulberry(seed);
  const H = (m: MatName) => (spec.h?.[m] ?? DEFAULT_H[m] ?? 1);
  const sky = spec.biome === 'sky';

  // ground elevation from the hand-placed shapes
  const base = new Float32Array(n);
  for (const e of spec.elev ?? []) {
    const inside = polyMask(e.p, w, h);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = inside[i] ? 0 : 1;
    const din = distance(inside, w, h), dout = distance(out, w, h);
    const soft = Math.max(0.8, (e.soft ?? 0.4) * sq);
    for (let i = 0; i < n; i++) {
      const s = inside[i] ? din[i] - 0.5 : 0.5 - dout[i];
      base[i] += e.h * sq * smoothstep(-soft / 2, soft / 2, s);
    }
  }
  const roll = (spec.roll ?? 0.18) * sq;
  const ground = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    ground[i] = base[i] + (fbm(x / (sq * 2.2), y / (sq * 2.2)) - 0.5) * 2 * roll;
  }

  // distance into each material region
  const inner = new Float32Array(n);
  {
    const seen = new Uint8Array(MATS.length);
    for (let i = 0; i < n; i++) seen[mats[i]] = 1;
    for (let k = 0; k < MATS.length; k++) {
      if (!seen[k]) continue;
      const mk = new Uint8Array(n);
      for (let i = 0; i < n; i++) mk[i] = mats[i] === k ? 1 : 0;
      const d = distance(mk, w, h);
      for (let i = 0; i < n; i++) if (mk[i]) inner[i] = d[i];
    }
  }

  // per-blob size, for tents and crystals
  const blobMax = blobMaxima(mats, inner, w, h);

  const surf = new Float32Array(n), liquid = new Float32Array(n).fill(NaN), deck = new Float32Array(n).fill(NaN), stand = new Float32Array(n);
  const depth = (spec.depth ?? 1.2) * sq;
  const drop = (spec.drop ?? 7) * sq;
  for (let i = 0; i < n; i++) {
    const m = mats[i], g = ground[i], d = inner[i];
    let s = g, st = g;
    switch (m) {
      case M.water: case M.lava: case M.ice: {
        const lvl = base[i] - (m === M.ice ? 0.03 : 0.16) * sq;
        const deep = m === M.lava ? 0.35 * sq : depth;
        liquid[i] = lvl;
        s = lvl - 0.05 * sq - deep * smoothstep(0, 1.8 * sq, d);
        st = m === M.water ? Math.max(s, lvl - 0.35 * sq) : lvl;
        break;
      }
      case M.rock: {
        const r = H('rock') * sq * Math.pow(Math.min(1, d / (0.9 * sq)), 0.7);
        s = g + r * (0.85 + 0.3 * vnoise(i % w / 3.1, i / w / 3.1));
        st = s;
        break;
      }
      case M.built: {
        s = g + H('built') * sq * (0.92 + 0.16 * vnoise(i % w / 2.3, i / w / 2.3)) * Math.min(1, 0.55 + d / (0.4 * sq));
        st = s;
        break;
      }
      case M.tent: {
        const mx = Math.max(1, blobMax[i]);
        s = g + H('tent') * sq * Math.min(1, Math.sqrt(mx / (0.9 * sq))) * Math.pow(d / mx, 0.85);
        st = g;
        break;
      }
      case M.crystal: {
        const mx = Math.max(1, blobMax[i]);
        s = g + H('crystal') * sq * Math.min(1, Math.sqrt(mx / (0.6 * sq))) * Math.pow(d / mx, 1.7);
        st = g;
        break;
      }
      case M.void:
        s = sky ? NaN : base[i] - drop;
        st = sky ? base[i] - 2 * sq : s;
        break;
    }
    surf[i] = s; stand[i] = st;
  }

  // decks sit just above the highest bank they touch
  deckHeights(mats, base, liquid, w, h, sq, deck);
  for (let i = 0; i < n; i++) if (mats[i] === M.deck) { stand[i] = deck[i]; }
  // what lies under a deck: water carries on beneath it, otherwise ground / chasm
  const under = nearestOther(mats, w, h, M.deck);
  for (let i = 0; i < n; i++) {
    if (mats[i] !== M.deck) continue;
    const u = under[i];
    if (u === M.water || u === M.lava || u === M.ice) {
      liquid[i] = base[i] - 0.16 * sq;
      surf[i] = liquid[i] - depth * 0.6;
    } else if (u === M.void) surf[i] = sky ? NaN : base[i] - drop;
    else surf[i] = ground[i];
  }

  const { crown, crowns } = segmentCrowns(mats, inner, ground, w, h, sq, spec, rng);

  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const s = surf[i];
    if (Number.isFinite(s)) { minY = Math.min(minY, s); maxY = Math.max(maxY, s); }
    if (Number.isFinite(deck[i])) maxY = Math.max(maxY, deck[i]);
  }
  for (const c of crowns) maxY = Math.max(maxY, c.mid + c.half);
  if (!Number.isFinite(minY)) { minY = 0; maxY = 0; }
  return { w, h, sq, mats, base, ground, surf, liquid, deck, stand, crown, crowns, inner, brushH: H('brush') * sq, minY, maxY };
}

/** a binary min-heap of (priority, index) pairs */
class MinHeap {
  private p: number[] = [];
  private v: number[] = [];
  get size() { return this.p.length; }
  push(pr: number, val: number) {
    const p = this.p, v = this.v;
    let i = p.length;
    p.push(pr); v.push(val);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (p[up] <= pr) break;
      p[i] = p[up]; v[i] = v[up]; i = up;
    }
    p[i] = pr; v[i] = val;
  }
  pop(): [number, number] {
    const p = this.p, v = this.v;
    const top: [number, number] = [p[0], v[0]];
    const lp = p.pop()!, lv = v.pop()!;
    const n = p.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i, mp = lp;
        if (l < n && p[l] < mp) { m = l; mp = p[l]; }
        if (r < n && p[r] < mp) { m = r; mp = p[r]; }
        if (m === i) break;
        p[i] = p[m]; v[i] = v[m]; i = m;
      }
      p[i] = lp; v[i] = lv;
    }
    return top;
  }
}

function blobMaxima(mats: Uint8Array, inner: Float32Array, w: number, h: number) {
  const out = new Float32Array(mats.length);
  const lab = new Int32Array(mats.length).fill(-1);
  const maxes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < mats.length; s++) {
    if (lab[s] >= 0) continue;
    const m = mats[s];
    if (m !== M.tent && m !== M.crystal) continue;
    const id = maxes.length; let mx = 0;
    lab[s] = id; stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      mx = Math.max(mx, inner[i]);
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && lab[j] < 0 && mats[j] === m) { lab[j] = id; stack.push(j); }
      }
    }
    maxes.push(mx);
  }
  for (let i = 0; i < mats.length; i++) if (lab[i] >= 0) out[i] = maxes[lab[i]];
  return out;
}

/** material of the nearest cell that isn't `skip` (multi-source BFS) */
function nearestOther(mats: Uint8Array, w: number, h: number, skip: number) {
  const out = new Uint8Array(mats.length);
  const q = new Int32Array(mats.length);
  const seen = new Uint8Array(mats.length);
  let qh = 0, qt = 0;
  for (let i = 0; i < mats.length; i++) if (mats[i] !== skip) { out[i] = mats[i]; seen[i] = 1; q[qt++] = i; }
  while (qh < qt) {
    const i = q[qh++], x = i % w, y = (i / w) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j >= 0 && !seen[j]) { seen[j] = 1; out[j] = out[i]; q[qt++] = j; }
    }
  }
  return out;
}

function deckHeights(mats: Uint8Array, base: Float32Array, liquid: Float32Array, w: number, h: number, sq: number, deck: Float32Array) {
  const lab = new Int32Array(mats.length).fill(-1);
  const stack: number[] = [];
  for (let s = 0; s < mats.length; s++) {
    if (mats[s] !== M.deck || lab[s] >= 0) continue;
    const comp: number[] = [];
    lab[s] = s; stack.push(s);
    let top = -Infinity;
    while (stack.length) {
      const i = stack.pop()!; comp.push(i);
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0) continue;
        if (mats[j] === M.deck) { if (lab[j] < 0) { lab[j] = s; stack.push(j); } }
        else if (mats[j] !== M.void) top = Math.max(top, Number.isFinite(liquid[j]) ? liquid[j] + 0.25 * sq : base[j]);
      }
    }
    if (!Number.isFinite(top)) top = 0;
    for (const i of comp) deck[i] = top + 0.18 * sq;
  }
}

function segmentCrowns(mats: Uint8Array, inner: Float32Array, ground: Float32Array, w: number, h: number, sq: number, spec: TerrainSpec, rng: () => number) {
  const n = mats.length;
  const isTree = (m: number) => m === M.tree || m === M.snag;
  const crown = new Int32Array(n).fill(-1);
  const crowns: Crown[] = [];
  // greedy inscribed circles, largest first: one seed per crown, several along a hedge of trees
  const cand: number[] = [];
  for (let i = 0; i < n; i++) if (isTree(mats[i]) && inner[i] >= 0.3 * sq) cand.push(i);
  cand.sort((a, b) => inner[b] - inner[a]);
  const seeds: number[] = [];
  const cell = Math.max(2, Math.ceil(sq * 1.5));
  const bucket = new Map<number, number[]>();
  const bkey = (x: number, y: number) => Math.floor(x / cell) * 100003 + Math.floor(y / cell);
  for (const i of cand) {
    const x = i % w, y = (i / w) | 0, r = inner[i];
    const reach = Math.ceil((r * 2 + sq * 3) / cell);
    const bx = Math.floor(x / cell), by = Math.floor(y / cell);
    let ok = true;
    for (let dy = -reach; dy <= reach && ok; dy++) for (let dx = -reach; dx <= reach && ok; dx++) {
      const list = bucket.get((bx + dx) * 100003 + (by + dy));
      if (list) for (const s of list) {
        const sx = s % w, sy = (s / w) | 0;
        if (Math.hypot(sx - x, sy - y) < 0.95 * (r + inner[s])) { ok = false; break; }
      }
    }
    if (!ok) continue;
    seeds.push(i);
    const k = bkey(x, y);
    if (!bucket.has(k)) bucket.set(k, []);
    bucket.get(k)!.push(i);
  }
  // Grow every crown through the canopy from its seed (Dijkstra over the tree cells, so a crown
  // never jumps a gap), bigger seeds getting a head start so they claim more. Any cell left
  // further from its seed than a natural crown radius gets a seed of its own, and the crowns
  // grow again, until every tree is a believable size. Without this a sprawling hedge or the
  // forest along the map's edge became one giant crown on one trunk, hanging in the air.
  const cap = sq * 3;
  const head = (s: number) => Math.min(inner[s], cap) * 0.8;
  const maxR = (s: number) => Math.max(sq * 1.1, Math.min(sq * 3.2, Math.min(inner[s], cap) * 1.3 + sq * 0.6));
  const dist = new Float32Array(n);
  const owner = new Int32Array(n);
  const grow = () => {
    const cost = new Float32Array(n).fill(Infinity);
    owner.fill(-1);
    const heap = new MinHeap();
    seeds.forEach((s, k) => { cost[s] = -head(s); dist[s] = 0; owner[s] = k; heap.push(cost[s], s); });
    while (heap.size) {
      const [c, i] = heap.pop();
      if (c > cost[i]) continue;
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (!isTree(mats[j])) continue;
        const step = dx && dy ? Math.SQRT2 : 1;
        if (c + step < cost[j]) { cost[j] = c + step; dist[j] = dist[i] + step; owner[j] = owner[i]; heap.push(cost[j], j); }
      }
    }
  };
  for (let round = 0; round < 40; round++) {
    grow();
    // cells with no seed at all (a blob too thin for one) and cells too far from theirs
    const bad: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      if (!isTree(mats[i])) continue;
      if (owner[i] < 0) bad.push([Infinity, i]);
      else { const ex = dist[i] - maxR(seeds[owner[i]]); if (ex > 0) bad.push([ex, i]); }
    }
    if (!bad.length) break;
    bad.sort((a, b) => b[0] - a[0]);
    // seed the worst of them, spaced apart, then grow again
    const added: number[] = [];
    for (const [, i] of bad) {
      const x = i % w, y = (i / w) | 0;
      if (added.some((s) => Math.hypot((s % w) - x, ((s / w) | 0) - y) < sq * 1.6)) continue;
      added.push(i);
      seeds.push(i);
    }
  }
  for (let i = 0; i < n; i++) crown[i] = isTree(mats[i]) ? owner[i] : -1;

  const scale = spec.h?.tree ?? 1;
  const reach = new Float32Array(seeds.length);
  const snagCount = new Int32Array(seeds.length), count = new Int32Array(seeds.length);
  for (let i = 0; i < n; i++) {
    const k = crown[i];
    if (k < 0) continue;
    const s = seeds[k];
    reach[k] = Math.max(reach[k], Math.min(dist[i], Math.hypot((i % w) - (s % w), ((i / w) | 0) - ((s / w) | 0))) + 0.7);
    count[k]++;
    if (mats[i] === M.snag) snagCount[k]++;
  }
  seeds.forEach((s, k) => {
    const r = Math.max(reach[k], Math.min(inner[s], cap), 1);
    const snag = snagCount[k] * 2 > count[k];
    const g = ground[s];
    const trunk = sq * scale * (snag ? 0.7 : 1.15 + 0.7 * rng()) + r * 0.35;
    const half = Math.min(r * 0.62, sq * 2.4 * scale) * (snag ? 1.1 : 1);
    crowns.push({ cx: (s % w) + 0.5, cy: ((s / w) | 0) + 0.5, r, ground: g, base: g + trunk, mid: g + trunk + half * (snag ? 0.2 : 0.75), half, snag });
  });
  return { crown, crowns };
}

/** height a figure stands at, bilinear over the stand grid, in cells; x, z in world units (board centred) */
export function standAt(t: TerrainShape, x: number, z: number) {
  const gx = x + t.w / 2 - 0.5, gz = z + t.h / 2 - 0.5;
  const x0 = Math.max(0, Math.min(t.w - 1, Math.floor(gx))), z0 = Math.max(0, Math.min(t.h - 1, Math.floor(gz)));
  const x1 = Math.min(t.w - 1, x0 + 1), z1 = Math.min(t.h - 1, z0 + 1);
  const fx = Math.max(0, Math.min(1, gx - x0)), fz = Math.max(0, Math.min(1, gz - z0));
  const s = t.stand;
  const a = s[z0 * t.w + x0], b = s[z0 * t.w + x1], c = s[z1 * t.w + x0], d = s[z1 * t.w + x1];
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
}

// ───────────────────────────── 3. particles ─────────────────────────────

export interface PointBuffers {
  position: Float32Array;
  start: Float32Array;
  color: Float32Array;
  rand: Float32Array;
  /** per-particle extra: liquid kind, or the crown index for canopies */
  kind: Float32Array;
  count: number;
}

export interface TerrainBuffers {
  /** opaque: ground, cliffs, rocks, ruins, tents, decks, trunks, undergrowth */
  solid: PointBuffers;
  /** translucent: water (0), ice (1), lava (2), falling water (3), cloud (4) */
  liquid: PointBuffers;
  /** tree crowns; kind = crown index */
  canopy: PointBuffers;
  /** crown centres (x, base, z, radius) in world units, for the canopy cut-away over figures */
  crowns: Float32Array;
  /** bright points that glow additively: lava sparks, crystal light (x, y, z) */
  glow: Float32Array;
  glowColor: Float32Array;
}

class Buf {
  pos: number[] = []; start: number[] = []; col: number[] = []; rand: number[] = []; kind: number[] = [];
  private span: number; private rng: () => number;
  constructor(span: number, rng: () => number) { this.span = span; this.rng = rng; }
  push(x: number, y: number, z: number, r: number, g: number, b: number, kind = 0) {
    const rng = this.rng;
    this.pos.push(x, y, z);
    const a = rng() * Math.PI * 2, rr = this.span * (0.3 + rng() * 0.7);
    this.start.push(Math.cos(a) * rr, this.span * (0.4 + rng() * 0.6), Math.sin(a) * rr);
    this.col.push(r, g, b);
    this.rand.push(rng());
    this.kind.push(kind);
  }
  /** keep only the beads whose flag is set */
  keep(flag: Uint8Array) {
    let k = 0;
    for (let i = 0; i < this.rand.length; i++) {
      if (!flag[i]) continue;
      for (let c = 0; c < 3; c++) { this.pos[k * 3 + c] = this.pos[i * 3 + c]; this.start[k * 3 + c] = this.start[i * 3 + c]; this.col[k * 3 + c] = this.col[i * 3 + c]; }
      this.rand[k] = this.rand[i]; this.kind[k] = this.kind[i];
      k++;
    }
    this.pos.length = this.start.length = this.col.length = k * 3;
    this.rand.length = this.kind.length = k;
  }
  done(): PointBuffers {
    return {
      position: new Float32Array(this.pos), start: new Float32Array(this.start), color: new Float32Array(this.col),
      rand: new Float32Array(this.rand), kind: new Float32Array(this.kind), count: this.rand.length,
    };
  }
}

export interface TerrainInput {
  shape: TerrainShape;
  /** colour image at `sub` times the grid resolution, RGB bytes */
  color: Uint8Array | Uint8ClampedArray;
  sub: number;
  biome: Biome;
  seed?: number;
  /** crown shape, from the spec */
  crown?: TerrainSpec['crown'];
}

export function buildTerrain(inp: TerrainInput): TerrainBuffers {
  const { shape: t, color, sub, biome } = inp;
  const style = inp.crown ?? 'round';
  crownStyle = style;
  const { w, h, sq, mats, surf, liquid, deck, ground, inner, crown, crowns } = t;
  const rng = mulberry((inp.seed ?? 7) + 3);
  const span = Math.max(w, h);
  const solid = new Buf(span, rng), liq = new Buf(span, rng), can = new Buf(span, rng);
  const glow: number[] = [], glowColor: number[] = [];
  const ox = w / 2, oz = h / 2, step = 1 / sub, jit = step * 0.25;
  const cw = w * sub;
  const sky = biome === 'sky';
  const col = (x: number, y: number, sx: number, sy: number): [number, number, number] => {
    const ci = ((y * sub + sy) * cw + (x * sub + sx)) * 3;
    return [color[ci] / 255, color[ci + 1] / 255, color[ci + 2] / 255];
  };
  const cellCol = (i: number) => col(i % w, (i / w) | 0, 0, 0);

  // colour of the ground hidden under tree crowns: carried in from the nearest open ground, in shade
  const shadeCol = underColour(t, color, sub);
  const posts = extraPosts(t);

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const m = mats[i];
    const s = surf[i];
    const tree = m === M.tree || m === M.snag;

    // ── the surface of the cell ──
    for (let sy = 0; sy < sub; sy++) for (let sx = 0; sx < sub; sx++) {
      const px = x + (sx + 0.5) * step - ox + (rng() - 0.5) * jit;
      const pz = y + (sy + 0.5) * step - oz + (rng() - 0.5) * jit;
      let [r, g, b] = col(x, y, sx, sy);
      if (m === M.water || m === M.lava || m === M.ice || (m === M.deck && Number.isFinite(liquid[i]))) {
        const lv = liquid[i];
        const kind = m === M.lava ? 2 : m === M.ice ? 1 : 0;
        if (m !== M.deck) liq.push(px, lv, pz, r, g, b, kind);
        // the bed under it, dark and tinted by the water
        if (kind !== 2 && Number.isFinite(s)) {
          const k = m === M.deck ? 0.35 : 0.42;
          const [ur, ug, ub] = m === M.deck ? shadeCol[i] : [r, g, b];
          solid.push(px, s, pz, ur * k * 0.8, ug * k, ub * k * 1.05);
        } else if (kind === 2) {
          // lava glows from below as well
          solid.push(px, s, pz, r * 0.7, g * 0.35, b * 0.2);
        }
        if (m === M.deck) solid.push(px, deck[i], pz, r, g, b);
        continue;
      }
      if (m === M.deck) { if (Number.isFinite(s)) { const [ur, ug, ub] = shadeCol[i]; solid.push(px, s, pz, ur * 0.6, ug * 0.6, ub * 0.6); } solid.push(px, deck[i], pz, r, g, b); continue; }
      if (m === M.void) {
        if (sky) continue;
        solid.push(px, s, pz, r * 0.4, g * 0.4, b * 0.45);
        continue;
      }
      if (tree) { [r, g, b] = shadeCol[i]; }
      if (m === M.crystal) {
        // crystals: bright, saturated
        const top = s - ground[i];
        solid.push(px, s, pz, Math.min(1, r * 1.2), Math.min(1, g * 1.2), Math.min(1, b * 1.25));
        const layers = Math.ceil(top / 0.7);
        for (let l = 0; l < layers; l++) {
          const f = l / layers;
          if (rng() > 0.35 + 0.65 * (1 - f)) continue;
          solid.push(px + (rng() - 0.5) * step, ground[i] + f * top, pz + (rng() - 0.5) * step, r * (0.6 + 0.4 * f), g * (0.6 + 0.4 * f), b * (0.7 + 0.3 * f));
        }
        if (sx === 0 && sy === 0 && rng() < 0.12) { glow.push(px, s + 0.3, pz); glowColor.push(Math.min(1, r * 1.3), Math.min(1, g * 1.3), Math.min(1, b * 1.4)); }
        continue;
      }
      solid.push(px, s, pz, r, g, b);
      if (m === M.brush) {
        // undergrowth: a few strands rising out of the ground, darker at the foot
        const top = t.brushH * (0.45 + 0.55 * rng()) * (0.4 + 0.6 * Math.min(1, inner[i] / (0.35 * sq)));
        const nStr = 2;
        for (let k = 0; k < nStr; k++) {
          const f = (k + 0.5 + (rng() - 0.5) * 0.6) / nStr;
          const sh = 0.55 + 0.45 * f;
          solid.push(px + (rng() - 0.5) * step, s + f * top, pz + (rng() - 0.5) * step, r * sh, g * sh, b * sh);
        }
      }
    }

    if (m === M.lava && rng() < 0.05) { glow.push(x - ox + rng(), liquid[i] + 0.2, y - oz + rng()); glowColor.push(1, 0.45 + 0.3 * rng(), 0.1); }

    // ── cliff faces: wherever a neighbour's surface sits lower, fill the drop ──
    if (Number.isFinite(s) && m !== M.deck) {
      const [r, g, b] = tree ? shadeCol[i] : cellCol(i);
      const faceStep = 0.65;
      const nb: [number, number, number][] = [[x - 1, y, 0], [x + 1, y, 1], [x, y - 1, 2], [x, y + 1, 3]];
      for (const [nx, ny, dir] of nb) {
        let ns: number;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        ns = surf[j];
        if (mats[j] === M.deck) ns = Number.isFinite(liquid[j]) ? surf[j] : ground[j];
        if (!Number.isFinite(ns)) {
          // open sky below a floating island: the rock body hangs under it
          if (!sky) continue;
          ns = s - islandDepth(inner[i], sq, x, y);
        }
        const drop = s - ns;
        if (drop < 0.9) continue;
        const layers = Math.ceil(drop / faceStep);
        const ex = dir === 0 ? -0.5 : dir === 1 ? 0.5 : 0, ez = dir === 2 ? -0.5 : dir === 3 ? 0.5 : 0;
        const per = sub;
        for (let l = 0; l < layers; l++) {
          const f = (l + 0.5) / layers;
          const yy = ns + f * drop;
          // strata: bands of light and dark down the face, darker toward the foot
          const band = 0.8 + 0.2 * Math.sin(yy * 0.9 + hash2(x, y) * 2);
          const k = (0.45 + 0.45 * f) * band;
          for (let a = 0; a < per; a++) {
            const along = (a + 0.5) / per - 0.5 + (rng() - 0.5) * 0.3 / per;
            const px = x + 0.5 - ox + ex + (ez ? along : 0) + (rng() - 0.5) * 0.12;
            const pz = y + 0.5 - oz + ez + (ex ? along : 0) + (rng() - 0.5) * 0.12;
            solid.push(px, yy, pz, r * k, g * k, b * k);
          }
        }
      }
      // the underside of a floating island
      if (sky && m !== M.void && (x + y) % 2 === 0) {
        const d = islandDepth(inner[i] + (mats[i] === M.void ? 0 : nearVoid(t, i)), sq, x, y);
        solid.push(x + 0.5 - ox + (rng() - 0.5), s - d, y + 0.5 - oz + (rng() - 0.5), r * 0.35, g * 0.3, b * 0.3);
      }
    }

    // ── posts under decks: on a grid, plus one for any deck the grid misses ──
    if (m === M.deck && Number.isFinite(s) && (posts[i] || (x % 4 === 0 && y % 4 === 0))) {
      const [r, g, b] = cellCol(i);
      for (let yy = s; yy < deck[i]; yy += 0.4) solid.push(x + 0.5 - ox, yy, y + 0.5 - oz, r * 0.5, g * 0.45, b * 0.4);
    }

    // ── waterfalls: liquid stepping down to a lower liquid ──
    if (Number.isFinite(liquid[i]) && m !== M.lava) {
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        const lv2 = liquid[j];
        if (!Number.isFinite(lv2) || liquid[i] - lv2 < 0.8) continue;
        const drop = liquid[i] - lv2;
        const [r, g, b] = cellCol(i);
        const layers = Math.ceil(drop / 0.35);
        for (let l = 0; l < layers; l++) {
          for (let a = 0; a < 2; a++) {
            const px = (x + nx) / 2 + 0.5 - ox + (rng() - 0.5) * 0.9;
            const pz = (y + ny) / 2 + 0.5 - oz + (rng() - 0.5) * 0.9;
            const f = Math.min(1, 0.55 + 0.45 * rng());
            liq.push(px, lv2 + (l + rng()) / layers * drop, pz, Math.min(1, r * 0.4 + 0.6 * f), Math.min(1, g * 0.4 + 0.6 * f), Math.min(1, b * 0.4 + 0.62 * f), 3);
          }
        }
      }
    }

    // ── open sky: drifting cloud banks below the islands ──
    if (sky && m === M.void && (x * 7 + y * 13) % 3 === 0) {
      const c = fbm(x / (sq * 1.5), y / (sq * 1.5));
      if (c > 0.45) {
        const [r, g, b] = cellCol(i);
        const k = 0.85 + 0.3 * rng();
        liq.push(x + rng() - ox, t.base[i] - sq * (2.5 + 3 * rng() * (c - 0.3)), y + rng() - oz, Math.min(1, r * k + 0.1), Math.min(1, g * k + 0.1), Math.min(1, b * k + 0.1), 4);
      }
    }
  }

  // ── trees: crowns and trunks ──
  const crownBuf = new Float32Array(crowns.length * 4);
  crowns.forEach((c, k) => {
    crownBuf[k * 4] = c.cx - ox; crownBuf[k * 4 + 1] = c.base; crownBuf[k * 4 + 2] = c.cy - oz; crownBuf[k * 4 + 3] = c.r;
  });
  // how far each tree cell lies inside its own crown's patch, so crowns that share a canopy
  // round off where they meet (a lumpy canopy of separate trees, not one flat-topped block)
  const inPatch = patchDepth(crown, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const k = crown[i];
    if (k < 0) continue;
    const c = crowns[k];
    for (let sy = 0; sy < sub; sy++) for (let sx = 0; sx < sub; sx++) {
      const gx = x + (sx + 0.5) * step, gy = y + (sy + 0.5) * step;
      const d = Math.hypot(gx - c.cx, gy - c.cy);
      const u = Math.max(Math.min(1, d / (c.r + 0.6)), 1 - Math.min(1, (inPatch[i] + 0.5) / Math.max(1.5, 0.5 * (c.r + 0.6))));
      const [r, g, b] = col(x, y, sx, sy);
      const px = gx - ox + (rng() - 0.5) * jit, pz = gy - oz + (rng() - 0.5) * jit;
      if (c.snag) {
        // bare branches: the drawn branch fans out from the trunk and up to its tip
        const lum = r * 0.3 + g * 0.59 + b * 0.11;
        if (lum > 0.55 && rng() < 0.7) continue;
        const yTop = c.base + c.half * (0.3 + 0.9 * u);
        // a continuous branch from the trunk out to the tip, never a loose bead in the air
        const len = Math.hypot(px - (c.cx - ox), yTop - c.base, pz - (c.cy - oz));
        const nb = Math.max(3, Math.ceil(len / 0.7));
        for (let l = 0; l < nb; l++) {
          const f = (l + 1) / nb;
          solid.push(c.cx - ox + (px - (c.cx - ox)) * f, c.base - c.half * 0.2 + (yTop - c.base + c.half * 0.2) * f, c.cy - oz + (pz - (c.cy - oz)) * f, r * (0.6 + 0.4 * f), g * (0.6 + 0.4 * f), b * (0.6 + 0.4 * f));
        }
        continue;
      }
      const lump = 0.88 + 0.24 * vnoise(gx / (sq * 0.45) + k, gy / (sq * 0.45));
      const [top, bot] = crownAt(c, u, k, lump);
      can.push(px, top, pz, r, g, b, k);
      // where the crown's surface is steep (a pine's flanks, a dome's rim) one bead per sample
      // leaves gaps up the slope: fill down to where the next sample out begins
      const next = crownAt(c, Math.min(1, u + step / (c.r + 0.6)), k, lump)[0];
      const fall = top - Math.max(next, bot);
      for (let f = 0.8; f < fall; f += 0.8) can.push(px + (rng() - 0.5) * step, top - f, pz + (rng() - 0.5) * step, r * 0.85, g * 0.85, b * 0.85, k);
      // underside and a thin shell between, so a crown reads as a volume from the side
      if ((sx + sy) % 2 === 0) can.push(px, bot, pz, r * 0.42, g * 0.42, b * 0.42, k);
      // the crown's sides: a full curtain at its rim, and wherever a neighbouring crown or open
      // ground clips it, so the top never hangs as a lid over nothing
      const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || crown[i - 1] !== k || crown[i + 1] !== k || crown[i - w] !== k || crown[i + w] !== k;
      const curtain = (edge || u > 0.72) && sx === 0 && sy === 0;
      const shell = curtain ? Math.max(3, Math.ceil((top - bot) / 0.9)) : u > 0.72 ? 1 : u > 0.45 ? 1 : 0;
      for (let l = 0; l < shell; l++) {
        const f = (l + 0.5 + (rng() - 0.5) * 0.5) / shell;
        const sh = 0.5 + 0.4 * f;
        can.push(px + (rng() - 0.5) * 0.4, bot + (top - bot) * f, pz + (rng() - 0.5) * 0.4, r * sh, g * sh, b * sh, k);
      }
    }
  }
  // trunks
  const trunkCol = style === 'cap' ? [0.78, 0.72, 0.66] : style === 'palm' ? [0.42, 0.32, 0.2] : biome === 'snow' ? [0.32, 0.24, 0.18] : biome === 'dead' || biome === 'volcanic' ? [0.16, 0.13, 0.12] : biome === 'blossom' ? [0.3, 0.2, 0.17] : [0.27, 0.19, 0.12];
  for (const c of crowns) {
    const tr = Math.max(0.6, Math.min(sq * 0.22, c.r * 0.16));
    const top = c.snag ? c.base + c.half * 0.4 : style === 'cap' ? c.mid + c.half * 0.9 : style === 'cone' ? c.base + c.half * 0.4 : c.mid;
    const ring = Math.max(5, Math.round(tr * 4));
    for (let yy = c.ground - 0.3; yy < top; yy += 0.45) {
      for (let a = 0; a < ring; a++) {
        const ang = (a / ring) * Math.PI * 2 + rng() * 0.5;
        const rr = tr * (1 + 0.25 * Math.max(0, 1 - (yy - c.ground) / sq));
        const sh = 0.7 + 0.5 * Math.max(0, Math.cos(ang - 2.2));
        solid.push(c.cx - ox + Math.cos(ang) * rr, yy, c.cy - oz + Math.sin(ang) * rr, trunkCol[0] * sh, trunkCol[1] * sh, trunkCol[2] * sh);
      }
    }
  }

  dropFloating(t, [solid, can], sky);
  return { solid: solid.done(), liquid: liq.done(), canopy: can.done(), crowns: crownBuf, glow: new Float32Array(glow), glowColor: new Float32Array(glowColor) };
}

/**
 * Decks the 4-cell post grid misses (small docks, narrow bridges) get posts of their own:
 * one at the middle of the deck, and one at each end of a long thin span.
 */
function extraPosts(t: TerrainShape) {
  const { w, h, mats, surf } = t;
  const out = new Uint8Array(w * h);
  const seen = new Uint8Array(w * h);
  for (let s0 = 0; s0 < w * h; s0++) {
    if (mats[s0] !== M.deck || seen[s0]) continue;
    const comp: number[] = [];
    const st = [s0]; seen[s0] = 1;
    while (st.length) {
      const i = st.pop()!; comp.push(i);
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !seen[j] && mats[j] === M.deck) { seen[j] = 1; st.push(j); }
      }
    }
    const held = comp.filter((i) => Number.isFinite(surf[i]));
    if (!held.length) continue; // over open sky: nothing to stand on
    if (held.some((i) => (i % w) % 4 === 0 && (((i / w) | 0) % 4) === 0)) continue;
    let cx = 0, cy = 0;
    for (const i of held) { cx += i % w; cy += (i / w) | 0; }
    cx /= held.length; cy /= held.length;
    const near = (tx: number, ty: number) => held.reduce((b, i) => (Math.hypot((i % w) - tx, ((i / w) | 0) - ty) < Math.hypot((b % w) - tx, ((b / w) | 0) - ty) ? i : b), held[0]);
    out[near(cx, cy)] = 1;
    // the two cells furthest apart, for a long span
    const a = held.reduce((b, i) => (Math.hypot((i % w) - cx, ((i / w) | 0) - cy) > Math.hypot((b % w) - cx, ((b / w) | 0) - cy) ? i : b), held[0]);
    const z = held.reduce((b, i) => (Math.hypot((i % w) - (a % w), ((i / w) | 0) - ((a / w) | 0)) > Math.hypot((b % w) - (a % w), ((b / w) | 0) - ((a / w) | 0)) ? i : b), held[0]);
    if (Math.hypot((a % w) - (z % w), ((a / w) | 0) - ((z / w) | 0)) > 6) { out[a] = 1; out[z] = 1; }
  }
  return out;
}

/**
 * The last word on floating: voxelize every solid and canopy bead (a cell across, a cell tall,
 * about a bead's drawn size), flood-fill from the lowest voxel of each column (the ground, a
 * river bed, a chasm floor; over open sky an island's own underside) through voxels that
 * touch, and drop any bead the fill never reaches: it would hang in the air with nothing
 * under it. Returns how many were dropped.
 */
export function dropFloating(t: TerrainShape, bufs: Buf[], sky: boolean) {
  const { w, h } = t;
  const ox = w / 2, oz = h / 2;
  let lo = Infinity, hi = -Infinity;
  for (const b of bufs) for (let i = 1; i < b.pos.length; i += 3) { const y = b.pos[i]; if (y < lo) lo = y; if (y > hi) hi = y; }
  if (!Number.isFinite(lo)) return 0;
  const ny = Math.floor(hi - lo) + 2;
  const vox = (b: Buf, i: number) => {
    const vx = Math.floor(b.pos[i * 3] + ox), vz = Math.floor(b.pos[i * 3 + 2] + oz);
    if (vx < 0 || vz < 0 || vx >= w || vz >= h) return -1;
    return (vz * w + vx) * ny + Math.floor(b.pos[i * 3 + 1] - lo);
  };
  // 1 = occupied, 2 = reached
  const grid = new Uint8Array(w * h * ny);
  let occupied = 0;
  for (const b of bufs) for (let i = 0; i < b.rand.length; i++) { const v = vox(b, i); if (v >= 0 && !grid[v]) { grid[v] = 1; occupied++; } }
  const q = new Int32Array(occupied);
  let qh = 0, qt = 0;
  for (let c = 0; c < w * h; c++) {
    if (sky && t.mats[c] === M.void) continue;
    for (let y = 0; y < ny; y++) if (grid[c * ny + y]) { grid[c * ny + y] = 2; q[qt++] = c * ny + y; break; }
  }
  while (qh < qt) {
    const v = q[qh++];
    const y = v % ny, c = (v - y) / ny, x = c % w, z = (c / w) | 0;
    for (let dz = -1; dz <= 1; dz++) {
      const zz = z + dz;
      if (zz < 0 || zz >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const base = (zz * w + xx) * ny;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= ny) continue;
          const u = base + yy;
          if (grid[u] === 1) { grid[u] = 2; q[qt++] = u; }
        }
      }
    }
  }
  let dropped = 0;
  for (const b of bufs) {
    const flag = new Uint8Array(b.rand.length);
    for (let i = 0; i < flag.length; i++) { const v = vox(b, i); flag[i] = v < 0 || grid[v] === 2 ? 1 : 0; if (!flag[i]) dropped++; }
    b.keep(flag);
  }
  return dropped;
}

/** chamfer distance from each crown cell to the edge of its crown's patch (0 on the edge) */
function patchDepth(crown: Int32Array, w: number, h: number) {
  const n = w * h;
  const d = new Float32Array(n).fill(Infinity);
  const heap = new MinHeap();
  for (let i = 0; i < n; i++) {
    const k = crown[i];
    if (k < 0) continue;
    const x = i % w, y = (i / w) | 0;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || crown[i - 1] !== k || crown[i + 1] !== k || crown[i - w] !== k || crown[i + w] !== k) { d[i] = 0; heap.push(0, i); }
  }
  while (heap.size) {
    const [c, i] = heap.pop();
    if (c > d[i]) continue;
    const x = i % w, y = (i / w) | 0, k = crown[i];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (crown[j] !== k) continue;
      const nc = c + (dx && dy ? Math.SQRT2 : 1);
      if (nc < d[j]) { d[j] = nc; heap.push(nc, j); }
    }
  }
  return d;
}

/** top and underside of a crown at relative distance u (0 centre, 1 rim) from its middle */
function crownAt(c: Crown, u: number, k: number, lump: number): [number, number] {
  const tt = Math.sqrt(Math.max(0, 1 - u * u));
  const style = crownStyle;
  if (style === 'cone') {
    // pines: tiered cones from just above the ground to a point
    const H = c.half * 3.2, tier = 0.82 + 0.18 * ((u * 4.5 + k * 0.37) % 1);
    return [c.base - c.half * 0.4 + H * Math.pow(1 - u, 1.15) * tier, c.base - c.half * 0.4 + H * 0.04];
  }
  if (style === 'cap') {
    // giant mushrooms: a thin domed cap on a tall stalk
    const top = c.mid + c.half * 0.8 + c.half * 0.45 * tt * lump;
    return [top, top - c.half * (0.12 + 0.3 * tt)];
  }
  if (style === 'palm') {
    // palms: fronds fanning out flat and drooping at the tips
    const top = c.mid + c.half * (0.35 * (1 - u * u) - 0.75 * u * u) * lump;
    return [top, top - c.half * 0.18];
  }
  return [c.mid + c.half * tt * lump, c.mid - c.half * 0.55 * tt];
}
let crownStyle: NonNullable<TerrainSpec['crown']> = 'round';

function islandDepth(d: number, sq: number, x: number, y: number) {
  return sq * (0.6 + 2.2 * Math.sqrt(Math.min(1, d / (sq * 3)))) * (0.8 + 0.4 * hash2(x * 0.37, y * 0.37));
}

/** distance from a land cell to the open sky, cached on the shape */
function nearVoid(t: TerrainShape, i: number) {
  const tt = t as TerrainShape & { _land?: Float32Array };
  if (!tt._land) {
    const mk = new Uint8Array(t.mats.length);
    for (let k = 0; k < mk.length; k++) mk[k] = t.mats[k] === M.void ? 0 : 1;
    tt._land = distance(mk, t.w, t.h);
  }
  return tt._land[i] - t.inner[i];
}

/** ground colour under tree crowns: the nearest open ground's colour, shaded */
function underColour(t: TerrainShape, color: Uint8Array | Uint8ClampedArray, sub: number): [number, number, number][] {
  const { w, h, mats } = t;
  const n = w * h;
  const out: [number, number, number][] = new Array(n);
  const q = new Int32Array(n);
  const src = new Int32Array(n).fill(-1);
  let qh = 0, qt = 0;
  const hidden = (m: number) => m === M.tree || m === M.snag || m === M.deck;
  for (let i = 0; i < n; i++) if (!hidden(mats[i]) && mats[i] !== M.void) { src[i] = i; q[qt++] = i; }
  while (qh < qt) {
    const i = q[qh++], x = i % w, y = (i / w) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j >= 0 && src[j] < 0) { src[j] = src[i]; q[qt++] = j; }
    }
  }
  const cw = w * sub;
  for (let i = 0; i < n; i++) {
    const s = src[i] < 0 ? i : src[i];
    const ci = (((s / w) | 0) * sub * cw + (s % w) * sub) * 3;
    const k = hidden(mats[i]) ? 0.55 : 1;
    out[i] = [(color[ci] / 255) * k, (color[ci + 1] / 255) * k, (color[ci + 2] / 255) * k];
  }
  return out;
}
