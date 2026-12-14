import { randomUUID } from 'node:crypto';
import { decryptCredentials } from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  ControlValuesRepository,
  EnvironmentRepository,
  IntegrationRepository,
} from '@novu/dal';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  ControlValuesLevelEnum,
  EmailProviderIdEnum,
  FieldOperatorEnum,
  InAppProviderIdEnum,
  ITenantFilterPart,
  MASKED_SECRET_FILL,
  maskSecret,
  PushProviderIdEnum,
  SmsProviderIdEnum,
  StepTypeEnum,
  ToolProviderIdEnum,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { withIntegrationCredentialsMaskFlag } from './integration-credentials-mask-flag';

describe('Update Integration - /integrations/:integrationId (PUT) #novu-v2', () => {
  withIntegrationCredentialsMaskFlag(true);

  let session: UserSession;
  const integrationRepository = new IntegrationRepository();
  const envRepository = new EnvironmentRepository();

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  it('should reject integration id that is not a MongoDB ObjectId', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey: 'new_key', secretKey: 'new_secret' },
      active: true,
      check: false,
    };

    const { body } = await session.testAgent.put('/v1/integrations/telegram').send(payload);

    expect(body.statusCode).to.equal(422);
    expect(body.errors.integrationId.messages[0]).to.equal('integrationId must be a mongodb id');
  });

  it('should throw not found exception when integration is not found', async () => {
    const integrationId = IntegrationRepository.createObjectId();
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey: 'new_key', secretKey: 'new_secret' },
      active: true,
      check: false,
    };

    const { body } = await session.testAgent.put(`/v1/integrations/${integrationId}`).send(payload);

    expect(body.statusCode).to.equal(404);
    expect(body.message).to.equal(`Entity with id ${integrationId} not found`);
  });

  it('should update newly created integration', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey: 'new_key', secretKey: 'new_secret' },
      active: true,
      check: false,
    };

    payload.credentials = { apiKey: 'new_key', secretKey: 'new_secret' };

    const integrationId = (await session.testAgent.get(`/v1/integrations`)).body.data.find(
      (integration) => integration.channel === 'email'
    )._id;

    // update integration
    await session.testAgent.put(`/v1/integrations/${integrationId}`).send(payload);

    const integration = (await session.testAgent.get(`/v1/integrations`)).body.data.find(
      (fetchedIntegration) => fetchedIntegration._id === integrationId
    );

    expect(integration.credentials.apiKey).to.equal(maskSecret(payload.credentials.apiKey));
    expect(integration.credentials.secretKey).to.equal(maskSecret(payload.credentials.secretKey));

    const stored = await integrationRepository.findOne({
      _id: integrationId,
      _organizationId: session.organization._id,
    });
    const storedCredentials = decryptCredentials(stored?.credentials ?? {});
    expect(storedCredentials.apiKey).to.equal(payload.credentials.apiKey);
    expect(storedCredentials.secretKey).to.equal(payload.credentials.secretKey);
  });

  it('should update webhook payload schema configuration', async () => {
    const integration = await integrationRepository.create({
      name: 'Webhook',
      identifier: 'webhook-payload-schema',
      providerId: ToolProviderIdEnum.Webhook,
      channel: ChannelTypeEnum.TOOL,
      active: false,
      configurations: { payloadSchema: '{"type":"object"}' },
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });
    const payloadSchema = JSON.stringify({
      type: 'object',
      properties: { event: { type: 'string' } },
    });
    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${integration._id}`).send({
      configurations: { payloadSchema },
      check: false,
    });
    const persisted = await integrationRepository.findOne({
      _id: integration._id,
      _environmentId: session.environment._id,
    });

    expect(data.configurations.payloadSchema).to.equal(payloadSchema);
    expect(persisted?.configurations?.payloadSchema).to.equal(payloadSchema);
  });

  it('should update conditions on integration', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey: 'SG.123', secretKey: 'abc' },
      active: true,
      check: false,
      conditions: [
        {
          children: [{ field: 'identifier', value: 'test', operator: FieldOperatorEnum.EQUAL, on: 'tenant' }],
        },
      ],
    };

    const { data } = (await session.testAgent.get(`/v1/integrations`)).body;

    const integration = data.find((i) => i.primary && i.channel === 'email');

    expect(integration.conditions.length).to.equal(0);

    await session.testAgent.put(`/v1/integrations/${integration._id}`).send(payload);

    const result = await integrationRepository.findOne({
      _id: integration._id,
      _organizationId: session.organization._id,
    });

    expect(result?.conditions?.length).to.equal(1);
    expect(result?.primary).to.equal(false);
    expect(result?.conditions?.at(0)?.children.length).to.equal(1);
    expect(result?.conditions?.at(0)?.children.at(0)?.on).to.equal('tenant');
    expect((result?.conditions?.at(0)?.children.at(0) as ITenantFilterPart)?.field).to.equal('identifier');
    expect((result?.conditions?.at(0)?.children.at(0) as ITenantFilterPart)?.value).to.equal('test');
    expect((result?.conditions?.at(0)?.children.at(0) as ITenantFilterPart)?.operator).to.equal('EQUAL');
  });

  it('should update JsonLogic conditions on integration', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey: 'SG.123', secretKey: 'abc' },
      active: true,
      check: false,
      rules: {
        '==': [{ var: 'subscriber.locale' }, 'fr'],
      },
    };

    const { data } = (await session.testAgent.get(`/v1/integrations`)).body;

    const integration = data.find((i) => i.primary && i.channel === 'email');

    await session.testAgent.put(`/v1/integrations/${integration._id}`).send(payload);

    const result = await integrationRepository.findOne({
      _id: integration._id,
      _organizationId: session.organization._id,
    });

    expect(result?.rules).to.deep.equal(payload.rules);
    expect(result?.conditions).to.deep.equal([]);
    expect(result?.primary).to.equal(false);
  });

  it('should return error with malformed conditions', async () => {
    const payload = {
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      credentials: { apiKey: 'SG.123', secretKey: 'abc' },
      active: true,
      check: false,
      conditions: [
        {
          children: 'test',
        },
      ],
    };

    const { data } = (await session.testAgent.get(`/v1/integrations`)).body;

    const integration = data.find((i) => i.primary && i.channel === 'email');

    expect(integration.conditions.length).to.equal(0);

    const { body } = await session.testAgent.put(`/v1/integrations/${integration._id}`).send(payload);

    expect(body.statusCode).to.equal(400);
    expect(body.error).to.equal('Bad Request');
  });

  it('should not allow to update the integration with same identifier', async () => {
    const identifier2 = 'identifier2';
    const integrationOne = await integrationRepository.create({
      name: 'Test1',
      identifier: 'identifier1',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });
    await integrationRepository.create({
      name: 'Test2',
      identifier: identifier2,
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });
    const payload = {
      identifier: identifier2,
      check: false,
    };

    const { body } = await session.testAgent.put(`/v1/integrations/${integrationOne._id}`).send(payload);

    expect(body.statusCode).to.equal(409);
    expect(body.message).to.equal('Integration with identifier already exists');
  });

  it('should allow updating the integration with just identifier', async () => {
    const integrationOne = await integrationRepository.create({
      name: 'Test',
      identifier: 'identifier',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      identifier: 'identifier2',
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${integrationOne._id}`).send(payload);

    expect(data.identifier).to.eq(payload.identifier);
  });

  it('should allow updating the integration with just name', async () => {
    const integrationOne = await integrationRepository.create({
      name: 'Test',
      identifier: 'identifier',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      name: 'Test2',
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${integrationOne._id}`).send(payload);

    expect(data.name).to.eq(payload.name);
  });

  it('should allow updating the integration with just environment', async () => {
    const integrationOne = await integrationRepository.create({
      name: 'Test',
      identifier: 'identifier',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });
    const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
    const payload = {
      _environmentId: prodEnv?._id,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${integrationOne._id}`).send(payload);

    expect(data._environmentId).to.equal(prodEnv?._id);
  });

  it('should allow updating an integration that lives in a different environment of the same organization', async () => {
    const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
    const otherEnvironmentIntegration = await integrationRepository.create({
      name: 'OtherEnv',
      identifier: 'other-env-update',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: prodEnv!._id,
    });

    const payload = {
      name: 'Renamed cross env',
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${otherEnvironmentIntegration._id}`).send(payload);

    expect(data.name).to.equal('Renamed cross env');
    expect(data._environmentId).to.equal(prodEnv!._id);
  });

  it('should not allow moving an integration into an environment owned by another organization', async () => {
    const integrationOne = await integrationRepository.create({
      name: 'TestCrossOrg',
      identifier: 'identifier-cross-org',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const otherSession = new UserSession();
    await otherSession.initialize();

    const payload = {
      _environmentId: otherSession.environment._id,
      name: 'Hijacked',
      check: false,
    };

    const { body } = await session.testAgent.put(`/v1/integrations/${integrationOne._id}`).send(payload);

    expect(body.statusCode).to.equal(404);
    expect(body.message).to.equal(`Environment with id ${otherSession.environment._id} not found`);

    const untouched = await integrationRepository.findOne({
      _id: integrationOne._id,
      _environmentId: session.environment._id,
    });
    expect(untouched?._environmentId).to.equal(session.environment._id);
    expect(untouched?.name).to.equal('TestCrossOrg');
  });

  it('should update custom SMTP integration with TLS options successfully', async () => {
    const nodeMailerProviderPayload = {
      providerId: 'nodemailer',
      channel: 'email',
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

    // create integration
    const nodeMailerIntegrationId = (await session.testAgent.post('/v1/integrations').send(nodeMailerProviderPayload))
      .body.data._id;

    // update integration
    const updatedNodeMailerProviderPayload = {
      providerId: 'nodemailer',
      channel: 'email',
      credentials: {
        host: 'smtp.example.com',
        port: '587',
        secure: true,
        requireTls: false,
        tlsOptions: { rejectUnauthorized: false, enableTrace: true },
      },
      active: true,
      check: false,
    };
    await session.testAgent.put(`/v1/integrations/${nodeMailerIntegrationId}`).send(updatedNodeMailerProviderPayload);

    const integrations = await integrationRepository.findByEnvironmentId(session.environment._id);

    const nodeMailerIntegration = integrations.find((i) => i.providerId.toString() === 'nodemailer');

    expect(nodeMailerIntegration?.credentials?.host).to.equal(updatedNodeMailerProviderPayload.credentials.host);
    expect(nodeMailerIntegration?.credentials?.port).to.equal(updatedNodeMailerProviderPayload.credentials.port);
    expect(nodeMailerIntegration?.credentials?.secure).to.equal(updatedNodeMailerProviderPayload.credentials.secure);
    expect(nodeMailerIntegration?.credentials?.requireTls).to.equal(
      updatedNodeMailerProviderPayload.credentials.requireTls
    );
    expect(nodeMailerIntegration?.credentials?.tlsOptions).to.instanceOf(Object);
    expect(nodeMailerIntegration?.credentials?.tlsOptions).to.eql(
      updatedNodeMailerProviderPayload.credentials.tlsOptions
    );
    expect(nodeMailerIntegration?.active).to.equal(true);
  });

  describe('masked secrets', () => {
    const ORIGINAL_API_KEY = 'SG.abcdefghijklmnop3f9a';
    const MASKED_ORIGINAL_API_KEY = `SG.${MASKED_SECRET_FILL}3f9a`;

    async function createSendGridIntegration() {
      const response = await session.testAgent.post('/v1/integrations').send({
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        credentials: { apiKey: ORIGINAL_API_KEY, from: 'original@example.com' },
        active: false,
        check: false,
      });
      expect(response.status).to.equal(201);

      return response.body.data._id as string;
    }

    async function findStoredCredentials(integrationId: string) {
      const stored = await integrationRepository.findOne({
        _id: integrationId,
        _environmentId: session.environment._id,
      });

      return decryptCredentials(stored?.credentials ?? {});
    }

    it('should mask the inbound webhook signing key and keep it when the mask is sent back', async () => {
      const SIGNING_KEY = 'whsec_abcdefghijklmnop1234';
      const integrationId = await createSendGridIntegration();

      const setResponse = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        configurations: { inboundWebhookEnabled: true, inboundWebhookSigningKey: SIGNING_KEY },
        check: false,
      });
      expect(setResponse.status).to.equal(200);
      expect(setResponse.body.data.configurations.inboundWebhookSigningKey).to.equal(maskSecret(SIGNING_KEY));

      const { body: sessionBody } = await session.testAgent.get('/v1/integrations');
      const listedForSession = sessionBody.data.find((integration) => integration._id === integrationId);
      expect(listedForSession.configurations.inboundWebhookSigningKey).to.equal(maskSecret(SIGNING_KEY));
      expect(JSON.stringify(sessionBody)).to.not.include(SIGNING_KEY);

      // API-key callers may not see credentials, so they get no signing key at all.
      const { body: apiKeyBody } = await session.testAgent
        .get('/v1/integrations')
        .set('authorization', `ApiKey ${session.apiKey}`);
      const listedForApiKey = apiKeyBody.data.find((integration) => integration._id === integrationId);
      expect(listedForApiKey.configurations).to.not.have.property('inboundWebhookSigningKey');
      expect(JSON.stringify(apiKeyBody)).to.not.include(SIGNING_KEY);

      const keepResponse = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        configurations: { inboundWebhookEnabled: false, inboundWebhookSigningKey: maskSecret(SIGNING_KEY) },
        check: false,
      });
      expect(keepResponse.status).to.equal(200);

      const stored = await integrationRepository.findOne({
        _id: integrationId,
        _environmentId: session.environment._id,
      });
      expect(stored?.configurations?.inboundWebhookSigningKey).to.equal(SIGNING_KEY);
      expect(stored?.configurations?.inboundWebhookEnabled).to.equal(false);

      const mismatchResponse = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        configurations: { inboundWebhookSigningKey: `xxx${MASKED_SECRET_FILL}0000` },
        check: false,
      });
      expect(mismatchResponse.status).to.equal(400);
    });

    it('should keep the stored secret when its masked value is sent back', async () => {
      const integrationId = await createSendGridIntegration();

      const listed = (await session.testAgent.get('/v1/integrations')).body.data.find(
        (integration) => integration._id === integrationId
      );
      expect(listed.credentials.apiKey).to.equal(MASKED_ORIGINAL_API_KEY);
      expect(listed.credentials.apiKey).to.equal(maskSecret(ORIGINAL_API_KEY));
      expect(listed.credentials.from).to.equal('original@example.com');

      const keepResponse = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        credentials: { apiKey: listed.credentials.apiKey, from: 'changed@example.com' },
        check: false,
      });

      expect(keepResponse.status).to.equal(200);
      expect(keepResponse.body.data.credentials.apiKey).to.equal(MASKED_ORIGINAL_API_KEY);
      expect(keepResponse.body.data.credentials.from).to.equal('changed@example.com');
      expect(JSON.stringify(keepResponse.body)).to.not.contain(ORIGINAL_API_KEY);

      const keptCredentials = await findStoredCredentials(integrationId);
      expect(keptCredentials.apiKey).to.equal(ORIGINAL_API_KEY);
      expect(keptCredentials.from).to.equal('changed@example.com');

      const replacementApiKey = 'SG.zyxwvutsrqponmlk7c2d';
      const replaceResponse = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        credentials: { apiKey: replacementApiKey, from: 'changed@example.com' },
        check: false,
      });

      expect(replaceResponse.status).to.equal(200);
      expect(replaceResponse.body.data.credentials.apiKey).to.equal(maskSecret(replacementApiKey));

      const replacedCredentials = await findStoredCredentials(integrationId);
      expect(replacedCredentials.apiKey).to.equal(replacementApiKey);
      expect(replacedCredentials.from).to.equal('changed@example.com');
    });

    it('should reject a masked value that does not match the stored secret', async () => {
      const integrationId = await createSendGridIntegration();

      const response = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        credentials: { apiKey: `SG.${MASKED_SECRET_FILL}0000`, from: 'changed@example.com' },
        check: false,
      });

      expect(response.status).to.equal(400);
      expect(response.body.message).to.contain("Masked values can't be saved as credentials: apiKey");

      const storedCredentials = await findStoredCredentials(integrationId);
      expect(storedCredentials.apiKey).to.equal(ORIGINAL_API_KEY);
      expect(storedCredentials.from).to.equal('original@example.com');
    });
  });

  describe('Twilio authentication method', () => {
    async function createTwilioIntegration() {
      const response = await session.testAgent.post('/v1/integrations').send({
        providerId: SmsProviderIdEnum.Twilio,
        channel: ChannelTypeEnum.SMS,
        credentials: { accountSid: 'AC123', token: 'auth-token', from: '+15550000000' },
        active: true,
        check: false,
      });
      expect(response.status).to.equal(201);

      return response.body.data._id as string;
    }

    async function findTwilioCredentials(integrationId: string) {
      const integrations = await integrationRepository.findByEnvironmentId(session.environment._id);

      const credentials = integrations.find((integration) => integration._id === integrationId)?.credentials;

      return credentials ? decryptCredentials(credentials) : undefined;
    }

    it('should store only the API key when switching to API key authentication', async () => {
      const integrationId = await createTwilioIntegration();

      const response = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        credentials: {
          authMethod: 'apiKey',
          accountSid: 'AC123',
          token: 'auth-token',
          apiKey: 'SK123',
          secretKey: 'api-key-secret',
          from: '+15550000000',
        },
        check: false,
      });
      expect(response.status).to.equal(200);

      const credentials = await findTwilioCredentials(integrationId);
      expect(credentials?.authMethod).to.equal('apiKey');
      expect(credentials?.apiKey).to.equal('SK123');
      expect(credentials?.secretKey).to.equal('api-key-secret');
      expect(credentials?.token).to.equal(undefined);
    });

    it('should store only the auth token when no authentication method is set', async () => {
      const integrationId = await createTwilioIntegration();

      const response = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        credentials: {
          accountSid: 'AC123',
          token: 'auth-token',
          apiKey: 'SK123',
          secretKey: 'api-key-secret',
          from: '+15550000000',
        },
        check: false,
      });
      expect(response.status).to.equal(200);

      const credentials = await findTwilioCredentials(integrationId);
      expect(credentials?.authMethod).to.equal(undefined);
      expect(credentials?.token).to.equal('auth-token');
      expect(credentials?.apiKey).to.equal(undefined);
      expect(credentials?.secretKey).to.equal(undefined);
    });

    it('should reject authMethod values other than apiKey', async () => {
      const integrationId = await createTwilioIntegration();

      const response = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        credentials: { authMethod: 'authToken', accountSid: 'AC123', token: 'auth-token' },
        check: false,
      });

      expect(response.status).to.equal(422);
      expect(JSON.stringify(response.body)).to.contain('credentials.authMethod must be one of the following values');
    });

    it('should reject API key authentication without the API key secret', async () => {
      const integrationId = await createTwilioIntegration();

      const response = await session.testAgent.put(`/v1/integrations/${integrationId}`).send({
        credentials: { authMethod: 'apiKey', accountSid: 'AC123', apiKey: 'SK123' },
        check: false,
      });

      expect(response.status).to.equal(400);
      expect(response.body.message).to.contain('requires apiKey (API Key SID) and secretKey (API Key Secret)');
    });
  });

  it('should not calculate primary and priority if active is not defined', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const emailIntegration = await integrationRepository.create({
      name: 'SendGrid',
      identifier: 'identifier1',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      name: 'SendGrid Email',
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${emailIntegration._id}`).send(payload);

    expect(data.name).to.equal('SendGrid Email');
    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(false);
  });

  it('should not calculate primary and priority if active not changed', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const emailIntegration = await integrationRepository.create({
      name: 'SendGrid Email',
      identifier: 'identifier1',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: false,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${emailIntegration._id}`).send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(false);
  });

  it('should not calculate primary and priority fields for in-app channel', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const inAppIntegration = await integrationRepository.create({
      name: 'Novu In-App',
      identifier: 'identifier1',
      providerId: InAppProviderIdEnum.Novu,
      channel: ChannelTypeEnum.IN_APP,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${inAppIntegration._id}`).send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);
  });

  it('should not calculate primary and priority fields for push channel', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const pushIntegration = await integrationRepository.create({
      name: 'FCM',
      identifier: 'identifier1',
      providerId: PushProviderIdEnum.FCM,
      channel: ChannelTypeEnum.PUSH,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${pushIntegration._id}`).send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);
  });

  it('should not calculate primary and priority fields for chat channel', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const chatIntegration = await integrationRepository.create({
      name: 'Slack',
      identifier: 'identifier1',
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      active: false,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${chatIntegration._id}`).send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);
  });

  it('should not set the primary if there are no other active integrations', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const integration = await integrationRepository.create({
      name: 'integration',
      identifier: 'integration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${integration._id}`).send(payload);

    expect(data.priority).to.equal(1);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);
  });

  it('should not set the primary if there is only Novu active integration', async () => {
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

    const integration = await integrationRepository.create({
      name: 'integration',
      identifier: 'integration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${integration._id}`).send(payload);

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

    expect(second._id).to.equal(integration._id);
    expect(second.primary).to.equal(false);
    expect(second.active).to.equal(true);
    expect(second.priority).to.equal(1);
  });

  it('should calculate the highest priority but not set primary if there is another active integration', async () => {
    await integrationRepository.deleteMany({
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const firstActiveIntegration = await integrationRepository.create({
      name: 'firstActiveIntegration',
      identifier: 'firstActiveIntegration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: false,
      priority: 1,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const secondActiveIntegration = await integrationRepository.create({
      name: 'secondActiveIntegration',
      identifier: 'secondActiveIntegration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${secondActiveIntegration._id}`).send(payload);

    expect(data.priority).to.equal(2);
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

    expect(first._id).to.equal(secondActiveIntegration._id);
    expect(first.primary).to.equal(false);
    expect(first.active).to.equal(true);
    expect(first.priority).to.equal(2);

    expect(second._id).to.equal(firstActiveIntegration._id);
    expect(second.primary).to.equal(false);
    expect(second.active).to.equal(true);
    expect(second.priority).to.equal(1);
  });

  it('should calculate the priority but not higher than the primary integration', async () => {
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
      priority: 3,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const activeIntegrationOne = await integrationRepository.create({
      name: 'activeIntegrationOne',
      identifier: 'activeIntegrationOne',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: false,
      priority: 2,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const activeIntegrationTwo = await integrationRepository.create({
      name: 'activeIntegrationTwo',
      identifier: 'activeIntegrationTwo',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: false,
      priority: 1,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const inactiveIntegration = await integrationRepository.create({
      name: 'inactiveIntegration',
      identifier: 'inactiveIntegration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const integration = await integrationRepository.create({
      name: 'integration',
      identifier: 'integration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${integration._id}`).send(payload);

    expect(data.priority).to.equal(3);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(true);

    const [first, second, third, fourth, fifth] = await await integrationRepository.find(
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
    expect(first.priority).to.equal(4);

    expect(second._id).to.equal(integration._id);
    expect(second.primary).to.equal(false);
    expect(second.active).to.equal(true);
    expect(second.priority).to.equal(3);

    expect(third._id).to.equal(activeIntegrationOne._id);
    expect(third.primary).to.equal(false);
    expect(third.active).to.equal(true);
    expect(third.priority).to.equal(2);

    expect(fourth._id).to.equal(activeIntegrationTwo._id);
    expect(fourth.primary).to.equal(false);
    expect(fourth.active).to.equal(true);
    expect(fourth.priority).to.equal(1);

    expect(fifth._id).to.equal(inactiveIntegration._id);
    expect(fifth.primary).to.equal(false);
    expect(fifth.active).to.equal(false);
    expect(fifth.priority).to.equal(0);
  });

  it('should recalculate the priority when integration is deactivated', async () => {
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
      priority: 3,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const activeIntegrationOne = await integrationRepository.create({
      name: 'activeIntegrationOne',
      identifier: 'activeIntegrationOne',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: false,
      priority: 2,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const activeIntegrationTwo = await integrationRepository.create({
      name: 'activeIntegrationTwo',
      identifier: 'activeIntegrationTwo',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: false,
      priority: 1,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const inactiveIntegration = await integrationRepository.create({
      name: 'inactiveIntegration',
      identifier: 'inactiveIntegration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: false,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${activeIntegrationOne._id}`).send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(false);

    const [first, second, third, fourth] = await await integrationRepository.find(
      {
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
        channel: ChannelTypeEnum.EMAIL,
      },
      undefined,
      { sort: { priority: -1, _id: -1 } }
    );

    expect(first._id).to.equal(primaryIntegration._id);
    expect(first.primary).to.equal(true);
    expect(first.active).to.equal(true);
    expect(first.priority).to.equal(2);

    expect(second._id).to.equal(activeIntegrationTwo._id);
    expect(second.primary).to.equal(false);
    expect(second.active).to.equal(true);
    expect(second.priority).to.equal(1);

    expect(third._id).to.equal(inactiveIntegration._id);
    expect(third.primary).to.equal(false);
    expect(third.active).to.equal(false);
    expect(third.priority).to.equal(0);

    expect(fourth._id).to.equal(activeIntegrationOne._id);
    expect(fourth.primary).to.equal(false);
    expect(fourth.active).to.equal(false);
    expect(fourth.priority).to.equal(0);
  });

  it('should recalculate the priority when the primary integration is deactivated', async () => {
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
      priority: 3,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const activeIntegrationOne = await integrationRepository.create({
      name: 'activeIntegrationOne',
      identifier: 'activeIntegrationOne',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: false,
      priority: 2,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const activeIntegrationTwo = await integrationRepository.create({
      name: 'activeIntegrationTwo',
      identifier: 'activeIntegrationTwo',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: true,
      primary: false,
      priority: 1,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const inactiveIntegration = await integrationRepository.create({
      name: 'inactiveIntegration',
      identifier: 'inactiveIntegration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: false,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${primaryIntegration._id}`).send(payload);

    expect(data.priority).to.equal(0);
    expect(data.primary).to.equal(false);
    expect(data.active).to.equal(false);

    const [first, second, third, fourth] = await await integrationRepository.find(
      {
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
        channel: ChannelTypeEnum.EMAIL,
      },
      undefined,
      { sort: { priority: -1, _id: -1 } }
    );

    expect(first._id).to.equal(activeIntegrationOne._id);
    expect(first.primary).to.equal(false);
    expect(first.active).to.equal(true);
    expect(first.priority).to.equal(2);

    expect(second._id).to.equal(activeIntegrationTwo._id);
    expect(second.primary).to.equal(false);
    expect(second.active).to.equal(true);
    expect(second.priority).to.equal(1);

    expect(third._id).to.equal(inactiveIntegration._id);
    expect(third.primary).to.equal(false);
    expect(third.active).to.equal(false);
    expect(third.priority).to.equal(0);

    expect(fourth._id).to.equal(primaryIntegration._id);
    expect(fourth.primary).to.equal(false);
    expect(fourth.active).to.equal(false);
    expect(fourth.priority).to.equal(0);
  });

  it('should not disable the novu integration and clear the primary flag if the integration is updated', async () => {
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

    const activeIntegration = await integrationRepository.create({
      name: 'activeIntegration',
      identifier: 'activeIntegration',
      providerId: EmailProviderIdEnum.SendGrid,
      channel: ChannelTypeEnum.EMAIL,
      active: false,
      primary: false,
      priority: 0,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });

    const payload = {
      active: true,
      check: false,
    };

    const {
      body: { data },
    } = await session.testAgent.put(`/v1/integrations/${activeIntegration._id}`).send(payload);

    const [first, second] = await await integrationRepository.find(
      {
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
        channel: ChannelTypeEnum.EMAIL,
      },
      undefined,
      { sort: { priority: -1, createdAt: -1 } }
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

  describe('step integration overrides on identifier rename', () => {
    const controlValuesRepository = new ControlValuesRepository();
    const OLD_IDENTIFIER = 'prod-alerts';
    const NEW_IDENTIFIER = 'prod-alerts-v2';

    async function createWebhookIntegration() {
      return integrationRepository.create({
        name: 'Prod alerts',
        identifier: OLD_IDENTIFIER,
        providerId: ToolProviderIdEnum.Webhook,
        channel: ChannelTypeEnum.TOOL,
        active: true,
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
      });
    }

    async function createToolWorkflow(integrationOverrides: Record<string, Record<string, Record<string, unknown>>>) {
      const response = await session.testAgent.post('/v2/workflows').send({
        __source: WorkflowCreationSourceEnum.EDITOR,
        name: 'Integration Rename Workflow',
        workflowId: `integration-rename-${randomUUID()}`,
        active: true,
        steps: [
          {
            name: 'Tool Step',
            type: StepTypeEnum.TOOL,
            controlValues: { body: 'default alert' },
            integrationOverrides,
          },
        ],
      });

      expect(response.status).to.equal(201);

      return response.body.data;
    }

    async function renameIntegration(integrationId: string) {
      const response = await session.testAgent
        .put(`/v1/integrations/${integrationId}`)
        .send({ identifier: NEW_IDENTIFIER, check: false });

      expect(response.status).to.equal(200);
      expect(response.body.data.identifier).to.equal(NEW_IDENTIFIER);
    }

    async function findWebhookOverrideDocs(environmentId: string, integrationIdentifier: string) {
      return controlValuesRepository.find({
        _environmentId: environmentId,
        _organizationId: session.organization._id,
        level: ControlValuesLevelEnum.STEP_INTEGRATION_CONTROLS,
        providerId: ToolProviderIdEnum.Webhook,
        integrationIdentifier,
      });
    }

    it('should re-key the step integration overrides to the new identifier', async () => {
      const integration = await createWebhookIntegration();
      const workflow = await createToolWorkflow({
        [ToolProviderIdEnum.Webhook]: { [OLD_IDENTIFIER]: { alert_type: 'incident' } },
        [ToolProviderIdEnum.Opsgenie]: { [OLD_IDENTIFIER]: { priority: 'P1' } },
      });
      const stepId = workflow.steps[0]._id;

      await renameIntegration(integration._id);

      const expectedOverrides = {
        [ToolProviderIdEnum.Webhook]: { [NEW_IDENTIFIER]: { alert_type: 'incident' } },
        [ToolProviderIdEnum.Opsgenie]: { [OLD_IDENTIFIER]: { priority: 'P1' } },
      };

      const workflowResponse = await session.testAgent.get(`/v2/workflows/${workflow._id}`);
      expect(workflowResponse.status).to.equal(200);
      expect(workflowResponse.body.data.steps[0].integrationOverrides).to.deep.equal(expectedOverrides);

      const stepResponse = await session.testAgent.get(`/v2/workflows/${workflow._id}/steps/${stepId}`);
      expect(stepResponse.status).to.equal(200);
      expect(stepResponse.body.data.integrationOverrides).to.deep.equal(expectedOverrides);

      expect(await findWebhookOverrideDocs(session.environment._id, OLD_IDENTIFIER)).to.have.length(0);
      expect(await findWebhookOverrideDocs(session.environment._id, NEW_IDENTIFIER)).to.have.length(1);
    });

    it('should replace step overrides already stored under the new identifier', async () => {
      const integration = await createWebhookIntegration();
      const workflow = await createToolWorkflow({
        [ToolProviderIdEnum.Webhook]: {
          [OLD_IDENTIFIER]: { alert_type: 'incident' },
          [NEW_IDENTIFIER]: { alert_type: 'stale' },
        },
      });

      await renameIntegration(integration._id);

      const workflowResponse = await session.testAgent.get(`/v2/workflows/${workflow._id}`);
      expect(workflowResponse.status).to.equal(200);
      expect(workflowResponse.body.data.steps[0].integrationOverrides).to.deep.equal({
        [ToolProviderIdEnum.Webhook]: { [NEW_IDENTIFIER]: { alert_type: 'incident' } },
      });

      const renamedDocs = await findWebhookOverrideDocs(session.environment._id, NEW_IDENTIFIER);
      expect(renamedDocs).to.have.length(1);
      expect(renamedDocs[0].controls).to.deep.equal({ alert_type: 'incident' });
      expect(await findWebhookOverrideDocs(session.environment._id, OLD_IDENTIFIER)).to.have.length(0);
    });

    it('should only re-key step integration overrides in the integration environment', async () => {
      const integration = await createWebhookIntegration();
      const workflow = await createToolWorkflow({
        [ToolProviderIdEnum.Webhook]: { [OLD_IDENTIFIER]: { alert_type: 'incident' } },
      });
      const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
      expect(prodEnv?._id, 'Expected Production environment fixture').to.exist;

      const syncResponse = await session.testAgent.put(`/v2/workflows/${workflow._id}/sync`).send({
        targetEnvironmentId: prodEnv!._id,
      });
      expect(syncResponse.status).to.equal(200);
      expect(await findWebhookOverrideDocs(prodEnv!._id, OLD_IDENTIFIER)).to.have.length(1);

      await renameIntegration(integration._id);

      expect(await findWebhookOverrideDocs(session.environment._id, OLD_IDENTIFIER)).to.have.length(0);
      expect(await findWebhookOverrideDocs(session.environment._id, NEW_IDENTIFIER)).to.have.length(1);
      expect(await findWebhookOverrideDocs(prodEnv!._id, OLD_IDENTIFIER)).to.have.length(1);
      expect(await findWebhookOverrideDocs(prodEnv!._id, NEW_IDENTIFIER)).to.have.length(0);
    });

    it('should re-key step integration overrides in the destination environment when the integration is also moved', async () => {
      const integration = await createWebhookIntegration();
      const workflow = await createToolWorkflow({
        [ToolProviderIdEnum.Webhook]: { [OLD_IDENTIFIER]: { alert_type: 'incident' } },
      });
      const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
      expect(prodEnv?._id, 'Expected Production environment fixture').to.exist;

      const syncResponse = await session.testAgent.put(`/v2/workflows/${workflow._id}/sync`).send({
        targetEnvironmentId: prodEnv!._id,
      });
      expect(syncResponse.status).to.equal(200);
      expect(await findWebhookOverrideDocs(prodEnv!._id, OLD_IDENTIFIER)).to.have.length(1);

      const response = await session.testAgent
        .put(`/v1/integrations/${integration._id}`)
        .send({ identifier: NEW_IDENTIFIER, _environmentId: prodEnv!._id, check: false });
      expect(response.status).to.equal(200);
      expect(response.body.data.identifier).to.equal(NEW_IDENTIFIER);
      expect(response.body.data._environmentId).to.equal(prodEnv!._id);

      expect(await findWebhookOverrideDocs(session.environment._id, OLD_IDENTIFIER)).to.have.length(0);
      expect(await findWebhookOverrideDocs(session.environment._id, NEW_IDENTIFIER)).to.have.length(1);
      expect(await findWebhookOverrideDocs(prodEnv!._id, OLD_IDENTIFIER)).to.have.length(0);
      expect(await findWebhookOverrideDocs(prodEnv!._id, NEW_IDENTIFIER)).to.have.length(1);
    });

    it('should keep destination overrides that already belong to an integration there', async () => {
      const integration = await createWebhookIntegration();
      const workflow = await createToolWorkflow({
        [ToolProviderIdEnum.Webhook]: { [OLD_IDENTIFIER]: { alert_type: 'incident' } },
      });
      const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
      expect(prodEnv?._id, 'Expected Production environment fixture').to.exist;

      const destinationIntegration = await integrationRepository.create({
        name: 'Prod alerts',
        identifier: OLD_IDENTIFIER,
        providerId: ToolProviderIdEnum.Webhook,
        channel: ChannelTypeEnum.TOOL,
        active: true,
        _organizationId: session.organization._id,
        _environmentId: prodEnv!._id,
      });

      const syncResponse = await session.testAgent.put(`/v2/workflows/${workflow._id}/sync`).send({
        targetEnvironmentId: prodEnv!._id,
      });
      expect(syncResponse.status).to.equal(200);
      expect(await findWebhookOverrideDocs(prodEnv!._id, OLD_IDENTIFIER)).to.have.length(1);

      const response = await session.testAgent
        .put(`/v1/integrations/${integration._id}`)
        .send({ identifier: NEW_IDENTIFIER, _environmentId: prodEnv!._id, check: false });
      expect(response.status).to.equal(200);

      const untouched = await integrationRepository.findOne({
        _id: destinationIntegration._id,
        _environmentId: prodEnv!._id,
      });
      expect(untouched?.identifier).to.equal(OLD_IDENTIFIER);
      expect(await findWebhookOverrideDocs(prodEnv!._id, OLD_IDENTIFIER)).to.have.length(1);
      expect(await findWebhookOverrideDocs(prodEnv!._id, NEW_IDENTIFIER)).to.have.length(0);
      expect(await findWebhookOverrideDocs(session.environment._id, NEW_IDENTIFIER)).to.have.length(1);
    });
  });

  describe('API key authentication is scoped to the key environment', () => {
    it('should forbid updating with a different `_environmentId` when authenticated via API key', async () => {
      const integrationOne = await integrationRepository.create({
        name: 'Test',
        identifier: 'identifier-api-key-other-env',
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        active: false,
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
      });
      const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
      expect(prodEnv?._id, 'Expected Production environment fixture').to.exist;

      const payload = {
        _environmentId: prodEnv!._id,
        check: false,
      };

      const { body } = await session.testAgent
        .put(`/v1/integrations/${integrationOne._id}`)
        .set('authorization', `ApiKey ${session.apiKey}`)
        .send(payload);

      expect(body.statusCode).to.equal(403);
      expect(body.message).to.contain('is scoped to a single environment');

      const untouched = await integrationRepository.findOne({
        _id: integrationOne._id,
        _environmentId: session.environment._id,
      });
      expect(untouched?._environmentId).to.equal(session.environment._id);
    });

    it('should allow updating with the same `_environmentId` as the API key environment', async () => {
      const integrationOne = await integrationRepository.create({
        name: 'Test',
        identifier: 'identifier-api-key-same-env',
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        active: false,
        _organizationId: session.organization._id,
        _environmentId: session.environment._id,
      });

      const payload = {
        _environmentId: session.environment._id,
        name: 'Renamed via API key',
        check: false,
      };

      const {
        body: { data },
      } = await session.testAgent
        .put(`/v1/integrations/${integrationOne._id}`)
        .set('authorization', `ApiKey ${session.apiKey}`)
        .send(payload);

      expect(data.name).to.equal('Renamed via API key');
      expect(data._environmentId).to.equal(session.environment._id);
    });

    it('should forbid updating an integration that lives in a different environment when authenticated via API key', async () => {
      const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
      expect(prodEnv?._id, 'Expected Production environment fixture').to.exist;
      const otherEnvironmentIntegration = await integrationRepository.create({
        name: 'OtherEnv',
        identifier: 'other-env-update-api-key',
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        active: false,
        _organizationId: session.organization._id,
        _environmentId: prodEnv!._id,
      });

      const payload = {
        name: 'Should not change',
        check: false,
      };

      const { body } = await session.testAgent
        .put(`/v1/integrations/${otherEnvironmentIntegration._id}`)
        .set('authorization', `ApiKey ${session.apiKey}`)
        .send(payload);

      expect(body.statusCode).to.equal(403);
      expect(body.message).to.contain('is scoped to a single environment');

      const untouched = await integrationRepository.findOne({
        _id: otherEnvironmentIntegration._id,
        _environmentId: prodEnv!._id,
      });
      expect(untouched?.name).to.equal('OtherEnv');
    });

    it('should still allow JWT-authenticated requests to update integrations in another environment', async () => {
      const prodEnv = await envRepository.findOne({ name: 'Production', _organizationId: session.organization._id });
      expect(prodEnv?._id, 'Expected Production environment fixture').to.exist;
      const otherEnvironmentIntegration = await integrationRepository.create({
        name: 'OtherEnv',
        identifier: 'other-env-update-jwt',
        providerId: EmailProviderIdEnum.SendGrid,
        channel: ChannelTypeEnum.EMAIL,
        active: false,
        _organizationId: session.organization._id,
        _environmentId: prodEnv!._id,
      });

      const payload = {
        _environmentId: prodEnv!._id,
        name: 'Renamed via JWT',
        check: false,
      };

      const {
        body: { data },
      } = await session.testAgent.put(`/v1/integrations/${otherEnvironmentIntegration._id}`).send(payload);

      expect(data.name).to.equal('Renamed via JWT');
      expect(data._environmentId).to.equal(prodEnv!._id);
    });
  });
});
