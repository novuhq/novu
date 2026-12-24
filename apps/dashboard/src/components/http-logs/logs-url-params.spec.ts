import { describe, expect, it } from 'vitest';
import { readLogsFilters, toRouteFilter, writeFilterChanges } from './logs-url-params';

function write(url: string, changes: Parameters<typeof writeFilterChanges>[1]): string {
  const params = new URLSearchParams(url);
  writeFilterChanges(params, changes);

  return params.toString();
}

describe('writeFilterChanges', () => {
  it('sets the filters given and keeps the others', () => {
    expect(write('method=GET&dateRange=24h', { transactionId: ' tx_1 ' })).toBe(
      'method=GET&dateRange=24h&transactionId=tx_1'
    );
  });

  it('removes the period when it is cleared, so the default one comes back', () => {
    expect(write('dateRange=24h&method=GET', { dateRange: undefined })).toBe('method=GET');
    expect(write('dateRange=24h', { dateRange: '' })).toBe('');
  });

  it('removes a value filter given as empty or undefined', () => {
    expect(write('method=GET&apiKeyLast4=1a2b&source=http', { method: undefined, apiKeyLast4: '', source: ' ' })).toBe(
      ''
    );
  });

  it('replaces the statuses and removes them all when given none', () => {
    expect(write('status=400&status=500', { status: ['404'] })).toBe('status=404');
    expect(write('status=400', { status: [] })).toBe('');
    expect(write('status=400', { status: undefined })).toBe('');
  });

  it("replaces a link's exact route with a typed endpoint, and with no endpoint", () => {
    expect(write('urlPattern=/v1/events/trigger', { endpoint: '/v1/sub' })).toBe('endpoint=%2Fv1%2Fsub');
    expect(write('urlPattern=/v1/events/trigger', { endpoint: '' })).toBe('');
  });

  it('drops the timestamp older links carry', () => {
    expect(write('createdGte=1700000000000', { method: 'GET' })).toBe('method=GET');
  });
});

describe('toRouteFilter', () => {
  it('keeps a route the API accepts, trimmed', () => {
    expect(toRouteFilter(' /v1/subscribers/:subscriberId ')).toBe('/v1/subscribers/:subscriberId');
  });

  it('filters by no route while the text has a character the API rejects or is too long', () => {
    expect(toRouteFilter('subscribers list')).toBe('');
    expect(toRouteFilter('/v1/{id}')).toBe('');
    expect(toRouteFilter(`/${'a'.repeat(500)}`)).toBe('');
  });
});

describe('readLogsFilters', () => {
  const read = (url: string, isSourceFilterEnabled = true) =>
    readLogsFilters(new URLSearchParams(url), { isSourceFilterEnabled });

  it('reads the filters trimmed', () => {
    expect(read('status=400&status=500&transactionId=%20tx_1%20&endpoint=/v1/subscribers&source=http')).toEqual({
      status: ['400', '500'],
      transactionId: 'tx_1',
      endpoint: '/v1/subscribers',
      urlPattern: '',
      method: '',
      apiKeyLast4: '',
      source: 'http',
    });
  });

  it('reads a method the API filters by in capitals, and any other as none', () => {
    expect(read('method=get').method).toBe('GET');
    expect(read('method=HEAD').method).toBe('');
  });

  it('reads a key ending as copied from the API keys page, and a partial one as none', () => {
    expect(read('apiKeyLast4=…1a2b').apiKeyLast4).toBe('1a2b');
    expect(read('apiKeyLast4=1a2b').apiKeyLast4).toBe('1a2b');
    expect(read('apiKeyLast4=ab').apiKeyLast4).toBe('');
  });

  it('reads a route the API would reject as none', () => {
    expect(read('endpoint=/v1/%7Bid%7D&urlPattern=a%20b')).toMatchObject({ endpoint: '', urlPattern: '' });
  });

  it('reads no source while the source filter is off', () => {
    expect(read('source=inbound_email', false).source).toBe('');
  });
});
