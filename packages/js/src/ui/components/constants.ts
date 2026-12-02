import type { ConnectionMode } from '../../channel-connections/types';

export const MSTEAMS_CONNECTION_IDENTIFIER_PREFIX = 'chconn-msteams';
export const SLACK_CONNECTION_IDENTIFIER_PREFIX = 'chconn-slack';

/**
 * The connection names a component without a `connectionIdentifier` looks up, the first being the one it creates:
 * `<prefix>-<integration>[-<subscriberId>]`, then the `<prefix>-default[-<subscriberId>]` name earlier versions used for
 * every integration, so connections made with it still count. Undefined until the signed-in subscriber is known.
 */
export function buildDefaultConnectionIdentifiers(
  prefix: string,
  integrationIdentifier: string,
  connectionMode: ConnectionMode,
  subscriberId: string | undefined
): [string, string] | undefined {
  if (connectionMode !== 'shared' && subscriberId === undefined) {
    return undefined;
  }

  const subscriberSuffix = connectionMode !== 'shared' && subscriberId ? `-${subscriberId}` : '';

  return [`${prefix}-${integrationIdentifier}${subscriberSuffix}`, `${prefix}-default${subscriberSuffix}`];
}
