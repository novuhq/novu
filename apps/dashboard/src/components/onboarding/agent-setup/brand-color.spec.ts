import { describe, expect, it } from 'vitest';
import { getBrandRefetchInterval, pickBrandButtonColor } from './brand-color';

describe('pickBrandButtonColor', () => {
  it('takes the first brand color white text reads on', () => {
    expect(pickBrandButtonColor([{ hex: '#DD2450', name: 'Crimson' }])).toBe('#dd2450');
  });

  it('skips a color too light for white text', () => {
    expect(
      pickBrandButtonColor([
        { hex: '#ffffff', name: 'White' },
        { hex: '#ffe45c', name: 'Yellow' },
        { hex: '1558d6', name: 'Blue' },
      ])
    ).toBe('#1558d6');
  });

  it('skips a mid-gray, which is below 4.5:1 with white text', () => {
    expect(pickBrandButtonColor([{ hex: '#888888', name: 'Gray' }])).toBeUndefined();
  });

  it('gives nothing when no color fits, so the default stays', () => {
    expect(pickBrandButtonColor(undefined)).toBeUndefined();
    expect(pickBrandButtonColor([])).toBeUndefined();
    expect(pickBrandButtonColor([{ hex: '#fafafa', name: 'Snow' }])).toBeUndefined();
    expect(pickBrandButtonColor([{ hex: 'rgb(0,0,0)', name: 'Black' }])).toBeUndefined();
  });
});

describe('getBrandRefetchInterval', () => {
  it('keeps asking at first, whatever the answer, so a lookup that starts late is seen', () => {
    expect(getBrandRefetchInterval(undefined, 0)).toBe(3000);
    expect(getBrandRefetchInterval('completed', 29_000)).toBe(3000);
  });

  it('keeps asking after that only while the lookup is running', () => {
    expect(getBrandRefetchInterval('pending', 60_000)).toBe(3000);
    expect(getBrandRefetchInterval('completed', 60_000)).toBe(false);
    expect(getBrandRefetchInterval(undefined, 60_000)).toBe(false);
  });

  it('gives up on a lookup that never ends', () => {
    expect(getBrandRefetchInterval('pending', 120_000)).toBe(false);
  });
});
