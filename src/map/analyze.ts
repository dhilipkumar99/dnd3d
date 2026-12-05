// Turns a top-down floor plan into a coarse 3D description: which cells are
// outdoors, floor, wall or a raised prop, plus a height per cell.
//
// No per-map hand tracing. Battle-map art draws walls as thin, smooth bands that
// are lighter (or darker) than the floor around them, so:
//  1. Morphological top-hats isolate thin light and thin dark structures.
//  2. Each is weighted by smoothness (walls are flat bands, floors are busy).
//  3. Hysteresis thresholds at per-map percentiles grow confident seeds along
//     connected weaker pixels, so whole wall runs survive, not fragments.
//  4. Only long, sparse components are kept (wall runs, not blobs), and the
//     polarity with more wall-like structure wins.
//  5. Small local-contrast blobs (furniture, crates, statues) get a low relief.
// Pure functions over plain arrays, so it runs in the browser and in tests.

export const KIND_OUTDOOR = 0;
export const KIND_FLOOR = 1;
export const KIND_WALL = 2;
export const KIND_PROP = 3;

export interface MapGrid {
  w: number;
  h: number;
  /** cell kind, one of KIND_* */
  kind: Uint8Array;
  /** prop relief in cells (walls take their height from the renderer) */
  relief: Float32Array;
  /** walls found automatically, before any user edits */
  autoWalls: Uint8Array;
  /** doorway cells cut out of the walls: 0 none, DOOR (lintel above), HALL_DOOR (tall, wide opening) */
  doors: Uint8Array;
}

export const DOOR = 1, HALL_DOOR = 2;

export interface AnalyzeOptions {
  /** extra tolerance for interior wall colour (0.5..2) */
  wallTolerance?: number;
  /** share of cells expected to be wall (default 0.1) */
  wallFraction?: number;
  /** max colour distance (0..1.7) from the dominant wall colour; default 0.2 */
  materialTolerance?: number;
  /**
   * Hand-traced walls: polylines as flat [x0, y0, x1, y1, ...] in percent of the
   * image width/height. When given they replace automatic detection.
   */
  lines?: number[][];
  /** traced wall thickness in percent of the image width (default 1.7) */
  thickness?: number;
  /**
   * Doorways cut into the traced walls: [x, y, width, kind?] with x, y in percent of the
   * image, width in percent of the image width, kind DOOR (default) or HALL_DOOR.
   */
  doors?: number[][];
  /** only keep walls inside these boxes [x0, y0, x1, y1] (fractions) */
  roi?: Seg[];
  /** regions (fractions of width/height) where detected walls are dropped */
  clear?: [number, number, number, number][];
  /** force light walls (drawn brighter than floor) or dark walls; default picks */
  polarity?: 'light' | 'dark';
}

type Mask = Uint8Array;
export type Seg = [number, number, number, number];

