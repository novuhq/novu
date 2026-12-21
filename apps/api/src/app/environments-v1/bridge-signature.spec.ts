import { createHmac } from 'node:crypto';
import { buildNovuSignatureHeader } from '@novu/application-generic';
import { SIGNATURE_TIMESTAMP_TOLERANCE } from '@novu/framework/internal';
import { expect } from 'chai';
import { hasValidBridgeSignature } from './bridge-signature';

const SECRET = 'secret-key';
const body = { controls: { subject: 'Hello' }, payload: { name: 'Ada' } };

function signedAt(timestamp: number, payload: unknown, secretKey = SECRET): string {
  const hmac = createHmac('sha256', secretKey)
    .update(`${timestamp}.${JSON.stringify(payload)}`)
    .digest('hex');

  return `t=${timestamp},v1=${hmac}`;
}

function request(signature: string | string[] | undefined, requestBody: unknown = body) {
  return { headers: { 'novu-signature': signature }, body: requestBody };
}

describe('hasValidBridgeSignature', () => {
  it('accepts a header built by Novu for the same body and key', () => {
    expect(hasValidBridgeSignature(request(buildNovuSignatureHeader(SECRET, body)), [SECRET])).to.equal(true);
  });

  it('accepts a signature from any active key during rotation', () => {
    const header = buildNovuSignatureHeader(['old-key', SECRET], body);

    expect(hasValidBridgeSignature(request(header), ['new-key', SECRET])).to.equal(true);
  });

  it('rejects a request without a signature', () => {
    expect(hasValidBridgeSignature(request(undefined), [SECRET])).to.equal(false);
  });

  it('rejects a signature made with another key', () => {
    expect(hasValidBridgeSignature(request(buildNovuSignatureHeader('other-key', body)), [SECRET])).to.equal(false);
  });

  it('rejects a signature for a different body', () => {
    const header = buildNovuSignatureHeader(SECRET, body);

    expect(hasValidBridgeSignature(request(header, { controls: { subject: 'Changed' } }), [SECRET])).to.equal(false);
  });

  it('rejects a signature outside the timestamp tolerance', () => {
    const now = Date.now();
    const header = signedAt(now - SIGNATURE_TIMESTAMP_TOLERANCE - 1000, body);

    expect(hasValidBridgeSignature(request(header), [SECRET], now)).to.equal(false);
  });

  it('rejects a header without a timestamp or signature', () => {
    expect(hasValidBridgeSignature(request('v1=abc'), [SECRET])).to.equal(false);
    expect(hasValidBridgeSignature(request(`t=${Date.now()}`), [SECRET])).to.equal(false);
  });

  it('rejects any request when the environment has no keys', () => {
    expect(hasValidBridgeSignature(request(buildNovuSignatureHeader(SECRET, body)), [])).to.equal(false);
  });

  it('reads the first value when the header is repeated', () => {
    const header = buildNovuSignatureHeader(SECRET, body);

    expect(hasValidBridgeSignature(request([header, 'v1=bad']), [SECRET])).to.equal(true);
  });
});
