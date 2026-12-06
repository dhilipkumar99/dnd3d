import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../src/data/categories';

describe('map categories', () => {
  const maps: { id: string; cat: string }[] = JSON.parse(readFileSync('public/maps/maps.json', 'utf8'));

  it('puts every bundled map in exactly one subcategory of its own category', () => {
    const seen = new Map<string, string>();
    for (const c of CATEGORIES) for (const s of c.subs) for (const id of s.maps) {
      expect(seen.has(id), `${id} listed twice`).toBe(false);
      seen.set(id, c.id);
    }
    for (const m of maps) expect(seen.get(m.id), m.id).toBe(m.cat);
    expect(seen.size).toBe(maps.length);
  });
});
