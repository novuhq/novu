import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SIGNATURE_TIMESTAMP_TOLERANCE } from '../constants';
import {
  SignatureExpiredError,
  SignatureInvalidError,
  SignatureMismatchError,
  SignatureNotFoundError,
  SigningKeyNotFoundError,
} from '../errors';
import { verifyBridgeSignature } from './bridge-signature';

const SECRET = 'secret-key';
const body = { controls: { subject: 'Hello' }, payload: { name: 'Ada' } };

function sign(payload: unknown, secretKeys: string[], timestamp = Date.now()): string {
  const signedPayload = `${timestamp}.${JSON.stringify(payload)}`;
  const signatures = secretKeys.map((key) => `v1=${createHmac('sha256', key).update(signedPayload).digest('hex')}`);

  return `t=${timestamp},${signatures.join(',')}`;
}

describe('verifyBridgeSignature', () => {
  it('accepts a signature for the same body and key', async () => {
    await expect(verifyBridgeSignature(body, sign(body, [SECRET]), [SECRET])).resolves.toBeUndefined();
  });

  it('accepts a signature from any active key during rotation', async () => {
    await expect(verifyBridgeSignature(body, sign(body, ['old-key', SECRET]), ['new-key', SECRET])).resolves.toBe(
      undefined
    );
  });

  it('rejects a missing header', async () => {
    await expect(verifyBridgeSignature(body, undefined, [SECRET])).rejects.toBeInstanceOf(SignatureNotFoundError);
  });

  it('rejects any request when there are no keys', async () => {
    await expect(verifyBridgeSignature(body, sign(body, [SECRET]), [])).rejects.toBeInstanceOf(SigningKeyNotFoundError);
  });

  it('rejects a header without a timestamp or signature', async () => {
    await expect(verifyBridgeSignature(body, 'v1=abc', [SECRET])).rejects.toBeInstanceOf(SignatureInvalidError);
    await expect(verifyBridgeSignature(body, `t=${Date.now()}`, [SECRET])).rejects.toBeInstanceOf(
      SignatureInvalidError
    );
  });

  it('rejects a signature outside the timestamp tolerance', async () => {
    const now = Date.now();
    const header = sign(body, [SECRET], now - SIGNATURE_TIMESTAMP_TOLERANCE - 1000);

    await expect(verifyBridgeSignature(body, header, [SECRET], now)).rejects.toBeInstanceOf(SignatureExpiredError);
  });

  it('rejects a signature made with another key', async () => {
    await expect(verifyBridgeSignature(body, sign(body, ['other-key']), [SECRET])).rejects.toBeInstanceOf(
      SignatureMismatchError
    );
  });

  it('rejects a signature for a different body', async () => {
    const header = sign(body, [SECRET]);

    await expect(verifyBridgeSignature({ controls: { subject: 'Changed' } }, header, [SECRET])).rejects.toBeInstanceOf(
      SignatureMismatchError
    );
  });
});