/** rgb: w*h*3 bytes, one pixel per cell (the caller downsamples). */
export function analyze(rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, opts: AnalyzeOptions = {}): MapGrid {
  if (opts.lines?.length) {
    const walls = fromLines(rgb, w, h, opts.lines, opts.thickness ?? 1.7);
    const doors = cutDoors(walls, w, h, opts.doors ?? [], opts.thickness ?? 1.7);
    return finish(rgb, w, h, walls, opts, doors);
  }
  const n = w * h;
  const lum = new Float32Array(n);
  const sat = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3] / 255, g = rgb[i * 3 + 1] / 255, b = rgb[i * 3 + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
    sat[i] = (mx - mn) / (mx + 1e-5);
  }
  const longSide = Math.max(w, h);
  const s = longSide / 288; // tuned at 288 cells on the long side
  const L = blur1(lum, w, h, 1);

  // fine texture: walls are drawn as smooth bands, floors and ground are busy
  const m1 = blur1(lum, w, h, 1);
  const sq = new Float32Array(n);
  for (let i = 0; i < n; i++) sq[i] = lum[i] * lum[i];
  const m2 = blur1(sq, w, h, 1);
  const tex = new Float32Array(n);
  for (let i = 0; i < n; i++) tex[i] = Math.sqrt(Math.max(0, m2[i] - m1[i] * m1[i]));
  const texRef = percentile(tex, 0.7) + 1e-4;

  // thin bright structures (white top-hat) and thin dark structures (black top-hat)
  const r = Math.max(3, Math.round(5 * s));
  const opened = maxFilter(minFilter(L, w, h, r), w, h, r);
  const closed = minFilter(maxFilter(L, w, h, r), w, h, r);
  const white = new Float32Array(n), black = new Float32Array(n);
  for (let i = 0; i < n; i++) { white[i] = L[i] - opened[i]; black[i] = closed[i] - L[i]; }

  const frac = opts.wallFraction ?? 0.1;
  const minPx = Math.round(longSide * 0.06);
  const minSpan = Math.round(longSide * 0.06);
  const pick = (th: Float32Array) => {
    const score = new Float32Array(n);
    const ref = percentile(th, 0.97) + 1e-4;
    for (let i = 0; i < n; i++) {
      const smooth = 1 - clamp(tex[i] / (texRef * 2.2), 0, 1);
      score[i] = clamp(th[i] / ref, 0, 1.2) * (0.35 + 0.65 * smooth);
    }
    const sc = blur1(score, w, h, 1);
    // hysteresis: confident seeds grow along weaker, connected wall pixels
    const tol = opts.wallTolerance ?? 1;
    const tHi = percentile(sc, 1 - frac * 0.7 * tol);
    const tLo = percentile(sc, 1 - frac * 1.9 * tol);
    const weak = new Uint8Array(n);
    const seeds: number[] = [];
    for (let i = 0; i < n; i++) { if (sc[i] > tLo) weak[i] = 1; if (sc[i] > tHi) seeds.push(i); }
    let m = flood(weak, w, h, seeds);
    m = keepLinear(m, w, h, minPx, minSpan);
    let len = 0;
    for (let i = 0; i < n; i++) len += m[i];
    return { m, len };
  };
  const a = pick(white), b = pick(black);
  const chosen = opts.polarity === 'dark' ? b : opts.polarity === 'light' ? a : (a.len >= b.len * 0.8 ? a : b);
  // the dominant wall material: drop runs whose colour is far from it (floor seams, rugs)
  const pure = materialFilter(chosen.m, rgb, w, h, opts.materialTolerance ?? 0.2);
  let walls = keepLinear(close(pure, w, h, 1), w, h, minPx, minSpan);
  walls = keepLinear(walls, w, h, minPx, minSpan);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) walls[y * w + x] = 0;
  return finish(rgb, w, h, walls, opts);
}

/** apply clean-up regions and compute prop relief */
function finish(rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, walls: Uint8Array, opts: AnalyzeOptions, doors: Uint8Array = new Uint8Array(w * h)): MapGrid {
  const n = w * h;
  const longSide = Math.max(w, h);
  const s = longSide / 288;
  const lum = new Float32Array(n);
  const sat = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3] / 255, g = rgb[i * 3 + 1] / 255, b = rgb[i * 3 + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
    sat[i] = (mx - mn) / (mx + 1e-5);
  }
  if (opts.roi?.length) {
    const keep = new Uint8Array(n);
    for (const [ax, ay, bx, by] of opts.roi) {
      for (let y = Math.max(0, Math.floor(ay * h)); y < Math.min(h, Math.ceil(by * h)); y++) {
        for (let x = Math.max(0, Math.floor(ax * w)); x < Math.min(w, Math.ceil(bx * w)); x++) keep[y * w + x] = 1;
      }
    }
    for (let i = 0; i < n; i++) if (!keep[i]) walls[i] = 0;
  }
  for (const [ax, ay, bx, by] of opts.clear ?? []) {
    for (let y = Math.floor(ay * h); y < Math.ceil(by * h); y++) for (let x = Math.floor(ax * w); x < Math.ceil(bx * w); x++) walls[y * w + x] = 0;
  }

  // prop relief: compact high-contrast blobs (furniture, crates, statues)
  const mean = blur1(lum, w, h, Math.round(4 * s));
  const relief = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (walls[i]) continue;
    const c = Math.abs(lum[i] - mean[i]) * 2 + Math.max(0, sat[i] - 0.45) * 0.4;
    relief[i] = smoothstep(0.2, 0.45, c) * 1.6;
  }
  const reliefS = blur1(relief, w, h, 1);
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (walls[i]) kind[i] = KIND_WALL;
    else if (reliefS[i] > 0.5) kind[i] = KIND_PROP;
    else kind[i] = KIND_FLOOR;
    if (reliefS[i] < 0.25 || doors[i]) reliefS[i] = 0;
  }
  return { w, h, kind, relief: reliefS, autoWalls: walls, doors };
}

