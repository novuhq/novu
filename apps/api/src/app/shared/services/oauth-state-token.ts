import { BadRequestException } from '@nestjs/common';
import { EnvironmentId } from '@novu/shared';
import { JwtPayload } from 'jsonwebtoken';
import { NovuTokens, TokenClaims, TokenKind } from './novu-tokens.service';

type OAuthStateKind = {
  [K in TokenKind]: TokenClaims[K] extends { iss: EnvironmentId } ? K : never;
}[TokenKind];

/** A state's claims as the flow sees them: `iss` becomes `environmentId`. */
export type OAuthState<K extends OAuthStateKind> = Omit<TokenClaims[K], 'iss'> & { environmentId: EnvironmentId };

/** Thrown for any state that does not verify or has expired. */
export class OAuthStateRejectedException extends BadRequestException {}

interface ReadOptions<K extends OAuthStateKind> {
  isClaims: (claims: JwtPayload) => claims is JwtPayload & TokenClaims[K];
  invalidMessage: string;
  /** Defaults to `invalidMessage`. */
  expiredMessage?: string;
}

export function signOAuthState<K extends OAuthStateKind>(
  novuTokens: NovuTokens,
  kind: K,
  { environmentId, ...claims }: OAuthState<K>
): string {
  // biome-ignore lint/plugin: TypeScript cannot prove Omit<T, 'iss'> & { iss } is T for a generic kind; OAuthState<K> is built from TokenClaims[K].
  return novuTokens.sign(kind, { ...claims, iss: environmentId } as unknown as TokenClaims[K]).token;
}

export function readOAuthState<K extends OAuthStateKind>(
  novuTokens: NovuTokens,
  kind: K,
  state: string,
  { isClaims, invalidMessage, expiredMessage = invalidMessage }: ReadOptions<K>
): OAuthState<K> {
  const verification = novuTokens.verify(kind, state);
  if (verification.ok === false && verification.reason === 'expired') {
    throw new OAuthStateRejectedException(expiredMessage);
  }
  if (!verification.ok || typeof verification.claims.iss !== 'string' || !isClaims(verification.claims)) {
    throw new OAuthStateRejectedException(invalidMessage);
  }

  const { iss, iat: _iat, exp: _exp, ...claims } = verification.claims;

  return { ...claims, environmentId: iss } as OAuthState<K>;
}
