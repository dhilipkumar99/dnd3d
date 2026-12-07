// A thick forest around the board, made of particles like the map itself: a mossy
// forest floor that rises into low hills, conifers and broadleaf trees, and
// undergrowth. Units are grid cells, the board spans x in [-w/2, w/2], z in [-h/2, h/2].

export interface ForestPoints {
  position: Float32Array;
  color: Float32Array;
  /** world point size */
  size: Float32Array;
  rand: Float32Array;
  /** tree canopy centre (for the camera cutaway); y < -1e3 means never cut */
  anchor: Float32Array;
  count: number;
}

export function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export const fbm = (x: number, y: number) => vnoise(x, y) * 0.55 + vnoise(x * 2.1, y * 2.1) * 0.3 + vnoise(x * 4.3, y * 4.3) * 0.15;

export class Out {
  pos: number[] = []; col: number[] = []; size: number[] = []; rand: number[] = []; anc: number[] = [];
  constructor(private rng: () => number) {}
  push(x: number, y: number, z: number, r: number, g: number, b: number, s: number, a: [number, number, number]) {
    this.pos.push(x, y, z); this.col.push(r, g, b); this.size.push(s); this.rand.push(this.rng()); this.anc.push(a[0], a[1], a[2]);
  }
}

export const NEVER: [number, number, number] = [0, -1e4, 0];


/** what surrounds an outdoor map: ground colour, which trees and how many */
export interface ForestLook {
  /** colour of the surrounding ground, and of the board's own border it blends out of */
  floor: [number, number, number];
  edge?: [number, number, number];
  /** tree density (1 = the default forest), share of conifers, leaf tint, undergrowth density */
  trees: number;
  conifer: number;
  leaf: [number, number, number];
  bush: number;
  /** height of the hills, relative to the default */
  hills: number;
  /** snow dusting the conifers */
  snow?: boolean;
  /** open sea all round; open sky with clouds below */
  sea?: boolean;
  sky?: boolean;
}

export const LOOKS: Record<string, ForestLook> = {
  forest: { floor: [0.15, 0.24, 0.1], trees: 1, conifer: 0.62, leaf: [1, 1, 1], bush: 1, hills: 1 },
  autumn: { floor: [0.27, 0.2, 0.1], trees: 1, conifer: 0.25, leaf: [2.5, 1.15, 0.6], bush: 1, hills: 1 },
  blossom: { floor: [0.2, 0.27, 0.12], trees: 0.8, conifer: 0.15, leaf: [3, 1.3, 2.6], bush: 0.8, hills: 0.8 },
  jungle: { floor: [0.1, 0.22, 0.08], trees: 1.3, conifer: 0, leaf: [0.85, 1.25, 0.8], bush: 1.6, hills: 1.1 },
  snow: { floor: [0.78, 0.83, 0.9], trees: 0.75, conifer: 0.95, leaf: [0.9, 1, 1.1], bush: 0.3, hills: 1.4, snow: true },
  desert: { floor: [0.78, 0.6, 0.36], trees: 0.05, conifer: 0, leaf: [1, 1.1, 0.8], bush: 0.15, hills: 0.7 },
  badlands: { floor: [0.6, 0.36, 0.22], trees: 0.06, conifer: 0.4, leaf: [1.1, 1, 0.8], bush: 0.2, hills: 1.8 },
  sea: { floor: [0.12, 0.38, 0.5], trees: 0, conifer: 0, leaf: [1, 1, 1], bush: 0, hills: 0, sea: true },
  sky: { floor: [0.75, 0.85, 0.95], trees: 0, conifer: 0, leaf: [1, 1, 1], bush: 0, hills: 0, sky: true },
  volcanic: { floor: [0.13, 0.11, 0.1], trees: 0.15, conifer: 0.3, leaf: [0.6, 0.45, 0.4], bush: 0.1, hills: 1.6 },
  swamp: { floor: [0.13, 0.17, 0.1], trees: 0.85, conifer: 0.1, leaf: [0.85, 0.95, 0.65], bush: 1.4, hills: 0.4 },
  dead: { floor: [0.13, 0.14, 0.1], trees: 0.8, conifer: 0.4, leaf: [0.7, 0.65, 0.75], bush: 0.7, hills: 0.9 },
  fey: { floor: [0.12, 0.2, 0.18], trees: 1, conifer: 0.2, leaf: [0.8, 0.9, 1.6], bush: 1.2, hills: 0.9 },
  cave: { floor: [0.2, 0.17, 0.25], trees: 0, conifer: 0, leaf: [1, 1, 1], bush: 0, hills: 2.4 },
  moor: { floor: [0.25, 0.22, 0.15], trees: 0.2, conifer: 0.7, leaf: [1, 0.95, 0.8], bush: 1.3, hills: 1.2 },
};

