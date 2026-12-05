import { describe, expect, it } from 'vitest';
import { analyze, KIND_WALL } from '../src/map/analyze';
import { buildParticles } from '../src/map/build';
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

  it('builds a particle buffer with wall columns', () => {
    const color = new Uint8Array(w * h * 3 * 4).fill(128);
    const b = buildParticles({ grid: g, walls: g.autoWalls, color, sub: 2, layers: 8 });
    expect(b.count).toBeGreaterThan(w * h * 4);
    let walls = 0;
    for (let i = 0; i < b.count; i++) if (b.wall[i] >= 0) walls++;
    expect(walls).toBeGreaterThan(1000);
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
