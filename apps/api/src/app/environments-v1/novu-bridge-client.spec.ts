import { PostActionEnum } from '@novu/framework/internal';
import { expect } from 'chai';
import { shouldConstructBridgeWorkflow } from './novu-bridge-client';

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
