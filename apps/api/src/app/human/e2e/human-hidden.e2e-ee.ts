import {
  AgentIntegrationRepository,
  ConversationActivityRepository,
  ConversationActivitySenderTypeEnum,
  ConversationParticipantTypeEnum,
  ConversationRepository,
  ConversationStatusEnum,
  HumanInteractionRepository,
  IntegrationRepository,
  SubscriberRepository,
} from '@novu/dal';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  HIDDEN_SEARCH_MESSAGE,
  HIDDEN_VALUE,
  HumanInteractionKindEnum,
  HumanInteractionStatusEnum,
} from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  apiKeyHeader,
  createSessionWithHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';

const H = HIDDEN_VALUE;
const SUBJECT = 'Refund for order 1234';
const MESSAGE = 'Please refund order 1234';
/** Someone in the thread who isn't a contact: the app knows them only by their address. */
const STRANGER_ID = 'email:jane@example.com';

const subscriberRepository = new SubscriberRepository();
const integrationRepository = new IntegrationRepository();
const conversationRepository = new ConversationRepository();
const conversationActivityRepository = new ConversationActivityRepository();
const humanInteractionRepository = new HumanInteractionRepository();
const agentIntegrationRepository = new AgentIntegrationRepository();

/**
 * Each test starts in Production with Hide on, signed in as the Owner who turned it on. The relay's thread, message
 * and answered question are stored directly: delivering them through a chat app isn't what these tests are about.
 */
