import { describe, expect, it } from 'vitest';
import { auraOf, normalizeToken, OTHER_COLORS, type TokenData } from '../src/scene/tokens';
import { figurePoints } from '../src/scene/humanoid';

const tok = (p: Partial<TokenData>): TokenData => ({ id: 'a', allegiance: 'friendly', size: 'medium', name: 'A', x: 0, z: 0, rot: 0, ...p });

describe('figure sides', () => {
  it('keeps other figures and their colour, green by default', () => {
    expect(auraOf(normalizeToken(tok({ allegiance: 'other' })))).toBe(OTHER_COLORS.green.hex);
    expect(normalizeToken(tok({ allegiance: 'other', color: 'violet' })).color).toBe('violet');
    expect(auraOf(tok({ allegiance: 'other', color: 'indigo' }))).toBe(OTHER_COLORS.indigo.hex);
  });

  it('drops colours from allies and enemies, and unknown sides become allies', () => {
    expect(normalizeToken(tok({ allegiance: 'enemy', color: 'orange' })).color).toBeUndefined();
    expect(normalizeToken(tok({ allegiance: 'neutral' as never })).allegiance).toBe('friendly');
    expect(normalizeToken(tok({ allegiance: 'other', color: '#123456' as never })).color).toBeUndefined();
  });

  it('keeps townsfolk, in white', () => {
    expect(auraOf(normalizeToken(tok({ allegiance: 'townsfolk' })))).toBe('#ffffff');
    expect(figurePoints('townsfolk').count).toBeGreaterThan(6000);
  });

  it('builds the hooded wanderer', () => {
    const f = figurePoints('other');
    expect(f.count).toBeGreaterThan(6000);
    expect(f.glow.some((g) => g === 1)).toBe(true);
  });
});
