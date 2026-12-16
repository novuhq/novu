import { describe, expect, it, vi } from 'vitest';
import {
  blocksResend,
  FILTERED_VALUE,
  filterQueryAndRouteParams,
  filterSensitiveFields,
  filterWithSensitiveFields,
  getFilteredFields,
} from './sensitive-field-filter';
import { createSensitiveFieldMatcher, MAX_SENSITIVE_FIELD_DEPTH } from './sensitive-field-matcher';

// The real matcher, counted, to see how often a list builds one.
vi.mock('./sensitive-field-matcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sensitive-field-matcher')>();

  return { ...actual, createSensitiveFieldMatcher: vi.fn(actual.createSensitiveFieldMatcher) };
});

const matcher = createSensitiveFieldMatcher(['otp', 'token']);

describe('filterSensitiveFields', () => {
  it('sets the value of every matching key to [filtered]', () => {
    expect(filterSensitiveFields({ otp: '482913', name: 'Maria' }, matcher)).toEqual({
      otp: FILTERED_VALUE,
      name: 'Maria',
    });
  });

  it('filters keys at any depth, inside objects and arrays', () => {
    const payload = { user: { resetToken: 'abc', name: 'Maria' }, codes: [{ otp: '1' }, { label: 'x' }, { otp: '2' }] };

    expect(filterSensitiveFields(payload, matcher)).toEqual({
      user: { resetToken: FILTERED_VALUE, name: 'Maria' },
      codes: [{ otp: FILTERED_VALUE }, { label: 'x' }, { otp: FILTERED_VALUE }],
    });
  });

  it('replaces the whole value of a matching key, whatever it holds', () => {
    expect(filterSensitiveFields({ otp: { code: '1', expiry: 2 }, token: ['a', 'b'], n: 1 }, matcher)).toEqual({
      otp: FILTERED_VALUE,
      token: FILTERED_VALUE,
      n: 1,
    });
  });

  it('filters inside strings that hold JSON and serializes them back', () => {
    const raw = JSON.stringify({ request: { body: { otp: '482913', id: 4 }, token: 'abc' } });

    expect(filterSensitiveFields({ raw }, matcher)).toEqual({
      raw: JSON.stringify({ request: { body: { otp: FILTERED_VALUE, id: 4 }, token: FILTERED_VALUE } }),
    });
    expect(filterSensitiveFields(JSON.stringify([{ token: 'abc' }]), matcher)).toBe(
      JSON.stringify([{ token: FILTERED_VALUE }])
    );
  });

  it('filters JSON held in a string inside JSON held in a string', () => {
    const inner = JSON.stringify({ otp: '1' });

    expect(filterSensitiveFields({ raw: JSON.stringify({ inner }) }, matcher)).toEqual({
      raw: JSON.stringify({ inner: JSON.stringify({ otp: FILTERED_VALUE }) }),
    });
  });

  it('gives back the same string when nothing in it matches', () => {
    const formatted = '{ "name": "Maria" }';

    expect(filterSensitiveFields(formatted, matcher)).toBe(formatted);
    expect(filterSensitiveFields('otp', matcher)).toBe('otp');
    expect(filterSensitiveFields({ raw: formatted }, matcher).raw).toBe(formatted);
  });

  it('gives back the value itself when nothing matches', () => {
    const payload = { user: { name: 'Maria' }, items: [1, 2] };

    expect(filterSensitiveFields(payload, matcher)).toBe(payload);
    expect(filterSensitiveFields(payload, createSensitiveFieldMatcher([]))).toBe(payload);
    expect(filterSensitiveFields(undefined, matcher)).toBeUndefined();
    expect(filterSensitiveFields(null, matcher)).toBeNull();
    expect(filterSensitiveFields(42, matcher)).toBe(42);
  });

  it('never changes the value it is given', () => {
    const payload = {
      otp: '1',
      user: { resetToken: 'abc', tags: ['a'] },
      codes: [{ otp: '2' }],
      raw: JSON.stringify({ token: 'x' }),
    };
    const before = structuredClone(payload);

    filterSensitiveFields(payload, matcher);

    expect(payload).toEqual(before);
  });

  it('gives back the filtered value itself when run twice', () => {
    const payload = { otp: { code: '1' }, user: { resetToken: 'abc' }, raw: JSON.stringify({ token: 'x' }) };
    const once = filterSensitiveFields(payload, matcher);

    expect(filterSensitiveFields(once, matcher)).toBe(once);
  });

  it('keeps a key named __proto__ as a plain key', () => {
    const payload = JSON.parse('{"__proto__": {"otp": "1", "name": "Maria"}}');
    const filtered = filterSensitiveFields(payload, matcher);

    expect(Object.getPrototypeOf(filtered)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(filtered, '__proto__')?.value).toEqual({
      otp: FILTERED_VALUE,
      name: 'Maria',
    });
  });
});

