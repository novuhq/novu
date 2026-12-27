import { IntegrationRepository, NotificationTemplateEntity, PreferencesRepository } from '@novu/dal';
import { ChannelTypeEnum, ContextPayload, InAppProviderIdEnum, PreferencesTypeEnum, StepTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { Response } from 'superagent';

/**
 * A subscriber session scoped to one tenant must not read or change the channel preferences that apply when a
 * notification is sent with no tenant. The legacy widget preference routes accept that session. These tests follow
 * the stored no-tenant preferences and the preference read used for an unscoped send.
 */
describe('Legacy widget preference context isolation #novu-v2', () => {
  const preferencesRepository = new PreferencesRepository();
  const integrationRepository = new IntegrationRepository();
  const tenantContext: ContextPayload = { tenant: 'acme' };

  let session: UserSession;
  let workflow: NotificationTemplateEntity;
  let tenantToken: string;
  let tenantContextKeys: string[];
  let noContextToken: string;
  let previousContextPrefFlag: string | undefined;

  beforeEach(async () => {
    previousContextPrefFlag = process.env.IS_CONTEXT_PREFERENCES_ENABLED;
    (process.env as Record<string, string>).IS_CONTEXT_PREFERENCES_ENABLED = 'true';

    session = new UserSession();
    await session.initialize();

    await integrationRepository.update(
      {
        _environmentId: session.environment._id,
        _organizationId: session.organization._id,
        providerId: InAppProviderIdEnum.Novu,
        channel: ChannelTypeEnum.IN_APP,
      },
      { $set: { 'credentials.hmac': false, active: true } }
    );

    workflow = await session.createTemplate({
      noFeedId: true,
      steps: [
        { type: StepTypeEnum.EMAIL, content: 'Email content' },
        { type: StepTypeEnum.SMS, content: 'SMS content' },
        { type: StepTypeEnum.IN_APP, content: 'In-app content' },
      ],
    });

    const tenantSession = await openInboxSession(tenantContext);
    tenantToken = tenantSession.token;
    tenantContextKeys = tenantSession.contextKeys;
    expect(tenantContextKeys.length).to.be.greaterThan(0);

    noContextToken = (await openInboxSession()).token;

    const feed = await session.testAgent
      .get('/v1/widgets/notifications/feed')
      .set('Authorization', `Bearer ${tenantToken}`);
    expect(feed.status).to.equal(200);
  });

  afterEach(() => {
    const env = process.env as Record<string, string | undefined>;
    if (previousContextPrefFlag === undefined) {
      delete env.IS_CONTEXT_PREFERENCES_ENABLED;
    } else {
      env.IS_CONTEXT_PREFERENCES_ENABLED = previousContextPrefFlag;
    }
  });

  it('keeps an unscoped widget session able to change no-tenant channel preferences', async () => {
    await setInboxGlobal(noContextToken, { email: true });

    const updated = await patchWidgetGlobal(noContextToken, ChannelTypeEnum.EMAIL, false);
    expect(updated.status).to.be.below(300);

    expect(await noTenantGlobalEmail()).to.equal(false);
    expect((await listNoTenantPreferences()).global.channels.email).to.equal(false);
  });

  it('does not let a tenant session change no-tenant global preferences or clear no-tenant workflow overrides', async () => {
    await setInboxGlobal(noContextToken, { email: true, sms: true });
    await setInboxWorkflow(noContextToken, { email: false, sms: false });

    await patchWidgetGlobal(tenantToken, ChannelTypeEnum.EMAIL, false);

    const storedGlobal = await findNoTenantPreference(PreferencesTypeEnum.SUBSCRIBER_GLOBAL);
    const storedWorkflow = await findNoTenantPreference(PreferencesTypeEnum.SUBSCRIBER_WORKFLOW);
    expect({
      globalEmail: storedGlobal?.preferences?.channels?.email?.enabled,
      globalSms: storedGlobal?.preferences?.channels?.sms?.enabled,
      workflowEmail: storedWorkflow?.preferences?.channels?.email?.enabled,
      workflowSms: storedWorkflow?.preferences?.channels?.sms?.enabled,
    }).to.deep.equal({
      globalEmail: true,
      globalSms: true,
      workflowEmail: false,
      workflowSms: false,
    });

    const listed = await listNoTenantPreferences();
    expect(listed.global.channels.email).to.equal(true);
    expect(listed.global.channels.sms).to.equal(true);
    expect(workflowChannels(listed).email).to.equal(false);
    expect(workflowChannels(listed).sms).to.equal(false);
  });

  it('does not let a tenant session change a no-tenant per-workflow channel preference', async () => {
    await setInboxWorkflow(noContextToken, { email: true, in_app: true });

    await patchWidgetWorkflow(tenantToken, ChannelTypeEnum.EMAIL, false);
    await patchWidgetWorkflow(tenantToken, ChannelTypeEnum.IN_APP, false);

    const storedWorkflow = await findNoTenantPreference(PreferencesTypeEnum.SUBSCRIBER_WORKFLOW);
    expect(storedWorkflow?.preferences?.channels?.email?.enabled).to.equal(true);
    expect(storedWorkflow?.preferences?.channels?.in_app?.enabled).to.equal(true);

    const listed = await listNoTenantPreferences();
    expect(workflowChannels(listed).email).to.equal(true);
    expect(workflowChannels(listed).in_app).to.equal(true);
  });

  it('does not return no-tenant channel preferences to a tenant session', async () => {
    await setInboxGlobal(noContextToken, { email: false, sms: true });
    await setInboxWorkflow(noContextToken, { email: false, sms: false });
    await setInboxGlobal(tenantToken, { email: true, sms: true });
    await setInboxWorkflow(tenantToken, { email: true, sms: true, in_app: true });

    expect({
      all: await widgetReadEmail('/v1/widgets/preferences', workflowEmail),
      template: await widgetReadEmail('/v1/widgets/preferences/template', workflowEmail),
      global: await widgetReadEmail('/v1/widgets/preferences/global', globalEmail),
    }).to.deep.equal({
      all: true,
      template: true,
      global: true,
    });

    const listed = await listNoTenantPreferences();
    expect(listed.global.channels.email).to.equal(false);
    expect(workflowChannels(listed).email).to.equal(false);
  });

  async function openInboxSession(context?: ContextPayload): Promise<{ token: string; contextKeys: string[] }> {
    const response = await session.testAgent.post('/v1/inbox/session').send({
      applicationIdentifier: session.environment.identifier,
      subscriberId: session.subscriberId,
      context,
    });
    expect(response.status).to.equal(201);

    return {
      token: response.body.data.token,
      contextKeys: response.body.data.contextKeys,
    };
  }

  async function setInboxGlobal(token: string, channels: Record<string, boolean>) {
    const response = await session.testAgent
      .patch('/v1/inbox/preferences')
      .send(channels)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).to.equal(200);
  }

  async function setInboxWorkflow(token: string, channels: Record<string, boolean>) {
    const response = await session.testAgent
      .patch(`/v1/inbox/preferences/${workflow._id}`)
      .send(channels)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).to.equal(200);
  }

  function patchWidgetGlobal(token: string, type: ChannelTypeEnum, enabled: boolean): Promise<Response> {
    return session.testAgent
      .patch('/v1/widgets/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ preferences: [{ type, enabled }] });
  }

  function patchWidgetWorkflow(token: string, type: ChannelTypeEnum, enabled: boolean): Promise<Response> {
    return session.testAgent
      .patch(`/v1/widgets/preferences/${workflow._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel: { type, enabled } });
  }

  async function widgetReadEmail(
    path: string,
    readEmail: (response: Response) => boolean | undefined
  ): Promise<boolean | undefined> {
    const response = await session.testAgent.get(path).set('Authorization', `Bearer ${tenantToken}`);
    if (response.status >= 400) {
      expect(response.status).to.be.oneOf([400, 401, 403, 404]);

      return true;
    }

    return readEmail(response);
  }

  async function listNoTenantPreferences(): Promise<{
    global: { channels: Record<string, boolean> };
    workflows: Array<{ workflow: { identifier?: string }; channels: Record<string, boolean> }>;
  }> {
    const response = await session.testAgent
      .get(`/v2/subscribers/${session.subscriberId}/preferences`)
      .query({ contextKeys: '' })
      .set('Authorization', `ApiKey ${session.apiKey}`);
    expect(response.status).to.equal(200);

    return response.body.data;
  }

  function workflowChannels(listed: {
    workflows: Array<{ workflow: { identifier?: string }; channels: Record<string, boolean> }>;
  }): Record<string, boolean> {
    const identifier = workflow.triggers[0].identifier;
    const match = listed.workflows.find((item) => item.workflow?.identifier === identifier);
    expect(match, 'no-tenant workflow preference').to.exist;

    return match!.channels;
  }

  async function findNoTenantPreference(type: PreferencesTypeEnum) {
    return preferencesRepository.findOne({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      _subscriberId: session.subscriberProfile!._id,
      ...(type === PreferencesTypeEnum.SUBSCRIBER_WORKFLOW ? { _templateId: workflow._id } : {}),
      type,
      $or: [{ contextKeys: { $exists: false } }, { contextKeys: { $size: 0 } }],
    });
  }

  async function noTenantGlobalEmail(): Promise<boolean | undefined> {
    const stored = await findNoTenantPreference(PreferencesTypeEnum.SUBSCRIBER_GLOBAL);

    return stored?.preferences?.channels?.email?.enabled;
  }

  function workflowEmail(response: Response): boolean | undefined {
    const rows = response.body?.data;
    expect(rows).to.be.an('array');
    const match = rows.find((item) => item?.template?._id === workflow._id);

    return match?.preference?.channels?.email;
  }

  function globalEmail(response: Response): boolean | undefined {
    const rows = response.body?.data;
    expect(rows).to.be.an('array');

    return rows[0]?.preference?.channels?.email;
  }
});