const SUN = [-0.45, 0.75, 0.48];

/**
 * Bead size for trees and buildings in the surroundings: fine next to the board, coarser
 * with distance where the fog hides the detail. Trees and the city's houses share it.
 */
export const beadSpacing = (sq: number, far: number) => sq * 0.11 * Math.pow(far, 1.35);
export const beadSize = (sq: number, far: number) => beadSpacing(sq, far) * 1.15;
/** how many more beads a tree needs at the fine size to stay as solid as it was at the old one */
const fill = (sq: number, far: number, ps: number) => Math.pow((sq * 0.33 * Math.min(1.8, far)) / ps, 2) * 0.55;

/** a conifer of tiered cones on a short trunk; far > 1 makes it coarser */
export function pushConifer(out: Out, rng: () => number, x: number, gy: number, z: number, sq: number, far: number, lf: number[], snow = false) {
  const ps = beadSize(sq, far);
  const thin = fill(sq, far, ps) / Math.min(2.2, far * far);
  const H = sq * (8 + rng() * 7);
  const Rb = H * (0.22 + rng() * 0.06);
  const c0 = H * (0.12 + rng() * 0.06);
  const anchor: [number, number, number] = [x, gy + H * 0.55, z];
  const hue = rng();
  const n = Math.floor((520 + H * 4) * thin);
  for (let i = 0; i < n; i++) {
    const t = Math.pow(rng(), 0.8);
    const y = c0 + t * (H - c0);
    const tier = 0.72 + 0.28 * ((t * (5 + hue * 2)) % 1);
    const rad = Rb * (1 - t) * tier;
    const a = rng() * Math.PI * 2;
    const rr = rad * Math.sqrt(0.55 + 0.45 * rng());
    const px = Math.cos(a) * rr, pz = Math.sin(a) * rr;
    const lit = 0.55 + 0.45 * Math.max(0, (Math.cos(a) * SUN[0] + Math.sin(a) * SUN[2]) * 0.7 + SUN[1] * t * 0.6);
    const inner = rr / Math.max(rad, 1e-3);
    const g = (0.16 + 0.08 * hue) * lit * (0.6 + 0.4 * inner);
    if (snow && rng() < 0.4 + 0.3 * lit - 0.3) { const sn = 0.6 + 0.35 * lit; out.push(x + px, gy + y + sq * 0.1, z + pz, sn * 0.92, sn * 0.95, sn, ps, anchor); continue; }
    out.push(x + px, gy + y, z + pz, g * 0.42 * lf[0], g * lf[1], g * (0.55 + 0.2 * hue) * lf[2], ps, anchor);
  }
  const tn = Math.floor(24 * thin) + 4;
  for (let i = 0; i < tn; i++) {
    const y = rng() * c0 * 1.3, a = rng() * Math.PI * 2, r = sq * 0.22;
    out.push(x + Math.cos(a) * r, gy + y, z + Math.sin(a) * r, 0.2, 0.13, 0.08, ps * 0.8, anchor);
  }
}

