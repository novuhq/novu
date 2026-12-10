import type { IncomingHttpHeaders } from 'node:http';
import { ApiAuthSchemeEnum } from '@novu/shared';

const API_KEY_HEADER_PREFIX = `${ApiAuthSchemeEnum.API_KEY} `;
const MIN_API_KEY_LENGTH = 16;

/**
 * The ending of the secret key the request was sent with, the way the API Keys page shows a key. Read from the
 * header and not from the session, so a rejected key is identified too. Nothing for a value too short to be a key,
 * which its last characters would mostly give away.
 */
export function getApiKeyLast4(req: { headers: IncomingHttpHeaders }): string | undefined {
  const { authorization } = req.headers;

  if (typeof authorization !== 'string' || !authorization.startsWith(API_KEY_HEADER_PREFIX)) {
    return undefined;
  }

  const apiKey = authorization.slice(API_KEY_HEADER_PREFIX.length);

  return apiKey.length >= MIN_API_KEY_LENGTH ? apiKey.slice(-4) : undefined;
}
