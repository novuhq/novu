import { ApiAuthSchemeEnum, NONE_AUTH_SCHEME } from '@novu/shared';

const KNOWN_AUTH_SCHEMES: ReadonlySet<string> = new Set([...Object.values(ApiAuthSchemeEnum), NONE_AUTH_SCHEME]);
const UNKNOWN_AUTH_SCHEME = 'unknown';

/**
 * The first word of the `Authorization` header as it can be logged. It is the whole API key when a client leaves out
 * `ApiKey `, so a word that isn't a known scheme is logged as `unknown`.
 */
export function getLoggableAuthScheme(authScheme: string): string {
  return KNOWN_AUTH_SCHEMES.has(authScheme) ? authScheme : UNKNOWN_AUTH_SCHEME;
}
