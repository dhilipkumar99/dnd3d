import { describe, expect, it } from 'vitest';
import { buildSurround, SURROUNDS } from '../src/scene/surround';

describe('surroundings', () => {
  it('offers the default plus a city, a town, grass and snow', () => {
    expect(SURROUNDS.map((s) => s.id)).toEqual(['default', 'city', 'town', 'grass', 'snow']);
  });

  for (const kind of ['city', 'town', 'grass', 'snow'] as const) {
    it(`builds the ${kind} around a board without touching it`, () => {
      const w = 96, h = 72, sq = 3;
      const p = buildSurround(kind, w, h, sq, 7, [0.3, 0.3, 0.2]);
      expect(p.count).toBeGreaterThan(1000);
      expect(p.position.length).toBe(p.count * 3);
      let inside = 0, bad = 0;
      for (let i = 0; i < p.count; i++) {
        const x = p.position[i * 3], y = p.position[i * 3 + 1], z = p.position[i * 3 + 2];
        if (!Number.isFinite(x + y + z)) bad++;
        if (Math.abs(x) < w / 2 - 1 && Math.abs(z) < h / 2 - 1) inside++;
      }
      expect(bad).toBe(0);
      expect(inside).toBe(0);
    });
  }
});
