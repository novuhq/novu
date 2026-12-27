import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { ClickHouseService } from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  ExecutionDetailsEntity,
  ExecutionDetailsRepository,
  JobEntity,
  JobRepository,
  JobStatusEnum,
  MessageEntity,
  MessageRepository,
  NotificationEntity,
  NotificationRepository,
  NotificationTemplateEntity,
  SubscriberEntity,
} from '@novu/dal';
import {
  ApiServiceLevelEnum,
  ChannelTypeEnum,
  DelayTypeEnum,
  DigestTypeEnum,
  DigestUnitEnum,
  EmailBlockTypeEnum,
  StepTypeEnum,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import { type CreateTemplatePayload, SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';
import request from 'supertest';

/*
 * Requires a worker on the same Mongo, Redis index, ClickHouse database and API_ROOT_URL as this run, started with
 * NOVU_ENTERPRISE=true IS_DATA_PRIVACY_ENABLED=true IS_RBAC_ENABLED=true (the flags the trigger reads in the worker),
 * like the other trigger specs that wait on jobs. Filter applies in Production only, to an Enterprise organization
 * with the flag and RBAC on; the API process gets the same flags here.
 */

const FILTERED = '[filtered]';
const LOGIN_LINK = 'https://secret.example/abc';
const QUERY_TOKEN = 'abc123';
const STEP_TOKEN = 'tok_4821';
const TOKEN_EXPIRY = '2020-01-01T00:00:00.000Z';
const SENSITIVE_FIELDS = ['loginLink', 'token'];
const RESEND_REFUSED = 'Can’t resend. Sensitive values were filtered.';
const ACTIVE_JOB_STATUSES: JobStatusEnum[] = [
  JobStatusEnum.PENDING,
  JobStatusEnum.QUEUED,
  JobStatusEnum.RUNNING,
  JobStatusEnum.DELAYED,
];
const RUN_TIMEOUT_MS = 45_000;
/** How long a run that must stay unfiltered is watched after it ended, in case a late filter would still touch it. */
const UNFILTERED_GRACE_MS = 2_000;

const FILTER_ENV: Record<string, string | undefined> = {
  NOVU_ENTERPRISE: 'true',
  IS_SELF_HOSTED: undefined,
  IS_DATA_PRIVACY_ENABLED: 'true',
  IS_RBAC_ENABLED: 'true',
  IS_ANALYTICS_LOGS_ENABLED: 'true',
};

type Organization = { session: UserSession; subscriber: SubscriberEntity; apiKey: string };

type StoredRun = {
  notification: NotificationEntity | null;
  jobs: JobEntity[];
  messages: MessageEntity[];
  executionDetails: ExecutionDetailsEntity[];
};

type TraceRow = { entity_type: string; event_type: string; payload: string; raw_data: string };
type RequestRow = { url: string; request_body: string; response_body: string };

const organizationRepository = new CommunityOrganizationRepository();
const notificationRepository = new NotificationRepository();
const jobRepository = new JobRepository();
const messageRepository = new MessageRepository();
const executionDetailsRepository = new ExecutionDetailsRepository();
const clickHouseService = new ClickHouseService();

describe('Filter sensitive fields after delivery #novu-v2', function () {
  this.timeout(120_000);

  const savedEnv = Object.fromEntries(Object.keys(FILTER_ENV).map((name) => [name, process.env[name]]));

  before(async () => {
    setEnv(FILTER_ENV);
    await clickHouseService.init();
  });

  after(() => {
    setEnv(savedEnv);
  });

  describe('a run with a delay, an email and an in-app step, in Production with Filter on', () => {
    let organization: Organization;
    let transactionId: string;
    let run: StoredRun;

    before(async () => {
      organization = await setUpOrganization({ production: true, filter: true });
      const template = await organization.session.createTemplate({ steps: deliverySteps({ delay: true }) });

      transactionId = await trigger(
        organization,
        template,
        { loginLink: LOGIN_LINK, name: 'Jane' },
        `?token=${QUERY_TOKEN}`
      );
      run = await waitForFilteredRun(organization, transactionId);
    });

    it('saves the words on the run and delivers the real value to the email and the in-app step', async () => {
      expect(run.notification?.sensitiveFields).to.deep.equal(SENSITIVE_FIELDS);
      /*
       * Under NODE_ENV=test the mail handler sends nothing and returns no provider message ID, so the email step is
       * stored as failed after the handler got the rendered email, and the run goes on to the in-app step: a run that
       * ends after a failed step.
       */
      const unfinished = run.jobs
        .filter((job) => job.status !== JobStatusEnum.COMPLETED)
        .map(({ type, status, error }) => ({ type, status, error }));
      expect(unfinished, 'jobs that did not complete').to.deep.equal([
        { type: StepTypeEnum.EMAIL, status: JobStatusEnum.FAILED, error: 'Unexpected provider error' },
      ]);
      expect(run.jobs.map((job) => job.type)).to.include.members([
        StepTypeEnum.DELAY,
        StepTypeEnum.EMAIL,
        StepTypeEnum.IN_APP,
      ]);

      const email = findMessage(run, ChannelTypeEnum.EMAIL);
      const inApp = findMessage(run, ChannelTypeEnum.IN_APP);

      // The rendered content is what the provider got; it isn't filtered.
      expect(JSON.stringify(email.content)).to.include(LOGIN_LINK);
      expect(email.subject).to.equal('Sign in, Jane');
      expect(inApp.content).to.equal(`Sign in at ${LOGIN_LINK}, Jane`);
    });

    it('keeps the in-app message whole, and the Inbox shows the real value', async () => {
      const inApp = findMessage(run, ChannelTypeEnum.IN_APP);
      expect(inApp.payload).to.deep.include({ loginLink: LOGIN_LINK, name: 'Jane' });

      const inbox = await getInboxNotifications(organization);
      expect(inbox.map((notification) => notification.body)).to.include(`Sign in at ${LOGIN_LINK}, Jane`);
    });

    it('stores [filtered] in the notification, every job, the execution details and the email message', async () => {
      expect(run.notification?.payload).to.deep.equal({ loginLink: FILTERED, name: 'Jane' });

      const jobsWithPayload = run.jobs.filter((job) => job.payload?.loginLink !== undefined);
      expect(jobsWithPayload, 'jobs that hold the payload').to.not.be.empty;
      for (const job of jobsWithPayload) {
        expect(job.payload, `${job.type} job payload`).to.deep.include({ loginLink: FILTERED, name: 'Jane' });
      }
      for (const job of run.jobs) {
        expect(serializeJobCopies(job), `${job.type} job`).to.not.include(LOGIN_LINK);
      }

      const email = findMessage(run, ChannelTypeEnum.EMAIL);
      expect(email.payload).to.deep.include({ loginLink: FILTERED, name: 'Jane' });

      const raws = run.executionDetails.map((detail) => detail.raw ?? '');
      expect(
        raws.filter((raw) => raw.includes('loginLink')),
        'execution details that hold the key'
      ).to.not.be.empty;
      for (const raw of raws.filter((raw) => raw.includes('loginLink'))) {
        expect(raw).to.include(`"loginLink":"${FILTERED}"`);
      }
      for (const raw of raws) {
        expect(raw).to.not.include(LOGIN_LINK);
      }
    });

    it('never writes the value to ClickHouse traces or the request log', async () => {
      const { session } = organization;
      const traces = await waitUntil(
        () => findTraces(session),
        (rows) =>
          rows.some((row) => row.entity_type === 'workflow_run' && row.payload.includes(FILTERED)) &&
          rows.some((row) => row.entity_type === 'step_run' && row.raw_data.includes(FILTERED)),
        'filtered workflow run and step run traces'
      );

      for (const trace of traces) {
        expect(trace.payload, `${trace.event_type} payload`).to.not.include(LOGIN_LINK);
        expect(trace.raw_data, `${trace.event_type} raw_data`).to.not.include(LOGIN_LINK);
      }

      const [requestLog] = await waitUntil(
        () => findRequestLogs(session, transactionId),
        (rows) => rows.length > 0,
        'the trigger request log'
      );

      expect(JSON.parse(requestLog.request_body).payload).to.deep.equal({ loginLink: FILTERED, name: 'Jane' });
      expect(requestLog.request_body).to.not.include(LOGIN_LINK);
    });

    it('stores a query parameter named like a sensitive field as [filtered] in the request log', async () => {
      const { session } = organization;
      const [requestLog] = await waitUntil(
        () => findRequestLogs(session, transactionId),
        (rows) => rows.length > 0,
        'the trigger request log'
      );

      expect(requestLog.url).to.equal(`/v1/events/trigger?token=${FILTERED}`);
      expect(requestLog.url).to.not.include(QUERY_TOKEN);

      const { body } = await session.testAgent.get('/v1/activity/requests').expect(200);
      const listed = body.data.find((row: { transactionId: string }) => row.transactionId === transactionId);
      expect(listed?.redaction?.filtered).to.deep.include.members([
        { path: 'url.query.token', word: 'token' },
        { path: 'requestBody.payload.loginLink', word: 'loginLink' },
      ]);
    });

    it('returns [filtered] and notes it to the Owner and to an API key, and refuses a resend', async () => {
      const { session, apiKey } = organization;
      const notificationId = run.notification?._id as string;
      const expectedNote = { path: 'payload.loginLink', word: 'loginLink' };

      const { body: asOwner } = await session.testAgent.get(`/v1/notifications/${notificationId}`).expect(200);
      const { body: withApiKey } = await request(session.serverUrl)
        .get(`/v1/notifications/${notificationId}`)
        .set('Authorization', `ApiKey ${apiKey}`)
        .expect(200);
      const { body: list } = await session.testAgent
        .get(`/v1/notifications?transactionId=${transactionId}`)
        .expect(200);

      for (const [caller, item] of [
        ['Owner', asOwner.data],
        ['API key', withApiKey.data],
        ['Owner list', list.data[0]],
      ]) {
        expect(item.payload, caller).to.deep.equal({ loginLink: FILTERED, name: 'Jane' });
        expect(item.redaction?.filtered, caller).to.deep.include(expectedNote);
        expect(JSON.stringify(item), caller).to.not.include(LOGIN_LINK);
      }

      const { body: refused } = await session.testAgent
        .post(`/v1/activity/workflow-runs/${notificationId}/resend`)
        .expect(409);
      expect(refused.message).to.equal(RESEND_REFUSED);
    });
  });

  describe('a step log that quotes a value, in Production with Filter on', () => {
    let organization: Organization;

    before(async () => {
      organization = await setUpOrganization({ production: true, filter: true });
    });

    it("calls an HTTP step's real URL, and stores its token as [filtered] when the response isn't an object", async () => {
      const requestedUrls: string[] = [];
      const listEndpoint = createServer((req, res) => {
        requestedUrls.push(req.url ?? '');
        res.setHeader('content-type', 'application/json').end('[1,2]');
      });
      await new Promise<void>((resolve) => {
        listEndpoint.listen(0, '127.0.0.1', resolve);
      });
      const { port } = listEndpoint.address() as AddressInfo;

      try {
        const filteredUrl = `http://127.0.0.1:${port}/orders?token=${FILTERED}&page=2`;
        const { logs, stored } = await runStep(
          organization,
          {
            name: 'Get orders',
            type: StepTypeEnum.HTTP_REQUEST,
            controlValues: { method: 'GET', url: `http://127.0.0.1:${port}/orders?token={{payload.token}}&page=2` },
          },
          { token: STEP_TOKEN },
          filteredUrl
        );

        expect(requestedUrls).to.deep.equal([`/orders?token=${STEP_TOKEN}&page=2`]);
        const urlLog = logs.find((log) => log?.receivedType);
        expect(urlLog).to.deep.include({ url: filteredUrl, receivedType: 'array' });
        expect(urlLog.message).to.include(`"${filteredUrl}"`);
        expect(stored).to.not.include(STEP_TOKEN);
      } finally {
        await new Promise((resolve) => {
          listEndpoint.close(resolve);
        });
      }
    });

    it('stores [filtered] in the error of a dynamic delay that fails, in its log and on its job', async () => {
      const delayError = `Dynamic delay timestamp '${FILTERED}' must be a future date`;
      const { run, logs, stored } = await runStep(
        organization,
        {
          name: 'Wait',
          type: StepTypeEnum.DELAY,
          controlValues: { type: DelayTypeEnum.DYNAMIC, dynamicKey: 'payload.tokenExpiry' },
        },
        { tokenExpiry: TOKEN_EXPIRY },
        delayError
      );

      expect(logs).to.deep.include({ error: delayError });
      const delayJob = run.jobs.find((job) => job.type === StepTypeEnum.DELAY);
      expect(delayJob?.status).to.equal(JobStatusEnum.FAILED);
      expect(delayJob?.error).to.deep.include({ message: delayError });
      expect(stored).to.not.include(TOKEN_EXPIRY);
    });

    it("stores nothing of a dynamic delay's key that was rendered to its value", async () => {
      const keyError = 'Dynamic delay key not found in payload';
      const { run, stored } = await runStep(
        organization,
        {
          name: 'Wait on a rendered key',
          type: StepTypeEnum.DELAY,
          controlValues: { type: DelayTypeEnum.DYNAMIC, dynamicKey: '{{payload.tokenExpiry}}' },
        },
        { tokenExpiry: TOKEN_EXPIRY },
        keyError
      );

      const delayJob = run.jobs.find((job) => job.type === StepTypeEnum.DELAY);
      expect(delayJob?.status).to.equal(JobStatusEnum.FAILED);
      expect(delayJob?.step.metadata).to.deep.include({ type: DelayTypeEnum.DYNAMIC });
      expect(delayJob?.step.metadata).to.not.have.property('dynamicKey');
      expect(stored + JSON.stringify(run.jobs)).to.not.include(TOKEN_EXPIRY);
    });
  });

  describe('a digest of two runs, in Production with Filter on', () => {
    it('delivers both real values in the digest, then filters both runs', async () => {
      const organization = await setUpOrganization({ production: true, filter: true });
      const template = await organization.session.createTemplate({
        steps: [
          {
            type: StepTypeEnum.DIGEST,
            content: '',
            metadata: { unit: DigestUnitEnum.SECONDS, amount: 3, type: DigestTypeEnum.REGULAR },
          },
          {
            type: StepTypeEnum.IN_APP,
            content: 'Links:{{#each step.events}} {{loginLink}}{{/each}}',
          },
        ],
      });
      const links = ['https://secret.example/one', 'https://secret.example/two'];

      const transactionIds: string[] = [];
      for (const loginLink of links) {
        transactionIds.push(await trigger(organization, template, { loginLink }));
      }
      const runs = await Promise.all(transactionIds.map((id) => waitForFilteredRun(organization, id)));

      const digestJobs = runs.flatMap((run) => run.jobs.filter((job) => job.type === StepTypeEnum.DIGEST));
      expect(digestJobs.map((job) => job.status)).to.have.members([JobStatusEnum.COMPLETED, JobStatusEnum.MERGED]);

      const inApp = runs.flatMap((run) => run.messages).filter((message) => message.channel === ChannelTypeEnum.IN_APP);
      expect(inApp, 'one digested in-app message').to.have.length(1);
      expect(inApp[0].content).to.include(links[0]).and.to.include(links[1]);

      for (const run of runs) {
        expect(run.notification?.sensitiveFields).to.deep.equal(SENSITIVE_FIELDS);
        expect(run.notification?.payload?.loginLink).to.equal(FILTERED);
        for (const job of run.jobs) {
          expectNoneOf(serializeJobCopies(job), links, `${job.type} job`);
        }
      }

      const storedEventLinks = runs.flatMap((run) =>
        run.jobs.flatMap((job) =>
          ((job.digest?.events ?? []) as Array<Record<string, unknown>>).map((e) => e.loginLink)
        )
      );
      expect(storedEventLinks, 'login links in stored digest events').to.not.be.empty;
      expect(
        storedEventLinks.filter((link) => link !== FILTERED),
        'unfiltered digest events'
      ).to.deep.equal([]);

      for (const trace of await findTraces(organization.session)) {
        expectNoneOf(`${trace.payload}${trace.raw_data}`, links, trace.event_type);
      }
    });
  });

  describe('runs Filter never applies to', () => {
    it('leaves a Development run whole, with no words saved', async () => {
      const organization = await setUpOrganization({ production: false, filter: true });

      await expectUnfilteredRun(organization);
    });

    it('leaves a Production run whole, with no words saved, while Filter is off', async () => {
      const organization = await setUpOrganization({ production: true, filter: false });

      await expectUnfilteredRun(organization);
    });
  });

  /*
   * Not covered here: a step that fails once and succeeds on retry. The worker retries only a step whose webhook
   * condition failed, and under NODE_ENV=test ConditionsFilter passes webhook conditions without calling them, so no
   * step can fail once on demand. RunJob's unit spec covers the filter waiting for a pending retry.
   */
});

/** An Enterprise organization with `loginLink` and `token` in its words, Filter on or off, in Production or not. */
async function setUpOrganization({
  production,
  filter,
}: {
  production: boolean;
  filter: boolean;
}): Promise<Organization> {
  const session = new UserSession();
  await session.initialize();
  await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
  await organizationRepository.update(
    { _id: session.organization._id },
    { $set: { dataPrivacySettings: { filter: { enabled: filter }, sensitiveFields: SENSITIVE_FIELDS } } }
  );

  if (production) {
    await session.switchToProdEnvironment();
    // The session creates feeds in Development only, and the template service links its environment's first feed.
    await session.createFeed();
  }

  const subscriber = await new SubscribersService(session.organization._id, session.environment._id).createSubscriber();

  return { session, subscriber, apiKey: session.environment.apiKeys[0].key };
}

function deliverySteps({ delay }: { delay: boolean }): CreateTemplatePayload['steps'] {
  return [
    ...(delay
      ? [
          {
            type: StepTypeEnum.DELAY,
            content: '',
            metadata: { unit: DigestUnitEnum.SECONDS, amount: 1, type: DelayTypeEnum.REGULAR },
          },
        ]
      : []),
    {
      type: StepTypeEnum.EMAIL,
      subject: 'Sign in, {{name}}',
      content: [{ type: EmailBlockTypeEnum.TEXT, content: 'Sign in: {{loginLink}}' }],
    },
    {
      type: StepTypeEnum.IN_APP,
      content: 'Sign in at {{loginLink}}, {{name}}',
    },
  ];
}

/**
 * Runs a one-step workflow in Production until its log reaches ClickHouse, and returns the run, its step logs, and as
 * one text its step logs and job errors with every trace of the organization.
 */
async function runStep(
  organization: Organization,
  step: { name: string; type: StepTypeEnum; controlValues: Record<string, unknown> },
  payload: Record<string, unknown>,
  loggedText: string
) {
  const { session } = organization;
  const workflowId = `step-log-${step.name.toLowerCase().replaceAll(' ', '-')}`;
  await publishToProduction(organization, workflowId, [step]);
  const transactionId = await trigger(organization, workflowId, { ...payload, loginLink: LOGIN_LINK });
  const run = await waitForFilteredRun(organization, transactionId);
  const traces = await waitUntil(
    () => findTraces(session),
    (rows) => rows.some((row) => row.raw_data.includes(loggedText)),
    'the trace of the step log'
  );

  return {
    run,
    logs: run.executionDetails.map((detail) => JSON.parse(detail.raw || 'null')),
    stored: JSON.stringify([
      run.executionDetails.map((detail) => detail.raw),
      traces.map((trace) => [trace.payload, trace.raw_data]),
      run.jobs.map((job) => job.error),
    ]),
  };
}

/** Creates a workflow in Development and publishes it to Production, where the session stays. */
async function publishToProduction(
  { session }: Organization,
  workflowId: string,
  steps: Array<Record<string, unknown>>
): Promise<void> {
  const targetEnvironmentId = session.environment._id;
  await session.switchToDevEnvironment();
  const { body } = await session.testAgent
    .post('/v2/workflows')
    .send({ name: workflowId, workflowId, __source: WorkflowCreationSourceEnum.DASHBOARD, steps })
    .expect(201);
  await session.testAgent.put(`/v2/workflows/${body.data._id}/sync`).send({ targetEnvironmentId }).expect(200);
  await session.switchToProdEnvironment();
}

/** Triggers the workflow with the environment's secret key, as a customer would, and returns the transaction ID. */
async function trigger(
  { session, subscriber, apiKey }: Organization,
  workflow: NotificationTemplateEntity | string,
  payload: Record<string, unknown>,
  query = ''
): Promise<string> {
  const name = typeof workflow === 'string' ? workflow : workflow.triggers[0].identifier;
  const { body } = await request(session.serverUrl)
    .post(`/v1/events/trigger${query}`)
    .set('Authorization', `ApiKey ${apiKey}`)
    .send({ name, to: [{ subscriberId: subscriber.subscriberId }], payload })
    .expect(201);

  expect(body.data.status, JSON.stringify(body.data)).to.equal('processed');

  return body.data.transactionId;
}

async function expectUnfilteredRun(organization: Organization): Promise<void> {
  const { session } = organization;
  const template = await session.createTemplate({ steps: deliverySteps({ delay: false }) });
  const transactionId = await trigger(organization, template, { loginLink: LOGIN_LINK, name: 'Jane' });

  await waitUntil(() => readRun(session, transactionId), hasEnded, 'the run to end', RUN_TIMEOUT_MS);
  await sleep(UNFILTERED_GRACE_MS);
  const run = await readRun(session, transactionId);

  expect(run.notification?.sensitiveFields).to.equal(undefined);
  expect(run.notification?.payload).to.deep.equal({ loginLink: LOGIN_LINK, name: 'Jane' });
  for (const job of run.jobs.filter((stored) => stored.payload)) {
    expect(job.payload?.loginLink, `${job.type} job`).to.equal(LOGIN_LINK);
  }
  expect(findMessage(run, ChannelTypeEnum.EMAIL).payload?.loginLink).to.equal(LOGIN_LINK);
  expect(findMessage(run, ChannelTypeEnum.IN_APP).payload?.loginLink).to.equal(LOGIN_LINK);

  const { body } = await session.testAgent.get(`/v1/notifications/${run.notification?._id}`).expect(200);
  expect(body.data.payload.loginLink).to.equal(LOGIN_LINK);
  expect(body.data.redaction).to.equal(undefined);
}

/** Waits until none of the run's jobs can still run, and the notification and every job copy hold `[filtered]`. */
async function waitForFilteredRun({ session }: Organization, transactionId: string): Promise<StoredRun> {
  return waitUntil(
    () => readRun(session, transactionId),
    (run) =>
      hasEnded(run) &&
      run.notification?.payload?.loginLink === FILTERED &&
      run.jobs.every((job) => job.payload?.loginLink === undefined || job.payload.loginLink === FILTERED),
    `run ${transactionId} to end and be filtered`,
    RUN_TIMEOUT_MS
  );
}

function hasEnded(run: StoredRun): boolean {
  return (
    !!run.notification && run.jobs.length > 0 && run.jobs.every((job) => !ACTIVE_JOB_STATUSES.includes(job.status))
  );
}

async function readRun(session: UserSession, transactionId: string): Promise<StoredRun> {
  const tenant = { _environmentId: session.environment._id, _organizationId: session.organization._id };
  const notification = await notificationRepository.findOne({ ...tenant, transactionId });

  if (!notification) {
    return { notification, jobs: [], messages: [], executionDetails: [] };
  }

  const byRun = { ...tenant, _notificationId: notification._id };
  const [jobs, messages, executionDetails] = await Promise.all([
    jobRepository.find(byRun),
    messageRepository.find(byRun),
    executionDetailsRepository.find(byRun),
  ]);

  return { notification, jobs, messages, executionDetails };
}

function findMessage(run: StoredRun, channel: ChannelTypeEnum): MessageEntity {
  const message = run.messages.find((stored) => stored.channel === channel);
  expect(message, `${channel} message`).to.exist;

  return message as MessageEntity;
}

function expectNoneOf(text: string, values: string[], label: string): void {
  for (const value of values) {
    expect(text, label).to.not.include(value);
  }
}

/** The copies of the run's values a job keeps, the ones the run-end filter rewrites. */
function serializeJobCopies(job: JobEntity): string {
  return JSON.stringify({
    payload: job.payload,
    overrides: job.overrides,
    stepOutput: job.stepOutput,
    events: job.digest?.events,
  });
}

async function findTraces(session: UserSession): Promise<TraceRow[]> {
  const { data } = await clickHouseService.query<TraceRow>({
    query: `SELECT entity_type, event_type, payload, raw_data FROM traces
      WHERE organization_id = {organizationId:String} AND environment_id = {environmentId:String}`,
    params: { organizationId: session.organization._id, environmentId: session.environment._id },
  });

  return data;
}

async function findRequestLogs(session: UserSession, transactionId: string): Promise<RequestRow[]> {
  const { data } = await clickHouseService.query<RequestRow>({
    query: `SELECT url, request_body, response_body FROM requests_v2
      WHERE organization_id = {organizationId:String} AND environment_id = {environmentId:String}
        AND transaction_id = {transactionId:String}`,
    params: {
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      transactionId,
    },
  });

  return data;
}

/** The subscriber's Inbox, as the Inbox SDK reads it. */
async function getInboxNotifications({ session, subscriber }: Organization): Promise<Array<{ body: string }>> {
  const { body: sessionBody } = await request(session.serverUrl)
    .post('/v1/inbox/session')
    .send({ applicationIdentifier: session.environment.identifier, subscriberId: subscriber.subscriberId })
    .expect(201);
  const { body } = await request(session.serverUrl)
    .get('/v1/inbox/notifications?limit=10')
    .set('Authorization', `Bearer ${sessionBody.data.token}`)
    .expect(200);

  return body.data;
}

async function waitUntil<T>(
  read: () => Promise<T>,
  isDone: (value: T) => boolean,
  what: string,
  timeoutMs = 20_000
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = await read();

  while (!isDone(value)) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${what}: ${summarize(value)}`);
    }

    await sleep(250);
    value = await read();
  }

  return value;
}

function summarize(value: unknown): string {
  const run = value as Partial<StoredRun>;
  if (run && typeof run === 'object' && 'jobs' in run) {
    return JSON.stringify({
      sensitiveFields: run.notification?.sensitiveFields,
      payload: run.notification?.payload,
      jobs: run.jobs?.map((job) => ({ type: job.type, status: job.status, loginLink: job.payload?.loginLink })),
    });
  }

  return JSON.stringify(value)?.slice(0, 2000) ?? String(value);
}

function setEnv(values: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
}