export function percentile(a: Float32Array, p: number) {
  const step = Math.max(1, Math.floor(a.length / 20000));
  const s: number[] = [];
  for (let i = 0; i < a.length; i += step) s.push(a[i]);
  s.sort((x, y) => x - y);
  return s[clamp(Math.floor(p * (s.length - 1)), 0, s.length - 1)];
}

function slide(src: Float32Array, w: number, h: number, r: number, isMax: boolean) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const f = isMax ? Math.max : Math.min;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = src[y * w + x];
    for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v = f(v, src[y * w + k]);
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = tmp[y * w + x];
    for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) v = f(v, tmp[k * w + x]);
    out[y * w + x] = v;
  }
  return out;
}
const minFilter = (a: Float32Array, w: number, h: number, r: number) => slide(a, w, h, r, false);
const maxFilter = (a: Float32Array, w: number, h: number, r: number) => slide(a, w, h, r, true);

// ───────────────────────── helpers ─────────────────────────

export function clamp(v: number, a: number, b: number) { return v < a ? a : v > b ? b : v; }
function smoothstep(a: number, b: number, x: number) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }


/** separable box blur with clamped edges */
export function blur1(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const k = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / k;
      s += src[y * w + clamp(x + r + 1, 0, w - 1)] - src[y * w + clamp(x - r, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / k;
      s += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
    }
  }
  return out;
}

function boxMask(m: Mask, w: number, h: number, r: number) {
  const f = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) f[i] = m[i];
  return blur1(f, w, h, r);
}
export function erode(m: Mask, w: number, h: number, r: number): Mask {
  if (r <= 0) return m.slice();
  const b = boxMask(m, w, h, r); const o = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) o[i] = b[i] > 0.999 ? 1 : 0;
  return o;
}
export function dilate(m: Mask, w: number, h: number, r: number): Mask {
  if (r <= 0) return m.slice();
  const b = boxMask(m, w, h, r); const o = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) o[i] = b[i] > 0.001 ? 1 : 0;
  return o;
}
export function close(m: Mask, w: number, h: number, r: number): Mask { return erode(dilate(m, w, h, r), w, h, r); }

export function flood(pass: Mask, w: number, h: number, seeds: number[]): Mask {
  const out = new Uint8Array(w * h);
  const stack: number[] = [];
  for (const s of seeds) if (pass[s] && !out[s]) { out[s] = 1; stack.push(s); }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w, y = (i / w) | 0;
    if (x > 0 && pass[i - 1] && !out[i - 1]) { out[i - 1] = 1; stack.push(i - 1); }
    if (x < w - 1 && pass[i + 1] && !out[i + 1]) { out[i + 1] = 1; stack.push(i + 1); }
    if (y > 0 && pass[i - w] && !out[i - w]) { out[i - w] = 1; stack.push(i - w); }
    if (y < h - 1 && pass[i + w] && !out[i + w]) { out[i + w] = 1; stack.push(i + w); }
  }
  return out;
}