describe('Human relay under Hide - /human/inbox, /human/interactions, /human/contacts, /human/agent/hosts #novu-v2', () => {
  useDataPrivacyEnv({ IS_CONVERSATIONAL_AGENTS_ENABLED: 'true' });
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide();
  });

  /**
   * The relay with Maya as a contact, a Slack thread she wrote in with a stranger, and a question she answered, in
   * this environment.
   */
  async function seedRelay() {
    const scope = { _environmentId: session.environment._id, _organizationId: session.organization._id };
    const contactId = `maya-${Date.now()}`;

    const { body: setup } = await session.testAgent
      .post('/v1/human/setup')
      .send({ subscriberId: contactId, firstName: 'Maya', lastName: 'Cohen' })
      .expect(200);
    const agentId = setup.data.agentId as string;
    await subscriberRepository.update(
      { ...scope, subscriberId: contactId },
      { $set: { email: 'maya@example.com', phone: '+15551234567', data: { role: 'CFO' } } }
    );

    const integration = await integrationRepository.create({
      ...scope,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      credentials: {},
      active: true,
      identifier: `slack-hidden-${Date.now()}`,
    });
    const platformThreadId = `slack:C1:${Date.now()}`;
    const conversation = await conversationRepository.create({
      ...scope,
      identifier: `conv_hidden_${Math.random().toString(36).slice(2)}`,
      _agentId: agentId,
      participants: [
        { type: ConversationParticipantTypeEnum.SUBSCRIBER, id: contactId },
        { type: ConversationParticipantTypeEnum.PLATFORM_USER, id: STRANGER_ID },
        { type: ConversationParticipantTypeEnum.AGENT, id: agentId },
      ],
      channels: [{ platform: 'slack', _integrationId: integration._id, platformThreadId }],
      status: ConversationStatusEnum.ACTIVE,
      title: SUBJECT,
      metadata: {},
      isDirectMessage: false,
      lastActivityAt: new Date().toISOString(),
    });
    await conversationActivityRepository.createUserActivity({
      identifier: `act_${Math.random().toString(36).slice(2)}`,
      conversationId: conversation._id,
      platform: 'slack',
      integrationId: integration._id,
      platformThreadId,
      senderType: ConversationActivitySenderTypeEnum.SUBSCRIBER,
      senderId: contactId,
      content: MESSAGE,
      environmentId: session.environment._id,
      organizationId: session.organization._id,
    });

    const interaction = await humanInteractionRepository.create({
      ...scope,
      identifier: `hi_hidden_${Math.random().toString(36).slice(2, 10)}`,
      kind: HumanInteractionKindEnum.ASK,
      status: HumanInteractionStatusEnum.ANSWERED,
      content: { cardChrome: { title: 'Which plan does Maya pay for?' } },
      subscriberIds: [contactId],
      _agentId: agentId,
      response: {
        type: 'text',
        text: 'Enterprise, billed yearly',
        respondedBy: 'Maya',
        respondedBySubscriberId: contactId,
        respondedAt: new Date().toISOString(),
      },
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    } as never);

    return {
      contactId,
      agentId,
      integrationId: integration._id,
      threadId: conversation.identifier,
      interactionId: interaction.identifier,
    };
  }

  async function get(path: string, query: Record<string, unknown> = {}) {
    const res = await session.testAgent.get(path).query(query);
    expect(res.status).to.equal(200, JSON.stringify(res.body));

    return res.body;
  }

  it('shows an Author the inbox with what was written and who wrote it hidden, IDs and states kept', async () => {
    const { contactId, threadId } = await seedRelay();
    await signInAsAuthor(session);

    const list = await get('/v1/human/inbox', { tab: 'all' });
    const [thread] = list.data;
    expect(thread).to.deep.include({
      id: threadId,
      channel: 'slack',
      kind: 'contact',
      people: [
        { id: contactId, name: H, kind: 'contact' },
        { id: H, kind: 'stranger' },
      ],
      status: 'open',
      from: H,
      subject: H,
      preview: H,
    });
    expect(thread.lastMessage).to.deep.include({ text: H, from: 'human' });
    expect(thread.redaction.hidden).to.include.members(['people.0.name', 'from', 'subject', 'lastMessage.text']);

    const { data: opened } = await get(`/v1/human/inbox/${threadId}`);
    expect(opened.thread.subject).to.equal(H);
    expect(opened.messages.map((message) => message.text)).to.deep.equal([H]);
    expect(opened.messages[0].sender).to.deep.equal({ id: contactId, name: H, kind: 'contact' });
    expect(opened.details.contact).to.deep.include({ id: contactId, name: H });
    expect(opened.details.agent.name).to.be.a('string').and.not.equal(H);

    const { body: read } = await session.testAgent.post(`/v1/human/inbox/${threadId}/read`).expect(200);
    expect(read.data).to.deep.include({ id: threadId, subject: H, from: H });
  });

  it('hides from an Author who wrote the message a host found waiting, and its subject', async () => {
    const { threadId } = await seedRelay();
    await conversationRepository.update(
      { _environmentId: session.environment._id, _organizationId: session.organization._id, identifier: threadId },
      { $set: { lastHumanMessageAt: new Date().toISOString() } }
    );
    // A host's first look at the inbox, with the environment's key, keeps the message that was waiting for it.
    await session.testAgent
      .get('/v1/human/inbox')
      .query({ tab: 'all' })
      .set('Authorization', apiKeyHeader(session))
      .set('agent-inbox-via', 'cli')
      .set('agent-inbox-host', 'claude-code')
      .expect(200);

    const { data: ownerView } = await get('/v1/human/agent/hosts');
    expect(ownerView.waitingMessage).to.deep.include({ conversationId: threadId, subject: SUBJECT });
    expect(ownerView.waitingMessage.from).to.include('Maya');

    await signInAsAuthor(session);
    const { data: authorView } = await get('/v1/human/agent/hosts');
    expect(authorView.waitingMessage).to.deep.equal({ ...ownerView.waitingMessage, from: H, subject: H });
    expect(authorView.hosts).to.deep.equal(ownerView.hosts);
  });

  it('shows an Author each contact with their details hidden, the subscriber ID kept', async () => {
    const { contactId } = await seedRelay();
    await signInAsAuthor(session);

    const contacts = await get('/v1/human/contacts');
    const maya = contacts.data.find((contact) => contact.id === contactId);
    expect(maya).to.deep.include({ id: contactId, firstName: H, lastName: H, email: H, phone: H, data: { role: H } });
    expect(maya.redaction.wholeBlocks).to.deep.equal(['data']);

    const { data: contact } = await get(`/v1/human/contacts/${contactId}`);
    expect(contact).to.deep.include({
      id: contactId,
      firstName: H,
      lastName: H,
      email: H,
      phone: H,
      data: { role: H },
    });
  });

  it('gives an Author no invite link and no new invite, as the invite page shows the contact unmasked', async () => {
    const { contactId, agentId, integrationId } = await seedRelay();
    // An invite offers the relay's chat apps, so it needs one linked.
    await agentIntegrationRepository.create({
      _agentId: agentId,
      _integrationId: integrationId,
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
    });
    const { body: created } = await session.testAgent
      .post('/v1/human/invites')
      .send({ subscriberId: contactId })
      .expect(201);
    const ownerView = await get('/v1/human/contacts');
    expect(ownerView.data.find((contact) => contact.id === contactId).invite.url).to.equal(created.data.url);

    await signInAsAuthor(session);
    const contacts = await get('/v1/human/contacts');
    const maya = contacts.data.find((contact) => contact.id === contactId);
    expect(maya.invite.expiresAt).to.equal(created.data.expiresAt);
    expect(maya.invite).to.not.have.property('url');

    const { body: refused } = await session.testAgent
      .post('/v1/human/invites')
      .send({ subscriberId: contactId })
      .expect(403);
    expect(refused.message).to.equal(
      "Invites can't be created while Hide is on for your role. Owners and Admins can create them."
    );
  });

  it('shows an Author each interaction with the question and the answer hidden, the recipients kept', async () => {
    const { contactId, interactionId } = await seedRelay();
    await signInAsAuthor(session);

    const { data: interaction } = await get(`/v1/human/interactions/${interactionId}`);
    expect(interaction).to.deep.include({ id: interactionId, to: [contactId], content: { cardChrome: { title: H } } });
    expect(interaction.response).to.deep.include({ text: H, respondedBy: H, respondedBySubscriberId: contactId });

    const list = await get('/v1/human/interactions');
    expect(list.data.map((item) => item.response?.text)).to.deep.equal([H]);

    // Canceling a settled interaction returns it as it is.
    const { body: canceled } = await session.testAgent
      .post(`/v1/human/interactions/${interactionId}/cancel`)
      .expect(200);
    expect(canceled.data.response).to.deep.include({ text: H, respondedBy: H });
  });

  it('refuses an Author’s inbox search while Hide covers what it searches, and lets the Owner search', async () => {
    const { threadId } = await seedRelay();
    await signInAsAuthor(session);

    const { body: listRefused } = await session.testAgent
      .get('/v1/human/inbox')
      .query({ tab: 'all', search: 'refund' })
      .expect(403);
    expect(listRefused.message).to.equal(HIDDEN_SEARCH_MESSAGE);
    await session.testAgent.get('/v1/human/inbox/counts').query({ search: 'refund' }).expect(403);
    await session.testAgent.get('/v1/human/inbox/counts').expect(200);

    await signInAsOwner(session);
    const found = await get('/v1/human/inbox', { tab: 'all', search: 'refund' });
    expect(found.data.map((thread) => thread.id)).to.deep.equal([threadId]);
  });

  it('shows the Owner and an API key the real values', async () => {
    const { contactId, threadId } = await seedRelay();

    const ownerView = await get('/v1/human/inbox', { tab: 'all' });
    expect(ownerView.data[0].subject).to.equal(SUBJECT);
    expect(ownerView.data[0].people.map((person) => person.id)).to.deep.equal([contactId, STRANGER_ID]);
    expect(ownerView.data[0]).to.not.have.property('redaction');

    const res = await session.testAgent
      .get(`/v1/human/contacts/${contactId}`)
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(res.body.data).to.deep.include({ firstName: 'Maya', email: 'maya@example.com', data: { role: 'CFO' } });

    const { body: thread } = await session.testAgent
      .get(`/v1/human/inbox/${threadId}`)
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(thread.data.messages.map((message) => message.text)).to.deep.equal([MESSAGE]);
  });

  it('shows an Author the real values in Development', async () => {
    await session.switchToDevEnvironment();
    const { contactId, threadId } = await seedRelay();
    await signInAsAuthor(session);

    const list = await get('/v1/human/inbox', { tab: 'all', search: 'refund' });
    expect(list.data.map((thread) => thread.id)).to.deep.equal([threadId]);
    expect(list.data[0].subject).to.equal(SUBJECT);

    const { data: contact } = await get(`/v1/human/contacts/${contactId}`);
    expect(contact.firstName).to.equal('Maya');
  });
});
