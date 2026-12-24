import { expect } from 'chai';
import { getApiKeyLast4 } from './api-key-last4';

const API_KEY = '0123456789abcdef0123456789abc4f2';

function withAuthorization(authorization?: string) {
  return { headers: authorization === undefined ? {} : { authorization } };
}

describe('getApiKeyLast4', () => {
  it('returns the last 4 characters of the key sent with the ApiKey scheme', () => {
    expect(getApiKeyLast4(withAuthorization(`ApiKey ${API_KEY}`))).to.equal('c4f2');
  });

  it('returns the ending of a key of exactly 16 characters', () => {
    expect(getApiKeyLast4(withAuthorization('ApiKey 0123456789abcdef'))).to.equal('cdef');
  });

  it('returns nothing for a value shorter than 16 characters', () => {
    expect(getApiKeyLast4(withAuthorization('ApiKey 0123456789abcde'))).to.equal(undefined);
  });

  it('returns nothing for another scheme, a key without the scheme, or no header', () => {
    expect(getApiKeyLast4(withAuthorization(`Bearer ${API_KEY}`))).to.equal(undefined);
    expect(getApiKeyLast4(withAuthorization(API_KEY))).to.equal(undefined);
    expect(getApiKeyLast4(withAuthorization())).to.equal(undefined);
  });
});