/** a broadleaf tree: a few clustered crown blobs on a trunk */
export function pushBroadleaf(out: Out, rng: () => number, x: number, gy: number, z: number, sq: number, far: number, lf: number[]) {
  const ps = beadSize(sq, far);
  const thin = fill(sq, far, ps) / Math.min(2.2, far * far);
  const H = sq * (6 + rng() * 5);
  const crownY = H * 0.68;
  const anchor: [number, number, number] = [x, gy + crownY, z];
  const blobs = 3 + Math.floor(rng() * 4);
  const tint = rng();
  const n = Math.floor((560 + H * 4) * thin);
  const bl: [number, number, number, number][] = [];
  for (let b = 0; b < blobs; b++) {
    const a = rng() * Math.PI * 2, r = sq * (0.4 + rng() * 1.4);
    bl.push([Math.cos(a) * r, crownY + (rng() - 0.3) * sq * 1.6, Math.sin(a) * r, sq * (1.5 + rng() * 1.4)]);
  }
  for (let i = 0; i < n; i++) {
    const b = bl[Math.floor(rng() * blobs)];
    const u = rng() * 2 - 1, a = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const nx = s * Math.cos(a), ny = u, nz = s * Math.sin(a);
    const depth = 0.7 + 0.3 * Math.sqrt(rng());
    const px = b[0] + nx * b[3] * depth, py = b[1] + ny * b[3] * 0.8 * depth, pz = b[2] + nz * b[3] * depth;
    const lit = 0.5 + 0.5 * Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2]);
    const g = (0.2 + 0.08 * tint) * lit * (0.7 + 0.3 * depth);
    out.push(x + px, gy + py, z + pz, Math.min(1, g * (0.5 + 0.25 * tint) * lf[0]), Math.min(1, g * lf[1]), Math.min(1, g * 0.35 * lf[2]), ps * 1.05, anchor);
  }
  const tn = Math.floor(40 * thin) + 6;
  for (let i = 0; i < tn; i++) {
    const y = rng() * crownY, a = rng() * Math.PI * 2, r = sq * 0.3 * (1 - (y / crownY) * 0.4);
    out.push(x + Math.cos(a) * r, gy + y, z + Math.sin(a) * r, 0.24, 0.16, 0.1, ps * 0.85, anchor);
  }
}

