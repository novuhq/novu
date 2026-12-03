import { createPrivateKey, createPublicKey, KeyObject } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  algorithmOfKey,
  DEFAULT_TOKEN_SIGNING_ALGORITHM,
  isTokenSigningAlgorithm,
  PublicSigningJwk,
  SUBSCRIBER_SESSION_AUDIENCE,
  SUBSCRIBER_SESSION_MAX_LIFETIME_SECONDS,
  SUBSCRIBER_SESSION_TYP,
  TOKEN_SIGNING_ALGORITHMS,
  TokenSigningAlgorithm,
  toPublicSigningJwk,
} from '@novu/application-generic';
import {
  ChatProviderIdEnum,
  ConnectionMode,
  ContextPayload,
  EnvironmentId,
  ISubscriberPayload,
  SubscriberId,
  SubscriberSessionAuthMethodEnum,
} from '@novu/shared';
import jwt, { JwtPayload, TokenExpiredError } from 'jsonwebtoken';

type TokenTyp = `novu-${string}-${string}+jwt`;

interface TokenKindSpec {
  typ: TokenTyp;
  maxLifetimeSeconds: number;
}

export const TOKEN_KINDS = {
  subscriberLogin: { typ: 'novu-subscriber-login+jwt', maxLifetimeSeconds: 60 * 60 },
  subscriberTopicGrant: { typ: 'novu-subscriber-topic-grant+jwt', maxLifetimeSeconds: 60 },
  subscriberSession: { typ: SUBSCRIBER_SESSION_TYP, maxLifetimeSeconds: SUBSCRIBER_SESSION_MAX_LIFETIME_SECONDS },
  chatOAuthState: { typ: 'novu-chat-oauth-state+jwt', maxLifetimeSeconds: 5 * 60 },
  /** Longer than chatOAuthState: the legacy flow often includes a full provider sign-in and workspace picker. */
  legacyChatOAuthState: { typ: 'novu-legacy-chat-oauth-state+jwt', maxLifetimeSeconds: 15 * 60 },
  azureSetupOAuthState: { typ: 'novu-azure-setup-oauth-state+jwt', maxLifetimeSeconds: 15 * 60 },
  mcpOAuthState: { typ: 'novu-mcp-oauth-state+jwt', maxLifetimeSeconds: 5 * 60 },
  mcpProviderRedirect: { typ: 'novu-mcp-provider-redirect+jwt', maxLifetimeSeconds: 24 * 60 * 60 },
} as const satisfies Record<string, TokenKindSpec>;

export type TokenKind = keyof typeof TOKEN_KINDS;

export enum SubscriberTokenScopeEnum {
  CHANNELS_SHARED = 'channels:shared',
}

export type SubscriberLoginProfile = Omit<ISubscriberPayload, 'channels'>;

export type SubscriberLoginClaims = {
  iss: EnvironmentId;
  aud: 'novu';
  sub: SubscriberId;
  context?: ContextPayload;
  subscriber?: SubscriberLoginProfile;
  scope: SubscriberTokenScopeEnum[];
  jti: string;
};

export type SubscriberTopicGrantClaims = {
  iss: EnvironmentId;
  aud: 'novu';
  sub: SubscriberId;
  topic: string;
  jti: string;
};

export interface SubscriberSessionClaims {
  _id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  organizationId: string;
  environmentId: string;
  subscriberId: SubscriberId;
  contextKeys: string[];
  authMethod: SubscriberSessionAuthMethodEnum.TOKEN;
  scope: SubscriberTokenScopeEnum[];
  aud: typeof SUBSCRIBER_SESSION_AUDIENCE;
  iss: 'novu_api';
}

export type ChatOAuthStateClaims = {
  iss: EnvironmentId;
  organizationId: string;
  integrationIdentifier: string;
  providerId: ChatProviderIdEnum;
  identifier?: string;
  subscriberId?: SubscriberId;
  context?: ContextPayload;
  contextKeys?: string[];
  mode?: 'connect' | 'link_user';
  connectionMode?: ConnectionMode;
  autoLinkUser?: boolean;
  canManageSharedConnections?: boolean;
};

