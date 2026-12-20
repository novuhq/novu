import type { EnforceEnvOrOrgIds } from '../../types';
import { BaseRepositoryV2 } from '../base-repository-v2';
import { NovuIntegrationUsageDBModel, NovuIntegrationUsageEntity } from './novu-integration-usage.entity';
import { NovuIntegrationUsage } from './novu-integration-usage.schema';

const DUPLICATE_KEY_ERROR_CODE = 11000;

export interface NovuIntegrationUsageKey {
  environmentId: string;
  organizationId: string;
  providerId: string;
  channel: string;
  period: string;
}

export class NovuIntegrationUsageRepository extends BaseRepositoryV2<
  NovuIntegrationUsageDBModel,
  NovuIntegrationUsageEntity,
  EnforceEnvOrOrgIds
> {
  constructor() {
    super(NovuIntegrationUsage, NovuIntegrationUsageEntity);
  }

  /**
   * Atomically takes one unit of the period's quota. The counter is seeded from
   * `getInitialCount` the first time the period is used; after that only the
   * conditional increment decides, so concurrent callers can never take more
   * than `limit` units between them.
   */
  async reserve(params: {
    key: NovuIntegrationUsageKey;
    limit: number;
    expireAt: Date;
    getInitialCount: () => Promise<number>;
  }): Promise<{ reserved: boolean; count: number }> {
    const { key, limit } = params;
    const id = NovuIntegrationUsageRepository.buildId(key);

    const incremented = await this.incrementBelowLimit(id, key.environmentId, limit);
    if (incremented) {
      return { reserved: true, count: incremented.count };
    }

    const existing = await this.findOne({ _id: id, _environmentId: key.environmentId }, ['count']);
    if (existing) {
      return { reserved: false, count: existing.count };
    }

    await this.seed(id, key, await params.getInitialCount(), params.expireAt);

    const afterSeed = await this.incrementBelowLimit(id, key.environmentId, limit);
    if (afterSeed) {
      return { reserved: true, count: afterSeed.count };
    }

    const seeded = await this.findOne({ _id: id, _environmentId: key.environmentId }, ['count']);

    return { reserved: false, count: seeded?.count ?? limit };
  }

  async release(key: NovuIntegrationUsageKey): Promise<void> {
    await this.update(
      { _id: NovuIntegrationUsageRepository.buildId(key), _environmentId: key.environmentId, count: { $gt: 0 } },
      { $inc: { count: -1 } }
    );
  }

  static buildId(key: Pick<NovuIntegrationUsageKey, 'environmentId' | 'providerId' | 'period'>): string {
    return `${key.environmentId}:${key.providerId}:${key.period}`;
  }

  private async incrementBelowLimit(id: string, environmentId: string, limit: number) {
    return this.findOneAndUpdate(
      { _id: id, _environmentId: environmentId, count: { $lt: limit } },
      { $inc: { count: 1 } },
      { new: true }
    );
  }

  private async seed(id: string, key: NovuIntegrationUsageKey, count: number, expireAt: Date): Promise<void> {
    try {
      await this.update(
        { _id: id, _environmentId: key.environmentId },
        {
          $setOnInsert: {
            _organizationId: key.organizationId,
            providerId: key.providerId,
            channel: key.channel,
            period: key.period,
            count,
            expireAt,
          },
        },
        { upsert: true }
      );
    } catch (error) {
      if ((error as { code?: number })?.code !== DUPLICATE_KEY_ERROR_CODE) {
        throw error;
      }
    }
  }
}
