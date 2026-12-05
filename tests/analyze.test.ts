import { describe, expect, it } from 'vitest';
import { analyze, KIND_WALL } from '../src/map/analyze';
import { buildFloor, buildStructure } from '../src/map/build';
import { planStories } from '../src/map/stories';
import { rle, unrle } from '../src/store';

/** a synthetic floor plan: noisy dark floor, two light rooms' walls */
function plan(w: number, h: number) {
  const rgb = new Uint8Array(w * h * 3);
  let s = 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    const wall = ((x >= 20 && x <= 23) || (x >= 120 && x <= 123) || (x >= 70 && x <= 73)) && y >= 20 && y <= 180
      || ((y >= 20 && y <= 23) || (y >= 177 && y <= 180)) && x >= 20 && x <= 123;
    const v = wall ? 200 : 70 + rnd() * 50;
    rgb[i] = v; rgb[i + 1] = v * 0.9; rgb[i + 2] = v * 0.8;
  }
  return rgb;
}

describe('analyze', () => {
  const w = 150, h = 200;
  const g = analyze(plan(w, h), w, h);

  it('finds the drawn walls', () => {
    let hit = 0, total = 0;
    for (let y = 30; y < 170; y++) for (const x of [21, 22, 71, 72, 121, 122]) { total++; if (g.kind[y * w + x] === KIND_WALL) hit++; }
    expect(hit / total).toBeGreaterThan(0.9);
  });

  it('leaves open floor alone', () => {
    let wall = 0, total = 0;
    for (let y = 40; y < 160; y++) for (let x = 35; x < 60; x++) { total++; if (g.kind[y * w + x] === KIND_WALL) wall++; }
    expect(wall / total).toBeLessThan(0.05);
  });

  it('builds floor and wall particles', () => {
    const color = new Uint8Array(w * h * 3 * 4).fill(128);
    const f = buildFloor({ grid: g, walls: g.autoWalls, color, sub: 2 });
    expect(f.count).toBeGreaterThan(w * h * 4);
    const plan = planStories(g.autoWalls, w, h, 1);
    const s = buildStructure({ grid: g, walls: g.autoWalls, plan, color, sub: 2, layers: 8 });
    expect(s.count).toBeGreaterThan(1000);
  });
});

describe('stories', () => {
  const w = 150, h = 200;
  const g = analyze(plan(w, h), w, h);
  const p = planStories(g.autoWalls, w, h, 3);

  it('puts an upper floor over the building, not the yard', () => {
    let inside = 0, outside = 0;
    for (let y = 40; y < 160; y++) { if (p.slab[y * w + 45]) inside++; if (p.slab[y * w + 140]) outside++; }
    expect(inside).toBeGreaterThan(100);
    expect(outside).toBe(0);
  });

  it('carries building walls up as structure and stacks storeys', () => {
    expect(p.structural[100 * w + 21]).toBe(1);
    const color = new Uint8Array(w * h * 3 * 4).fill(128);
    const s = buildStructure({ grid: g, walls: g.autoWalls, plan: p, color, sub: 2, layers: 8 });
    let maxStory = 0, slabs = 0;
    for (let i = 0; i < s.count; i++) { maxStory = Math.max(maxStory, s.story[i]); if (s.kind[i] === 2) slabs++; }
    expect(maxStory).toBe(2);
    expect(slabs).toBeGreaterThan(5000);
  });
});

describe('rle', () => {
  it('round-trips sparse edits', () => {
    const a = new Uint8Array(5000);
    a.fill(1, 100, 180); a.fill(2, 4000, 4100);
    const r = rle(a);
    expect(r.length).toBe(10);
    expect(unrle(r, a.length)).toEqual(a);
  });
});

import { WALLS } from '../src/data/walls';
import { STORIES } from '../src/data/stories';

describe('traced walls', () => {
  it('every bundled map has a trace', () => {
    for (const id of Object.keys(STORIES)) expect(WALLS[id], id).toBeTruthy();
  });
  it('rasterises a traced rectangle onto the grid', () => {
    const w = 100, h = 80;
    const rgb = new Uint8Array(w * h * 3).fill(120);
    const g = analyze(rgb, w, h, { lines: [[10, 10, 90, 10, 90, 90, 10, 90, 10, 10]], thickness: 2 });
    expect(g.autoWalls[Math.round(0.1 * h) * w + 50]).toBe(1); // on the top edge
    expect(g.autoWalls[Math.round(0.5 * h) * w + 50]).toBe(0); // room interior stays floor
  });
});

describe('doorways', () => {
  it('every bundled map has doorways', () => {
    for (const id of Object.keys(STORIES)) expect(WALLS[id].doors?.length, id).toBeGreaterThan(0);
  });
  it('cuts a door through a traced wall and keeps a lintel above it', () => {
    const w = 100, h = 80;
    const rgb = new Uint8Array(w * h * 3).fill(120);
    const g = analyze(rgb, w, h, { lines: [[10, 50, 90, 50]], thickness: 2, doors: [[50, 50, 6], [25, 50, 8, 2]] });
    const y = Math.round(0.5 * h);
    expect(g.autoWalls[y * w + 50]).toBe(0);
    expect(g.doors[y * w + 50]).toBe(1);
    expect(g.doors[y * w + 25]).toBe(2);
    expect(g.autoWalls[y * w + 40]).toBe(1); // wall either side stays
    const color = new Uint8Array(w * h * 3 * 4).fill(100);
    const plan = planStories(g.autoWalls, w, h, 1);
    const s = buildStructure({ grid: g, walls: g.autoWalls, plan, color, sub: 2, layers: 8 });
    // lintel particles sit above the door opening only
    let low = 0, high = 0;
    for (let k = 0; k < s.count; k++) {
      const x = s.position[k * 3] + w / 2, z = s.position[k * 3 + 2] + h / 2;
      if (Math.abs(x - 50) < 1.5 && Math.abs(z - y) < 0.6) { if (s.position[k * 3 + 1] < 0.6) low++; else high++; }
    }
    expect(low).toBe(0);
    expect(high).toBeGreaterThan(0);
  });
});