export type LegacyChatOAuthStateClaims = {
  iss: EnvironmentId;
  subscriberId: SubscriberId;
  providerId: ChatProviderIdEnum;
  integrationIdentifier?: string;
  subscriberVerified: boolean;
};

export type AzureSetupOAuthStateClaims = {
  iss: EnvironmentId;
  organizationId: string;
  integrationId: string;
  userId: string;
};

/** Some authorization servers (Campfire) refuse a `state` over 512 characters. */
export type McpOAuthStateClaims = {
  iss: EnvironmentId;
  sub: string;
  nonce: string;
  trustToolsOnConnect?: true;
};

export type McpProviderRedirectClaims = {
  iss: EnvironmentId;
  organizationId: string;
  connectionId: string;
  agentId: string;
  agentMcpServerId: string;
  subscriberId: string;
  mcpId: string;
  externalVaultId: string;
  externalWorkspaceId?: string;
  conversationId?: string;
  toolUseId?: string;
  agentIdentifier?: string;
  integrationIdentifier?: string;
  platform?: string;
  platformThreadId?: string;
};

export type TokenClaims = {
  subscriberLogin: SubscriberLoginClaims;
  subscriberTopicGrant: SubscriberTopicGrantClaims;
  subscriberSession: SubscriberSessionClaims;
  chatOAuthState: ChatOAuthStateClaims;
  legacyChatOAuthState: LegacyChatOAuthStateClaims;
  azureSetupOAuthState: AzureSetupOAuthStateClaims;
  mcpOAuthState: McpOAuthStateClaims;
  mcpProviderRedirect: McpProviderRedirectClaims;
};

export type TokenVerification =
  | { ok: true; claims: JwtPayload }
  | { ok: false; reason: 'expired'; claims: JwtPayload }
  | { ok: false; reason: 'invalid' };

export interface SignedToken {
  token: string;
  expiresAt: Date;
}

interface SigningKey {
  kid: string;
  alg: TokenSigningAlgorithm;
  privateKey: KeyObject;
}

interface TokenKeys {
  signing: SigningKey;
  publicKeysByKid: ReadonlyMap<string, { alg: TokenSigningAlgorithm; publicKey: KeyObject }>;
  jwks: PublicSigningJwk[];
}

const CLOCK_TOLERANCE_SECONDS = 60;
const INVALID: TokenVerification = { ok: false, reason: 'invalid' };

function parseConfiguredKey(entry: string, position: number): { alg: TokenSigningAlgorithm; privateKey: KeyObject } {
  const pem = Buffer.from(entry, 'base64').toString('utf8');
  const notOnePem = new Error(`NOVU_TOKEN_SIGNING_KEYS entry ${position} is not one base64-encoded PEM private key.`);
  if (pem.match(/-----BEGIN /g)?.length !== 1) {
    throw notOnePem;
  }

  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(pem);
  } catch {
    throw notOnePem;
  }

  const alg = algorithmOfKey(privateKey);
  if (!alg) {
    throw new Error(
      `NOVU_TOKEN_SIGNING_KEYS entry ${position} is not a key of a supported algorithm (${Object.keys(TOKEN_SIGNING_ALGORITHMS).join(', ')}).`
    );
  }

  return { alg, privateKey };
}

function parseAlgorithm(configured: string | undefined): TokenSigningAlgorithm {
  if (!configured) {
    return DEFAULT_TOKEN_SIGNING_ALGORITHM;
  }
  if (!isTokenSigningAlgorithm(configured)) {
    throw new Error(`NOVU_TOKEN_SIGNING_ALGORITHM must be one of ${Object.keys(TOKEN_SIGNING_ALGORITHMS).join(', ')}.`);
  }

  return configured;
}

