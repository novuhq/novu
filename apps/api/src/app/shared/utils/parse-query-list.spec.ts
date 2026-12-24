import { expect } from 'chai';
import express from 'express';
import { parseQueryList } from './parse-query-list';

describe('parseQueryList', () => {
  it('returns undefined for missing or empty values', () => {
    expect(parseQueryList(undefined)).to.equal(undefined);
    expect(parseQueryList(null)).to.equal(undefined);
    expect(parseQueryList('')).to.equal(undefined);
  });

  it('wraps a single value in an array', () => {
    expect(parseQueryList('a')).to.deep.equal(['a']);
  });

  it('keeps an array as is', () => {
    expect(parseQueryList(['a', 'b'])).to.deep.equal(['a', 'b']);
  });

  it('turns an index-keyed object back into an ordered list', () => {
    expect(parseQueryList({ '1': 'b', '0': 'a', '10': 'k', '2': 'c' })).to.deep.equal(['a', 'b', 'c', 'k']);
  });

  it('returns a non index-keyed object unchanged so validation rejects it', () => {
    const value = { foo: 'a' };

    expect(parseQueryList(value)).to.equal(value);
  });

  describe('with the API query parser (more than 20 items)', () => {
    // Same parser as apps/api/src/bootstrap.ts (`app.set('query parser', 'extended')`).
    const app = express();
    app.set('query parser', 'extended');
    const parseQueryString: (queryString: string) => Record<string, unknown> = app.get('query parser fn');

    const ids = Array.from({ length: 25 }, (_, index) => `org_1:user_${index}`);

    it('parses repeated keys', () => {
      const raw = parseQueryString(ids.map((id) => `ids=${encodeURIComponent(id)}`).join('&')).ids;

      expect(Array.isArray(raw)).to.equal(false);
      expect(parseQueryList(raw)).to.deep.equal(ids);
    });

    it('parses indexed keys', () => {
      const raw = parseQueryString(ids.map((id, index) => `ids[${index}]=${encodeURIComponent(id)}`).join('&')).ids;

      expect(Array.isArray(raw)).to.equal(false);
      expect(parseQueryList(raw)).to.deep.equal(ids);
    });

    it('keeps 20 or fewer repeated keys as an array', () => {
      const raw = parseQueryString(
        ids
          .slice(0, 20)
          .map((id) => `ids=${encodeURIComponent(id)}`)
          .join('&')
      ).ids;

      expect(parseQueryList(raw)).to.deep.equal(ids.slice(0, 20));
    });
  });
});
