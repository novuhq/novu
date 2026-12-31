import { describe, expect, it } from 'vitest';
import { pickBrandButtonColor } from './brand-color';

describe('pickBrandButtonColor', () => {
  it('takes the first brand color white text reads on', () => {
    expect(pickBrandButtonColor([{ hex: '#DD2450', name: 'Crimson' }])).toBe('#dd2450');
  });

  it('skips a color too light for white text', () => {
    expect(
      pickBrandButtonColor([
        { hex: '#ffffff', name: 'White' },
        { hex: '#ffe45c', name: 'Yellow' },
        { hex: '1a73e8', name: 'Blue' },
      ])
    ).toBe('#1a73e8');
  });

  it('gives nothing when no color fits, so the default stays', () => {
    expect(pickBrandButtonColor(undefined)).toBeUndefined();
    expect(pickBrandButtonColor([])).toBeUndefined();
    expect(pickBrandButtonColor([{ hex: '#fafafa', name: 'Snow' }])).toBeUndefined();
    expect(pickBrandButtonColor([{ hex: 'rgb(0,0,0)', name: 'Black' }])).toBeUndefined();
  });
});
