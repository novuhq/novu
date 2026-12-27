import { buildNonObjectResponseLog } from '@novu/application-generic';
import {
  ExecutionDetailsRepository,
  JobEntity,
  JobRepository,
  JobStatusEnum,
  MessageRepository,
  NotificationRepository,
} from '@novu/dal';
import {
  ChannelTypeEnum,
  DelayTypeEnum,
  DigestTypeEnum,
  DigestUnitEnum,
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  HIDDEN_SEARCH_MESSAGE,
  HIDDEN_VALUE,
  StepTypeEnum,
} from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  apiKeyHeader,
  createSessionWithHide,
  setHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';

const H = HIDDEN_VALUE;
const PAYLOAD = { otp: '1234', orderId: 'A-1' };
const OVERRIDES = { email: { subject: 'Hi Jane' } };
const RAW = JSON.stringify({ otp: '1234', messageId: 'provider-message-1' });
const PROFILE = { email: 'jane@acme.com', firstName: 'Jane', lastName: 'Doe', phone: '+15551234567' };

const notificationRepository = new NotificationRepository();
const jobRepository = new JobRepository();
const executionDetailsRepository = new ExecutionDetailsRepository();
const messageRepository = new MessageRepository();

/**
 * Hide applies in Production to members who are neither Owners nor Admins, while Data privacy is on. Each test starts in
 * Production with Hide on (all three options), signed in as the Owner who turned it on. A run, its step, the step's
 * execution detail and its message are stored directly, as the worker would store them.
 */
