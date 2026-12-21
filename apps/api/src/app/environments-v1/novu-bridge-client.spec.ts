import { buildNovuSignatureHeader } from '@novu/application-generic';
import { PostActionEnum } from '@novu/framework/internal';
import { expect } from 'chai';
import { isBridgeRequestSigned, shouldConstructBridgeWorkflow } from './novu-bridge-client';

describe('shouldConstructBridgeWorkflow', () => {
  it('requires POST even when the query names a POST action', () => {
    const req = { method: 'GET', query: { action: PostActionEnum.EXECUTE } };

    expect(shouldConstructBridgeWorkflow(req)).to.equal(false);
  });

  it('allows POST requests that name a supported action', () => {
    const req = { method: 'POST', query: { action: PostActionEnum.PREVIEW } };

    expect(shouldConstructBridgeWorkflow(req)).to.equal(true);
  });

  it('ignores POST requests without a POST action query param', () => {
    const req = { method: 'POST', query: {} };

    expect(shouldConstructBridgeWorkflow(req)).to.equal(false);
  });
});

describe('isBridgeRequestSigned', () => {
  const secretKey = 'secret-key';
  const body = { controls: { subject: 'Hello' } };

  function request(signature: string | string[] | undefined, requestBody: unknown = body) {
    return { headers: { 'novu-signature': signature }, body: requestBody };
  }

  it('accepts a header that Novu built for the same body and key', async () => {
    const header = buildNovuSignatureHeader(secretKey, body);

    expect(await isBridgeRequestSigned(request(header), [secretKey])).to.equal(true);
  });

  it('reads the first value when the header is repeated', async () => {
    const header = buildNovuSignatureHeader(secretKey, body);

    expect(await isBridgeRequestSigned(request([header, 'v1=bad']), [secretKey])).to.equal(true);
  });

  it('rejects a request without a signature', async () => {
    expect(await isBridgeRequestSigned(request(undefined), [secretKey])).to.equal(false);
  });

  it('rejects a signature made with another key', async () => {
    const header = buildNovuSignatureHeader('other-key', body);

    expect(await isBridgeRequestSigned(request(header), [secretKey])).to.equal(false);
  });

  it('rejects a signature for a different body', async () => {
    const header = buildNovuSignatureHeader(secretKey, body);

    expect(await isBridgeRequestSigned(request(header, { controls: { subject: 'Changed' } }), [secretKey])).to.equal(
      false
    );
  });
});
