import { AuditLogService, CacheService, PinoLogger, SvixClient } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { expect } from 'chai';
import sinon from 'sinon';
import { GetWebhookPortalTokenCommand } from './get-webhook-portal-token.command';
import { GetWebhookPortalTokenUsecase } from './get-webhook-portal-token.usecase';

const ORGANIZATION_ID = '6b13313a860b9c38178941b6';
const ENVIRONMENT_ID = '6b13313b35551e3e5548c122';
const APP_ID = `o-${ORGANIZATION_ID}-e-${ENVIRONMENT_ID}`;

describe('GetWebhookPortalTokenUsecase', () => {
  it('opens the portal with the flag the environment event types carry in Svix, without which it lists none', async () => {
    const appPortalAccess = sinon.stub().resolves({ url: 'https://app.svix.com/login#key=spec', token: 'appsk_spec' });
    const environmentRepository = { findOne: async () => ({ _id: ENVIRONMENT_ID, webhookAppId: APP_ID }) };
    const auditLogService = { forOrganization: async () => ({ isRecording: false }) };
    const usecase = new GetWebhookPortalTokenUsecase(
      environmentRepository as unknown as EnvironmentRepository,
      { authentication: { appPortalAccess } } as unknown as SvixClient,
      auditLogService as unknown as AuditLogService,
      {} as unknown as CacheService,
      { setContext: sinon.stub() } as unknown as PinoLogger
    );

    const portal = await usecase.execute(
      GetWebhookPortalTokenCommand.create({
        organizationId: ORGANIZATION_ID,
        environmentId: ENVIRONMENT_ID,
        userId: '6b13313b35551e3e5548c123',
      })
    );

    expect(portal).to.deep.equal({
      url: 'https://app.svix.com/login#key=spec',
      token: 'appsk_spec',
      appId: APP_ID,
    });
    sinon.assert.calledOnceWithExactly(appPortalAccess, APP_ID, { featureFlags: ['environment-webhooks'] });
  });
});
