import { describe, expect, it } from 'vitest';
import { buildTerrain, classify, M, shapeTerrain, standAt, type TerrainSpec } from '../src/map/terrain';
import { TERRAIN } from '../src/data/terrain';
import { CLUSTERS } from '../src/data/terrainClusters';

/** a synthetic outdoor map: grass, a lake in the middle, a stand of trees and a boulder */
function meadow(w: number, h: number) {
  const rgb = new Uint8Array(w * h * 3);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    const lake = (x - 60) ** 2 + (y - 50) ** 2 < 20 ** 2;
    const tree = (x - 20) ** 2 + (y - 20) ** 2 < 10 ** 2;
    const rock = (x - 100) ** 2 + (y - 80) ** 2 < 6 ** 2;
    const n = rnd() * 20;
    const c = lake ? [40, 110, 200] : tree ? [25 + n, 70 + n * 2, 25] : rock ? [130 + n, 130 + n, 135 + n] : [140 + n, 170 + n, 90];
    rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2];
  }
  return rgb;
}

describe('terrain', () => {
  const w = 128, h = 100;
  const spec: TerrainSpec = {
    biome: 'forest',
    // sample points and polygons are in percent of the image
    s: { ground: [[70, 20], [31, 85]], water: [[47, 50]], tree: [[15.6, 20]], rock: [[78, 80]] },
    elev: [{ p: [80, 0, 100, 0, 100, 30, 80, 30], h: 2 }],
  };
  const mats = classify(meadow(w, h), w, h, spec);
  const sq = Math.min(w, h) / 32;
  const shape = shapeTerrain(mats, w, h, spec, sq, 3);

  it('classifies water, trees and rock from samples', () => {
    expect(mats[50 * w + 60]).toBe(M.water);
    expect(mats[20 * w + 20]).toBe(M.tree);
    expect(mats[80 * w + 100]).toBe(M.rock);
    expect(mats[90 * w + 10]).toBe(M.ground);
  });

  it('sinks the lake bed below its surface and lifts the plateau', () => {
    const lake = 50 * w + 60;
    expect(shape.liquid[lake]).toBeGreaterThan(shape.surf[lake]);
    const flat = standAt(shape, -30, 30);
    const plateau = standAt(shape, 116 - w / 2, 8 - h / 2);
    expect(plateau - flat).toBeGreaterThan(2 * sq * 0.8);
  });

  it('raises the boulder and gives the trees a crown', () => {
    expect(shape.surf[80 * w + 100]).toBeGreaterThan(shape.ground[80 * w + 100] + sq * 0.5);
    expect(shape.crowns.length).toBeGreaterThan(0);
    expect(shape.crown[20 * w + 20]).toBeGreaterThanOrEqual(0);
  });

  it('builds particles for every layer', () => {
    const color = new Uint8Array(w * h * 3).fill(128);
    for (const crown of ['round', 'cone', 'cap', 'palm'] as const) {
      const b = buildTerrain({ shape, color, sub: 1, biome: 'forest', crown });
      expect(b.solid.count).toBeGreaterThan(w * h * 0.9);
      expect(b.liquid.count).toBeGreaterThan(0);
      expect(b.canopy.count).toBeGreaterThan(0);
      expect(b.crowns.length).toBe(shape.crowns.length * 4);
      expect(Number.isFinite(b.solid.position.reduce((a, v) => a + v, 0))).toBe(true);
    }
  });

  it('has a spec with labelled clusters for every bundled terrain map', () => {
    for (const [id, s] of Object.entries(TERRAIN)) {
      const c = CLUSTERS[id];
      expect(c, id).toBeDefined();
      expect(s.k?.length, id).toBe(c.length);
    }
  });
});