describe('filterSensitiveFields on a serialized column', () => {
  it('filters a JSON object or array held in a string', () => {
    const payload = JSON.stringify({ otp: '482913', user: { resetToken: 'abc', name: 'Maria' } });

    expect(filterSensitiveFields(payload, matcher)).toBe(
      JSON.stringify({ otp: FILTERED_VALUE, user: { resetToken: FILTERED_VALUE, name: 'Maria' } })
    );
  });

  it('gives back text that is not JSON, JSON that holds no object or array, and JSON with no match unchanged', () => {
    const formatted = '{\n  "name": "Maria"\n}';

    expect(filterSensitiveFields('', matcher)).toBe('');
    expect(filterSensitiveFields('otp=482913', matcher)).toBe('otp=482913');
    expect(filterSensitiveFields('{"otp": "482913"', matcher)).toBe('{"otp": "482913"');
    expect(filterSensitiveFields('"otp"', matcher)).toBe('"otp"');
    expect(filterSensitiveFields(formatted, matcher)).toBe(formatted);
  });

  it('filters JSON that starts with whitespace JSON itself does not allow, such as a byte order mark', () => {
    expect(filterSensitiveFields('﻿{"otp":"1"}', matcher)).toBe(`{"otp":"${FILTERED_VALUE}"}`);
    expect(filterSensitiveFields(' {"otp":"1"} ', matcher)).toBe(`{"otp":"${FILTERED_VALUE}"}`);
    expect(getFilteredFields({ note: `﻿{"otp":"${FILTERED_VALUE}"}` }, matcher)).toEqual([
      { path: ['note', { json: true }, 'otp'], word: 'otp' },
    ]);
  });
});

describe('getFilteredFields', () => {
  it('lists the matching keys that hold [filtered], at any depth and inside JSON strings', () => {
    const stored = {
      otp: FILTERED_VALUE,
      user: { resetToken: FILTERED_VALUE, name: 'Maria' },
      codes: [{ otp: FILTERED_VALUE }],
      raw: JSON.stringify({ request: { token: FILTERED_VALUE } }),
    };

    expect(getFilteredFields(stored, matcher)).toEqual([
      { path: ['otp'], word: 'otp' },
      { path: ['user', 'resetToken'], word: 'token' },
      { path: ['codes', 0, 'otp'], word: 'otp' },
      { path: ['raw', { json: true }, 'request', 'token'], word: 'token' },
    ]);
  });

  it('leaves out matching keys that still hold a real value, and keys that hold [filtered] but do not match', () => {
    const stored = {
      otp: '482913',
      token: { value: FILTERED_VALUE },
      name: FILTERED_VALUE,
      resetToken: FILTERED_VALUE,
    };

    expect(getFilteredFields(stored, matcher)).toEqual([{ path: ['resetToken'], word: 'token' }]);
  });

  it('lists every match once the value has been filtered', () => {
    const payload = { otp: { code: '1' }, user: { resetToken: 'abc' }, raw: JSON.stringify({ token: 'x' }) };

    expect(getFilteredFields(payload, matcher)).toEqual([]);
    expect(getFilteredFields(filterSensitiveFields(payload, matcher), matcher)).toEqual([
      { path: ['otp'], word: 'otp' },
      { path: ['user', 'resetToken'], word: 'token' },
      { path: ['raw', { json: true }, 'token'], word: 'token' },
    ]);
  });

  it('finds nothing in empty or primitive values', () => {
    expect(getFilteredFields(undefined, matcher)).toEqual([]);
    expect(getFilteredFields(FILTERED_VALUE, matcher)).toEqual([]);
    expect(getFilteredFields({ otp: FILTERED_VALUE }, createSensitiveFieldMatcher([]))).toEqual([]);
  });
});

