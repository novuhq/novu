import { IntegrationRepository, NotificationTemplateEntity, PreferencesRepository } from '@novu/dal';
import { ChannelTypeEnum, ContextPayload, InAppProviderIdEnum, PreferencesTypeEnum, StepTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const preferencesRepository = new PreferencesRepository();
const integrationRepository = new IntegrationRepository();
const CONTEXT_AWARE_CLIENT_VERSION = '@novu/js@3.13.0';

const CONTEXT_A: ContextPayload = { tenant: 'tenant-a' };
const CONTEXT_B: ContextPayload = { tenant: 'tenant-b' };
const CONTEXT_B_KEYS = ['tenant:tenant-b'];

describe('Context-aware inbox preferences - /inbox/preferences #novu-v2', () => {
  let session: UserSession;
  let workflow: NotificationTemplateEntity;
  let contextAToken: string;
  let contextBToken: string;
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
      ],
    });

    contextAToken = await createSessionToken(session, CONTEXT_A);
    contextBToken = await createSessionToken(session, CONTEXT_B);
    noContextToken = await createSessionToken(session);
  });

  afterEach(() => {
    const env = process.env as Record<string, string | undefined>;
    if (previousContextPrefFlag === undefined) {
      delete env.IS_CONTEXT_PREFERENCES_ENABLED;
    } else {
      env.IS_CONTEXT_PREFERENCES_ENABLED = previousContextPrefFlag;
    }
  });

  it('should not clear workflow overrides of another context when updating global preferences', async () => {
    await updateWorkflowPreference(session, workflow._id, contextBToken, { email: false, sms: false });
    expect((await getWorkflowPreference(session, contextBToken)).channels.email).to.equal(false);

    const globalUpdate = await updateGlobalPreference(session, contextAToken, { email: true });
    expect(globalUpdate.status).to.equal(200);

    const workflowPreferenceB = await getWorkflowPreference(session, contextBToken);
    expect(workflowPreferenceB.channels.email).to.equal(false);
    expect(workflowPreferenceB.channels.sms).to.equal(false);

    const storedB = await findWorkflowPreference(session, workflow._id, CONTEXT_B_KEYS);
    expect(storedB?.preferences?.channels?.email?.enabled).to.equal(false);
    expect(storedB?.preferences?.channels?.sms?.enabled).to.equal(false);
  });

  it('should not clear context-scoped workflow overrides when updating global preferences without context', async () => {
    await updateWorkflowPreference(session, workflow._id, contextBToken, { email: false });

    const globalUpdate = await updateGlobalPreference(session, noContextToken, { email: true });
    expect(globalUpdate.status).to.equal(200);

    expect((await getWorkflowPreference(session, contextBToken)).channels.email).to.equal(false);
  });

  it('should still clear workflow overrides in the same context when updating global preferences', async () => {
    await updateWorkflowPreference(session, workflow._id, contextBToken, { email: false, sms: false });
    await updateWorkflowPreference(session, workflow._id, contextAToken, { email: false });

    const globalUpdate = await updateGlobalPreference(session, contextBToken, { email: true });
    expect(globalUpdate.status).to.equal(200);

    const workflowPreferenceB = await getWorkflowPreference(session, contextBToken);
    expect(workflowPreferenceB.channels.email).to.equal(true);
    expect(workflowPreferenceB.channels.sms).to.equal(false);

    const storedB = await findWorkflowPreference(session, workflow._id, CONTEXT_B_KEYS);
    // The override is unset; Mongoose hydrates the missing sub-document as `{}`
    expect(storedB?.preferences?.channels?.email?.enabled).to.equal(undefined);
    expect(storedB?.preferences?.channels?.sms?.enabled).to.equal(false);

    // The other context keeps its own override
    expect((await getWorkflowPreference(session, contextAToken)).channels.email).to.equal(false);
  });

  it('should clear no-context workflow overrides when updating global preferences without context', async () => {
    await updateWorkflowPreference(session, workflow._id, noContextToken, { email: false });
    await updateWorkflowPreference(session, workflow._id, contextBToken, { email: false });

    await updateGlobalPreference(session, noContextToken, { email: true });

    expect((await getWorkflowPreference(session, noContextToken)).channels.email).to.equal(true);
    expect((await getWorkflowPreference(session, contextBToken)).channels.email).to.equal(false);
  });
});

async function createSessionToken(session: UserSession, context?: ContextPayload): Promise<string> {
  const response = await session.testAgent
    .post('/v1/inbox/session')
    .set('Novu-Client-Version', CONTEXT_AWARE_CLIENT_VERSION)
    .send({
      applicationIdentifier: session.environment.identifier,
      subscriberId: session.subscriberId,
      context,
    });
  expect(response.status).to.equal(201);

  return response.body.data.token;
}

async function updateGlobalPreference(session: UserSession, token: string, channels: Record<string, boolean>) {
  return session.testAgent
    .patch('/v1/inbox/preferences')
    .set('Novu-Client-Version', CONTEXT_AWARE_CLIENT_VERSION)
    .send(channels)
    .set('Authorization', `Bearer ${token}`);
}

async function updateWorkflowPreference(
  session: UserSession,
  workflowId: string,
  token: string,
  channels: Record<string, boolean>
) {
  const response = await session.testAgent
    .patch(`/v1/inbox/preferences/${workflowId}`)
    .set('Novu-Client-Version', CONTEXT_AWARE_CLIENT_VERSION)
    .send(channels)
    .set('Authorization', `Bearer ${token}`);
  expect(response.status).to.equal(200);

  return response;
}

async function getWorkflowPreference(session: UserSession, token: string) {
  const response = await session.testAgent
    .get('/v1/inbox/preferences')
    .set('Novu-Client-Version', CONTEXT_AWARE_CLIENT_VERSION)
    .set('Authorization', `Bearer ${token}`);
  expect(response.status).to.equal(200);

  const workflowPreference = response.body.data.find((preference) => preference.level === 'template');
  expect(workflowPreference).to.exist;

  return workflowPreference;
}

async function findWorkflowPreference(session: UserSession, workflowId: string, contextKeys: string[]) {
  return preferencesRepository.findOne({
    _environmentId: session.environment._id,
    _organizationId: session.organization._id,
    _subscriberId: session.subscriberProfile!._id,
    _templateId: workflowId,
    type: PreferencesTypeEnum.SUBSCRIBER_WORKFLOW,
    contextKeys: { $all: contextKeys, $size: contextKeys.length },
  });
}
