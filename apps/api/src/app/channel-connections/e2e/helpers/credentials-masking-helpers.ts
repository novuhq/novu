import { FeatureFlagsKeysEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';

type Request = ReturnType<UserSession['testAgent']['get']>;

/** Authenticates a `session.testAgent` request as one kind of caller. */
export type Authorize = (request: Request) => Request;

/** `session.testAgent` already carries the session member's token. */
export const asSessionMember: Authorize = (request) => request;

export function asApiKey(session: UserSession): Authorize {
  return (request) => request.set('authorization', `ApiKey ${session.apiKey}`);
}

/**
 * Sets boolean feature flags through `process.env`, which the API reads when LaunchDarkly isn't configured, for the
 * enclosing suite, and puts the previous values back after it. Call it inside a `describe`.
 */
export function withFeatureFlags(flags: Partial<Record<FeatureFlagsKeysEnum, boolean>>) {
  const previousValues: Record<string, string | undefined> = {};

  before(() => {
    for (const [flag, enabled] of Object.entries(flags)) {
      previousValues[flag] = process.env[flag];
      process.env[flag] = String(enabled);
    }
  });

  after(() => {
    for (const [flag, previousValue] of Object.entries(previousValues)) {
      if (previousValue === undefined) {
        delete process.env[flag];
      } else {
        process.env[flag] = previousValue;
      }
    }
  });
}
