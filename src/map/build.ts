// Grid + image colours -> particle buffers for the map.
// World units are analysis cells; the map is centred on the origin, x right, z down
// the image, y up.

import type { MapGrid } from './analyze';

export interface BuildInput {
  grid: MapGrid;
  /** effective walls (auto walls with the user's edits applied), 1 per cell */
  walls: Uint8Array;
  /** colour image at `sub` times the grid resolution, RGB bytes */
  color: Uint8Array | Uint8ClampedArray;
  /** sub-particles per cell side (1 = low, 2 = high) */
  sub: number;
  /** wall layers per column (the shader stretches them to the wall height) */
  layers: number;
  seed?: number;
}

export interface MapBuffers {
  position: Float32Array;
  start: Float32Array;
  color: Float32Array;
  wall: Float32Array;
  rand: Float32Array;
  count: number;
  /** points near wall tops, for the floating dust */
  dust: Float32Array;
}

export function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SKIRT = 4; // depth of the slab under the map

export function buildParticles(inp: BuildInput): MapBuffers {
  const { grid, walls, color, sub, layers } = inp;
  const { w, h, relief } = grid;
  const rng = mulberry32(inp.seed ?? 7);
  const cw = w * sub;

  // count first so we allocate once
  let count = 0;
  const exposed = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
    if (walls[i]) {
      const open = edge || !walls[i - 1] || !walls[i + 1] || !walls[i - w] || !walls[i + w];
      exposed[i] = open ? 1 : 0;
      count += sub * sub * (open ? layers + 1 : 1);
    } else {
      const r = relief[i];
      count += sub * sub * (1 + (r > 0 ? Math.ceil(r / 0.6) : 0));
    }
    if (edge) count += SKIRT * sub;
  }

  const position = new Float32Array(count * 3);
  const start = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const wall = new Float32Array(count);
  const rand = new Float32Array(count);
  let k = 0;
  const ox = w / 2, oz = h / 2;
  const step = 1 / sub;
  const jit = step * 0.22;
  const span = Math.max(w, h);

  const push = (x: number, y: number, z: number, wt: number, ci: number, dim = 1) => {
    position[k * 3] = x; position[k * 3 + 1] = y; position[k * 3 + 2] = z;
    // fly in from a loose cloud above the board
    const a = rng() * Math.PI * 2, r = span * (0.3 + rng() * 0.7);
    start[k * 3] = Math.cos(a) * r; start[k * 3 + 1] = span * (0.4 + rng() * 0.6); start[k * 3 + 2] = Math.sin(a) * r;
    col[k * 3] = (color[ci * 3] / 255) * dim;
    col[k * 3 + 1] = (color[ci * 3 + 1] / 255) * dim;
    col[k * 3 + 2] = (color[ci * 3 + 2] / 255) * dim;
    wall[k] = wt;
    rand[k] = rng();
    k++;
  };

  const dustPts: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const isWall = walls[i] === 1;
    for (let sy = 0; sy < sub; sy++) for (let sx = 0; sx < sub; sx++) {
      const px = x + (sx + 0.5) * step - ox + (rng() - 0.5) * jit;
      const pz = y + (sy + 0.5) * step - oz + (rng() - 0.5) * jit;
      const ci = (y * sub + sy) * cw + (x * sub + sx);
      if (isWall) {
        push(px, 0, pz, 1, ci);
        if (exposed[i]) for (let l = 0; l < layers; l++) push(px, 0, pz, (l + 0.5 + (rng() - 0.5) * 0.3) / layers * 0.985, ci);
      } else {
        const r = relief[i];
        push(px, r, pz, -1, ci);
        if (r > 0) {
          const n = Math.ceil(r / 0.6);
          for (let l = 0; l < n; l++) push(px, (l / n) * r, pz, -1, ci, 0.6 + 0.4 * (l / n));
        }
      }
    }
    if (isWall && rng() < 0.06) dustPts.push(x - ox + 0.5, 1, y - oz + 0.5);
    else if (!isWall && rng() < 0.004) dustPts.push(x - ox + 0.5, 0, y - oz + 0.5);

    // slab skirt around the board edge so the map reads as a diorama tile
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
      const ci = (y * sub) * cw + x * sub;
      for (let d = 0; d < SKIRT * sub; d++) {
        const fx = x === 0 ? -ox : x === w - 1 ? w - ox : x - ox + rng();
        const fz = y === 0 ? -oz : y === h - 1 ? h - oz : y - oz + rng();
        push(fx, -(d + 0.5) * step, fz, -1, ci, 0.35 * (1 - d / (SKIRT * sub)) + 0.1);
      }
    }
  }
  return { position, start, color: col, wall, rand, count: k, dust: new Float32Array(dustPts) };
}
