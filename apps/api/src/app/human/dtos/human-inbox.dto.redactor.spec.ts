import { buildRedactionPolicy, type RedactionPolicy, UNRESTRICTED_POLICY } from '@novu/application-generic';
import { type DataPrivacySettings, HIDDEN_VALUE, resolveDataPrivacySettings } from '@novu/shared';
import { expect } from 'chai';
import type { GetInboxThreadResponseDto, InboxMessageDto, InboxPersonKind, InboxThreadDto } from './human-inbox.dto';
import {
  GetInboxThreadResponseDtoRedactor,
  InboxCountsResponseDtoRedactor,
  InboxThreadDtoRedactor,
  ListInboxResponseDtoRedactor,
} from './human-inbox.dto.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  return buildRedactionPolicy(resolveDataPrivacySettings({ hide: { enabled: true, ...hide } }));
}

function thread(): InboxThreadDto {
  return {
    id: 'thread-1',
    channel: 'email',
    kind: 'contact',
    people: [{ id: 'maya', name: 'Maya Cohen', kind: 'contact' }],
    status: 'open',
    state: 'waiting_on_person',
    waitingOn: [{ id: 'maya', name: 'Maya Cohen', kind: 'contact' }],
    from: 'Maya Cohen',
    subject: 'Refund for order 1234',
    preview: 'Can you refund it?',
    unreadCount: 1,
    lastMessage: { text: 'Can you refund it?', at: '2026-12-16T10:00:00.000Z', from: 'human' },
    fromAddress: 'maya@example.com',
    isDirectMessage: true,
    openedAt: '2026-12-16T09:00:00.000Z',
    lastReadAt: null,
    lastActivityAt: '2026-12-16T10:00:00.000Z',
  };
}

function humanMessage(): InboxMessageDto {
  return {
    id: 'message-1',
    from: 'human',
    direction: 'in',
    senderKind: 'contact',
    senderName: 'Maya Cohen',
    sender: { id: 'maya', name: 'Maya Cohen', kind: 'contact' },
    channel: 'email',
    text: 'Can you refund it?',
    attachments: [{ type: 'file', name: 'receipt-maya.pdf', mimeType: 'application/pdf', size: 2048 }],
    at: '2026-12-16T10:00:00.000Z',
  };
}

function agentCard(): InboxMessageDto {
  return {
    id: 'message-2',
    from: 'agent',
    direction: 'out',
    sender: { id: 'human-relay', name: 'Relay', kind: 'agent' },
    channel: 'email',
    text: 'Refund 40 USD?',
    interaction: { id: 'hi_1', kind: 'approve', status: 'approved' },
    card: {
      id: 'hi_1',
      kind: 'approve',
      title: 'Refund 40 USD?',
      body: 'Order 1234',
      icon: '💸',
      requestedBy: 'Claude Code',
      buttons: [{ id: 'approve', label: 'Refund' }],
      presentation: { channel: 'email', style: 'buttons', label: 'Email buttons' },
      state: {
        status: 'approved',
        label: 'Approved by Maya in email',
        respondedBy: { id: 'maya', name: 'Maya Cohen' },
        respondedAt: '2026-12-16T10:05:00.000Z',
        optionId: 'approve',
        optionLabel: 'Refund',
      },
      expiresAt: '2026-12-17T10:00:00.000Z',
    },
    at: '2026-12-16T10:01:00.000Z',
  };
}

function threadPage(): GetInboxThreadResponseDto {
  return {
    thread: thread(),
    messages: [humanMessage(), agentCard()],
    hasMore: false,
    details: {
      threadId: 'thread-1',
      channel: 'email',
      contact: { id: 'maya', name: 'Maya Cohen', kind: 'contact', verified: true },
      status: 'open',
      openedAt: '2026-12-16T09:00:00.000Z',
      lastReadAt: null,
      agent: { identifier: 'human-relay', name: 'Relay' },
      messageCount: 2,
    },
  };
}