export function buildForest(w: number, h: number, square: number, seed = 7, look?: ForestLook): ForestPoints {
  const rng = mulberry32(seed);
  const out = new Out(rng);
  const span = Math.max(w, h);
  const R = span * 1.6;
  const hx = w / 2, hz = h / 2;
  const sq = square;
  /** distance outside the board rectangle */
  const outside = (x: number, z: number) => Math.hypot(Math.max(0, Math.abs(x) - hx), Math.max(0, Math.abs(z) - hz));
  const ground = (x: number, z: number) => {
    const d = outside(x, z);
    const hill = Math.pow(Math.min(1, Math.max(0, (d - span * 0.12) / (R - span * 0.3))), 1.6) * sq * 9 * (look?.hills ?? 1);
    if (look?.sea) return -0.9;
    return -0.6 + hill + (fbm(x / (sq * 6), z / (sq * 6)) - 0.5) * sq * 0.9 * Math.min(1, d / (sq * 3));
  };

  // ── forest floor: dense at the board's edge, coarser further out ──
  const base = 1.6;
  for (let z = -R; z <= R; z += base) for (let x = -R; x <= R; x += base) {
    const jx = x + (rng() - 0.5) * base, jz = z + (rng() - 0.5) * base;
    const r = Math.hypot(jx, jz);
    if (r > R) continue;
    const d = outside(jx, jz);
    if (d <= 0.2) continue;
    const s = base * (1 + d / (span * 0.35));
    if (rng() > (base / s) ** 2) continue;
    const n = fbm(jx / (sq * 3), jz / (sq * 3));
    const moss = fbm(jx / (sq * 1.1) + 9, jz / (sq * 1.1));
    // moss greens, leaf litter browns, darker in hollows
    let cr = 0.1 + 0.1 * n, cg = 0.17 + 0.14 * moss, cb = 0.08 + 0.04 * n;
    if (moss < 0.42) { cr = 0.2 + 0.08 * n; cg = 0.15 + 0.06 * n; cb = 0.08; }
    if (look) {
      // the biome's ground, mottled, blending out of the board's own border colour
      const v = 0.8 + 0.4 * n + 0.15 * (moss - 0.5);
      let [fr, fg, fb] = look.floor;
      if (look.sea) { const wv = 0.85 + 0.3 * moss; fr *= wv; fg *= wv; fb *= wv; }
      const e = look.edge;
      const b = e ? Math.max(0, 1 - d / (sq * 7)) : 0;
      cr = (fr * v) * (1 - b) + (e ? e[0] * b : 0);
      cg = (fg * v) * (1 - b) + (e ? e[1] * b : 0);
      cb = (fb * v) * (1 - b) + (e ? e[2] * b : 0);
    }
    const k = 0.75 + 0.35 * rng();
    if (look?.sky) {
      // no ground: a sea of cloud far below the islands
      if (rng() < 0.85 || n < 0.42) continue;
      out.push(jx, -span * 0.55 + (n - 0.5) * sq * 6, jz, cr * k, cg * k, cb * k, s * 2, NEVER);
      continue;
    }
    out.push(jx, ground(jx, jz), jz, cr * k, cg * k, cb * k, s * 1.35, NEVER);
  }

  // ── trees: Poisson-ish scatter in the band around the board ──
  const trees: [number, number, number][] = [];
  const minGap = sq * 2.4;
  const cell = minGap;
  const grid = new Map<string, number[]>();
  const key = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  for (let tries = 0; tries < 60000; tries++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * R;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const d = outside(x, z);
    if (d < sq * 1.2) continue;
    // a ragged tree line: thinner close to the board, solid further out
    const want = Math.min(1, (d - sq * 1.2) / (sq * 5)) * (0.55 + 0.45 * fbm(x / (sq * 8), z / (sq * 8)));
    if (rng() > want) continue;
    const gap = minGap * (1 + d / (span * 1.2));
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    let ok = true;
    const reach = Math.ceil(gap / cell);
    for (let dz = -reach; dz <= reach && ok; dz++) for (let dx = -reach; dx <= reach && ok; dx++) {
      const list = grid.get(`${cx + dx},${cz + dz}`);
      if (list) for (const ti of list) {
        const t = trees[ti];
        if (Math.hypot(t[0] - x, t[1] - z) < gap) { ok = false; break; }
      }
    }
    if (!ok) continue;
    const k = key(x, z);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(trees.length);
    trees.push([x, z, 1 + d / (span * 0.9)]);
  }

  for (const [x, z, far] of trees) {
    // sparse biomes thin the tree line after placement (rejection alone saturates over many tries)
    if (look && look.trees < 1 && rng() > look.trees) continue;
    const gy = ground(x, z);
    const conifer = rng() < (look?.conifer ?? 0.62);
    const lf = look?.leaf ?? [1, 1, 1];
    if (conifer) pushConifer(out, rng, x, gy, z, sq, far, lf, !!look?.snow);
    else pushBroadleaf(out, rng, x, gy, z, sq, far, lf);
  }

  // ── undergrowth: bushes and ferns between the trees and along the board's edge ──
  const bushes = Math.round(1400 * (look?.bush ?? 1));
  for (let tries = 0, made = 0; tries < 20000 && made < bushes; tries++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * R * 0.85;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const d = outside(x, z);
    if (d < sq * 0.4) continue;
    made++;
    const gy = ground(x, z);
    const br = sq * (0.4 + rng() * 0.8);
    const tint = rng();
    const n = Math.floor(30 + br * 4);
    for (let i = 0; i < n; i++) {
      const u = rng(), aa = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      const px = s * Math.cos(aa) * br, py = u * br * 0.75, pz = s * Math.sin(aa) * br;
      const g = (0.16 + 0.12 * tint) * (0.6 + 0.4 * u);
      const bl = look?.leaf ?? [1, 1, 1];
      out.push(x + px, gy + py, z + pz, Math.min(1, g * (0.55 + 0.3 * tint) * bl[0]), Math.min(1, g * bl[1]), Math.min(1, g * 0.4 * bl[2]), sq * 0.3, NEVER);
    }
  }

  return finish(out);
}

export function finish(out: Out): ForestPoints {
  return {
    position: new Float32Array(out.pos), color: new Float32Array(out.col), size: new Float32Array(out.size),
    rand: new Float32Array(out.rand), anchor: new Float32Array(out.anc), count: out.size.length,
  };
}
