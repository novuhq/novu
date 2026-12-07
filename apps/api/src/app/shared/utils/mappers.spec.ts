import { expect } from 'chai';
import type { RequestWithReqId } from '../middleware/request-id.middleware';
import { buildApiKeyRequestLog } from './mappers';

const user = { _id: 'user-id', organizationId: 'org-id', environmentId: 'env-id', scheme: 'ApiKey' } as never;

const req = {
  _nvRequestId: 'req_1',
  method: 'POST',
  path: '/v1/topics',
  originalUrl: '/v1/topics',
  hostname: 'api.novu.co',
  route: { path: '/v1/topics' },
  headers: {},
  socket: { remoteAddress: '10.0.0.5' },
} as unknown as RequestWithReqId;

describe('buildApiKeyRequestLog', () => {
  it('keeps the first items of an array message over 2 KB, as an array', () => {
    const message = Array.from({ length: 100 }, (_, index) => `topic key ${index} is not valid`);
    const errorDto = { statusCode: 400, timestamp: '2026-12-06T00:00:00.000Z', path: '/v1/topics', message };
    const row = buildApiKeyRequestLog(req, 400, user, { startedAt: Date.now(), duration: 1 }, errorDto);
    const stored = JSON.parse(row?.response_body ?? '');

    expect(row?.response_body.length).to.be.at.most(2048);
    expect(stored.message).to.be.an('array');
    expect(stored.message[0]).to.equal('topic key 0 is not valid');
    expect(stored.message.length).to.be.within(1, 99);
  });

  it('caps the stored error body at 2 KB of bytes, not characters, for a non-ASCII message', () => {
    const message = `Topic name ${'€'.repeat(1500)} is too long`;
    const errorDto = { statusCode: 400, timestamp: '2026-12-06T00:00:00.000Z', path: '/v1/topics', message };
    const row = buildApiKeyRequestLog(req, 400, user, { startedAt: Date.now(), duration: 1 }, errorDto);
    const body = row?.response_body ?? '';

    expect(Buffer.byteLength(body)).to.be.at.most(2048);
    expect(JSON.parse(body).message).to.match(/^Topic name €+…$/);
  });
});