describe('Human inbox redactors', () => {
  it('hides what a thread says and who it is with, keeping the IDs, the state and the times', () => {
    expect(InboxThreadDtoRedactor.redact(thread(), hiding({}))).to.deep.equal({
      ...thread(),
      people: [{ id: 'maya', name: H, kind: 'contact' }],
      waitingOn: [{ id: 'maya', name: H, kind: 'contact' }],
      from: H,
      subject: H,
      preview: H,
      lastMessage: { text: H, at: '2026-12-16T10:00:00.000Z', from: 'human' },
      fromAddress: H,
      redaction: {
        hidden: ['people.0.name', 'waitingOn.0.name', 'from', 'subject', 'preview', 'lastMessage.text', 'fromAddress'],
        wholeBlocks: [],
        filtered: [],
      },
    });
  });

  it('hides only the content with Subscriber details unchecked, and only the names with Message content unchecked', () => {
    const contentOnly = InboxThreadDtoRedactor.redact(thread(), hiding({ subscriber: false }));
    expect(contentOnly).to.deep.include({
      from: 'Maya Cohen',
      subject: H,
      preview: H,
      fromAddress: 'maya@example.com',
    });

    const namesOnly = InboxThreadDtoRedactor.redact(thread(), hiding({ messageContent: false }));
    expect(namesOnly).to.deep.include({ from: H, subject: 'Refund for order 1234', fromAddress: H });
  });

  it('hides the messages and the people of an opened thread, keeping the agent and the card controls', () => {
    const redacted = GetInboxThreadResponseDtoRedactor.redact(threadPage(), hiding({}));
    const [human, agent] = redacted.messages;

    expect(human).to.deep.equal({
      ...humanMessage(),
      senderName: H,
      sender: { id: 'maya', name: H, kind: 'contact' },
      text: H,
      attachments: [{ type: 'file', name: H, mimeType: 'application/pdf', size: 2048 }],
    });
    expect(agent.sender).to.deep.equal({ id: 'human-relay', name: 'Relay', kind: 'agent' });
    expect(agent.text).to.equal(H);
    expect(agent.card).to.deep.include({ id: 'hi_1', title: H, body: H, icon: '💸', requestedBy: 'Claude Code' });
    expect(agent.card?.buttons).to.deep.equal([{ id: 'approve', label: H }]);
    expect(agent.card?.state).to.deep.equal({
      status: 'approved',
      label: H,
      respondedBy: { id: 'maya', name: H },
      respondedAt: '2026-12-16T10:05:00.000Z',
      optionId: 'approve',
      optionLabel: H,
    });
    expect(redacted.details.contact).to.deep.equal({ id: 'maya', name: H, kind: 'contact', verified: true });
    expect(redacted.details.agent).to.deep.equal({ identifier: 'human-relay', name: 'Relay' });
    expect(redacted.redaction?.hidden).to.include.members([
      'thread.subject',
      'messages.0.text',
      'messages.1.card.state.respondedBy.name',
      'details.contact.name',
    ]);
  });

  it('hides a stranger’s ID, which is their address on the app, and keeps a contact’s subscriber ID', () => {
    const stranger = { id: 'email:jane@example.com', kind: 'stranger' as const };
    const page: GetInboxThreadResponseDto = {
      ...threadPage(),
      thread: { ...thread(), people: [...thread().people, stranger] },
      messages: [{ ...humanMessage(), senderKind: 'stranger', sender: { ...stranger, name: 'Jane' } }],
      details: { ...threadPage().details, contact: { ...stranger, verified: false } },
    };

    const redacted = GetInboxThreadResponseDtoRedactor.redact(page, hiding({}));

    expect(redacted.thread.people).to.deep.equal([
      { id: 'maya', name: H, kind: 'contact' },
      { id: H, kind: 'stranger' },
    ]);
    expect(redacted.messages[0].sender).to.deep.equal({ id: H, name: H, kind: 'stranger' });
    expect(redacted.details.contact).to.deep.equal({ id: H, kind: 'stranger', verified: false });
  });

  it('keeps a stranger’s ID on a platform whose IDs hold no address, and hides an address, a number or a platform it doesn’t know', () => {
    const strangers = ['slack:U07ABC12', 'email:jane@acme.com', 'whatsapp:+14155550123', 'signal:+14155550123'].map(
      (id) => ({ id, kind: 'stranger' as const })
    );
    const page: GetInboxThreadResponseDto = {
      ...threadPage(),
      thread: { ...thread(), people: strangers, waitingOn: strangers },
      messages: strangers.map((stranger) => ({ ...humanMessage(), senderKind: 'stranger', sender: stranger })),
      details: { ...threadPage().details, contact: { ...strangers[0], verified: false } },
    };

    const redacted = GetInboxThreadResponseDtoRedactor.redact(page, hiding({}));
    const ids = ['slack:U07ABC12', H, H, H];

    expect(redacted.thread.people.map(({ id }) => id)).to.deep.equal(ids);
    expect(redacted.thread.waitingOn?.map(({ id }) => id)).to.deep.equal(ids);
    expect(redacted.messages.map(({ sender }) => sender?.id)).to.deep.equal(ids);
    expect(redacted.details.contact?.id).to.equal('slack:U07ABC12');
  });

  it('hides the ID of a person of a kind added later, and keeps the agent’s', () => {
    const operator = { id: 'operator-1', name: 'Omer', kind: 'operator' as InboxPersonKind };
    const page: GetInboxThreadResponseDto = {
      ...threadPage(),
      thread: { ...thread(), people: [operator] },
      messages: [agentCard()],
    };

    const redacted = GetInboxThreadResponseDtoRedactor.redact(page, hiding({}));

    expect(redacted.thread.people).to.deep.equal([{ id: H, name: H, kind: 'operator' }]);
    expect(redacted.messages[0].sender).to.deep.equal({ id: 'human-relay', name: 'Relay', kind: 'agent' });
  });

  it('hides a settled card’s label, which repeats the picked option, with only Message content checked', () => {
    const redacted = GetInboxThreadResponseDtoRedactor.redact(threadPage(), hiding({ subscriber: false }));

    expect(redacted.messages[1].card?.state).to.deep.include({
      label: H,
      optionLabel: H,
      respondedBy: { id: 'maya', name: 'Maya Cohen' },
    });
  });

  it('hides a person’s answer line, which names them, with only Subscriber details checked', () => {
    // The line as the conversation records a subscriber's answer (`humanInteractionActivityContent`), which the inbox
    // shows as the message's text and as the thread's last message.
    const line = 'Approved by Maya Cohen: Refund 40 USD?';
    const answer: InboxMessageDto = {
      ...humanMessage(),
      id: 'message-3',
      text: line,
      interaction: { id: 'hi_1', kind: 'approve', status: 'approved' },
    };
    const subscriberOnly = hiding({ payload: 'off', messageContent: false, subscriber: true });

    const page = GetInboxThreadResponseDtoRedactor.redact(
      { ...threadPage(), messages: [answer, agentCard()] },
      subscriberOnly
    );
    // A card without a title previews the answer line itself.
    const listed = InboxThreadDtoRedactor.redact(
      { ...thread(), preview: line, lastMessage: { text: line, at: '2026-12-16T10:05:00.000Z', from: 'human' } },
      subscriberOnly
    );

    expect(page.messages[0].text).to.equal(H);
    expect(page.messages[1].text).to.equal('Refund 40 USD?');
    expect(listed.lastMessage?.text).to.equal(H);
    expect(listed.preview).to.equal(H);
    expect(listed.redaction?.hidden).to.include('lastMessage.text');
  });

  it('keeps the agent’s and Novu’s last message with only Subscriber details checked', () => {
    const subscriberOnly = hiding({ payload: 'off', messageContent: false, subscriber: true });
    const lastFrom = (from: 'agent' | 'system') =>
      InboxThreadDtoRedactor.redact(
        { ...thread(), lastMessage: { text: 'Expired: Refund 40 USD?', at: '2026-12-16T10:05:00.000Z', from } },
        subscriberOnly
      ).lastMessage?.text;

    expect(lastFrom('agent')).to.equal('Expired: Refund 40 USD?');
    expect(lastFrom('system')).to.equal('Expired: Refund 40 USD?');
  });

  it('notes each thread of the list on its own', () => {
    const redacted = ListInboxResponseDtoRedactor.redact({ data: [thread()], next: 'thread-0' }, hiding({}));

    expect(redacted.next).to.equal('thread-0');
    expect(redacted.data[0].redaction?.hidden).to.include('subject');
  });

  it('shows every value to an unrestricted caller', () => {
    expect(GetInboxThreadResponseDtoRedactor.redact(threadPage(), UNRESTRICTED_POLICY)).to.deep.equal(threadPage());
  });

  it('leaves the counts as they are', () => {
    const counts = {
      tabs: { all: 3, unread: 1, waiting: 1, resolved: 0 },
      channels: { all: 3, email: 3 },
      capped: false,
    };

    expect(InboxCountsResponseDtoRedactor.redact(counts, hiding({}))).to.deep.equal(counts);
  });
});
