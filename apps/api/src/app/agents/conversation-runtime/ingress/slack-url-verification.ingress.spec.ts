import { NotFoundException } from '@nestjs/common';
import { encryptCredentials } from '@novu/application-generic';
import { ChatProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { isSlackUrlVerificationBody, SlackUrlVerificationIngress } from './slack-url-verification.ingress';

describe('isSlackUrlVerificationBody', () => {
  it('matches a Slack url_verification body', () => {
    expect(isSlackUrlVerificationBody({ type: 'url_verification', challenge: 'abc' })).to.equal(true);
  });

  it('does not match other bodies', () => {
    expect(isSlackUrlVerificationBody({ type: 'event_callback', challenge: 'abc' })).to.equal(false);
    expect(isSlackUrlVerificationBody({ type: 'url_verification' })).to.equal(false);
    expect(isSlackUrlVerificationBody(undefined)).to.equal(false);
  });
});

describe('SlackUrlVerificationIngress', () => {
  const agent = { _id: 'agent-1', _environmentId: 'env-1', _organizationId: 'org-1', active: false };
  let findByIdForWebhook: sinon.SinonStub;
  let findIntegration: sinon.SinonStub;
  let ingress: SlackUrlVerificationIngress;

  beforeEach(() => {
    findByIdForWebhook = sinon.stub().resolves(agent);
    findIntegration = sinon.stub();
    ingress = new SlackUrlVerificationIngress({ findByIdForWebhook } as never, { findOne: findIntegration } as never);
  });

  it('throws when the agent does not exist', async () => {
    findByIdForWebhook.resolves(null);

    const error = await ingress.handle('agent-1', 'slack-1', {} as never).catch((err: unknown) => err);

    expect(error).to.be.instanceOf(NotFoundException);
  });

  it('looks the integration up in the agent environment', async () => {
    findIntegration.resolves({ providerId: ChatProviderIdEnum.MsTeams, credentials: {} });

    await ingress.handle('agent-1', 'slack-1', {} as never);

    expect(findIntegration.firstCall.args[0]).to.deep.equal({
      _environmentId: 'env-1',
      _organizationId: 'org-1',
      identifier: 'slack-1',
    });
  });

  it('leaves a non-Slack integration to the normal webhook path', async () => {
    findIntegration.resolves({ providerId: ChatProviderIdEnum.MsTeams, credentials: {} });

    expect(await ingress.handle('agent-1', 'teams-1', {} as never)).to.equal(null);
  });

  it('leaves a Slack integration without a signing secret to the normal webhook path', async () => {
    findIntegration.resolves({ providerId: ChatProviderIdEnum.Slack, credentials: encryptCredentials({}) });

    expect(await ingress.handle('agent-1', 'slack-1', {} as never)).to.equal(null);
  });
});
