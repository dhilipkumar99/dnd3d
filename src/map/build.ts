// Grid + image colours -> particle buffers.
// World units are analysis cells; the map is centred on the origin, x right, z down
// the image, y up. Two layers:
//  - floor: the ground art and prop relief, opaque.
//  - structure: walls through every storey and the upper floors, drawn translucent
//    so rooms on every level stay visible. Heights are in storey units (the shader
//    multiplies by the storey height, so the height slider needs no rebuild).

import type { MapGrid } from './analyze';
import type { StoryPlan } from './stories';

export function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SKIRT = 4; // depth of the slab under the map

export interface FloorInput {
  grid: MapGrid;
  walls: Uint8Array;
  /** colour image at `sub` times the grid resolution, RGB bytes */
  color: Uint8Array | Uint8ClampedArray;
  sub: number;
  seed?: number;
}

export interface FloorBuffers {
  position: Float32Array;
  start: Float32Array;
  color: Float32Array;
  rand: Float32Array;
  count: number;
}

class Writer {
  position: Float32Array; start: Float32Array; color: Float32Array; rand: Float32Array;
  story: Float32Array; kind: Float32Array;
  k = 0;
  constructor(cap: number, private span: number, private rng: () => number) {
    this.position = new Float32Array(cap * 3); this.start = new Float32Array(cap * 3);
    this.color = new Float32Array(cap * 3); this.rand = new Float32Array(cap);
    this.story = new Float32Array(cap); this.kind = new Float32Array(cap);
  }
  push(x: number, y: number, z: number, r: number, g: number, b: number, story = 0, kind = 0) {
    const k = this.k++;
    const rng = this.rng;
    this.position[k * 3] = x; this.position[k * 3 + 1] = y; this.position[k * 3 + 2] = z;
    // fly in from a loose cloud above the board
    const a = rng() * Math.PI * 2, rr = this.span * (0.3 + rng() * 0.7);
    this.start[k * 3] = Math.cos(a) * rr; this.start[k * 3 + 1] = this.span * (0.4 + rng() * 0.6); this.start[k * 3 + 2] = Math.sin(a) * rr;
    this.color[k * 3] = r; this.color[k * 3 + 1] = g; this.color[k * 3 + 2] = b;
    this.rand[k] = rng();
    this.story[k] = story; this.kind[k] = kind;
  }
}

export function buildFloor(inp: FloorInput): FloorBuffers {
  const { grid, walls, color, sub } = inp;
  const { w, h, relief } = grid;
  const rng = mulberry32(inp.seed ?? 7);
  const cw = w * sub;
  let cap = 0;
  for (let i = 0; i < w * h; i++) cap += sub * sub * (1 + (!walls[i] && relief[i] > 0 ? Math.ceil(relief[i] / 0.6) : 0));
  cap += (2 * (w + h)) * SKIRT * sub;
  const out = new Writer(cap, Math.max(w, h), rng);
  const ox = w / 2, oz = h / 2, step = 1 / sub, jit = step * 0.22;

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const r = walls[i] ? 0 : relief[i];
    for (let sy = 0; sy < sub; sy++) for (let sx = 0; sx < sub; sx++) {
      const px = x + (sx + 0.5) * step - ox + (rng() - 0.5) * jit;
      const pz = y + (sy + 0.5) * step - oz + (rng() - 0.5) * jit;
      const ci = ((y * sub + sy) * cw + (x * sub + sx)) * 3;
      const cr = color[ci] / 255, cg = color[ci + 1] / 255, cb = color[ci + 2] / 255;
      // under walls the floor shows through the translucent wall: darken it a little
      const d = walls[i] ? 0.7 : 1;
      out.push(px, r, pz, cr * d, cg * d, cb * d);
      if (r > 0) {
        const n = Math.ceil(r / 0.6);
        for (let l = 0; l < n; l++) { const f = 0.6 + 0.4 * (l / n); out.push(px, (l / n) * r, pz, cr * f, cg * f, cb * f); }
      }
    }
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
      const ci = ((y * sub) * cw + x * sub) * 3;
      for (let d = 0; d < SKIRT * sub; d++) {
        const fx = x === 0 ? -ox : x === w - 1 ? w - ox : x - ox + rng();
        const fz = y === 0 ? -oz : y === h - 1 ? h - oz : y - oz + rng();
        const f = 0.35 * (1 - d / (SKIRT * sub)) + 0.1;
        out.push(fx, -(d + 0.5) * step, fz, color[ci] / 255 * f, color[ci + 1] / 255 * f, color[ci + 2] / 255 * f);
      }
    }
  }
  return { position: out.position, start: out.start, color: out.color, rand: out.rand, count: out.k };
}

export interface StructureInput {
  grid: MapGrid;
  walls: Uint8Array;
  plan: StoryPlan;
  color: Uint8Array | Uint8ClampedArray;
  sub: number;
  /** wall layers per storey */
  layers: number;
  seed?: number;
}

export interface StructureBuffers {
  position: Float32Array;
  start: Float32Array;
  color: Float32Array;
  rand: Float32Array;
  /** storey each particle belongs to */
  story: Float32Array;
  /** 0 = wall side, 1 = wall cap, 2 = upper floor */
  kind: Float32Array;
  count: number;
  /** points near wall tops (y in storey units), for the floating dust */
  dust: Float32Array;
}

export const KIND_SIDE = 0, KIND_CAP = 1, KIND_SLAB = 2;

/** opening height of a doorway as a share of the storey: a door leaves a lintel, a hall doorway nearly the full height */
const DOOR_TOP = [0, 0.68, 0.9];

