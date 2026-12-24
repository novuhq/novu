import { isIP } from 'node:net';
import type { AuditRequestOrigin } from '@novu/shared';
import { env } from '../../../config/env';

/**
 * The field of a signed turn that names the IP address and browser of the person's request that started it. Only
 * turns for Novu's own agents carry it, so the audit log records the Copilot's changes with where the person asked
 * from, not with the address of the API's own call to the bridge.
 */
export const AGENT_TURN_ORIGIN_FIELD = 'requestOrigin';

/** As long as the audit log keeps a browser. */
const MAX_USER_AGENT_LENGTH = 256;

/**
 * Whether a turn is signed with one of Novu's own secret keys: those of Novu's own agents, whose bridges are the API's
 * `/bridge/novu` and its deprecated `/novu/bridge` alias. No other bridge can read what such a turn carries.
 */
export function isSignedForNovuOwnBridge(secretKeys: readonly string[]): boolean {
  const novuKeys = [env.NOVU_INTERNAL_SECRET_KEY, env.NOVU_SECRET_API_KEY].filter((key): key is string =>
    Boolean(key?.trim())
  );

  return secretKeys.some((key) => novuKeys.includes(key));
}

/** The origin a turn names; empty when it names none, and without any value that isn't an IP address or a browser. */
export function readAgentTurnOrigin(body: unknown): AuditRequestOrigin {
  const origin = (body as Record<string, unknown> | null | undefined)?.[AGENT_TURN_ORIGIN_FIELD] as
    | Record<string, unknown>
    | null
    | undefined;
  const ip = typeof origin?.ip === 'string' && isIP(origin.ip) ? origin.ip : undefined;
  const userAgent =
    typeof origin?.userAgent === 'string' && origin.userAgent
      ? origin.userAgent.slice(0, MAX_USER_AGENT_LENGTH)
      : undefined;

  return { ...(ip ? { ip } : {}), ...(userAgent ? { userAgent } : {}) };
}
