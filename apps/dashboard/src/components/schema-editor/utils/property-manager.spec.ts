import { describe, expect, it } from 'vitest';
import { toPropertyKeys } from './property-manager';

describe('toPropertyKeys', () => {
  it('has no keys without a path', () => {
    expect(toPropertyKeys(undefined)).toEqual([]);
    expect(toPropertyKeys('')).toEqual([]);
  });

  it('reads a top-level property and the keys of nested ones', () => {
    expect(toPropertyKeys('otp')).toEqual(['otp']);
    expect(toPropertyKeys('user.credentials.token')).toEqual(['user', 'credentials', 'token']);
  });

  it("drops the `[n]` an array's items add to its key", () => {
    expect(toPropertyKeys('addresses[n].zip')).toEqual(['addresses', 'zip']);
    expect(toPropertyKeys('user.cards[n].pin')).toEqual(['user', 'cards', 'pin']);
  });

  it('splits a name being typed at its `.`, since the path is dotted', () => {
    expect(toPropertyKeys('user.otp.code')).toEqual(['user', 'otp', 'code']);
  });
});
