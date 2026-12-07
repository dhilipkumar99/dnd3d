// Other surroundings for the board, in the same particles as the forest: a medieval city
// of three-storey timber houses, a medieval town of one- and two-storey cottages with
// gardens and fields, an open grassy field and an open snowy field. The board sits in the
// middle (x in [-w/2, w/2], z in [-h/2, h/2], units are grid cells). Every building and
// tree carries an anchor, so the forest shader cuts it away when it would hide the board.

import { fbm, finish, mulberry32, NEVER, Out, pushBroadleaf, pushConifer, type ForestPoints } from './forest';

export type Surround = 'default' | 'city' | 'town' | 'grass' | 'snow';

export const SURROUNDS: { id: Surround; label: string }[] = [
  { id: 'default', label: 'Default' },
  { id: 'city', label: 'Medieval city' },
  { id: 'town', label: 'Medieval town' },
  { id: 'grass', label: 'Grassy field' },
  { id: 'snow', label: 'Snowy field' },
];

type RGB = [number, number, number];
const SUN: RGB = [-0.45, 0.75, 0.48];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const frac = (v: number) => v - Math.floor(v);
function hash3(a: number, b: number, c: number) {
  const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

interface Ctx {
  out: Out;
  rng: () => number;
  sq: number;
  span: number;
  R: number;
  outside: (x: number, z: number) => number;
  ground: (x: number, z: number) => number;
  /** how coarse things get with distance from the board: 1 at the edge, up to 2.2 */
  far: (x: number, z: number) => number;
}

// ───────────────────────────── houses ─────────────────────────────

interface House {
  x0: number; z0: number; x1: number; z1: number;
  storeys: number;
  /** storey height */
  sh: number;
  /** ridge runs along x (gables face ±x), else along z */
  ridgeX: boolean;
  roof: RGB;
  roofKind: 'tile' | 'slate' | 'thatch';
  plaster: RGB;
  /** the ground storey is stone */
  stone: boolean;
  /** the side with the front door: 0 -z, 1 +z, 2 -x, 3 +x */
  door: number;
  /** how far each upper storey overhangs the one below */
  jetty: number;
  chimney: boolean;
  /** roof rise over half the span */
  pitch: number;
  id: number;
  /** sides pressed against a neighbour (party walls), never seen, so not drawn */
  hide?: number[];
}

const TIMBER: RGB = [0.2, 0.13, 0.08];
const STONE: RGB = [0.46, 0.43, 0.39];
const GLASS: RGB = [0.05, 0.055, 0.07];
const LAMP: RGB = [1.0, 0.7, 0.32];

/**
 * Bead spacing for buildings: fine next to the board, coarser with distance where fog
 * hides the detail anyway.
 */
const BEAD = 0.11;
const beadSpacing = (sq: number, far: number) => sq * BEAD * Math.pow(far, 1.35);

/** colour of a point on a house wall; u runs along the wall, y is height above the house's ground */
function wallColor(h: House, side: number, s: number, u: number, L: number, y: number, door: boolean, sq: number): { c: RGB; glow: boolean } {
  const v = y / h.sh - s; // 0..1 within storey s (negative under the ground storey)
  const np = Math.max(1, Math.round(L / (sq * 1.3)));
  const pu = (u / L) * np, fu = frac(pu), panel = Math.min(np - 1, Math.floor(pu));
  const win = np < 3 || panel % 2 === 1 || np === panel + 1 && np % 2 === 0;
  const n = hash3(h.id, Math.floor(u / (sq * 0.25)), Math.floor(y / (sq * 0.25)));
  // front door, in the middle panel of the ground storey
  if (s === 0 && door && panel === Math.floor(np / 2) && fu > 0.22 && fu < 0.78 && v < 0.72) {
    if (fu < 0.28 || fu > 0.72 || v > 0.66) return { c: TIMBER, glow: false };
    return { c: [0.24 + 0.04 * n, 0.14, 0.08], glow: false };
  }
  // windows
  if (win && fu > 0.26 && fu < 0.74 && v > 0.3 && v < 0.8) {
    if (fu < 0.31 || fu > 0.69 || v < 0.35 || v > 0.75) return { c: TIMBER, glow: false };
    const lit = hash3(h.id, side * 31 + panel, s) < 0.3;
    return lit ? { c: LAMP, glow: true } : { c: GLASS, glow: false };
  }
  if (s === 0 && h.stone || v < 0) {
    // coursed stone: staggered blocks with dark mortar
    const row = Math.floor(y / (sq * 0.36));
    const bu = frac(u / (sq * 0.72) + (row % 2) * 0.5), bv = frac(y / (sq * 0.36));
    const k = (bu < 0.07 || bv < 0.1 ? 0.6 : 0.9 + 0.2 * hash3(h.id, row, Math.floor(u / (sq * 0.72) + (row % 2) * 0.5)));
    return { c: [STONE[0] * k, STONE[1] * k, STONE[2] * k], glow: false };
  }
  // timber framing: corner posts, studs, sill and head beams, braces in the blank panels
  if (fu < 0.07 || fu > 0.93 || v < 0.06 || v > 0.93) return { c: TIMBER, glow: false };
  if (!win && Math.abs(fu - (0.08 + v * 0.84)) < 0.07) return { c: TIMBER, glow: false };
  const k = 0.88 + 0.12 * n;
  return { c: [h.plaster[0] * k, h.plaster[1] * k, h.plaster[2] * k], glow: false };
}

function shade(nx: number, ny: number, nz: number) {
  const l = Math.hypot(nx, ny, nz) || 1;
  return 0.5 + 0.65 * Math.max(0, (nx * SUN[0] + ny * SUN[1] + nz * SUN[2]) / l);
}

function pushHouse(c: Ctx, h: House) {
  const { out, rng, sq } = c;
  const cx = (h.x0 + h.x1) / 2, cz = (h.z0 + h.z1) / 2;
  const far = c.far(cx, cz);
  const sp = beadSpacing(sq, far);
  const ps = sp * 1.15;
  const gy = Math.min(c.ground(h.x0, h.z0), c.ground(h.x1, h.z0), c.ground(h.x0, h.z1), c.ground(h.x1, h.z1), c.ground(cx, cz));
  const sink = sq * 0.5;
  const top = h.storeys * h.sh;
  const e = h.jetty * (h.storeys - 1);
  const anchor: [number, number, number] = [cx, gy + top * 0.6, cz];
  const put = (x: number, y: number, z: number, col: RGB, k: number, glow = false) => {
    const m = glow ? 1 : k;
    out.push(x, gy + y, z, Math.min(1, col[0] * m), Math.min(1, col[1] * m), Math.min(1, col[2] * m), ps, anchor);
  };
  const jit = () => (rng() - 0.5) * sp * 0.7;

  // walls, storey by storey, each upper storey overhanging the one below
  for (let s = 0; s < h.storeys; s++) {
    const o = h.jetty * s;
    const x0 = h.x0 - o, x1 = h.x1 + o, z0 = h.z0 - o, z1 = h.z1 + o;
    const y0 = s === 0 ? -sink : s * h.sh, y1 = (s + 1) * h.sh;
    for (let side = 0; side < 4; side++) {
      if (h.hide?.includes(side)) continue;
      const alongX = side < 2;
      const L = alongX ? x1 - x0 : z1 - z0;
      const nx = side === 2 ? -1 : side === 3 ? 1 : 0, nz = side === 0 ? -1 : side === 1 ? 1 : 0;
      const k = shade(nx, 0, nz);
      for (let u = sp * 0.5; u < L; u += sp) for (let y = y0 + sp * 0.5; y < y1; y += sp) {
        const uu = Math.min(L, Math.max(0, u + jit())), yy = y + jit();
        const { c: col, glow } = wallColor(h, side, s, uu, L, yy, side === h.door, sq);
        const px = alongX ? x0 + uu : side === 2 ? x0 : x1;
        const pz = alongX ? (side === 0 ? z0 : z1) : z0 + uu;
        put(px, yy, pz, col, k * (0.92 + 0.16 * rng()), glow);
      }
    }
    // the floor line of each jettied storey shows as a dark beam
    if (s > 0 && h.jetty > 0) {
      for (let u = 0; u < (x1 - x0); u += sp) { put(x0 + u, s * h.sh, z0, TIMBER, 0.8); put(x0 + u, s * h.sh, z1, TIMBER, 0.8); }
      for (let u = 0; u < (z1 - z0); u += sp) { put(x0, s * h.sh, z0 + u, TIMBER, 0.8); put(x1, s * h.sh, z0 + u, TIMBER, 0.8); }
    }
  }

  // gabled roof over the top storey's footprint, with eaves
  const x0 = h.x0 - e, x1 = h.x1 + e, z0 = h.z0 - e, z1 = h.z1 + e;
  const ov = sq * 0.35;
  const half = h.ridgeX ? (z1 - z0) / 2 : (x1 - x0) / 2;
  const rise = half * h.pitch;
  const len0 = h.ridgeX ? x0 - ov * 0.6 : z0 - ov * 0.6, len1 = h.ridgeX ? x1 + ov * 0.6 : z1 + ov * 0.6;
  const mid = h.ridgeX ? (z0 + z1) / 2 : (x0 + x1) / 2;
  const slopeLen = Math.hypot(half + ov, rise + ov * h.pitch);
  for (const dir of [-1, 1]) {
    const k = h.ridgeX ? shade(0, half, dir * rise) : shade(dir * rise, half, 0);
    for (let a = len0; a < len1; a += sp) for (let t = 0; t < slopeLen; t += sp) {
      const aa = a + jit(), tt = clamp01((t + jit()) / slopeLen);
      const across = mid + dir * (half + ov) * (1 - tt);
      const y = top - ov * h.pitch + (rise + ov * h.pitch) * tt;
      let col = h.roof, m = 0.9 + 0.2 * hash3(h.id, Math.floor(aa / (sq * 0.3)), Math.floor(tt * slopeLen / (sq * 0.3)));
      const row = frac(tt * slopeLen / (sq * (h.roofKind === 'thatch' ? 0.5 : 0.3)));
      if (h.roofKind === 'thatch') m *= 0.85 + 0.3 * frac(Math.sin(aa * 3.1) * 43.7);
      else if (row < 0.22) m *= 0.62;
      if (tt > 0.965) { col = h.roofKind === 'thatch' ? h.roof : [0.3, 0.2, 0.15]; m = 0.75; }
      const px = h.ridgeX ? aa : across, pz = h.ridgeX ? across : aa;
      put(px, y, pz, col, k * m);
    }
  }
  // gable ends: triangles of plaster and timber over the end walls
  for (const end of [0, 1]) {
    if (h.hide?.includes(h.ridgeX ? 2 + end : end)) continue;
    const at = h.ridgeX ? (end ? x1 : x0) : (end ? z1 : z0);
    const k = h.ridgeX ? shade(end ? 1 : -1, 0, 0) : shade(0, 0, end ? 1 : -1);
    for (let y = 0; y < rise; y += sp) {
      const wHalf = half * (1 - y / rise);
      for (let a = -wHalf; a < wHalf; a += sp) {
        const aa = a + jit(), yy = y + jit() * 0.5;
        const beam = Math.abs(aa) < sq * 0.09 || Math.abs(yy - rise * 0.45) < sq * 0.07;
        const col: RGB = beam ? TIMBER : h.stone && h.storeys === 1 ? STONE : h.plaster;
        const px = h.ridgeX ? at : mid + aa, pz = h.ridgeX ? mid + aa : at;
        put(px, top + yy, pz, col, k * (0.9 + 0.15 * rng()));
      }
    }
  }
  // a stone chimney stack near one gable
  if (h.chimney) {
    const along = len0 + (len1 - len0) * (rng() < 0.5 ? 0.22 : 0.78);
    const off = half * 0.35 * (rng() < 0.5 ? -1 : 1);
    const ccx = h.ridgeX ? along : mid + off, ccz = h.ridgeX ? mid + off : along;
    const cw = sq * 0.22, y0 = top + rise * 0.3, y1 = top + rise + sq * 0.6;
    for (let y = y0; y < y1; y += sp * 0.8) for (let a = -cw; a <= cw; a += sp * 0.8) {
      const k = 0.85 + 0.2 * rng();
      put(ccx + a, y, ccz - cw, STONE, k * shade(0, 0, -1)); put(ccx + a, y, ccz + cw, STONE, k * shade(0, 0, 1));
      put(ccx - cw, y, ccz + a, STONE, k * shade(-1, 0, 0)); put(ccx + cw, y, ccz + a, STONE, k * shade(1, 0, 0));
    }
  }
}

/** a square stone tower with a steep pyramid roof (church towers and keeps in the city) */
function pushTower(c: Ctx, cx: number, cz: number, r: number, H: number, roof: RGB, id: number) {
  const { out, rng, sq } = c;
  const far = c.far(cx, cz);
  const sp = beadSpacing(sq, far), ps = sp * 1.15;
  const gy = c.ground(cx, cz) - sq * 0.4;
  const anchor: [number, number, number] = [cx, gy + H * 0.55, cz];
  const jit = () => (rng() - 0.5) * sp * 0.7;
  for (let side = 0; side < 4; side++) {
    const nx = side === 2 ? -1 : side === 3 ? 1 : 0, nz = side === 0 ? -1 : side === 1 ? 1 : 0;
    const k = shade(nx, 0, nz);
    for (let u = -r; u < r; u += sp) for (let y = 0; y < H; y += sp) {
      const uu = u + jit(), yy = y + jit();
      const row = Math.floor(yy / (sq * 0.4));
      const bu = frac(uu / (sq * 0.8) + (row % 2) * 0.5), bv = frac(yy / (sq * 0.4));
      let col: RGB = STONE, m = bu < 0.06 || bv < 0.1 ? 0.62 : 0.9 + 0.2 * hash3(id, row, Math.floor(uu / (sq * 0.8)));
      // tall lancet windows near the top, and a lit one or two
      if (Math.abs(uu) < sq * 0.28 && yy > H * 0.72 && yy < H * 0.9) { col = hash3(id, side, 1) < 0.35 ? LAMP : GLASS; m = 1; }
      const px = side < 2 ? cx + uu : cx + nx * r, pz = side < 2 ? cz + nz * r : cz + uu;
      out.push(px, gy + yy, pz, col[0] * m * (col === LAMP ? 1 : k), col[1] * m * (col === LAMP ? 1 : k), col[2] * m * (col === LAMP ? 1 : k), ps, anchor);
    }
  }
  const rh = r * 3.2, ov = sq * 0.25;
  for (let side = 0; side < 4; side++) {
    const nx = side === 2 ? -1 : side === 3 ? 1 : 0, nz = side === 0 ? -1 : side === 1 ? 1 : 0;
    const k = shade(nx * rh, r, nz * rh);
    for (let t = 0; t < 1; t += sp / (rh + r)) {
      const w = (r + ov) * (1 - t);
      for (let u = -w; u < w; u += sp) {
        const uu = u + jit(), out_ = (r + ov) * (1 - t);
        const px = side < 2 ? cx + uu : cx + nx * out_, pz = side < 2 ? cz + nz * out_ : cz + uu;
        const m = frac(t * rh / (sq * 0.3)) < 0.2 ? 0.65 : 0.95;
        out.push(px, gy + H + t * rh, pz, roof[0] * k * m, roof[1] * k * m, roof[2] * k * m, ps, anchor);
      }
    }
  }
}

// ───────────────────────────── small things ─────────────────────────────

function pushBush(c: Ctx, x: number, z: number, r: number, tint: RGB) {
  const { out, rng, sq } = c;
  const gy = c.ground(x, z);
  const n = Math.floor(20 + r / sq * 30);
  for (let i = 0; i < n; i++) {
    const u = rng(), a = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const g = (0.15 + 0.12 * rng()) * (0.6 + 0.5 * u);
    out.push(x + s * Math.cos(a) * r, gy + u * r * 0.7, z + s * Math.sin(a) * r, g * 0.6 * tint[0], g * tint[1], g * 0.4 * tint[2], sq * 0.3, NEVER);
  }
}

/** a post-and-rail fence from (x0, z0) to (x1, z1) */
function pushFence(c: Ctx, x0: number, z0: number, x1: number, z1: number) {
  const { out, rng, sq } = c;
  const L = Math.hypot(x1 - x0, z1 - z0);
  const far = c.far((x0 + x1) / 2, (z0 + z1) / 2);
  const sp = sq * 0.2 * far;
  for (let t = 0; t < L; t += sp) {
    const x = x0 + (x1 - x0) * (t / L), z = z0 + (z1 - z0) * (t / L);
    const gy = c.ground(x, z);
    const post = frac(t / (sq * 1.2)) < 0.12;
    const k = 0.8 + 0.3 * rng();
    if (post) for (let y = 0; y < sq * 0.75; y += sp) out.push(x, gy + y, z, 0.28 * k, 0.19 * k, 0.11 * k, sp * 1.4, NEVER);
    else { out.push(x, gy + sq * 0.35, z, 0.3 * k, 0.21 * k, 0.12 * k, sp * 1.3, NEVER); out.push(x, gy + sq * 0.62, z, 0.3 * k, 0.21 * k, 0.12 * k, sp * 1.3, NEVER); }
  }
}

/** grass blades: short strands of a few beads */
function pushTuft(c: Ctx, x: number, z: number, H: number, col: RGB, size: number) {
  const { out, rng } = c;
  const gy = c.ground(x, z);
  const blades = 2 + Math.floor(rng() * 3);
  for (let b = 0; b < blades; b++) {
    const lean = (rng() - 0.5) * H * 0.5, lz = (rng() - 0.5) * H * 0.5, hh = H * (0.6 + 0.6 * rng());
    for (let i = 0; i < 4; i++) {
      const t = i / 3, k = 0.65 + 0.45 * t;
      out.push(x + lean * t * t, gy + hh * t, z + lz * t * t, col[0] * k, col[1] * k, col[2] * k, size, NEVER);
    }
  }
}

/** a lichen-grey boulder, snow-capped if asked */
function pushRock(c: Ctx, x: number, z: number, r: number, snow: boolean) {
  const { out, rng, sq } = c;
  const gy = c.ground(x, z) - r * 0.3;
  const n = Math.floor(40 + (r / sq) * 90);
  for (let i = 0; i < n; i++) {
    const u = rng(), a = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const nx = s * Math.cos(a), nz = s * Math.sin(a);
    const k = shade(nx, u, nz) * (0.85 + 0.25 * rng());
    const cap = snow && u > 0.55 + 0.2 * rng();
    const col: RGB = cap ? [0.86, 0.9, 0.95] : [0.36, 0.36, 0.38];
    out.push(x + nx * r, gy + u * r * 0.75, z + nz * r * 0.85, col[0] * k, col[1] * k, col[2] * k, sq * 0.26, NEVER);
  }
}

// ───────────────────────────── street layout ─────────────────────────────

/**
 * Grid lines for one axis: the central span (board plus a margin) split into blocks of
 * about `pitch`, then lines every `pitch` outward to the edge of the world.
 */
function lines(half: number, margin: number, pitch: number, R: number) {
  const a = half + margin;
  const n = Math.max(1, Math.round((2 * a) / pitch));
  const out: number[] = [];
  for (let v = -a - pitch * Math.ceil((R - a) / pitch); v < -a; v += pitch) out.push(v);
  for (let i = 0; i <= n; i++) out.push(-a + (2 * a * i) / n);
  for (let v = a + pitch; v <= R + pitch; v += pitch) out.push(v);
  return { ls: out, a };
}

function cellIndex(ls: number[], v: number) {
  let lo = 0, hi = ls.length - 1;
  if (v < ls[0] || v >= ls[hi]) return -1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ls[m] <= v) lo = m; else hi = m; }
  return lo;
}

