import { GetMxRecord } from '../../inbound-parse/usecases/get-mx-record/get-mx-record.usecase';
import { CreateSubscriberToken } from '../../subscribers-v2/usecases/create-subscriber-token/create-subscriber-token.usecase';
import { BuildDashboardInboxHashes } from './build-dashboard-inbox-hashes/build-dashboard-inbox-hashes.usecase';
import { CreateApiKey } from './create-api-key/create-api-key.usecase';
import { CreateEnvironment } from './create-environment/create-environment.usecase';
import { DeleteApiKey } from './delete-api-key/delete-api-key.usecase';
import { DeleteEnvironment } from './delete-environment';
import { GenerateUniqueApiKey } from './generate-unique-api-key/generate-unique-api-key.usecase';
import { GetApiKeys } from './get-api-keys/get-api-keys.usecase';
import { GetEnvironment } from './get-environment';
import { GetMyEnvironments } from './get-my-environments/get-my-environments.usecase';
import { GetSubscriberSessionStats } from './get-subscriber-session-stats/get-subscriber-session-stats.usecase';
import { RegenerateApiKeys } from './regenerate-api-keys/regenerate-api-keys.usecase';
import { UpdateEnvironment } from './update-environment/update-environment.usecase';
import { UpdateSubscriberTokensSetting } from './update-subscriber-tokens-setting/update-subscriber-tokens-setting.usecase';

export const USE_CASES = [
  GetMxRecord,
  CreateEnvironment,
  UpdateEnvironment,
  GenerateUniqueApiKey,
  GetApiKeys,
  CreateApiKey,
  DeleteApiKey,
  RegenerateApiKeys,
  GetEnvironment,
  GetMyEnvironments,
  DeleteEnvironment,
  BuildDashboardInboxHashes,
  UpdateSubscriberTokensSetting,
  GetSubscriberSessionStats,
  CreateSubscriberToken,
];
