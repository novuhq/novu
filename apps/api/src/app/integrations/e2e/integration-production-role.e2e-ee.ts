import { EnvironmentRepository, IntegrationRepository } from '@novu/dal';
import { ApiServiceLevelEnum, ChannelTypeEnum, EmailProviderIdEnum, MemberRoleEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { apiKeyHeader, signInAsAuthor, signInAsOwner, useDataPrivacyEnv } from '../../../../e2e/data-privacy-hide';

const REFUSAL = 'Only Owners and Admins can change integrations in Production.';
const PRODUCTION_KEY = 'production-sendgrid-key';
const DEVELOPMENT_KEY = 'development-sendgrid-key';

/**
 * An integration decides which account Production messages go through. Only Owners, Admins and API keys change one in
 * Production, whichever environment they work in, and only Owners and Admins get the credentials saved there.
 */
describe('Who can change Production integrations #novu-v2', () => {
  useDataPrivacyEnv({ IS_DATA_PRIVACY_ENABLED: 'false' });
  const integrationRepository = new IntegrationRepository();
  const environmentRepository = new EnvironmentRepository();
  let session: UserSession;
  let developmentId: string;
  let productionId: string;
  let inDevelopment: string;
  let inProduction: string;

  /** An organization on a plan with roles, with a SendGrid integration in each environment. Starts in Development. */
  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
    developmentId = session.environment._id;
    const production = await environmentRepository.findOne({
      _parentId: developmentId,
      _organizationId: session.organization._id,
    });
    productionId = String(production?._id);
    inDevelopment = (await create(developmentId, DEVELOPMENT_KEY).expect(201)).body.data._id;
    inProduction = (await create(productionId, PRODUCTION_KEY).expect(201)).body.data._id;
  });

  const create = (environmentId: string | undefined, apiKey = 'new-key') =>
    session.testAgent.post('/v1/integrations').send({
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey, secretKey: apiKey, from: 'a@example.com', senderName: 'A' },
      active: true,
      check: false,
      ...(environmentId && { _environmentId: environmentId }),
    });

  const update = (id: string, body: object) => session.testAgent.put(`/v1/integrations/${id}`).send(body);

  const readProduction = () =>
    integrationRepository.find({ _environmentId: productionId, _organizationId: session.organization._id });

  describe('an Author', () => {
    for (const where of ['Development', 'Production']) {
      it(`is refused every change to a Production integration while working in ${where}`, async () => {
        if (where === 'Production') {
          await session.switchToProdEnvironment();
        }
        await signInAsAuthor(session);
        const before = await readProduction();

        const attempts = {
          create: create(productionId),
          update: update(inProduction, { name: 'Changed', check: false }),
          pause: update(inProduction, { active: false, check: false }),
          'move one in': update(inDevelopment, { _environmentId: productionId, check: false }),
          'set primary': session.testAgent.post(`/v1/integrations/${inProduction}/set-primary`),
          'auto-configure': session.testAgent.post(`/v1/integrations/${inProduction}/auto-configure`),
          // It would send the stored secret to the host in the request.
          verify: session.testAgent
            .post(`/v1/integrations/${inProduction}/test-connection`)
            .send({ credentials: { host: 'smtp.example.com' } }),
          'update by its uppercase ID': update(inProduction.toUpperCase(), { name: 'Changed', check: false }),
          'set primary by its uppercase ID': session.testAgent.post(
            `/v1/integrations/${inProduction.toUpperCase()}/set-primary`
          ),
          'delete by its uppercase ID': session.testAgent.delete(`/v1/integrations/${inProduction.toUpperCase()}`),
          'set primary, naming Development': session.testAgent
            .post(`/v1/integrations/${inProduction}/set-primary`)
            .send({ _environmentId: developmentId }),
          'update, naming Development': update(inProduction, { _environmentId: developmentId, check: false }),
          delete: session.testAgent.delete(`/v1/integrations/${inProduction}`),
        };

        for (const [name, attempt] of Object.entries(attempts)) {
          const { body, status } = await attempt;
          expect(status, `${name}: ${JSON.stringify(body)}`).to.equal(403);
          expect(body.message, name).to.equal(REFUSAL);
        }
        expect(await readProduction()).to.deep.equal(before);
      });
    }

    it('is refused the setup flows that save an account while working in Production', async () => {
      await session.switchToProdEnvironment();
      await signInAsAuthor(session);
      const signup = { code: 'c', wabaId: 'w', phoneNumberId: 'p', integrationIdentifier: 'i', agentIdentifier: 'a' };
      // These routes act where the caller works, so naming Development changes nothing.
      const naming = { _environmentId: developmentId };

      const attempts = {
        'create without an environment': create(undefined),
        'WhatsApp signup': session.testAgent.post('/v1/integrations/whatsapp/embedded-signup').send(signup),
        'WhatsApp link': session.testAgent.post('/v1/integrations/whatsapp/signup-link').send(signup),
        'Telegram store link': session.testAgent.post('/v1/integrations/telegram/mobile-link'),
        'Telegram link': session.testAgent.post('/v1/integrations/any/mobile-link'),
        'Telegram webhook': session.testAgent.post('/v1/integrations/any/webhook/configure'),
        'WhatsApp signup, naming Development': session.testAgent
          .post('/v1/integrations/whatsapp/embedded-signup')
          .send({ ...signup, ...naming }),
        'WhatsApp link, naming Development': session.testAgent
          .post('/v1/integrations/whatsapp/signup-link')
          .send({ ...signup, ...naming }),
        'Telegram store link, naming Development': session.testAgent
          .post('/v1/integrations/telegram/mobile-link')
          .send(naming),
        'Telegram link, naming Development': session.testAgent.post('/v1/integrations/any/mobile-link').send(naming),
        'Telegram webhook, naming Development': session.testAgent
          .post('/v1/integrations/any/webhook/configure')
          .send(naming),
        'iMessage account, naming Development': session.testAgent
          .post('/v1/agents/any/integrations/any/photon/device-auth/poll')
          .send({ deviceCode: 'd', ...naming }),
        'Slack setup': session.testAgent
          .post(`/v1/integrations/${inProduction}/slack-quick-setup`)
          .send({ configToken: 't' }),
        'Teams setup': session.testAgent.get(`/v1/integrations/${inProduction}/msteams-azure-setup/oauth-url`),
        'iMessage sign-in': session.testAgent.post('/v1/agents/any/integrations/any/photon/device-auth/start'),
        'iMessage account': session.testAgent
          .post('/v1/agents/any/integrations/any/photon/device-auth/poll')
          .send({ deviceCode: 'd' }),
      };

      for (const [name, attempt] of Object.entries(attempts)) {
        const { body, status } = await attempt;
        expect(status, `${name}: ${JSON.stringify(body)}`).to.equal(403);
        expect(body.message, name).to.equal(REFUSAL);
      }
    });

    it('manages Development integrations, also while working in Production', async () => {
      await signInAsAuthor(session);
      await create(developmentId).expect(201);
      await update(inDevelopment, { name: 'Renamed', check: false }).expect(200);
      await session.testAgent.post(`/v1/integrations/${inDevelopment}/set-primary`).expect(200);

      await session.switchToProdEnvironment();
      await signInAsAuthor(session);
      await update(inDevelopment, { name: 'Renamed again', check: false }).expect(200);
      await session.testAgent.delete(`/v1/integrations/${inDevelopment}`).expect(200);
    });

    it('gets the same answer as an Owner for an integration that does not exist, or an ID that is not one', async () => {
      const missing = '6615943e7ace93b0540ae377';
      const statuses = async () => [
        (await update(missing, { name: 'Renamed', check: false })).status,
        (await update('not-an-id', { name: 'Renamed', check: false })).status,
        (await session.testAgent.delete('/v1/integrations/not-an-id')).status,
      ];
      const forOwner = await statuses();

      await signInAsAuthor(session);

      expect(await statuses()).to.deep.equal(forOwner);
      expect(forOwner.slice(0, 2)).to.deep.equal([404, 422]);
    });

    it('sees Production integrations without their credentials, and Development ones with them', async () => {
      await signInAsAuthor(session);

      for (const path of ['/v1/integrations', '/v1/integrations/active']) {
        const response = await session.testAgent.get(path).expect(200);
        const byId = new Map(response.body.data.map((integration) => [integration._id, integration]));

        expect(byId.get(inProduction), path).to.deep.include({ credentials: {}, active: true });
        expect(byId.get(inDevelopment), path).to.have.nested.property('credentials.apiKey', DEVELOPMENT_KEY);
        expect(JSON.stringify(response.body), path).to.not.include(PRODUCTION_KEY);
      }
    });
  });

  it('lets an Owner, an Admin and an API key change Production integrations, and shows members their credentials', async () => {
    for (const role of [MemberRoleEnum.OWNER, MemberRoleEnum.ADMIN]) {
      await signInAsOwner(session);
      await session.updateEETokenClaims({ org_role: role });

      await update(inProduction, { name: `By ${role}`, check: false }).expect(200);
      await session.testAgent.post(`/v1/integrations/${inProduction}/set-primary`).expect(200);
      const { body } = await session.testAgent.get('/v1/integrations').expect(200);
      expect(JSON.stringify(body)).to.include(PRODUCTION_KEY);
    }

    await session.switchToProdEnvironment();
    await signInAsAuthor(session);
    await update(inProduction, { name: 'By key', check: false })
      .set('authorization', apiKeyHeader(session))
      .expect(200);
    await session.testAgent
      .delete(`/v1/integrations/${inProduction}`)
      .set('authorization', apiKeyHeader(session))
      .expect(200);
  });

  it('lets an Author change Production integrations while roles are off', async () => {
    process.env.IS_RBAC_ENABLED = 'false';
    await signInAsAuthor(session);

    await update(inProduction, { name: 'Roles off', check: false }).expect(200);
  });
});