describe('filterQueryAndRouteParams', () => {
  it('filters query parameters whose names match, and keeps the rest as sent', () => {
    expect(
      filterQueryAndRouteParams('/v1/x?token=abc123&name=Maria%20S&otpCode=1&page=2', '/v1/x', '/v1/x', matcher)
    ).toEqual({ url: '/v1/x?token=[filtered]&name=Maria%20S&otpCode=[filtered]&page=2', path: '/v1/x' });
  });

  it('filters route parameters whose names match, in the path and in the URL', () => {
    expect(
      filterQueryAndRouteParams('/v1/x/abc/items/7?page=2', '/v1/x/abc/items/7', '/v1/x/:token/items/:itemId', matcher)
    ).toEqual({ url: '/v1/x/[filtered]/items/7?page=2', path: '/v1/x/[filtered]/items/7' });
  });

  it('reads parameter names as sent: encoded, with brackets, and repeated', () => {
    expect(
      filterQueryAndRouteParams(
        '/v1/x?user%5BresetToken%5D=a&user[otp]=b&token=c&token=d&reset+token=e',
        '/v1/x',
        undefined,
        matcher
      ).url
    ).toBe(
      '/v1/x?user%5BresetToken%5D=[filtered]&user[otp]=[filtered]&token=[filtered]&token=[filtered]&reset+token=[filtered]'
    );
  });

  it('keeps a parameter without a value, and a name it cannot decode, as sent', () => {
    expect(filterQueryAndRouteParams('/v1/x?token&%E0%A4%A=1&otp=', '/v1/x', undefined, matcher).url).toBe(
      '/v1/x?token&%E0%A4%A=1&otp=[filtered]'
    );
  });

  it('pairs path and pattern segments by position, so a trailing slash still lines up', () => {
    expect(filterQueryAndRouteParams('/v1/x/abc/', '/v1/x/abc/', '/v1/x/:token', matcher)).toEqual({
      url: '/v1/x/[filtered]/',
      path: '/v1/x/[filtered]/',
    });
  });

  it('gives back the URL and path unchanged when nothing matches or there is no route', () => {
    const url = '/v1/subscribers/sub-1?email=subscriber%40example.com';

    expect(filterQueryAndRouteParams(url, '/v1/subscribers/sub-1', '/v1/subscribers/:subscriberId', matcher)).toEqual({
      url,
      path: '/v1/subscribers/sub-1',
    });
    expect(filterQueryAndRouteParams('', '', undefined, matcher)).toEqual({ url: '', path: '' });
    expect(
      filterQueryAndRouteParams('/v1/x/abc?token=1', '/v1/x/abc', '/v1/x/:token', createSensitiveFieldMatcher([]))
    ).toEqual({
      url: '/v1/x/abc?token=1',
      path: '/v1/x/abc',
    });
  });
});

