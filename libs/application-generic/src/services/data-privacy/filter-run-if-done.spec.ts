import { FeatureFlagsKeysEnum } from '@novu/shared';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import type { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { FilterRunIfDone, type ISensitiveFieldFilter } from './sensitive-field-filter';

describe('FilterRunIfDone', () => {
  const run = { notificationId: 'notification_1', environmentId: 'env_1', organizationId: 'org_1' };

  let getFlag: Mock<FeatureFlagsService['getFlag']>;
  let sensitiveFieldFilter: { [K in keyof ISensitiveFieldFilter]: Mock<ISensitiveFieldFilter[K]> };
  let logger: { setContext: Mock; warn: Mock };
  let filterRunIfDone: FilterRunIfDone;

  function setDataPrivacyEnabled(enabled: boolean) {
    getFlag.mockImplementation(async ({ key, organization }) =>
      key === FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED && organization?._id === 'org_1' ? enabled : false
    );
  }

  beforeEach(() => {
    getFlag = vi.fn<FeatureFlagsService['getFlag']>().mockResolvedValue(false);
    sensitiveFieldFilter = {
      filterRun: vi.fn<ISensitiveFieldFilter['filterRun']>().mockResolvedValue(undefined),
      filterConversation: vi.fn<ISensitiveFieldFilter['filterConversation']>().mockResolvedValue(undefined),
    };
    logger = { setContext: vi.fn(), warn: vi.fn() };
    filterRunIfDone = new FilterRunIfDone({ getFlag } as never, sensitiveFieldFilter, logger as never);
  });

  describe('execute', () => {
    it('asks the filter for the run when Data privacy is on for the organization', async () => {
      setDataPrivacyEnabled(true);

      await filterRunIfDone.execute(run);

      expect(getFlag).toHaveBeenCalledWith({
        key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
        defaultValue: false,
        organization: { _id: 'org_1' },
      });
      expect(sensitiveFieldFilter.filterRun).toHaveBeenCalledExactlyOnceWith(run);
    });

    it('reads nothing for the run when Data privacy is off for the organization', async () => {
      await filterRunIfDone.execute(run);

      expect(sensitiveFieldFilter.filterRun).not.toHaveBeenCalled();
    });

    it('logs and resolves when filtering fails', async () => {
      setDataPrivacyEnabled(true);
      sensitiveFieldFilter.filterRun.mockRejectedValue(new Error('Mongo is unavailable'));

      await expect(filterRunIfDone.execute(run)).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledOnce();
    });

    it('logs and resolves when the flag read fails', async () => {
      getFlag.mockRejectedValue(new Error('LaunchDarkly is unavailable'));

      await expect(filterRunIfDone.execute(run)).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledOnce();
      expect(sensitiveFieldFilter.filterRun).not.toHaveBeenCalled();
    });
  });
});
