import { generateKeyPairSync, KeyObject } from 'node:crypto';

function newSigningKey(): KeyObject {
  return generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
}

/** The API boots mid-rotation (`new,old`), so e2e tests can sign a session with the previous key. */
export const TEST_TOKEN_SIGNING_KEYS = { current: newSigningKey(), previous: newSigningKey() };

export const TEST_TOKEN_SIGNING_KEYS_ENV = [TEST_TOKEN_SIGNING_KEYS.current, TEST_TOKEN_SIGNING_KEYS.previous]
  .map((key) => Buffer.from(key.export({ type: 'pkcs8', format: 'pem' })).toString('base64'))
  .join(',');
