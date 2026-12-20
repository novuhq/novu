/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { NovuApiError } from '@/api/api.client';
import { retryUnlessRefused } from './use-fetch-audit-events';

describe('audit log reads tried again', () => {
  it('stops at once when the API refused the request, such as a filter it does not take', () => {
    for (const status of [400, 402, 403, 404, 422]) {
      expect(retryUnlessRefused(0, new NovuApiError('Refused', status)), String(status)).toBe(false);
    }
  });

  it('tries a server or network failure again up to three times', () => {
    expect(retryUnlessRefused(0, new NovuApiError('Server error', 500))).toBe(true);
    expect(retryUnlessRefused(2, new Error('Fetch error: Failed to fetch'))).toBe(true);
    expect(retryUnlessRefused(3, new NovuApiError('Server error', 503))).toBe(false);
  });
});