describe('Activity feed under Hide - /notifications, /execution-details, /messages #novu-v2', () => {
  useDataPrivacyEnv();
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide();
  });

  async function seedRun(raw: string = RAW, stepSettings?: JobEntity['step']['metadata']) {
    const owner = { _environmentId: session.environment._id, _organizationId: session.organization._id };
    // Production has no feeds or layouts of its own.
    const template = await session.createTemplate({
      noFeedId: true,
      noLayoutId: true,
      steps: [{ type: StepTypeEnum.IN_APP, content: 'Your code is {{payload.otp}}' }],
    });
    const subscriber = await new SubscribersService(session.organization._id, session.environment._id).createSubscriber(
      PROFILE
    );
    const notification = await notificationRepository.create({
      ...owner,
      _templateId: template._id,
      _subscriberId: subscriber._id,
      transactionId: `txn_${NotificationRepository.createObjectId()}`,
      channels: [StepTypeEnum.IN_APP],
      payload: PAYLOAD,
      overrides: OVERRIDES,
      to: { subscriberId: subscriber.subscriberId, email: PROFILE.email },
      topics: [],
    });
    const job = await jobRepository.create({
      ...owner,
      _templateId: template._id,
      _notificationId: notification._id,
      _subscriberId: subscriber._id,
      _userId: session.user._id,
      subscriberId: subscriber.subscriberId,
      transactionId: notification.transactionId,
      type: StepTypeEnum.IN_APP,
      status: JobStatusEnum.COMPLETED,
      step: stepSettings ? { ...template.steps[0], metadata: stepSettings } : template.steps[0],
      providerId: 'novu',
      payload: PAYLOAD,
      overrides: OVERRIDES,
      digest: { type: DigestTypeEnum.REGULAR, amount: 5, unit: DigestUnitEnum.MINUTES, events: [{ otp: '9999' }] },
    });
    await executionDetailsRepository.create({
      ...owner,
      _jobId: job._id,
      _notificationId: notification._id,
      _notificationTemplateId: template._id,
      _subscriberId: subscriber._id,
      providerId: 'novu',
      transactionId: notification.transactionId,
      channel: StepTypeEnum.IN_APP,
      detail: 'Message sent',
      source: ExecutionDetailsSourceEnum.INTERNAL,
      status: ExecutionDetailsStatusEnum.SUCCESS,
      isTest: false,
      isRetry: false,
      raw,
    });
    await messageRepository.create({
      ...owner,
      _templateId: template._id,
      _notificationId: notification._id,
      _subscriberId: subscriber._id,
      _jobId: job._id,
      _messageTemplateId: template.steps[0]._templateId,
      templateIdentifier: template.triggers[0].identifier,
      transactionId: notification.transactionId,
      channel: ChannelTypeEnum.IN_APP,
      content: 'Your code is 1234',
      payload: PAYLOAD,
      seen: false,
      read: false,
    });

    return { notificationId: notification._id, subscriberId: subscriber.subscriberId, templateName: template.name };
  }

  it('shows an Author a run with its payloads, step results and subscriber details hidden, keys and IDs kept', async () => {
    const { notificationId, subscriberId, templateName } = await seedRun();
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get(`/v1/notifications/${notificationId}`).expect(200);
    const run = body.data;

    expect(run).to.deep.include({
      _id: notificationId,
      payload: { otp: H, orderId: H },
      overrides: { email: { subject: H } },
      to: { subscriberId, email: H },
    });
    expect(run.subscriber).to.deep.include({ subscriberId, email: H, firstName: H, lastName: H, phone: H });
    expect(run.template.name).to.equal(templateName);
    expect(run.jobs[0]).to.deep.include({
      payload: { otp: H, orderId: H },
      overrides: { email: { subject: H } },
      status: JobStatusEnum.COMPLETED,
    });
    expect(run.jobs[0].digest).to.deep.include({ amount: 5, unit: DigestUnitEnum.MINUTES, events: [{ otp: H }] });
    expect(run.jobs[0].executionDetails[0].detail).to.equal('Message sent');
    expect(JSON.parse(run.jobs[0].executionDetails[0].raw)).to.deep.equal({ otp: H, messageId: H });
    expect(run.redaction.hidden).to.have.members([
      'to.email',
      'subscriber.email',
      'subscriber.firstName',
      'subscriber.lastName',
      'subscriber.phone',
    ]);
    expect(run.redaction.wholeBlocks).to.have.members([
      'payload',
      'overrides',
      'jobs.0.payload',
      'jobs.0.overrides',
      'jobs.0.digest.events',
      'jobs.0.executionDetails.0.raw',
    ]);

    const { body: list } = await session.testAgent.get('/v1/notifications').expect(200);
    expect(list.data).to.have.length(1);
    expect(list.data[0]).to.deep.include({ payload: { otp: H, orderId: H }, transactionId: run.transactionId });
    expect(list.data[0].redaction.hidden).to.include('subscriber.email');
  });

  it('shows an Author the raw data of each execution detail and the content of each message hidden', async () => {
    const { notificationId, subscriberId } = await seedRun();
    await signInAsAuthor(session);

    const { body: details } = await session.testAgent
      .get('/v1/execution-details')
      .query({ notificationId, subscriberId })
      .expect(200);
    expect(details.data).to.have.length(1);
    expect(JSON.parse(details.data[0].raw)).to.deep.equal({ otp: H, messageId: H });
    expect(details.data[0]).to.deep.include({ detail: 'Message sent', status: ExecutionDetailsStatusEnum.SUCCESS });
    expect(details.data[0].redaction).to.deep.equal({ hidden: [], wholeBlocks: ['raw'], filtered: [] });

    const { body: messages } = await session.testAgent.get('/v1/messages').expect(200);
    expect(messages.data).to.have.length(1);
    expect(messages.data[0]).to.deep.include({ content: H, payload: { otp: H, orderId: H } });
  });

  it('shows the Owner and an API key the real values, without a note', async () => {
    const { notificationId, subscriberId } = await seedRun();

    const { body: ownerView } = await session.testAgent.get(`/v1/notifications/${notificationId}`).expect(200);
    expect(ownerView.data.payload).to.deep.equal(PAYLOAD);
    expect(ownerView.data.subscriber).to.deep.include(PROFILE);
    expect(ownerView.data).to.not.have.property('redaction');

    const { body: apiKeyView } = await session.testAgent
      .get(`/v1/notifications/${notificationId}`)
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(apiKeyView.data.payload).to.deep.equal(PAYLOAD);
    expect(apiKeyView.data.to).to.deep.equal({ subscriberId, email: PROFILE.email });
    expect(apiKeyView.data).to.not.have.property('redaction');

    const { body: messages } = await session.testAgent
      .get('/v1/messages')
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(messages.data[0].content).to.equal('Your code is 1234');
  });

  it('shows an Author the real values in Development', async () => {
    await session.switchToDevEnvironment();
    const { notificationId } = await seedRun();
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get(`/v1/notifications/${notificationId}`).expect(200);

    expect(body.data.payload).to.deep.equal(PAYLOAD);
    expect(body.data.subscriber).to.deep.include(PROFILE);
    expect(body.data).to.not.have.property('redaction');
  });

  it('with "Sensitive fields only", hides only the payload keys that match the word list', async () => {
    await setHide(session, { payload: 'sensitive', messageContent: false, subscriber: false });
    const { notificationId } = await seedRun();
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get(`/v1/notifications/${notificationId}`).expect(200);

    expect(body.data.payload).to.deep.equal({ otp: H, orderId: 'A-1' });
    expect(body.data.overrides).to.deep.equal(OVERRIDES);
    expect(body.data.subscriber).to.deep.include(PROFILE);
    expect(body.data.jobs[0].digest.events).to.deep.equal([{ otp: H }]);
    expect(JSON.parse(body.data.jobs[0].executionDetails[0].raw)).to.deep.equal({
      otp: H,
      messageId: 'provider-message-1',
    });
    expect(body.data.redaction.hidden).to.have.members([
      'jobs.0.digest.events.0.otp',
      'jobs.0.executionDetails.0.raw.otp',
      'jobs.0.payload.otp',
      'payload.otp',
    ]);
    expect(body.data.redaction.wholeBlocks).to.deep.equal([]);
  });

  describe('with "Sensitive fields only", for a step log that holds a value away from its name', () => {
    const condition = { filter: 'Payload', field: 'otp', expected: '1', operator: 'EQUAL', passed: false };
    const nonObjectResponse = (url: string) => buildNonObjectResponseLog(url, 'array');
    const logs = [
      {
        name: "an HTTP step's URL",
        log: nonObjectResponse('https://acme.test/orders?token=4821&page=2'),
        hiddenLog: nonObjectResponse(`https://acme.test/orders?token=${H}&page=2`),
        hidden: ['raw.message', 'raw.url'],
      },
      {
        name: 'the excerpt of an invalid body',
        log: { error: 'Invalid raw JSON body: Colon expected', hint: 'A hint', bodyExcerpt: '{"otp":"4821","a" }' },
        hiddenLog: { error: 'Invalid raw JSON body: Colon expected', hint: 'A hint', bodyExcerpt: H },
        hidden: ['raw.bodyExcerpt'],
      },
      {
        name: "a dynamic delay's error",
        log: { error: "Invalid amount '4821' in dynamic delay" },
        hiddenLog: { error: `Invalid amount '${H}' in dynamic delay` },
        hidden: ['raw.error'],
      },
      {
        name: "a dynamic delay's key that was rendered to its value, in a log stored before",
        log: { error: "Dynamic delay key '4821' not found in payload" },
        hiddenLog: { error: `Dynamic delay key '${H}' not found in payload` },
        hidden: ['raw.error'],
      },
      {
        name: "an older workflow's step condition",
        log: { filter: { conditions: [{ ...condition, actual: '4821' }], passed: false } },
        hiddenLog: { filter: { conditions: [{ ...condition, actual: H }], passed: false } },
        hidden: ['raw.filter.conditions.0.actual'],
      },
    ];

    for (const { name, log, hiddenLog, hidden } of logs) {
      it(`hides ${name} from an Author, shows it to the Owner and sends an API key no raw data`, async () => {
        await setHide(session, { payload: 'sensitive', messageContent: false, subscriber: false });
        const { notificationId, subscriberId } = await seedRun(JSON.stringify(log));

        /** The step log as each of the three routes returns it, with the hidden paths its note lists. */
        async function readLog(authorization?: string) {
          const get = (url: string) => {
            const call = session.testAgent.get(url);

            return (authorization ? call.set('Authorization', authorization) : call).expect(200);
          };
          const run = (await get(`/v1/notifications/${notificationId}`)).body.data;
          const [listedRun] = (await get('/v1/notifications')).body.data;
          const [detail] = (
            await get(`/v1/execution-details?notificationId=${notificationId}&subscriberId=${subscriberId}`)
          ).body.data;

          return {
            raws: [run.jobs[0].executionDetails[0], listedRun.jobs[0].executionDetails[0], detail].map(
              ({ raw }) => raw
            ),
            runNote: run.redaction,
            detailNote: detail.redaction,
          };
        }

        const owner = await readLog();
        expect(owner.raws.map((raw) => JSON.parse(raw))).to.deep.equal([log, log, log]);
        expect(owner.runNote).to.equal(undefined);

        const apiKey = await readLog(apiKeyHeader(session));
        expect(apiKey.raws).to.deep.equal([undefined, undefined, undefined]);

        await signInAsAuthor(session);
        const author = await readLog();
        expect(author.raws.map((raw) => JSON.parse(raw))).to.deep.equal([hiddenLog, hiddenLog, hiddenLog]);
        expect(author.runNote.hidden).to.include.members(hidden.map((path) => `jobs.0.executionDetails.0.${path}`));
        expect(author.detailNote).to.deep.equal({ hidden, wholeBlocks: [], filtered: [] });
      });
    }
  });

  it("hides a dynamic delay's key that was stored as its value from an Author, and shows it to the Owner", async () => {
    await setHide(session, { payload: 'sensitive', messageContent: false, subscriber: false });
    const { notificationId } = await seedRun(RAW, { type: DelayTypeEnum.DYNAMIC, dynamicKey: '4821' });

    /** The run on each of the two routes that return a step's settings. */
    async function readRuns() {
      const { body } = await session.testAgent.get(`/v1/notifications/${notificationId}`).expect(200);
      const { body: list } = await session.testAgent.get('/v1/notifications').expect(200);

      return [body.data, list.data[0]];
    }

    for (const run of await readRuns()) {
      expect(run.jobs[0].step.metadata).to.deep.equal({ type: DelayTypeEnum.DYNAMIC, dynamicKey: '4821' });
    }

    await signInAsAuthor(session);
    for (const run of await readRuns()) {
      expect(run.jobs[0].step.metadata).to.deep.equal({ type: DelayTypeEnum.DYNAMIC, dynamicKey: H });
      expect(run.redaction.hidden).to.include('jobs.0.step.metadata');
    }
  });

  it("refuses an Author's search by email or search term, and lets them search by subscriber ID", async () => {
    const { subscriberId } = await seedRun();
    await signInAsAuthor(session);

    const { body: byEmail } = await session.testAgent
      .get('/v1/notifications')
      .query({ emails: PROFILE.email })
      .expect(403);
    expect(byEmail.message).to.equal(HIDDEN_SEARCH_MESSAGE);
    await session.testAgent.get('/v1/notifications').query({ search: 'Jane' }).expect(403);

    const { body: bySubscriberId } = await session.testAgent
      .get('/v1/notifications')
      .query({ subscriberIds: subscriberId })
      .expect(200);
    expect(bySubscriberId.data).to.have.length(1);

    await signInAsOwner(session);
    const { body: ownerSearch } = await session.testAgent
      .get('/v1/notifications')
      .query({ emails: PROFILE.email })
      .expect(200);
    expect(ownerSearch.data).to.have.length(1);
  });
});