describe('filterWithSensitiveFields', () => {
  it("filters with a run's list of words", () => {
    expect(filterWithSensitiveFields({ otp: '482913', name: 'Maria' }, ['otp'])).toEqual({
      otp: FILTERED_VALUE,
      name: 'Maria',
    });
  });

  it('gives the value itself back without a list or with an empty one', () => {
    const payload = { otp: '482913' };

    expect(filterWithSensitiveFields(payload, undefined)).toBe(payload);
    expect(filterWithSensitiveFields(payload, [])).toBe(payload);
  });

  it('builds one matcher per list and reuses it for every value the list filters', () => {
    const words = ['otp', 'loginLink'];
    vi.mocked(createSensitiveFieldMatcher).mockClear();

    expect(filterWithSensitiveFields({ otp: '1' }, words)).toEqual({ otp: FILTERED_VALUE });
    expect(filterWithSensitiveFields({ loginLink: 'https://x' }, words)).toEqual({ loginLink: FILTERED_VALUE });
    expect(createSensitiveFieldMatcher).toHaveBeenCalledTimes(1);

    expect(filterWithSensitiveFields({ otp: '1' }, [...words])).toEqual({ otp: FILTERED_VALUE });
    expect(createSensitiveFieldMatcher).toHaveBeenCalledTimes(2);
  });
});

describe('blocksResend', () => {
  it('blocks Resend when Filter replaced a value in the payload or the overrides Resend triggers again with', () => {
    expect(blocksResend([{ path: 'payload.otp' }])).toBe(true);
    expect(blocksResend([{ path: 'jobs.0.payload.otp' }, { path: 'overrides.email.token' }])).toBe(true);
    expect(blocksResend([{ path: 'payload.user\\.otp' }])).toBe(true);
  });

  it("allows Resend when Filter replaced values only in the jobs' copies, such as a digest's follower events", () => {
    expect(
      blocksResend([
        { path: 'jobs.0.digest.events.0.payload.otp' },
        { path: 'jobs.1.payload.otp' },
        { path: 'jobs.1.overrides.token' },
      ])
    ).toBe(false);
  });

  it('allows Resend when nothing was filtered, and reads a root only as a whole key', () => {
    expect(blocksResend([])).toBe(false);
    expect(blocksResend(undefined)).toBe(false);
    expect(blocksResend([{ path: 'payloadCopy.otp' }, { path: 'requestBody.payload.otp' }])).toBe(false);
  });
});

describe('values deeper than the depth cap', () => {
  it('replaces whatever sits below the cap whole, and leaves it out of the filtered fields', () => {
    const { value, path } = nest(MAX_SENSITIVE_FIELD_DEPTH, { inner: { name: 'Maria' }, otp: '1' });
    const filtered = filterSensitiveFields(value, matcher);

    expect(filtered).toEqual(nest(MAX_SENSITIVE_FIELD_DEPTH, { inner: FILTERED_VALUE, otp: FILTERED_VALUE }).value);
    expect(getFilteredFields(filtered, matcher)).toEqual([{ path: [...path, 'otp'], word: 'otp' }]);
    expect(filterSensitiveFields(filtered, matcher)).toEqual(filtered);
  });

  it('filters a value nested 10,000 objects deep without overflowing the stack', () => {
    const { value } = nest(10_000, { otp: '1' });
    const firstTooDeep = `level${MAX_SENSITIVE_FIELD_DEPTH + 1}`;

    expect(filterSensitiveFields(value, matcher)).toEqual(
      nest(MAX_SENSITIVE_FIELD_DEPTH, { [firstTooDeep]: FILTERED_VALUE }).value
    );
  });

  it('filters JSON text nested 10,000 arrays deep without overflowing the stack', () => {
    const raw = `${'['.repeat(10_000)}${']'.repeat(10_000)}`;

    expect(filterSensitiveFields(raw, matcher)).toBe(
      `${'['.repeat(MAX_SENSITIVE_FIELD_DEPTH)}"${FILTERED_VALUE}"${']'.repeat(MAX_SENSITIVE_FIELD_DEPTH)}`
    );
  });
});

/** `innermost` as the last of `levels` nested objects, and the keys that lead to it. */
function nest(levels: number, innermost: Record<string, unknown>): { value: Record<string, unknown>; path: string[] } {
  const path = Array.from({ length: levels - 1 }, (_, index) => `level${index + 2}`);
  let value = innermost;
  for (const key of [...path].reverse()) {
    value = { [key]: value };
  }

  return { value, path };
}