export function buildStructure(inp: StructureInput): StructureBuffers {
  const { grid, walls, plan, color, layers } = inp;
  const { w, h } = grid;
  const S = plan.stories;
  const rng = mulberry32((inp.seed ?? 7) + 101);
  // tall buildings: one particle column per cell keeps the count sane
  const sub = S >= 3 ? 1 : inp.sub;
  const csub = inp.sub; // colour image resolution
  const cw = w * csub;
  const ox = w / 2, oz = h / 2;

  const exposed = new Uint8Array(w * h);
  let cap = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (walls[i]) {
      const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      exposed[i] = edge || !walls[i - 1] || !walls[i + 1] || !walls[i - w] || !walls[i + w] ? 1 : 0;
      const H = plan.structural[i] ? S : 1;
      cap += sub * sub * (exposed[i] ? layers * H + H : H);
    } else if (grid.doors[i]) {
      const up = S > 1 && plan.foot[i] ? S - 1 : 0;
      cap += sub * sub * (layers + 2) * (1 + up);
    } else if (plan.slab[i]) cap += (S - 1);
  }
  const out = new Writer(cap, Math.max(w, h), rng);
  const step = 1 / sub, jit = step * 0.22;

  // upper floors: planks in a tone taken from the building's own floors
  const tone = floorTone(grid, plan, color, csub);
  const dustPts: number[] = [];

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (walls[i]) {
      const H = plan.structural[i] ? S : 1;
      for (let sy = 0; sy < sub; sy++) for (let sx = 0; sx < sub; sx++) {
        const px = x + (sx + 0.5) * step - ox + (rng() - 0.5) * jit;
        const pz = y + (sy + 0.5) * step - oz + (rng() - 0.5) * jit;
        const ci = ((y * csub + Math.min(csub - 1, sy)) * cw + (x * csub + Math.min(csub - 1, sx))) * 3;
        const cr = color[ci] / 255, cg = color[ci + 1] / 255, cb = color[ci + 2] / 255;
        for (let s = 0; s < H; s++) {
          // a cap at every storey line reads as the floor beam / wall top
          out.push(px, s + 1, pz, cr, cg, cb, s, KIND_CAP);
          if (exposed[i]) for (let l = 0; l < layers; l++) {
            out.push(px, s + (l + 0.5 + (rng() - 0.5) * 0.3) / layers * 0.985, pz, cr, cg, cb, s, KIND_SIDE);
          }
        }
      }
      if (rng() < 0.05) dustPts.push(x - ox + 0.5, H, y - oz + 0.5);
    } else if (grid.doors[i]) {
      // doorway: open below the lintel on the ground storey; above it the wall carries on
      const top = DOOR_TOP[grid.doors[i]] ?? DOOR_TOP[1];
      const H = S > 1 && plan.foot[i] ? S : 1;
      for (let sy = 0; sy < sub; sy++) for (let sx = 0; sx < sub; sx++) {
        const px = x + (sx + 0.5) * step - ox + (rng() - 0.5) * jit;
        const pz = y + (sy + 0.5) * step - oz + (rng() - 0.5) * jit;
        const ci = ((y * csub + Math.min(csub - 1, sy)) * cw + (x * csub + Math.min(csub - 1, sx))) * 3;
        const cr = color[ci] / 255, cg = color[ci + 1] / 255, cb = color[ci + 2] / 255;
        for (let s = 0; s < H; s++) {
          out.push(px, s + 1, pz, cr, cg, cb, s, KIND_CAP);
          for (let l = 0; l < layers; l++) {
            const f = (l + 0.5 + (rng() - 0.5) * 0.3) / layers * 0.985;
            if (s === 0 && f < top) continue;
            out.push(px, s + f, pz, cr, cg, cb, s, KIND_SIDE);
          }
          // the lintel's underside reads as a beam
          if (s === 0) out.push(px, top, pz, cr * 1.1, cg * 1.1, cb * 1.1, 0, KIND_CAP);
        }
      }
    } else if (plan.slab[i]) {
      const roomId = plan.room[i];
      const t = 0.88 + 0.24 * hash(roomId * 7.13 + 1.7);       // rooms differ slightly
      const plank = Math.floor(y / 3);                          // planks run along x, 3 cells wide
      const v = 0.86 + 0.24 * hash(plank * 31.7 + Math.floor((x + plank * 5) / 9) * 7.9);
      const seam = y % 3 === 0 || (x + plank * 5) % 9 === 0 ? 0.78 : 1;
      for (let s = 1; s < S; s++) {
        const f = t * v * seam;
        out.push(x + 0.5 - ox + (rng() - 0.5) * 0.2, s, y + 0.5 - oz + (rng() - 0.5) * 0.2, tone[0] * f, tone[1] * f, tone[2] * f, s, KIND_SLAB);
      }
    }
  }
  return {
    position: out.position, start: out.start, color: out.color, rand: out.rand,
    story: out.story, kind: out.kind, count: out.k, dust: new Float32Array(dustPts),
  };
}

function hash(n: number) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

/** mean ground-floor colour of the building interior, pulled toward warm timber */
function floorTone(grid: MapGrid, plan: StoryPlan, color: Uint8Array | Uint8ClampedArray, csub: number): [number, number, number] {
  const { w, h } = grid;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const i = y * w + x;
    if (!plan.slab[i]) continue;
    const ci = ((y * csub) * w * csub + x * csub) * 3;
    r += color[ci]; g += color[ci + 1]; b += color[ci + 2]; n++;
  }
  const wood = [0.78, 0.56, 0.34];
  if (!n) return wood as [number, number, number];
  // mostly fresh timber, tinted by the building's own floors, so upper floors read apart from the ground art
  return [0.72 * wood[0] + 0.28 * r / n / 255, 0.72 * wood[1] + 0.28 * g / n / 255, 0.72 * wood[2] + 0.28 * b / n / 255];
}
