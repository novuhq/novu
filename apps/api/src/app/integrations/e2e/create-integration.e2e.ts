import { decryptCredentials } from '@novu/application-generic';
import { EnvironmentRepository, IntegrationRepository } from '@novu/dal';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  EmailProviderIdEnum,
  EnvironmentTypeEnum,
  FieldOperatorEnum,
  InAppProviderIdEnum,
  MASKED_SECRET_FILL,
  maskSecret,
  PushProviderIdEnum,
  SmsProviderIdEnum,
  ToolProviderIdEnum,
} from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { withIntegrationCredentialsMaskFlag } from './integration-credentials-mask-flag';

describe('Create Integration - /integration (POST) #novu-v2', () => {
  withIntegrationCredentialsMaskFlag(true);

  let session: UserSession;
  const integrationRepository = new IntegrationRepository();
  const envRepository = new EnvironmentRepository();

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  it('should get the email integration successfully', async () => {
    const integrations = (await session.testAgent.get(`/v1/integrations`)).body.data;

    const emailIntegrations: any[] = integrations.filter(
      (searchIntegration) =>
        searchIntegration.channel === ChannelTypeEnum.EMAIL && searchIntegration.providerId !== EmailProviderIdEnum.Novu
    );

    expect(emailIntegrations.length).to.eql(2);

    for (const emailIntegration of emailIntegrations) {
      expect(emailIntegration.providerId).to.equal(EmailProviderIdEnum.SendGrid);
      expect(emailIntegration.channel).to.equal(ChannelTypeEnum.EMAIL);
      expect(emailIntegration.credentials.apiKey).to.equal(maskSecret('SG.123'));
      expect(emailIntegration.credentials.secretKey).to.equal(maskSecret('abc'));
      expect(emailIntegration.active).to.equal(true);
    }
  });

  it('should get the sms integration successfully', async () => {
    const integrations = (await session.testAgent.get(`/v1/integrations`)).body.data;

    const smsIntegrations: any[] = integrations.filter(
      (searchIntegration) =>
        searchIntegration.channel === ChannelTypeEnum.SMS && searchIntegration.providerId !== SmsProviderIdEnum.Novu
    );

    expect(smsIntegrations.length).to.eql(2);

    for (const smsIntegration of smsIntegrations) {
      expect(smsIntegration.providerId).to.equal(SmsProviderIdEnum.Twilio);
      expect(smsIntegration.channel).to.equal(ChannelTypeEnum.SMS);
      expect(smsIntegration.credentials.accountSid).to.equal('AC123');
      expect(smsIntegration.credentials.token).to.equal(maskSecret('123'));
      expect(smsIntegration.active).to.equal(true);
    }
  });

  it('should allow creating the same provider on same environment twice', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      name: EmailProviderIdEnum.SendGrid,
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey: '123', secretKey: 'abc' },
      active: true,
      check: false,
    };

    await insertIntegrationTwice(session, payload, false);

    const integrations = (await session.testAgent.get(`/v1/integrations`)).body.data;

    const sendgridIntegrations = integrations.filter(
      (integration) =>
        integration.channel === payload.channel &&
        integration._environmentId === session.environment._id &&
        integration.providerId === EmailProviderIdEnum.SendGrid
    );

    expect(sendgridIntegrations.length).to.eql(2);

    for (const integration of sendgridIntegrations) {
      expect(integration.name).to.equal(payload.name);
      expect(integration.identifier).to.exist;
      expect(integration.providerId).to.equal(EmailProviderIdEnum.SendGrid);
      expect(integration.channel).to.equal(ChannelTypeEnum.EMAIL);
      expect(integration.credentials.apiKey).to.equal(maskSecret(payload.credentials.apiKey));
      expect(integration.credentials.secretKey).to.equal(maskSecret(payload.credentials.secretKey));
      expect(integration.active).to.equal(payload.active);
    }
  });

  it('should create integration with conditions', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier-conditions',
      active: false,
      check: false,
      conditions: [
        {
          children: [{ field: 'identifier', value: 'test', operator: FieldOperatorEnum.EQUAL, on: 'tenant' }],
        },
      ],
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.data.conditions.length).to.equal(1);
    expect(body.data.conditions[0].children.length).to.equal(1);
    expect(body.data.conditions[0].children[0].on).to.equal('tenant');
    expect(body.data.conditions[0].children[0].field).to.equal('identifier');
    expect(body.data.conditions[0].children[0].value).to.equal('test');
    expect(body.data.conditions[0].children[0].operator).to.equal('EQUAL');
  });

  it('should create integration with JsonLogic conditions', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier-conditions-logic',
      active: false,
      check: false,
      rules: {
        '==': [{ var: 'context.tenant.id' }, 'acme'],
      },
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.data.rules).to.deep.equal(payload.rules);
    expect(body.data.primary).to.equal(false);
  });

  it('should reject JsonLogic conditions on a payload field', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier-conditions-logic-invalid',
      active: false,
      check: false,
      rules: {
        '==': [{ var: 'payload.foo' }, 'bar'],
      },
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.statusCode).to.equal(400);
  });

  it('should create integration with JsonLogic conditions on a workflow field', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier-conditions-logic-workflow',
      active: false,
      check: false,
      rules: {
        '==': [{ var: 'workflow.name' }, 'Order confirmation'],
      },
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.data.rules).to.deep.equal(payload.rules);
  });

  it('should reject JsonLogic conditions on unsupported workflow fields', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier-conditions-logic-workflow-invalid',
      active: false,
      check: false,
      rules: {
        '==': [{ var: 'workflow.identifier' }, 'order-confirmation'],
      },
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.statusCode).to.equal(400);
  });

  it('should reject JsonLogic conditions on deprecated tenant fields', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier-conditions-logic-tenant',
      active: false,
      check: false,
      rules: {
        '==': [{ var: 'tenant.identifier' }, 'acme'],
      },
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.statusCode).to.equal(400);
  });

  it('should reject JsonLogic conditions with unsupported operators', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier-conditions-logic-log',
      active: false,
      check: false,
      rules: {
        log: { var: 'subscriber.email' },
      },
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.statusCode).to.equal(400);
  });

  it('should return error with malformed conditions', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier-conditions',
      active: false,
      check: false,
      conditions: [
        {
          children: 'test',
        },
      ],
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.statusCode).to.equal(400);
    expect(body.error).to.equal('Bad Request');
  });

  it('should not allow to create integration with same identifier', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      identifier: 'identifier',
      active: false,
      check: false,
    };
    await integrationRepository.create({
      name: 'Test',
      identifier: payload.identifier,
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.statusCode).to.equal(409);
    expect(body.message).to.equal('Integration with identifier already exists');
  });

  it('should allow creating the integration with minimal data', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.name).to.equal('SendGrid');
    expect(data.identifier).to.exist;
    expect(data.providerId).to.equal(EmailProviderIdEnum.SendGrid);
    expect(data.channel).to.equal(ChannelTypeEnum.EMAIL);
    expect(data.active).to.equal(false);
  });

  it('should persist webhook payload schema configuration', async () => {
    const payloadSchema = JSON.stringify({
      type: 'object',
      properties: { event: { type: 'string' } },
    });
    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send({
      providerId: ToolProviderIdEnum.Webhook,
      channel: ChannelTypeEnum.TOOL,
      configurations: { payloadSchema },
      check: false,
    });
    const persisted = await integrationRepository.findOne({
      _id: data._id,
      _environmentId: session.environment._id,
    });

    expect(data.configurations.payloadSchema).to.equal(payloadSchema);
    expect(persisted?.configurations?.payloadSchema).to.equal(payloadSchema);
  });

  it('should allow creating the integration in the chosen environment', async () => {
    const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      _environmentId: prodEnv?._id,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.name).to.equal('SendGrid');
    expect(data._environmentId).to.equal(prodEnv?._id);
    expect(data.identifier).to.exist;
    expect(data.providerId).to.equal(EmailProviderIdEnum.SendGrid);
    expect(data.channel).to.equal(ChannelTypeEnum.EMAIL);
    expect(data.active).to.equal(false);
  });

  it('should not allow creating an integration in an environment owned by another organization', async () => {
    const otherSession = new UserSession();
    await otherSession.initialize();

    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      _environmentId: otherSession.environment._id,
      check: false,
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(body.statusCode).to.equal(404);
    expect(body.message).to.equal(`Environment with id ${otherSession.environment._id} not found`);
  });

  it('should create custom SMTP integration with TLS options successfully', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.CustomSMTP,
      channel: ChannelTypeEnum.EMAIL,
      credentials: {
        host: 'smtp.example.com',
        port: '587',
        secure: true,
        requireTls: true,
        tlsOptions: { rejectUnauthorized: false },
      },
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.credentials?.host).to.equal(payload.credentials.host);
    expect(data.credentials?.port).to.equal(payload.credentials.port);
    expect(data.credentials?.secure).to.equal(payload.credentials.secure);
    expect(data.credentials?.requireTls).to.equal(payload.credentials.requireTls);
    expect(data.credentials?.tlsOptions).to.instanceOf(Object);
    expect(data.credentials?.tlsOptions).to.eql(payload.credentials.tlsOptions);
    expect(data.active).to.equal(true);
  });

  it('should not store the Twilio auth token for API key authentication', async () => {
    const response = await session.testAgent.post('/v1/integrations').send({
      providerId: SmsProviderIdEnum.Twilio,
      channel: ChannelTypeEnum.SMS,
      credentials: {
        authMethod: 'apiKey',
        accountSid: 'AC123',
        token: 'auth-token',
        apiKey: 'SK123',
        secretKey: 'api-key-secret',
        from: '+15550000000',
      },
      active: true,
      check: false,
    });
    expect(response.status).to.equal(201);

    const stored = await integrationRepository.findOne({
      _id: response.body.data._id,
      _environmentId: session.environment._id,
    });
    const credentials = decryptCredentials(stored?.credentials ?? {});

    expect(credentials.authMethod).to.equal('apiKey');
    expect(credentials.apiKey).to.equal('SK123');
    expect(credentials.secretKey).to.equal('api-key-secret');
    expect(credentials.token).to.equal(undefined);
  });

  describe('masked secrets', () => {
    const SOURCE_API_KEY = 'SG.abcdefghijklmnop3f9a';
    const MASKED_SOURCE_API_KEY = `SG.${MASKED_SECRET_FILL}3f9a`;

    async function createSendGridIntegration(environmentId: string) {
      const response = await session.testAgent.post('/v1/integrations').send({
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        _environmentId: environmentId,
        credentials: { apiKey: SOURCE_API_KEY, from: 'source@example.com' },
        active: false,
        check: false,
      });
      expect(response.status).to.equal(201);
      expect(response.body.data.credentials.apiKey).to.equal(MASKED_SOURCE_API_KEY);

      return response.body.data._id as string;
    }

    async function createDevelopmentTypeEnvironment() {
      const environment = await session.createEnvironment('Staging');
      await envRepository.update(
        { _id: environment._id, _organizationId: session.organization._id },
        { $set: { type: EnvironmentTypeEnum.DEV } }
      );

      return environment;
    }

    it('should not copy secrets from an integration whose environment no longer exists', async () => {
      const orphaned = await createDevelopmentTypeEnvironment();
      const sourceId = await createSendGridIntegration(orphaned._id);
      await envRepository.delete({ _id: orphaned._id, _organizationId: session.organization._id });

      const response = await session.testAgent.post('/v1/integrations').send({
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        name: 'Copy of an orphan',
        credentials: { apiKey: MASKED_SOURCE_API_KEY },
        secretsSourceIntegrationId: sourceId,
        active: false,
        check: false,
      });

      expect(response.status).to.equal(404);
    });

    it('should list an integration whose secret starts with the encryption prefix', async () => {
      const PASSWORD = 'nvsk.smtp-password';
      const created = await session.testAgent.post('/v1/integrations').send({
        providerId: EmailProviderIdEnum.CustomSMTP,
        channel: ChannelTypeEnum.EMAIL,
        credentials: { host: 'smtp.example.com', port: '587', user: 'mailer', password: PASSWORD },
        active: false,
        check: false,
      });
      expect(created.status).to.equal(201);

      const { status, body } = await session.testAgent.get('/v1/integrations');
      expect(status).to.equal(200);

      const listed = body.data.find((integration) => integration._id === created.body.data._id);
      expect(listed.credentials.password).to.equal(maskSecret(PASSWORD));
    });

    async function findProductionEnvironment() {
      const production = await envRepository.findOne({
        name: 'Production',
        _organizationId: session.organization._id,
      });
      expect(production?.type, 'Expected Production environment fixture').to.equal(EnvironmentTypeEnum.PROD);

      return production!;
    }

    async function findStoredCredentials(integrationId: string, environmentId: string) {
      const stored = await integrationRepository.findOne({ _id: integrationId, _environmentId: environmentId });

      return decryptCredentials(stored?.credentials ?? {});
    }

    it('should copy the stored secrets of the source integration into another non-production environment', async () => {
      const sourceId = await createSendGridIntegration(session.environment._id);
      const targetEnvironment = await createDevelopmentTypeEnvironment();

      const response = await session.testAgent.post('/v1/integrations').send({
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        _environmentId: targetEnvironment._id,
        credentials: { apiKey: MASKED_SOURCE_API_KEY, from: 'copy@example.com' },
        secretsSourceIntegrationId: sourceId,
        active: false,
        check: false,
      });

      expect(response.status).to.equal(201);
      expect(response.body.data._environmentId).to.equal(targetEnvironment._id);
      expect(response.body.data.credentials.apiKey).to.equal(MASKED_SOURCE_API_KEY);
      expect(response.body.data.credentials.from).to.equal('copy@example.com');
      expect(JSON.stringify(response.body)).to.not.contain(SOURCE_API_KEY);

      const storedCredentials = await findStoredCredentials(response.body.data._id, targetEnvironment._id);
      expect(storedCredentials.apiKey).to.equal(SOURCE_API_KEY);
      expect(storedCredentials.from).to.equal('copy@example.com');
    });

    it('should reject masked credentials when no source integration is given', async () => {
      await createSendGridIntegration(session.environment._id);

      const response = await session.testAgent.post('/v1/integrations').send({
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        identifier: 'masked-without-source',
        credentials: { apiKey: MASKED_SOURCE_API_KEY, from: 'copy@example.com' },
        active: false,
        check: false,
      });

      expect(response.status).to.equal(400);
      expect(response.body.message).to.contain("Masked values can't be saved as credentials: apiKey");

      const created = await integrationRepository.findOne({
        _environmentId: session.environment._id,
        identifier: 'masked-without-source',
      });
      expect(created).to.equal(null);
    });

    it('should not copy the secrets of a production integration into a development environment', async () => {
      const production = await findProductionEnvironment();
      const sourceId = await createSendGridIntegration(production._id);

      const response = await session.testAgent.post('/v1/integrations').send({
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        _environmentId: session.environment._id,
        identifier: 'copy-from-production',
        credentials: { apiKey: MASKED_SOURCE_API_KEY, from: 'copy@example.com' },
        secretsSourceIntegrationId: sourceId,
        active: false,
        check: false,
      });

      expect(response.status).to.equal(400);
      expect(response.body.message).to.contain("Masked values can't be saved as credentials: apiKey");

      const created = await integrationRepository.findOne({
        _environmentId: session.environment._id,
        identifier: 'copy-from-production',
      });
      expect(created).to.equal(null);
    });

    it('should copy the secrets of a production integration into another production integration', async () => {
      const production = await findProductionEnvironment();
      const sourceId = await createSendGridIntegration(production._id);

      const response = await session.testAgent.post('/v1/integrations').send({
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        _environmentId: production._id,
        credentials: { apiKey: MASKED_SOURCE_API_KEY, from: 'copy@example.com' },
        secretsSourceIntegrationId: sourceId,
        active: false,
        check: false,
      });

      expect(response.status).to.equal(201);

      const storedCredentials = await findStoredCredentials(response.body.data._id, production._id);
      expect(storedCredentials.apiKey).to.equal(SOURCE_API_KEY);
    });

    it('should not copy secrets for an API key caller', async () => {
      const sourceId = await createSendGridIntegration(session.environment._id);

      const response = await session.testAgent
        .post('/v1/integrations')
        .set('authorization', `ApiKey ${session.apiKey}`)
        .send({
          providerId: EmailProviderIdEnum.SendGrid,
          channel: ChannelTypeEnum.EMAIL,
          credentials: { apiKey: MASKED_SOURCE_API_KEY, from: 'copy@example.com' },
          secretsSourceIntegrationId: sourceId,
          active: false,
          check: false,
        });

      expect(response.status).to.equal(400);
    });
  });

  it('should not calculate primary and priority fields when is not active', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(false);
  });

  it('should not calculate primary and priority fields for in-app channel', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      providerId: InAppProviderIdEnum.Novu,
      channel: ChannelTypeEnum.IN_APP,
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);
  });

  it('should not calculate primary and priority fields for push channel', async () => {
    const payload = {
      providerId: PushProviderIdEnum.FCM,
      channel: ChannelTypeEnum.PUSH,
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);
  });

  it('should not calculate primary and priority fields for chat channel', async () => {
    const payload = {
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);
  });

  it('should set the integration as primary when its active and there are no other active integrations', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.priority).to.equal(1);
    expect(data.primary).to.equal(true);
    expect(data.active).to.equal(true);
  });

  it(
    'should not set the integration as primary when its active ' +
      'and there are no other active integrations other than Novu',
    async () => {
      await integrationRepository.deleteMany({
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
      });

      const novuEmail = await integrationRepository.create({
        name: 'novuEmail',
        identifier: 'novuEmail',
        providerId: EmailProviderIdEnum.Novu,
        channel: ChannelTypeEnum.EMAIL,
        active: true,
        primary: true,
        priority: 1,
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
      });

      const payload = {
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        active: true,
        check: false,
      };

      const {
        body: { data },
      } = await session.testAgent.post('/v1/integrations').send(payload);

      expect(data.priority).to.equal(1);
      expect(data.primary).to.equal(false);
      expect(data.active).to.equal(true);

      const [first, second] = await integrationRepository.find(
        {
          _organizationId: session.organization._id,
          _environmentId: session.environment._id,
          channel: ChannelTypeEnum.EMAIL,
        },
        undefined,
        { sort: { priority: -1 } }
      );

      expect(first._id).to.equal(novuEmail._id);
      expect(first.primary).to.equal(true);
      expect(first.active).to.equal(true);
      expect(first.priority).to.equal(2);

      expect(second._id).to.equal(data._id);
      expect(second.primary).to.equal(false);
      expect(second.active).to.equal(true);
      expect(second.priority).to.equal(1);
    }
  );

  it('should not set the integration as primary when there is primary integration', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const primaryIntegration = await integrationRepository.create({
      name: 'primaryIntegration',
      identifier: 'primaryIntegration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: true,
      priority: 1,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.priority).to.equal(1);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);

    const [first, second] = await await integrationRepository.find(
      {
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
        channel: ChannelTypeEnum.EMAIL,
      },
      undefined,
      { sort: { priority: -1 } }
    );

    expect(first._id).to.equal(primaryIntegration._id);
    expect(first.primary).to.equal(true);
    expect(first.active).to.equal(true);
    expect(first.priority).to.equal(2);

    expect(second._id).to.equal(data._id);
    expect(second.primary).to.equal(false);
    expect(second.active).to.equal(true);
    expect(second.priority).to.equal(1);
  });

  it('should calculate the highest priority but not set primary if there is another active integration', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const activeIntegration = await integrationRepository.create({
      name: 'activeIntegration',
      identifier: 'activeIntegration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: true,
      priority: 1,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    expect(data.priority).to.equal(1);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);

    const [first, second] = await await integrationRepository.find(
      {
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
        channel: ChannelTypeEnum.EMAIL,
      },
      undefined,
      { sort: { priority: -1 } }
    );

    expect(first._id).to.equal(activeIntegration._id);
    expect(first.primary).to.equal(true);
    expect(first.active).to.equal(true);
    expect(first.priority).to.equal(2);

    expect(second._id).to.equal(data._id);
    expect(second.primary).to.equal(false);
    expect(second.active).to.equal(true);
    expect(second.priority).to.equal(1);
  });

  it('should not disable the novu integration and clear the primary flag if the new integration is created', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const novuIntegration = await integrationRepository.create({
      name: 'Novu Integration',
      identifier: 'novuIntegration',
      providerId: EmailProviderIdEnum.Novu,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: true,
      priority: 1,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.post('/v1/integrations').send(payload);

    const [first, second] = await integrationRepository.find(
      {
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
        channel: ChannelTypeEnum.EMAIL,
      },
      undefined,
      { sort: { priority: -1 } }
    );

    expect(first._id).to.equal(novuIntegration._id);
    expect(first.primary).to.equal(true);
    expect(first.active).to.equal(true);
    expect(first.priority).to.equal(2);

    expect(second._id).to.equal(data._id);
    expect(second.primary).to.equal(false);
    expect(second.active).to.equal(true);
    expect(second.priority).to.equal(1);
  });

  it('should not allow creating the same novu provider on same environment twice', async () => {
    const inAppPayload = {
      name: InAppProviderIdEnum.Novu,
      providerId: InAppProviderIdEnum.Novu,
      channel: ChannelTypeEnum.IN_APP,
      credentials: {},
      active: true,
      check: false,
    };

    const inAppResult = await session.testAgent.post('/v1/integrations').send(inAppPayload);

    expect(inAppResult.body.statusCode).to.equal(400);
    expect(inAppResult.body.message).to.equal('One environment can only have one In app provider');

    const emailPayload = {
      name: EmailProviderIdEnum.Novu,
      providerId: EmailProviderIdEnum.Novu,
      channel: ChannelTypeEnum.EMAIL,
      credentials: {},
      active: true,
      check: false,
    };

    const emailResult = await session.testAgent.post('/v1/integrations').send(emailPayload);

    expect(emailResult.body.statusCode).to.equal(409);
    expect(emailResult.body.message).to.equal('Integration with novu provider for email channel already exists');

    const smsPayload = {
      name: SmsProviderIdEnum.Novu,
      providerId: SmsProviderIdEnum.Novu,
      channel: ChannelTypeEnum.SMS,
      credentials: {},
      active: true,
      check: false,
    };

    const smsResult = await session.testAgent.post('/v1/integrations').send(smsPayload);

    expect(smsResult.body.statusCode).to.equal(409);
    expect(smsResult.body.message).to.equal('Integration with novu provider for sms channel already exists');
  });

  it('should not allow creating Novu Email integration when credentials are not set', async () => {
    const oldNovuEmailIntegrationApiKey = process.env.NOVU_EMAIL_INTEGRATION_API_KEY;
    process.env.NOVU_EMAIL_INTEGRATION_API_KEY = '';

    const novuEmailIntegrationPayload = {
      name: EmailProviderIdEnum.Novu,
      providerId: EmailProviderIdEnum.Novu,
      channel: ChannelTypeEnum.EMAIL,
      credentials: {},
      active: true,
      check: false,
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(novuEmailIntegrationPayload);

    expect(body.statusCode).to.equal(400);
    expect(body.message).to.equal(
      `Creating Novu integration for ${novuEmailIntegrationPayload.providerId} provider is not allowed`
    );
    process.env.NOVU_EMAIL_INTEGRATION_API_KEY = oldNovuEmailIntegrationApiKey;
  });

  it('should not allow creating Novu SMS integration when credentials are not set', async () => {
    const oldNovuSmsIntegrationAccountSid = process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID;
    process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID = '';

    const novuSmsIntegrationPayload = {
      name: SmsProviderIdEnum.Novu,
      providerId: SmsProviderIdEnum.Novu,
      channel: ChannelTypeEnum.SMS,
      credentials: {},
      active: true,
      check: false,
    };

    const { body } = await session.testAgent.post('/v1/integrations').send(novuSmsIntegrationPayload);

    expect(body.statusCode).to.equal(400);
    expect(body.message).to.equal(
      `Creating Novu integration for ${novuSmsIntegrationPayload.providerId} provider is not allowed`
    );
    process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID = oldNovuSmsIntegrationAccountSid;
  });

  describe('API key authentication is scoped to the key environment', () => {
    it('should forbid creating with a different `_environmentId` when authenticated via API key', async () => {
      const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
      if (!prodEnv) throw new Error('Expected Production environment fixture');

      const payload = {
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        _environmentId: prodEnv._id,
        check: false,
      };

      const { body } = await session.testAgent
        .post('/v1/integrations')
        .set('authorization', `ApiKey ${session.apiKey}`)
        .send(payload);

      expect(body.statusCode).to.equal(403);
      expect(body.message).to.contain('is scoped to a single environment');
    });

    it('should allow creating without `_environmentId` (defaults to API key environment) via API key', async () => {
      const payload = {
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        check: false,
      };

      const {
        body: { data },
      } = await session.testAgent
        .post('/v1/integrations')
        .set('authorization', `ApiKey ${session.apiKey}`)
        .send(payload);

      expect(data._environmentId).to.equal(session.environment._id);
    });

    it('should allow creating with the same `_environmentId` as the API key environment', async () => {
      const payload = {
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        _environmentId: session.environment._id,
        check: false,
      };

      const {
        body: { data },
      } = await session.testAgent
        .post('/v1/integrations')
        .set('authorization', `ApiKey ${session.apiKey}`)
        .send(payload);

      expect(data._environmentId).to.equal(session.environment._id);
    });
  });
});

async function insertIntegrationTwice(
  session: UserSession,
  payload: { credentials: { apiKey: string; secretKey: string }; providerId: string; channel: string; active: boolean },
  createDiffChannels: boolean
) {
  await session.testAgent.post('/v1/integrations').send(payload);

  if (createDiffChannels) {
    payload.channel = ChannelTypeEnum.SMS;
  }

  return await session.testAgent.post('/v1/integrations').send(payload);
}
