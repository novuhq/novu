import { ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { expect } from 'chai';
import sinon from 'sinon';
import { AgentPlatformEnum } from '../../../shared/enums/agent-platform.enum';
import { ThreadSubscriptionsService } from './thread-subscriptions.service';

const scope = {
  environmentId: 'env-1',
  organizationId: 'org-1',
  agentIdentifier: 'support',
  integrationIdentifier: 'slack-1',
};
const request = { channelId: 'C1', messageId: '2.1', workspaceId: 'T1' };

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (err) => err
  );
}

describe('ThreadSubscriptionsService', () => {
  function setup() {
    const message = () => ({ id: '2.1', author: { userId: 'U1', isBot: false, isMe: false }, raw: { ts: '2.1' } });
    const claims = new Set<string>();
    const cacheService = {
      cacheEnabled: () => true,
      setIfNotExist: sinon.stub().callsFake(async (key: string) => (claims.has(key) ? null : claims.add(key) && 'OK')),
      del: sinon.stub().callsFake(async (key: string) => Number(claims.delete(key))),
    };
    const adapter = {
      withBotToken: sinon.stub().callsFake((_token: string, fn: () => unknown) => fn()),
      fetchMessage: sinon.stub().callsFake(async () => message()),
      fetchMessages: sinon.stub().resolves({ messages: [] }),
    };
    const thread = { subscribe: sinon.stub().resolves() };
    const chat = { getAdapter: () => adapter, thread: sinon.stub().returns(thread) };
    const resolveScope = sinon.stub().resolves({ platform: AgentPlatformEnum.SLACK, agentId: 'agent-1' });
    const configResolver = {
      resolve: sinon.stub().resolves({ platform: AgentPlatformEnum.SLACK }),
      resolveSlackInstallation: sinon.stub().resolves({ token: 'xoxb-1', botUserId: 'UBOT' }),
    };
    const handle = sinon.stub().resolves();
    const logger = { setContext: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };
    const service = new ThreadSubscriptionsService(
      logger as never,
      cacheService as never,
      { resolveScope } as never,
      configResolver as never,
      { getOrCreate: sinon.stub().resolves(chat) } as never,
      { handle } as never
    );

    return { service, adapter, chat, thread, handle, resolveScope, configResolver, message, claims };
  }

  it('hands the message Slack returns to the inbound flow, joining its thread', async () => {
    const { service, adapter, chat, thread, handle, configResolver } = setup();

    expect(await service.subscribe(scope, { ...request, threadId: '1.0' })).to.deep.equal({ subscribed: true });

    expect(configResolver.resolveSlackInstallation.firstCall.args).to.deep.equal(['env-1', 'org-1', 'slack-1', 'T1']);
    expect(adapter.withBotToken.firstCall.args[0]).to.equal('xoxb-1');
    expect(adapter.fetchMessage.firstCall.args).to.deep.equal(['slack:C1:1.0', '2.1']);
    expect(chat.thread.firstCall.args).to.deep.equal(['slack:C1:1.0']);
    expect(thread.subscribe.calledOnce).to.equal(true);
    const [agentId, , , message, event, , options] = handle.firstCall.args;
    expect({ agentId, event, options }).to.deep.equal({
      agentId: 'agent-1',
      event: 'onMessage',
      options: { joinThread: true },
    });
    expect(message.raw).to.deep.equal({ ts: '2.1', channel: 'C1', team_id: 'T1' });
  });

  it('starts one conversation however often the same message is subscribed to', async () => {
    const { service, handle } = setup();

    await service.subscribe(scope, request);
    expect(await service.subscribe(scope, request)).to.deep.equal({ subscribed: true });
    expect(handle.calledOnce).to.equal(true);

    await service.subscribe(scope, { ...request, messageId: '2.2' }).catch(() => undefined);
    expect(handle.calledTwice).to.equal(true);
  });

  it('finds a thread reply Slack left out of the one-message read', async () => {
    const { service, adapter, handle, message } = setup();
    adapter.fetchMessage.resolves(null);
    adapter.fetchMessages.resolves({ messages: [{ ...message(), id: '1.0' }, message()] });

    await service.subscribe(scope, { ...request, threadId: '1.0' });

    expect(handle.firstCall.args[3].id).to.equal('2.1');
  });

  it('finds a thread reply that more than a hundred replies came after', async () => {
    const { service, adapter, handle, message } = setup();
    const replies = Array.from({ length: 150 }, (_, i) => ({
      ...message(),
      id: `1700000000.${String(i).padStart(6, '0')}`,
    }));
    adapter.fetchMessage.resolves(null);
    // Like the Slack adapter: the newest `limit` messages before the cursor.
    adapter.fetchMessages.callsFake(
      async (_threadId: string, { limit, cursor }: { limit: number; cursor?: string }) => ({
        messages: replies.filter(({ id }) => !cursor || id < cursor).slice(-limit),
      })
    );

    await service.subscribe(scope, { ...request, threadId: replies[0].id, messageId: replies[9].id });

    expect(handle.firstCall.args[3].id).to.equal('1700000000.000009');
  });

  it('refuses what cannot start a conversation, and can be tried again afterwards', async () => {
    const { service, adapter, handle, message, configResolver, claims } = setup();

    adapter.fetchMessage.resolves(null);
    expect(await rejection(service.subscribe(scope, request))).to.be.instanceOf(NotFoundException);

    adapter.fetchMessage.rejects(new Error('not_in_channel'));
    expect(await rejection(service.subscribe(scope, request))).to.be.instanceOf(UnprocessableEntityException);

    adapter.fetchMessage.resolves({ ...message(), author: { userId: 'U2', isBot: true } });
    expect(await rejection(service.subscribe(scope, request))).to.be.instanceOf(UnprocessableEntityException);

    expect(await rejection(service.subscribe(scope, { ...request, channelId: 'D1' }))).to.be.instanceOf(
      UnprocessableEntityException
    );

    configResolver.resolveSlackInstallation.onCall(3).resolves(undefined);
    expect(await rejection(service.subscribe(scope, request))).to.be.instanceOf(UnprocessableEntityException);

    expect(handle.called).to.equal(false);
    expect(claims.size).to.equal(0);
  });

  it('checks the agent, the integration and the flag before anything else', async () => {
    const { service, adapter, resolveScope } = setup();
    resolveScope.rejects(new ForbiddenException('Platform events are not enabled for this organization.'));

    expect(await rejection(service.subscribe(scope, request))).to.be.instanceOf(ForbiddenException);
    expect(adapter.fetchMessage.called).to.equal(false);

    resolveScope.resolves({ platform: AgentPlatformEnum.TEAMS, agentId: 'agent-1' });
    expect(await rejection(service.subscribe(scope, request))).to.be.instanceOf(UnprocessableEntityException);
  });

  it('lets the bridge try again when the conversation could not start', async () => {
    const { service, handle, claims } = setup();
    handle.rejects(new Error('mongo down'));

    await service.subscribe(scope, request);
    await new Promise((resolve) => setImmediate(resolve));

    expect(claims.size).to.equal(0);
  });
});
