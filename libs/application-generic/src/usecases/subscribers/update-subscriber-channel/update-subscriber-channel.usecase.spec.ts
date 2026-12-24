import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateSubscriberChannel } from './update-subscriber-channel.usecase';

vi.mock('@novu/shared/utils/ssrf-url-validation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@novu/shared/utils/ssrf-url-validation')>();

  return {
    ...actual,
    // Deterministic DNS: anything under `.internal.test` resolves to a private address.
    resolvePublicAddresses: vi.fn(async (hostname: string) => {
      if (hostname.endsWith('.internal.test')) {
        throw new actual.SsrfBlockedError('PRIVATE_IP', `resolved: 10.0.0.5`);
      }
      if (hostname.endsWith('.unresolvable.test')) {
        throw new actual.SsrfBlockedError('DNS_LOOKUP_FAILED', 'nope');
      }

      return [{ address: '93.184.216.34', family: 4 }];
    }),
  };
});

function buildUsecase() {
  const subscriberRepository = {
    findBySubscriberId: vi.fn(),
    update: vi.fn(),
  };
  const integrationRepository = {
    findOne: vi.fn(async () => ({ _id: 'integration-id', providerId: 'slack', identifier: 'slack' })),
  };
  const invalidateCache = { invalidateByKey: vi.fn() };
  const featureFlagsService = { getFlag: vi.fn(async () => 10) };

  const usecase = new UpdateSubscriberChannel(
    invalidateCache as never,
    subscriberRepository as never,
    integrationRepository as never,
    featureFlagsService as never
  );

  return { usecase, subscriberRepository };
}

const command = (webhookUrl: string) =>
  ({
    environmentId: 'env',
    organizationId: 'org',
    subscriberId: 'sub',
    subscriber: { _id: 'sub-id', subscriberId: 'sub', channels: [] },
    providerId: 'slack',
    credentials: { webhookUrl },
  }) as never;

describe('UpdateSubscriberChannel webhookUrl validation', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
    'http://127.0.0.1:6379/',
    'http://localhost:3000/v1/admin',
    'http://[::ffff:169.254.169.254]/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'file:///etc/passwd',
    'http://user:pass@hooks.example.com/x',
    'https://clickhouse.internal.test:8123/?query=SELECT%201',
  ])('rejects %s', async (url) => {
    const { usecase, subscriberRepository } = buildUsecase();

    await expect(usecase.execute(command(url))).rejects.toBeInstanceOf(BadRequestException);
    expect(subscriberRepository.update).not.toHaveBeenCalled();
  });

  it.each(['https://hooks.slack.com/services/T/B/X', 'https://later.unresolvable.test/hook'])(
    'accepts %s',
    async (url) => {
      const { usecase } = buildUsecase();

      await expect(usecase.execute(command(url))).resolves.not.toThrow();
    }
  );
});
