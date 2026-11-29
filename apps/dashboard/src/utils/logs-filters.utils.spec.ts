import { ApiServiceLevelEnum, type GetSubscriptionDto } from '@novu/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMaxAvailableLogsDateRange, getRequestLogsCreatedGte, resolveLogsDateRange } from './logs-filters.utils';

const config = vi.hoisted(() => ({ IS_SELF_HOSTED: false }));

vi.mock('../config', () => config);

const dayMs = 24 * 60 * 60 * 1000;
const now = new Date('2026-11-26T12:00:00.000Z');
const organization = { createdAt: new Date('2025-06-01T00:00:00.000Z') };
const freeSubscription = { apiServiceLevel: ApiServiceLevelEnum.FREE } as GetSubscriptionDto;
const proSubscription = { apiServiceLevel: ApiServiceLevelEnum.PRO } as GetSubscriptionDto;
const businessSubscription = { apiServiceLevel: ApiServiceLevelEnum.BUSINESS } as GetSubscriptionDto;

afterEach(() => {
  config.IS_SELF_HOSTED = false;
});

describe('getMaxAvailableLogsDateRange', () => {
  it("returns the longest period inside the plan's window", () => {
    expect(getMaxAvailableLogsDateRange({ subscription: freeSubscription, organization })).toBe('24h');
    expect(getMaxAvailableLogsDateRange({ subscription: proSubscription, organization })).toBe('7d');
    expect(getMaxAvailableLogsDateRange({ subscription: businessSubscription, organization })).toBe('90d');
  });

  it('gives a Free org created before 2025-02-28 30 days', () => {
    const legacyOrganization = { createdAt: new Date('2025-01-01T00:00:00.000Z') };

    expect(getMaxAvailableLogsDateRange({ subscription: freeSubscription, organization: legacyOrganization })).toBe(
      '30d'
    );
  });

  it('returns 24 hours until the plan is known', () => {
    expect(getMaxAvailableLogsDateRange({ subscription: null, organization })).toBe('24h');
  });
});

describe('resolveLogsDateRange', () => {
  it('keeps a period the plan allows', () => {
    expect(resolveLogsDateRange({ dateRange: '24h', subscription: proSubscription, organization })).toBe('24h');
    expect(resolveLogsDateRange({ dateRange: '7d', subscription: proSubscription, organization })).toBe('7d');
  });

  it('falls back to the longest allowed period for a longer, missing or unknown one', () => {
    expect(resolveLogsDateRange({ dateRange: '90d', subscription: proSubscription, organization })).toBe('7d');
    expect(resolveLogsDateRange({ dateRange: null, subscription: proSubscription, organization })).toBe('7d');
    expect(resolveLogsDateRange({ dateRange: '1735689600000', subscription: proSubscription, organization })).toBe(
      '7d'
    );
  });

  it('falls back to 24 hours until the plan is known', () => {
    expect(resolveLogsDateRange({ dateRange: '7d', subscription: null, organization })).toBe('24h');
  });

  it('keeps any listed period when self-hosted', () => {
    config.IS_SELF_HOSTED = true;

    expect(resolveLogsDateRange({ dateRange: '90d', subscription: null, organization })).toBe('90d');
  });
});

describe('getRequestLogsCreatedGte', () => {
  it('starts a period shorter than the window that long before now', () => {
    expect(getRequestLogsCreatedGte({ dateRange: '24h', subscription: proSubscription, organization, now })).toBe(
      now.getTime() - dayMs
    );
    expect(getRequestLogsCreatedGte({ dateRange: '30d', subscription: businessSubscription, organization, now })).toBe(
      now.getTime() - 30 * dayMs
    );
  });

  it('leaves out a period as long as the window, so the API uses its own clock', () => {
    expect(
      getRequestLogsCreatedGte({ dateRange: '7d', subscription: proSubscription, organization, now })
    ).toBeUndefined();
    expect(
      getRequestLogsCreatedGte({ dateRange: '24h', subscription: freeSubscription, organization, now })
    ).toBeUndefined();
  });

  it('sends the start until the plan is known, and when self-hosted', () => {
    expect(getRequestLogsCreatedGte({ dateRange: '24h', subscription: null, organization, now })).toBe(
      now.getTime() - dayMs
    );

    config.IS_SELF_HOSTED = true;
    expect(getRequestLogsCreatedGte({ dateRange: '90d', subscription: proSubscription, organization, now })).toBe(
      now.getTime() - 90 * dayMs
    );
  });
});