/** label 4-connected components of m; returns labels (0 = none) and per-label pixel lists */
export function components(m: Mask, w: number, h: number) {
  const lab = new Int32Array(w * h);
  const comps: number[][] = [[]];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || lab[s]) continue;
    const id = comps.length; const px: number[] = [s]; lab[s] = id;
    for (let k = 0; k < px.length; k++) {
      const i = px[k], x = i % w, y = (i / w) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) if (j >= 0 && m[j] && !lab[j]) { lab[j] = id; px.push(j); }
    }
    comps.push(px);
  }
  return comps;
}



/** keep components that are big enough and long (wall runs, not blobs) */
function keepLinear(m: Mask, w: number, h: number, minPx: number, minSpan: number): Mask {
  const o = new Uint8Array(w * h);
  for (const px of components(m, w, h)) {
    if (px.length < minPx) continue;
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (const i of px) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const span = Math.max(x1 - x0, y1 - y0);
    const fill = px.length / ((x1 - x0 + 1) * (y1 - y0 + 1));
    if (span >= minSpan && fill < 0.55) for (const i of px) o[i] = 1;
  }
  return o;
}

/** keep components whose mean colour is close to the length-weighted mean of all of them */
function materialFilter(m: Mask, rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, tol: number): Mask {
  const comps = components(m, w, h).slice(1);
  if (comps.length < 2) return m;
  const means = comps.map((px) => {
    let r = 0, g = 0, b = 0;
    for (const i of px) { r += rgb[i * 3]; g += rgb[i * 3 + 1]; b += rgb[i * 3 + 2]; }
    return [r / px.length / 255, g / px.length / 255, b / px.length / 255, px.length];
  });
  // robust centre: weighted median-ish via two passes of trimmed weighted mean
  let c = [0, 0, 0];
  let tot = 0;
  for (const q of means) { c[0] += q[0] * q[3]; c[1] += q[1] * q[3]; c[2] += q[2] * q[3]; tot += q[3]; }
  c = c.map((v) => v / tot);
  for (let pass = 0; pass < 2; pass++) {
    const n = [0, 0, 0]; let t = 0;
    for (const q of means) {
      if (Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]) > tol * 1.5) continue;
      n[0] += q[0] * q[3]; n[1] += q[1] * q[3]; n[2] += q[2] * q[3]; t += q[3];
    }
    if (t) c = n.map((v) => v / t);
  }
  // per pixel (lightly smoothed), so off-colour spurs attached to real walls are cut too
  const o = new Uint8Array(w * h);
  const ch = [0, 1, 2].map((k) => { const f = new Float32Array(w * h); for (let i = 0; i < w * h; i++) f[i] = rgb[i * 3 + k] / 255; return blur1(f, w, h, 1); });
  for (let i = 0; i < w * h; i++) {
    if (m[i] && Math.hypot(ch[0][i] - c[0], ch[1][i] - c[1], ch[2][i] - c[2]) <= tol) o[i] = 1;
  }
  return o;
}

// ───────────────────────── hand-traced walls ─────────────────────────

/**
 * Rasterise traced polylines. Each segment is nudged up to two cells sideways to
 * sit on the most uniform band nearby (the drawn wall), so tracing only has to be
 * close.
 */
