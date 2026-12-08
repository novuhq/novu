import { createECDH, createHash, createPrivateKey, createPublicKey, hkdfSync, KeyObject } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { parseSecretList } from '@novu/application-generic';
import {
  ChatProviderIdEnum,
  ConnectionMode,
  ContextPayload,
  EnvironmentId,
  ISubscriberPayload,
  SubscriberId,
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
  privateKey: KeyObject;
}

interface TokenKeys {
  signing: SigningKey;
  publicKeysByKid: ReadonlyMap<string, KeyObject>;
}

const ALGORITHM = 'ES256';
const CLOCK_TOLERANCE_SECONDS = 60;
const INVALID: TokenVerification = { ok: false, reason: 'invalid' };
const JWT_SECRET_DERIVATION_INFO = 'novu token signing key v1';
const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** HKDF to a P-256 scalar in [1, n - 1], reduced from 48 bytes so the bias is negligible (FIPS 186-4 B.4.1). */
function deriveKeyFromSecret(secret: string): KeyObject {
  const material = Buffer.from(hkdfSync('sha256', secret, '', JWT_SECRET_DERIVATION_INFO, 48));
  const scalar = (BigInt(`0x${material.toString('hex')}`) % (P256_ORDER - 1n)) + 1n;
  const d = Buffer.from(scalar.toString(16).padStart(64, '0'), 'hex');

  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const publicPoint = ecdh.getPublicKey();

  return createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: d.toString('base64url'),
      x: publicPoint.subarray(1, 33).toString('base64url'),
      y: publicPoint.subarray(33).toString('base64url'),
    },
  });
}

function parseConfiguredKey(entry: string, position: number): KeyObject {
  const pem = Buffer.from(entry, 'base64').toString('utf8');
  const notOnePem = new Error(`NOVU_TOKEN_SIGNING_KEYS entry ${position} is not one base64-encoded PEM private key.`);
  if (pem.match(/-----BEGIN /g)?.length !== 1) {
    throw notOnePem;
  }

  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw notOnePem;
  }

  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error(`NOVU_TOKEN_SIGNING_KEYS entry ${position} is not a P-256 (prime256v1) EC key.`);
  }

  return key;
}

/** RFC 7638 JWK thumbprint. */
function thumbprint(publicKey: KeyObject): string {
  const { crv, kty, x, y } = publicKey.export({ format: 'jwk' });

  return createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url');
}

function loadKeys(configured: string | undefined, jwtSecret: string): TokenKeys {
  const entries = parseSecretList(configured);
  const privateKeys = entries.length
    ? entries.map((entry, index) => parseConfiguredKey(entry, index + 1))
    : [deriveKeyFromSecret(jwtSecret)];
  const keys = privateKeys.map((privateKey) => {
    const publicKey = createPublicKey(privateKey);

    return { kid: thumbprint(publicKey), privateKey, publicKey };
  });

  return {
    signing: keys[0],
    publicKeysByKid: new Map(keys.map(({ kid, publicKey }) => [kid, publicKey])),
  };
}

@Injectable()
export class NovuTokens {
  private readonly keys = loadKeys(process.env.NOVU_TOKEN_SIGNING_KEYS, `${process.env.JWT_SECRET}`);

  sign<K extends TokenKind>(
    kind: K,
    claims: TokenClaims[K],
    expiresInSeconds: number = TOKEN_KINDS[kind].maxLifetimeSeconds
  ): SignedToken {
    const { typ, maxLifetimeSeconds } = TOKEN_KINDS[kind];
    if (!(expiresInSeconds > 0 && expiresInSeconds <= maxLifetimeSeconds)) {
      throw new Error(`A ${kind} token must expire within 1 to ${maxLifetimeSeconds} seconds.`);
    }

    const received: Record<string, unknown> = claims;
    const { iat: _iat, exp: _exp, nbf: _nbf, ...payload } = received;
    const { kid, privateKey } = this.keys.signing;

    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + expiresInSeconds;
    const token = jwt.sign({ ...payload, iat, exp }, privateKey, {
      algorithm: ALGORITHM,
      header: { alg: ALGORITHM, typ, kid },
    });

    return { token, expiresAt: new Date(exp * 1000) };
  }

  verify(kind: TokenKind, token: string): TokenVerification {
    const { typ, maxLifetimeSeconds } = TOKEN_KINDS[kind];
    const header = jwt.decode(token, { complete: true })?.header;
    const publicKey = header?.typ === typ && header.kid ? this.keys.publicKeysByKid.get(header.kid) : undefined;
    if (!publicKey) {
      return INVALID;
    }

    let claims: JwtPayload;
    try {
      claims = jwt.verify(token, publicKey, { algorithms: [ALGORITHM] }) as JwtPayload;
    } catch (error) {
      if (!(error instanceof TokenExpiredError)) {
        return INVALID;
      }

      const expiredClaims = jwt.verify(token, publicKey, {
        algorithms: [ALGORITHM],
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