// ───────────────────────────── the builder ─────────────────────────────

const PLASTERS: RGB[] = [[0.86, 0.8, 0.66], [0.82, 0.74, 0.56], [0.9, 0.86, 0.78], [0.8, 0.66, 0.56], [0.74, 0.7, 0.6], [0.84, 0.78, 0.6]];
const ROOFS: { c: RGB; k: House['roofKind'] }[] = [
  { c: [0.5, 0.22, 0.14], k: 'tile' }, { c: [0.42, 0.2, 0.13], k: 'tile' }, { c: [0.56, 0.3, 0.18], k: 'tile' },
  { c: [0.25, 0.27, 0.31], k: 'slate' }, { c: [0.3, 0.3, 0.33], k: 'slate' },
];
const THATCH: RGB = [0.55, 0.44, 0.25];

export function buildSurround(kind: Exclude<Surround, 'default'>, w: number, h: number, square: number, seed = 7, edge?: RGB): ForestPoints {
  const rng = mulberry32(seed * 31 + kind.length);
  const out = new Out(rng);
  const span = Math.max(w, h);
  const R = span * 1.6;
  const hx = w / 2, hz = h / 2;
  const sq = square;
  const outside = (x: number, z: number) => Math.hypot(Math.max(0, Math.abs(x) - hx), Math.max(0, Math.abs(z) - hz));
  const hills = { city: 0.3, town: 2.5, grass: 7, snow: 6 }[kind];
  const roll = { city: 0.06, town: 0.5, grass: 0.9, snow: 1.1 }[kind];
  const ground = (x: number, z: number) => {
    const d = outside(x, z);
    const rise = Math.pow(clamp01((d - span * 0.12) / (R - span * 0.3)), 1.6) * sq * hills;
    return -0.6 + rise + (fbm(x / (sq * 6), z / (sq * 6)) - 0.5) * sq * roll * Math.min(1, d / (sq * 3));
  };
  const c: Ctx = { out, rng, sq, span, R, outside, ground, far: (x, z) => Math.min(2.2, 1 + outside(x, z) / (span * 0.9)) };

  // the street grid (city and town)
  const urban = kind === 'city' || kind === 'town';
  const pitch = sq * (kind === 'city' ? 11 : 15);
  const street = sq * (kind === 'city' ? 2.2 : 1.7);
  const margin = sq * (kind === 'city' ? 3 : 3.5);
  const X = lines(hx, margin, pitch, R), Z = lines(hz, margin, pitch, R);
  const inPlaza = (x: number, z: number) => Math.abs(x) < X.a + street / 2 && Math.abs(z) < Z.a + street / 2;
  /** which block a point is in, or null on a street or the central square */
  const blockAt = (x: number, z: number) => {
    if (inPlaza(x, z)) return null;
    const i = cellIndex(X.ls, x), j = cellIndex(Z.ls, z);
    if (i < 0 || j < 0) return null;
    const x0 = X.ls[i] + street / 2, x1 = X.ls[i + 1] - street / 2, z0 = Z.ls[j] + street / 2, z1 = Z.ls[j + 1] - street / 2;
    if (x < x0 || x > x1 || z < z0 || z > z1) return null;
    return { i, j, x0, x1, z0, z1 };
  };
  /** town blocks far out are fields rather than gardens */
  const isFarm = (i: number, j: number, cx: number, cz: number) => {
    const d = outside(cx, cz);
    return hash3(i, j, 5) < clamp01((d - span * 0.35) / (span * 0.7));
  };

  // ── the ground ──
  const base = 1.6;
  for (let z = -R; z <= R; z += base) for (let x = -R; x <= R; x += base) {
    const jx = x + (rng() - 0.5) * base, jz = z + (rng() - 0.5) * base;
    if (Math.hypot(jx, jz) > R) continue;
    const d = outside(jx, jz);
    if (d <= 0.2) continue;
    const s = base * (1 + d / (span * 0.35));
    if (rng() > (base / s) ** 2) continue;
    const n = fbm(jx / (sq * 3), jz / (sq * 3));
    const m = fbm(jx / (sq * 1.1) + 9, jz / (sq * 1.1));
    let col: RGB;
    if (kind === 'city') {
      const b = blockAt(jx, jz);
      if (b) col = [0.2 + 0.06 * n, 0.21 + 0.08 * m, 0.13];
      else {
        // cobbles: rounded stones with dark joints
        const cs = sq * 0.45, gx = jx / cs, gz = jz / cs + (Math.floor(jx / cs) % 2) * 0.5;
        const fx = frac(gx), fz = frac(gz);
        const joint = fx < 0.12 || fz < 0.12;
        const k = joint ? 0.78 : 0.92 + 0.16 * hash3(Math.floor(gx), Math.floor(gz), 3);
        col = [0.42 * k, 0.38 * k, 0.33 * k];
      }
    } else if (kind === 'town') {
      const b = blockAt(jx, jz);
      if (!b) col = [0.36 + 0.06 * n, 0.27 + 0.05 * n, 0.17];
      else if (isFarm(b.i, b.j, (b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2)) {
        // ploughed strips or ripening crops, rows along the block's long side
        const along = (b.x1 - b.x0) > (b.z1 - b.z0) ? jz : jx;
        const row = frac(along / (sq * 0.6)) < 0.45;
        const crop = hash3(b.i, b.j, 9);
        col = crop < 0.4 ? (row ? [0.62, 0.52, 0.24] : [0.5, 0.4, 0.18]) : crop < 0.7 ? (row ? [0.24, 0.36, 0.12] : [0.3, 0.24, 0.14]) : (row ? [0.34, 0.25, 0.16] : [0.27, 0.2, 0.13]);
      } else col = m < 0.4 ? [0.24, 0.3, 0.12] : [0.17 + 0.05 * n, 0.27 + 0.08 * m, 0.1];
    } else if (kind === 'grass') {
      col = m < 0.38 ? [0.36, 0.38, 0.16] : [0.19 + 0.08 * n, 0.32 + 0.1 * m, 0.11];
    } else {
      // snow: soft blue shadows in the hollows, bright crests
      const k = 0.82 + 0.22 * n;
      col = [0.8 * k, 0.85 * k, 0.93 * Math.min(1.1, k + 0.05)];
    }
    // blend out of the board's own border colour
    const b = edge ? Math.max(0, 1 - d / (sq * 5)) : 0;
    const k = 0.85 + 0.25 * rng();
    const r = (col[0] * (1 - b) + (edge ? edge[0] * b : 0)) * k;
    const g = (col[1] * (1 - b) + (edge ? edge[1] * b : 0)) * k;
    const bl = (col[2] * (1 - b) + (edge ? edge[2] * b : 0)) * k;
    out.push(jx, ground(jx, jz), jz, r, g, bl, s * 1.35, NEVER);
  }

  let id = 1;
  if (urban) {
    const towers = new Set<string>();
    if (kind === 'city') {
      // two or three church towers and keeps rise over the roofs
      const want = 3;
      for (let t = 0; t < 40 && towers.size < want; t++) {
        const i = Math.floor(rng() * (X.ls.length - 1)), j = Math.floor(rng() * (Z.ls.length - 1));
        const cx = (X.ls[i] + X.ls[i + 1]) / 2, cz = (Z.ls[j] + Z.ls[j + 1]) / 2;
        const d = outside(cx, cz);
        if (d < span * 0.15 || d > span * 0.9 || inPlaza(cx, cz)) continue;
        towers.add(`${i},${j}`);
      }
    }
    for (let i = 0; i < X.ls.length - 1; i++) for (let j = 0; j < Z.ls.length - 1; j++) {
      const x0 = X.ls[i] + street / 2, x1 = X.ls[i + 1] - street / 2, z0 = Z.ls[j] + street / 2, z1 = Z.ls[j + 1] - street / 2;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      if (x1 - x0 < sq * 2 || z1 - z0 < sq * 2) continue;
      if (Math.hypot(cx, cz) > R * 0.97) continue;
      if (inPlaza(cx, cz)) continue;
      if (kind === 'city') {
        if (towers.has(`${i},${j}`)) {
          const r = sq * 2.2;
          pushTower(c, cx, cz, r, sq * (15 + rng() * 6), [0.24, 0.27, 0.3], id++);
          // a little churchyard green round its foot
          pushBush(c, cx + r * 1.8, cz, sq * 0.8, [1, 1, 1]);
          pushBush(c, cx - r * 1.8, cz + r, sq * 0.7, [1, 1, 1]);
          continue;
        }
        if (hash3(i, j, 2) < 0.05) {
          // a little green with a tree
          pushBroadleaf(out, rng, cx, ground(cx, cz), cz, sq * 0.8, c.far(cx, cz), [1, 1, 1]);
          continue;
        }
        cityBlock(c, x0, z0, x1, z1, () => id++);
      } else {
        townBlock(c, i, j, x0, z0, x1, z1, isFarm(i, j, cx, cz), () => id++);
      }
    }
  } else {
    openField(c, kind);
  }
  return finish(out);
}

/** a city block: a continuous ring of narrow three-storey houses around a back court */
function cityBlock(c: Ctx, x0: number, z0: number, x1: number, z1: number, nextId: () => number) {
  const { rng, sq } = c;
  const depth = Math.min(sq * 4.2, (z1 - z0) / 2, (x1 - x0) / 2);
  const gap = sq * 0.12;
  const make = (hx0: number, hz0: number, hx1: number, hz1: number, door: number, hide: number[]) => {
    const roof = ROOFS[Math.floor(rng() * ROOFS.length)];
    const frontX = door < 2; // the street front runs along x
    pushHouse(c, {
      x0: hx0, z0: hz0, x1: hx1, z1: hz1, storeys: 3, sh: sq * (1.85 + rng() * 0.35),
      ridgeX: rng() < 0.6 ? frontX : !frontX, roof: roof.c, roofKind: roof.k,
      plaster: PLASTERS[Math.floor(rng() * PLASTERS.length)], stone: rng() < 0.7, door,
      jetty: sq * (rng() < 0.7 ? 0.18 : 0), chimney: rng() < 0.3, pitch: 0.9 + rng() * 0.4, id: nextId(), hide,
    });
  };
  // fronts on the -z and +z streets, running along x
  for (const side of [0, 1]) {
    let x = x0;
    while (x < x1 - sq * 1.5) {
      const wd = Math.min(x1 - x, sq * (2.6 + rng() * 1.6));
      const za = side === 0 ? z0 : z1 - depth, zb = side === 0 ? z0 + depth : z1;
      // the side walls between neighbours in a row are party walls
      const hide = [...(x > x0 ? [2] : []), ...(x + wd < x1 - sq * 1.5 ? [3] : [])];
      make(x + gap, za + gap, x + wd - gap, zb - gap, side, hide);
      x += wd;
    }
  }
  // fronts on the -x and +x streets, between the corner houses
  for (const side of [2, 3]) {
    let z = z0 + depth;
    while (z < z1 - depth - sq * 1.5) {
      const wd = Math.min(z1 - depth - z, sq * (2.6 + rng() * 1.6));
      const xa = side === 2 ? x0 : x1 - depth, xb = side === 2 ? x0 + depth : x1;
      make(xa + gap, z + gap, xb - gap, z + wd - gap, side, [0, 1]);
      z += wd;
    }
  }
}

/** a town block: one to three cottages with gardens, fences and trees, or a field far out */
function townBlock(c: Ctx, i: number, j: number, x0: number, z0: number, x1: number, z1: number, farm: boolean, nextId: () => number) {
  const { rng, sq, out } = c;
  if (farm) {
    // a field: maybe a barn or haystack at one corner, a hedge tree or two
    if (rng() < 0.35) {
      const bx = rng() < 0.5 ? x0 + sq * 1.2 : x1 - sq * 5.2, bz = rng() < 0.5 ? z0 + sq * 1.2 : z1 - sq * 4.2;
      pushHouse(c, {
        x0: bx, z0: bz, x1: bx + sq * 4, z1: bz + sq * 3, storeys: 1, sh: sq * 2.3, ridgeX: true,
        roof: THATCH, roofKind: 'thatch', plaster: [0.42, 0.3, 0.2], stone: false, door: 0, jetty: 0, chimney: false, pitch: 1.1, id: nextId(),
      });
    }
    for (let t = 0; t < 2; t++) if (rng() < 0.5) {
      const tx = rng() < 0.5 ? x0 : x1, tz = z0 + rng() * (z1 - z0);
      pushBroadleaf(out, rng, tx, c.ground(tx, tz), tz, sq * 0.85, c.far(tx, tz), [1, 1, 1]);
    }
    return;
  }
  // cottages along the block's street fronts
  // a corner of the block (west or east) and the street the door faces (0 north, 1 south)
  const slots: [number, number][] = [[x0, 0], [x1, 1], [x0, 1], [x1, 0]];
  const want = 1 + Math.floor(rng() * 3);
  const used: number[][] = [];
  for (let k = 0; k < slots.length && used.length < want; k++) {
    const [ax, door] = slots[(k + Math.floor(hash3(i, j, 7) * 4)) % 4];
    const wd = sq * (3 + rng() * 2.2), dp = sq * (3 + rng() * 1.4);
    const hx0 = ax === x0 ? x0 + sq * (0.6 + rng()) : x1 - wd - sq * (0.6 + rng());
    const hz0 = door === 0 ? z0 + sq * 0.6 : z1 - dp - sq * 0.6;
    const box = [hx0, hz0, hx0 + wd, hz0 + dp];
    if (used.some((u) => box[0] < u[2] + sq && box[2] > u[0] - sq && box[1] < u[3] + sq && box[3] > u[1] - sq)) continue;
    used.push(box);
    const two = rng() < 0.45;
    const thatch = rng() < 0.45;
    const roof = thatch ? { c: THATCH, k: 'thatch' as const } : ROOFS[Math.floor(rng() * ROOFS.length)];
    pushHouse(c, {
      x0: box[0], z0: box[1], x1: box[2], z1: box[3], storeys: two ? 2 : 1, sh: sq * (1.8 + rng() * 0.3),
      ridgeX: wd >= dp, roof: roof.c, roofKind: roof.k, plaster: PLASTERS[Math.floor(rng() * PLASTERS.length)],
      stone: rng() < (two ? 0.4 : 0.25), door, jetty: two && rng() < 0.4 ? sq * 0.15 : 0, chimney: rng() < 0.5,
      pitch: thatch ? 1.15 + rng() * 0.2 : 0.85 + rng() * 0.35, id: nextId(),
    });
  }
  // a fence round part of the garden, trees and bushes in it
  const inset = sq * 0.3;
  if (rng() < 0.7) pushFence(c, x0 + inset, z0 + inset, x0 + inset, z1 - inset);
  if (rng() < 0.7) pushFence(c, x1 - inset, z0 + inset, x1 - inset, z1 - inset);
  if (rng() < 0.4) pushFence(c, x0 + inset, z1 - inset, x1 - inset, z1 - inset);
  const free = (x: number, z: number, r: number) => !used.some((u) => x > u[0] - r && x < u[2] + r && z > u[1] - r && z < u[3] + r);
  for (let t = 0, made = 0; t < 12 && made < 2; t++) {
    const tx = x0 + sq * 1.5 + rng() * (x1 - x0 - sq * 3), tz = z0 + sq * 1.5 + rng() * (z1 - z0 - sq * 3);
    if (!free(tx, tz, sq * 2.5)) continue;
    made++;
    pushBroadleaf(out, rng, tx, c.ground(tx, tz), tz, sq * 0.75, c.far(tx, tz), [1, 1, 1]);
  }
  for (let t = 0, made = 0; t < 14 && made < 4; t++) {
    const bx = x0 + sq + rng() * (x1 - x0 - sq * 2), bz = z0 + sq + rng() * (z1 - z0 - sq * 2);
    if (!free(bx, bz, sq * 0.8)) continue;
    made++;
    pushBush(c, bx, bz, sq * (0.4 + rng() * 0.5), [1, 1, 1]);
  }
}

/** an open field: grass or snow to the horizon, a few lone trees and stones */
function openField(c: Ctx, kind: 'grass' | 'snow') {
  const { out, rng, sq, R } = c;
  const snow = kind === 'snow';
  // tufts: dense near the board, thinning out
  const tufts = snow ? 2500 : 9000;
  for (let t = 0, made = 0; t < tufts * 4 && made < tufts; t++) {
    const a = rng() * Math.PI * 2, r = Math.pow(rng(), 0.7) * R * 0.9;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const d = c.outside(x, z);
    if (d < sq * 0.2) continue;
    if (rng() > 1 / c.far(x, z) ** 2) continue;
    made++;
    const f = c.far(x, z);
    if (snow) pushTuft(c, x, z, sq * (0.25 + rng() * 0.25), [0.5, 0.42, 0.28], sq * 0.11 * f);
    else {
      const dry = rng() < 0.25;
      pushTuft(c, x, z, sq * (0.3 + rng() * 0.35), dry ? [0.5, 0.48, 0.22] : [0.2, 0.42, 0.13], sq * 0.11 * f);
    }
  }
  // wildflowers on the grass; a glitter of frost on the snow
  const dots = snow ? 3000 : 5000;
  const FLOWERS: RGB[] = [[0.95, 0.92, 0.85], [0.95, 0.82, 0.25], [0.7, 0.45, 0.85], [0.9, 0.35, 0.3], [0.5, 0.6, 0.95]];
  for (let t = 0; t < dots; t++) {
    const a = rng() * Math.PI * 2, r = Math.pow(rng(), 0.8) * R * 0.85;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (c.outside(x, z) < sq * 0.3) continue;
    const f = c.far(x, z);
    if (snow) { const k = 0.95 + 0.05 * rng(); out.push(x, c.ground(x, z) + sq * 0.05, z, k, k, 1, sq * 0.08 * f, NEVER); continue; }
    // flowers grow in drifts of one colour
    const patch = fbm(x / (sq * 4) + 3, z / (sq * 4));
    if (patch < 0.5) continue;
    const col = FLOWERS[Math.floor(frac(patch * 7.3) * FLOWERS.length)];
    out.push(x, c.ground(x, z) + sq * (0.3 + rng() * 0.25), z, col[0], col[1], col[2], sq * 0.14 * f, NEVER);
  }
  // a few lone trees well away from the board, and stones
  const trees = snow ? 14 : 12;
  for (let t = 0, made = 0; t < 400 && made < trees; t++) {
    const a = rng() * Math.PI * 2, r = (0.35 + 0.6 * Math.sqrt(rng())) * R;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (c.outside(x, z) < sq * 10) continue;
    made++;
    const gy = c.ground(x, z), f = c.far(x, z);
    if (snow) pushConifer(out, rng, x, gy, z, sq, f, [0.9, 1, 1.1], true);
    else pushBroadleaf(out, rng, x, gy, z, sq, f, [1, 1, 1]);
  }
  const rocks = snow ? 50 : 25;
  for (let t = 0, made = 0; t < 600 && made < rocks; t++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * R * 0.9;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (c.outside(x, z) < sq * 3) continue;
    made++;
    pushRock(c, x, z, sq * (0.35 + rng() * 0.8), snow);
  }
}