function fromLines(rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, lines: number[][], thickness: number): Uint8Array {
  const n = w * h;
  const ch = [0, 1, 2].map((k) => { const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = rgb[i * 3 + k] / 255; return blur1(f, w, h, 1); });
  const at = (x: number, y: number) => { const i = clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1); return [ch[0][i], ch[1][i], ch[2][i]]; };
  const out = new Uint8Array(n);
  const half = Math.max(1, (thickness / 100) * w / 2);
  for (const pl of lines) {
    for (let k = 0; k + 3 < pl.length; k += 2) {
      const x0 = pl[k] / 100 * w, y0 = pl[k + 1] / 100 * h, x1 = pl[k + 2] / 100 * w, y1 = pl[k + 3] / 100 * h;
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.5) continue;
      const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      const steps = Math.max(2, Math.ceil(len * 2));
      const spread = (d: number) => {
        const pts: number[][] = [];
        let r = 0, g = 0, b = 0;
        for (let q = 1; q < steps; q++) {
          const t = q / steps;
          const p = at(x0 + (x1 - x0) * t + nx * d, y0 + (y1 - y0) * t + ny * d);
          pts.push(p); r += p[0]; g += p[1]; b += p[2];
        }
        r /= pts.length; g /= pts.length; b /= pts.length;
        const ds = pts.map((p) => Math.hypot(p[0] - r, p[1] - g, p[2] - b)).sort((u, v) => u - v);
        return ds[Math.floor(ds.length / 2)];
      };
      let bestD = 0;
      if (len > 6) {
        const s0 = spread(0);
        let best = s0;
        for (const d of [-2, -1, 1, 2]) { const sd = spread(d); if (sd < best * 0.85 && sd < best) { best = sd; bestD = d; } }
      }
      const ext = half * 0.6; // extend ends so corners join
      const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
      const ax = x0 - ux * ext + nx * bestD, ay = y0 - uy * ext + ny * bestD;
      const L = len + ext * 2;
      for (let q = 0; q <= Math.ceil(L * 2); q++) {
        const t = q / 2;
        for (let o = -half; o <= half; o += 0.5) {
          const x = Math.round(ax + ux * t + nx * o), y = Math.round(ay + uy * t + ny * o);
          if (x >= 0 && y >= 0 && x < w && y < h) out[y * w + x] = 1;
        }
      }
    }
  }
  return out;
}

/**
 * Cut doorways out of traced walls. Each door snaps to the nearest wall cell, reads the
 * wall's direction from the longer horizontal or vertical run through it, and clears a
 * gap `width` long across the full wall thickness. Curved or diagonal walls get a round
 * cut. Returns the door mask (only cells that were wall).
 */
export function cutDoors(walls: Uint8Array, w: number, h: number, doors: number[][], thickness: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const half = Math.max(1, (thickness / 100) * w / 2);
  for (const [px, py, width, kind = DOOR] of doors) {
    let cx = Math.round((px / 100) * w), cy = Math.round((py / 100) * h);
    // snap to the nearest wall cell
    let best = Infinity, bx = -1, by = -1;
    const R = Math.ceil(half * 2 + 4);
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= w || y >= h || !walls[y * w + x]) continue;
      const d = dx * dx + dy * dy;
      if (d < best) { best = d; bx = x; by = y; }
    }
    if (bx < 0) continue;
    cx = bx; cy = by;
    const L = Math.max(2, (width / 100) * w);
    const run = (sx: number, sy: number) => {
      let k = 0;
      for (const s of [-1, 1]) for (let t = 1; t <= L; t++) {
        const x = cx + sx * t * s, y = cy + sy * t * s;
        if (x < 0 || y < 0 || x >= w || y >= h || !walls[y * w + x]) break;
        k++;
      }
      return k;
    };
    // centre across the wall band so the cut takes the full thickness
    const hr = run(1, 0), vr = run(0, 1);
    const horizontal = hr >= vr;
    const straight = Math.max(hr, vr) >= L * 0.7;
    const across = Math.ceil(half + 3);
    for (let dy = -Math.ceil(L); dy <= Math.ceil(L); dy++) for (let dx = -Math.ceil(L); dx <= Math.ceil(L); dx++) {
      const along = horizontal ? dx : dy, acr = horizontal ? dy : dx;
      const inside = straight ? Math.abs(along) <= L / 2 && Math.abs(acr) <= across : dx * dx + dy * dy <= (L / 2 + 1) * (L / 2 + 1);
      if (!inside) continue;
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = y * w + x;
      if (walls[i]) { walls[i] = 0; out[i] = kind; }
    }
  }
  return out;
}