function loadKeys(configured: string | undefined, jwtSecret: string, algorithm: TokenSigningAlgorithm): TokenKeys {
  const entries = configured?.split(/[\s,]+/).filter(Boolean) ?? [];
  const privateKeys = entries.length
    ? entries.map((entry, index) => parseConfiguredKey(entry, index + 1))
    : [{ alg: algorithm, privateKey: TOKEN_SIGNING_ALGORITHMS[algorithm].deriveFromSecret(jwtSecret) }];
  if (privateKeys[0].alg !== algorithm) {
    throw new Error(
      `NOVU_TOKEN_SIGNING_KEYS entry 1 signs, so it must be an ${algorithm} key (NOVU_TOKEN_SIGNING_ALGORITHM).`
    );
  }

  const keys = privateKeys.map(({ alg, privateKey }) => ({
    alg,
    privateKey,
    publicKey: createPublicKey(privateKey),
    jwk: toPublicSigningJwk(alg, privateKey),
  }));

  return {
    signing: { kid: keys[0].jwk.kid, alg: keys[0].alg, privateKey: keys[0].privateKey },
    publicKeysByKid: new Map(keys.map(({ jwk, alg, publicKey }) => [jwk.kid, { alg, publicKey }])),
    jwks: keys.map(({ jwk }) => jwk),
  };
}

@Injectable()
export class NovuTokens {
  private readonly keys = loadKeys(
    process.env.NOVU_TOKEN_SIGNING_KEYS,
    `${process.env.JWT_SECRET}`,
    parseAlgorithm(process.env.NOVU_TOKEN_SIGNING_ALGORITHM)
  );

  sign<K extends TokenKind>(
    kind: K,
    claims: TokenClaims[K],
    expiry: number | { at: number } = TOKEN_KINDS[kind].maxLifetimeSeconds
  ): SignedToken {
    const { typ, maxLifetimeSeconds } = TOKEN_KINDS[kind];
    const iat = Math.floor(Date.now() / 1000);
    const [exp, tolerance] = typeof expiry === 'number' ? [iat + expiry, 0] : [expiry.at, CLOCK_TOLERANCE_SECONDS];
    if (!(exp > iat && exp - iat <= maxLifetimeSeconds + tolerance)) {
      throw new Error(`A ${kind} token must expire within 1 to ${maxLifetimeSeconds} seconds.`);
    }

    const received: Record<string, unknown> = { ...claims };
    const { iat: _iat, exp: _exp, nbf: _nbf, ...payload } = received;
    const { kid, alg, privateKey } = this.keys.signing;

    const token = jwt.sign({ ...payload, iat, exp }, privateKey, {
      algorithm: alg,
      header: { alg, typ, kid },
    });

    return { token, expiresAt: new Date(exp * 1000) };
  }

  publicKey(alg: TokenSigningAlgorithm, kid: string): KeyObject | undefined {
    const found = this.keys.publicKeysByKid.get(kid);

    return found?.alg === alg ? found.publicKey : undefined;
  }

  publicJwks(): PublicSigningJwk[] {
    return this.keys.jwks;
  }

  verify(kind: TokenKind, token: string): TokenVerification {
    const { typ, maxLifetimeSeconds } = TOKEN_KINDS[kind];
    const header = jwt.decode(token, { complete: true })?.header;
    const alg = header?.alg;
    if (header?.typ !== typ || !header.kid || !isTokenSigningAlgorithm(alg)) {
      return INVALID;
    }

    const publicKey = this.publicKey(alg, header.kid);
    if (!publicKey) {
      return INVALID;
    }

    let claims: JwtPayload;
    try {
      claims = jwt.verify(token, publicKey, { algorithms: [alg] }) as JwtPayload;
    } catch (error) {
      if (!(error instanceof TokenExpiredError)) {
        return INVALID;
      }

      const expiredClaims = jwt.verify(token, publicKey, {
        algorithms: [alg],
        ignoreExpiration: true,
      }) as JwtPayload;

      return { ok: false, reason: 'expired', claims: expiredClaims };
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== 'number' || claims.exp - nowSeconds > maxLifetimeSeconds + CLOCK_TOLERANCE_SECONDS) {
      return INVALID;
    }

    return { ok: true, claims };
  }
}
