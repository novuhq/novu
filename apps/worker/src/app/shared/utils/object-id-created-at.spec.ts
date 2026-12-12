import { expect } from 'chai';
import { getObjectIdCreatedAt } from './object-id-created-at';

describe('getObjectIdCreatedAt', () => {
  it('returns the creation time encoded in the ObjectId', () => {
    expect(getObjectIdCreatedAt('65a1b2c3d4e5f60718293a4b')).to.equal(new Date(0x65a1b2c3 * 1000).toISOString());
  });

  it('returns undefined for values that are not ObjectIds', () => {
    expect(getObjectIdCreatedAt(undefined)).to.equal(undefined);
    expect(getObjectIdCreatedAt('')).to.equal(undefined);
    expect(getObjectIdCreatedAt('organization-id')).to.equal(undefined);
    expect(getObjectIdCreatedAt('65a1b2c3d4e5f60718293a4')).to.equal(undefined);
  });
});
