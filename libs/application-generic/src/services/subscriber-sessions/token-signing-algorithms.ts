import {
  createECDH,
  createHash,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  JsonWebKey,
  KeyObject,
} from 'node:crypto';

interface TokenSigningAlgorithmSpec {
  owns(key: KeyObject): boolean;
  deriveFromSecret(secret: string): KeyObject;
  /** The RFC 7638 required members of the public key, in lexicographic order. */
  thumbprintMembers(publicKey: KeyObject): JsonWebKey;
}

const JWT_SECRET_DERIVATION_INFO = 'novu token signing key v1';
const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** HKDF to a P-256 scalar in [1, n - 1], reduced from 48 bytes so the bias is negligible (FIPS 186-4 B.4.1). */
function deriveP256FromSecret(secret: string): KeyObject {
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

export const TOKEN_SIGNING_ALGORITHMS = {
  ES256: {
    owns: (key) => key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1',
    deriveFromSecret: deriveP256FromSecret,
    thumbprintMembers: (publicKey) => {
      const { crv, kty, x, y } = publicKey.export({ format: 'jwk' });

      return { crv, kty, x, y };
    },
  },
} as const satisfies Record<string, TokenSigningAlgorithmSpec>;

export type TokenSigningAlgorithm = keyof typeof TOKEN_SIGNING_ALGORITHMS;

export const DEFAULT_TOKEN_SIGNING_ALGORITHM: TokenSigningAlgorithm = 'ES256';

export function isTokenSigningAlgorithm(value: unknown): value is TokenSigningAlgorithm {
  return typeof value === 'string' && Object.hasOwn(TOKEN_SIGNING_ALGORITHMS, value);
}

export function algorithmOfKey(key: KeyObject): TokenSigningAlgorithm | undefined {
  return (Object.keys(TOKEN_SIGNING_ALGORITHMS) as TokenSigningAlgorithm[]).find((alg) =>
    TOKEN_SIGNING_ALGORITHMS[alg].owns(key)
  );
}

export interface PublicSigningJwk extends JsonWebKey {
  kid: string;
  alg: TokenSigningAlgorithm;
  use: 'sig';
}

export function toPublicSigningJwk(alg: TokenSigningAlgorithm, key: KeyObject): PublicSigningJwk {
  const members = TOKEN_SIGNING_ALGORITHMS[alg].thumbprintMembers(createPublicKey(key));
  const kid = createHash('sha256').update(JSON.stringify(members)).digest('base64url');

  return { ...members, kid, alg, use: 'sig' };
}

export function parsePublicSigningJwk(
  jwk: unknown
): { kid: string; alg: TokenSigningAlgorithm; key: KeyObject } | undefined {
  if (typeof jwk !== 'object' || jwk === null) {
    return undefined;
  }

  const { kid, alg, d: _private, ...members } = jwk as Record<string, unknown>;
  if (typeof kid !== 'string' || !kid || !isTokenSigningAlgorithm(alg)) {
    return undefined;
  }

  let key: KeyObject;
  try {
    key = createPublicKey({ format: 'jwk', key: members as JsonWebKey });
  } catch {
    return undefined;
  }

  return TOKEN_SIGNING_ALGORITHMS[alg].owns(key) ? { kid, alg, key } : undefined;
}
