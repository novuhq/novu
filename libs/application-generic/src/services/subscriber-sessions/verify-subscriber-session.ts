import { KeyObject } from 'node:crypto';
import { ISubscriberJwt, SubscriberSessionAuthMethodEnum } from '@novu/shared';
import jwt, { JwtHeader } from 'jsonwebtoken';
import { isTokenSigningAlgorithm, TokenSigningAlgorithm } from './token-signing-algorithms';

export const SUBSCRIBER_SESSION_TYP = 'novu-subscriber-session+jwt';
export const SUBSCRIBER_SESSION_AUDIENCE = 'widget_user';
export const SUBSCRIBER_SESSION_MAX_LIFETIME_SECONDS = 60 * 60;
const CLOCK_TOLERANCE_SECONDS = 60;

export type VerifiedSubscriberSession = ISubscriberJwt & { exp?: number };

export type PublicKeyLookup = (
  alg: TokenSigningAlgorithm,
  kid: string
) => KeyObject | undefined | Promise<KeyObject | undefined>;

export interface SubscriberSessionKeys {
  jwtSecret: string;
  publicKey: PublicKeyLookup;
}

type Verify = (
  token: string,
  header: JwtHeader,
  keys: SubscriberSessionKeys,
  options: { ignoreExpiration: boolean }
) => Promise<Partial<VerifiedSubscriberSession> | undefined>;

const verifyHashSession: Verify = async (token, header, { jwtSecret }, { ignoreExpiration }) => {
  const claims = jwt.verify(token, jwtSecret, { algorithms: ['HS256'], ignoreExpiration });
  if (typeof claims === 'string' || header.typ === SUBSCRIBER_SESSION_TYP) {
    return undefined;
  }

  return claims.authMethod === SubscriberSessionAuthMethodEnum.TOKEN ? undefined : claims;
};

const verifyTokenSession =
  (alg: TokenSigningAlgorithm): Verify =>
  async (token, header, { publicKey }, { ignoreExpiration }) => {
    if (header.typ !== SUBSCRIBER_SESSION_TYP || typeof header.kid !== 'string') {
      return undefined;
    }

    const key = await publicKey(alg, header.kid);
    if (!key) {
      return undefined;
    }

    const claims = jwt.verify(token, key, { algorithms: [alg], ignoreExpiration });
    if (typeof claims === 'string' || claims.authMethod !== SubscriberSessionAuthMethodEnum.TOKEN) {
      return undefined;
    }

    const latestExp = Math.floor(Date.now() / 1000) + SUBSCRIBER_SESSION_MAX_LIFETIME_SECONDS + CLOCK_TOLERANCE_SECONDS;
    if (typeof claims.exp !== 'number' || claims.exp > latestExp) {
      return undefined;
    }

    return claims;
  };

function verifierFor(alg: unknown): Verify | undefined {
  if (alg === 'HS256') {
    return verifyHashSession;
  }

  return isTokenSigningAlgorithm(alg) ? verifyTokenSession(alg) : undefined;
}

export async function verifySubscriberSession(
  token: string,
  keys: SubscriberSessionKeys,
  { ignoreExpiration = false }: { ignoreExpiration?: boolean } = {}
): Promise<VerifiedSubscriberSession | undefined> {
  let claims: Partial<VerifiedSubscriberSession> | undefined;
  try {
    // decode() throws when the payload of a `typ: JWT` token is not valid JSON
    const header = jwt.decode(token, { complete: true })?.header;
    const verify = verifierFor(header?.alg);
    if (!header || !verify) {
      return undefined;
    }

    claims = await verify(token, header, keys, { ignoreExpiration });
  } catch {
    return undefined;
  }

  return claims?.aud === SUBSCRIBER_SESSION_AUDIENCE ? (claims as VerifiedSubscriberSession) : undefined;
}
