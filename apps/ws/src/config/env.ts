import { createAppEnv } from '@novu/application-generic';

export const { env, bootValidators, warnDeprecatedEnv } = createAppEnv('ws', {});
