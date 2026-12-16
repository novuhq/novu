import { createSensitiveFieldMatcher, UserSessionData } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { RequestLogSensitiveFields } from './request-log-sensitive-fields.service';

const SESSION = { _id: 'user', organizationId: 'org', environmentId: 'env' } as UserSessionData;

function createService() {
  const sensitiveFieldsReader = { getMatcher: sinon.stub().resolves(createSensitiveFieldMatcher(['otp'])) };

  return { service: new RequestLogSensitiveFields(sensitiveFieldsReader as never), sensitiveFieldsReader };
}

describe('RequestLogSensitiveFields', () => {
  it("matches the organization's words for a session's organization and environment, never its member", async () => {
    const { service, sensitiveFieldsReader } = createService();

    const matcher = await service.forSession(SESSION);

    expect(matcher?.match('userOtp')).to.equal('otp');
    sinon.assert.calledOnceWithExactly(sensitiveFieldsReader.getMatcher, {
      organizationId: 'org',
      environmentId: 'env',
    });
  });

  it('gives nothing and reads nothing without a session or its environment', async () => {
    const { service, sensitiveFieldsReader } = createService();

    expect(await service.forSession(undefined)).to.equal(undefined);
    expect(await service.forSession(null)).to.equal(undefined);
    expect(await service.forSession({ ...SESSION, environmentId: '' })).to.equal(undefined);
    sinon.assert.notCalled(sensitiveFieldsReader.getMatcher);
  });

  it('rejects when the words cannot be read, so no row is stored unfiltered', async () => {
    const { service, sensitiveFieldsReader } = createService();
    sensitiveFieldsReader.getMatcher.rejects(new Error('organization read failed'));

    const error = await service.forSession(SESSION).catch((caught: Error) => caught);

    expect(error).to.be.instanceOf(Error);
  });

  it('matches for an environment without a session, as a request log read does', async () => {
    const { service, sensitiveFieldsReader } = createService();

    const matcher = await service.forEnvironment({ organizationId: 'org', environmentId: 'env' });

    expect(matcher?.match('otp')).to.equal('otp');
    sinon.assert.calledOnceWithExactly(sensitiveFieldsReader.getMatcher, {
      organizationId: 'org',
      environmentId: 'env',
    });
  });
});
