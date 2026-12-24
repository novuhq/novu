import { createAppEnv } from '@novu/application-generic';

/** Variables only ws reads go here. The shared ones are in libs/application-generic/src/config/env.schema.ts. */
export const { env, bootValidators, warnDeprecatedEnv } = createAppEnv('ws', {});
