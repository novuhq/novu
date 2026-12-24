import { PreferencesRepository } from '@novu/dal';
import { PreferencesTypeEnum } from '@novu/shared';
import type { Mock } from 'vitest';
import { FeatureFlagsService } from '../../services/feature-flags';
import { UpsertPreferences } from './upsert-preferences.usecase';
import { UpsertSubscriberGlobalPreferencesCommand } from './upsert-subscriber-global-preferences.command';

const ENVIRONMENT_ID = 'env_1';
const ORGANIZATION_ID = 'org_1';
const SUBSCRIBER_ID = '6615943e7ace93b0540ae377';

describe('UpsertPreferences.upsertSubscriberGlobalPreferences - workflow override cleanup', () => {
  let update: Mock;
  let getFlag: Mock;
  let upsertPreferences: UpsertPreferences;

  beforeEach(() => {
    update = vi.fn().mockResolvedValue({ matched: 0, modified: 0 });
    getFlag = vi.fn();

    const preferencesRepository = {
      update,
      findOne: vi.fn().mockResolvedValue({ _id: 'global_pref', preferences: { channels: {} } }),
      buildContextExactMatchQuery: PreferencesRepository.prototype.buildContextExactMatchQuery,
    } as unknown as PreferencesRepository;

    upsertPreferences = new UpsertPreferences(preferencesRepository, { getFlag } as unknown as FeatureFlagsService);
  });

  function buildCommand(contextKeys?: string[]) {
    return buildRawCommand({
      environmentId: ENVIRONMENT_ID,
      organizationId: ORGANIZATION_ID,
      _subscriberId: SUBSCRIBER_ID,
      preferences: { channels: { email: { enabled: true } } },
      returnPreference: false,
      contextKeys,
    });
  }

  function getCleanupQuery() {
    const cleanupCall = update.mock.calls.find(([query]) => query.type === PreferencesTypeEnum.SUBSCRIBER_WORKFLOW);
    expect(cleanupCall).toBeDefined();

    return cleanupCall![0];
  }

  // The use case does not re-validate commands, so build them directly to keep the test focused on the query.
  function buildRawCommand(command: Partial<UpsertSubscriberGlobalPreferencesCommand>) {
    return command as UpsertSubscriberGlobalPreferencesCommand;
  }

  const channelExistsQuery = { $or: [{ 'preferences.channels.email': { $exists: true } }] };

  it('scopes the cleanup to the exact context when context preferences are enabled', async () => {
    getFlag.mockResolvedValue(true);

    await upsertPreferences.upsertSubscriberGlobalPreferences(buildCommand(['tenant:tenant-a']));

    const query = getCleanupQuery();
    expect(query).toMatchObject({
      _environmentId: ENVIRONMENT_ID,
      _organizationId: ORGANIZATION_ID,
      _subscriberId: SUBSCRIBER_ID,
      type: PreferencesTypeEnum.SUBSCRIBER_WORKFLOW,
    });
    expect(query.$and).toEqual([channelExistsQuery, { contextKeys: { $all: ['tenant:tenant-a'], $size: 1 } }]);
    expect(query.$or).toBeUndefined();
  });

  it('limits the cleanup to the default context when no context keys are provided', async () => {
    getFlag.mockResolvedValue(true);

    await upsertPreferences.upsertSubscriberGlobalPreferences(buildCommand());

    expect(getCleanupQuery().$and).toEqual([
      channelExistsQuery,
      { $or: [{ contextKeys: { $exists: false } }, { contextKeys: [] }] },
    ]);
  });

  it('keeps the non-context behavior when context preferences are disabled', async () => {
    getFlag.mockResolvedValue(false);

    await upsertPreferences.upsertSubscriberGlobalPreferences(buildCommand(['tenant:tenant-a']));

    const query = getCleanupQuery();
    expect(query.$and).toEqual([channelExistsQuery, {}]);
    expect(JSON.stringify(query)).not.toContain('contextKeys');
  });

  it('skips the cleanup when no channels are updated', async () => {
    getFlag.mockResolvedValue(true);

    await upsertPreferences.upsertSubscriberGlobalPreferences(
      buildRawCommand({
        environmentId: ENVIRONMENT_ID,
        organizationId: ORGANIZATION_ID,
        _subscriberId: SUBSCRIBER_ID,
        preferences: { all: { enabled: true } },
        returnPreference: false,
      })
    );

    expect(update.mock.calls.some(([query]) => query.type === PreferencesTypeEnum.SUBSCRIBER_WORKFLOW)).toBe(false);
  });
});
