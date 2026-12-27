import { jsx } from 'chat/jsx-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Client } from '../../client';
import { PostActionEnum } from '../../constants';
import { NovuRequestHandler } from '../../handler';
import { AgentContextImpl } from './agent.context';
import { AgentDeliveryError, AgentError } from './agent.errors';
import { agent } from './agent.resource';
import { PendingApproval } from './agent.types';
import { dispatchAgentEvent } from './agent-dispatch';
import { createMockBridgeRequest } from './bridge-request.fixture';
import { Button, Card, CardText } from './index';
import { buildApprovalActionId } from './tool-approval/action-id';

const EVENTS_URL = 'https://api.novu.co/v1/agents/events/ingest';

type WireEvent = { type: string; [key: string]: any };
type IngestBatch = { events?: Array<{ conversationId?: string; event: WireEvent }> };

type ProjectedIngestBody = {
  conversationId?: string;
  reply?: any;
  toolApprovalRequest?: any;
  signals?: any;
  edit?: any;
  deleteMessages?: any;
  addReactions?: any;
  typing?: 'stop' | { status?: unknown } | Record<string, never>;
  error?: boolean;
  resolve?: any;
};

function ingestBatchesFromFetch(fetchMock: { mock: { calls: unknown[] } }): IngestBatch[] {
  return fetchMock.mock.calls
    .filter((call): call is [string, { body: string }] => Array.isArray(call) && call[0] === EVENTS_URL)
    .map(([, init]) => JSON.parse(init.body) as IngestBatch);
}

function projectIngestBatch(batch: IngestBatch): ProjectedIngestBody {
  const events = batch.events ?? [];
  const body: ProjectedIngestBody = {};

  if (events[0]?.conversationId) {
    body.conversationId = events[0].conversationId;
  }

  const message = events.find((envelope) => envelope.event.type === 'message')?.event;
  if (message) {
    body.reply = {
      markdown: message.content?.markdown,
      card: message.content?.card,
      files: message.files,
    };
  }

  const approval = events.find((envelope) => envelope.event.type === 'tool-approval-request')?.event;
  if (approval) {
    if (approval.deliverCard) {
      body.reply = { ...(body.reply ?? {}), toolApprovalCard: { type: 'tool-approval-card' } };
    }
    body.toolApprovalRequest = {
      approvalId: approval.approvalId,
      toolCallId: approval.toolUseId,
      name: approval.toolName,
      input: approval.input,
    };
  }

  const signals = events
    .filter((envelope) => envelope.event.type === 'signal')
    .map((envelope) => envelope.event.signal);
  if (signals.length) {
    body.signals = signals;
  }

  const edit = events.find((envelope) => envelope.event.type === 'channel.edit')?.event;
  if (edit) {
    body.edit = { messageId: edit.messageId, content: edit.content };
  }

  const deleteMessages = events
    .filter((envelope) => envelope.event.type === 'channel.delete')
    .map((envelope) => ({ messageId: envelope.event.messageId }));
  if (deleteMessages.length) {
    body.deleteMessages = deleteMessages;
  }

  const addReactions = events
    .filter((envelope) => envelope.event.type === 'channel.reaction')
    .map((envelope) => ({ messageId: envelope.event.messageId, emojiName: envelope.event.emoji }));
  if (addReactions.length) {
    body.addReactions = addReactions;
  }

  const typing = events.find((envelope) => envelope.event.type === 'channel.typing')?.event;
  if (typing) {
    body.typing = typing.state === 'off' ? 'stop' : typing.status ? { status: typing.status } : {};
  }

  if (events.some((envelope) => envelope.event.type === 'run-error')) {
    body.error = true;
  }

  const resolve = events.find((envelope) => envelope.event.type === 'resolve')?.event;
  if (resolve) {
    body.resolve = { summary: resolve.summary };
  }

  return body;
}

function asReplyBodiesFromFetch(fetchMock: { mock: { calls: unknown[] } }): ProjectedIngestBody[] {
  return ingestBatchesFromFetch(fetchMock).map(projectIngestBatch);
}

function asReplyBodiesFromPosts(posts: Array<Record<string, unknown>>): ProjectedIngestBody[] {
  return posts.map((body) => projectIngestBatch(body as IngestBatch));
}

describe('agent()', () => {
  it('should return an agent with id and handlers', () => {
    const bot = agent('wine-bot', { onMessage: async () => {} });

    expect(bot.id).toBe('wine-bot');
    expect(typeof bot.handlers.onMessage).toBe('function');
  });

  it('should throw when agentId is empty', () => {
    expect(() => agent('', { onMessage: async () => {} })).toThrow('non-empty agentId');
  });

  it('should throw when onMessage is missing', () => {
    expect(() => agent('wine-bot', {} as any)).toThrow('onMessage handler');
  });

  it('should accept agent without onReaction handler', () => {
    const bot = agent('wine-bot', { onMessage: async () => {} });

    expect(bot.handlers.onReaction).toBeUndefined();
  });
});

describe('Client.discover() includes agents', () => {
  it('should return registered agents in discover output', () => {
    const client = new Client({ secretKey: 'test-key', strictAuthentication: false });
    const bot1 = agent('bot-a', { onMessage: async () => {} });
    const bot2 = agent('bot-b', { onMessage: async () => {} });
    client.addAgents([bot1, bot2]);

    const output = client.discover();

    expect(output.agents).toEqual([{ agentId: 'bot-a' }, { agentId: 'bot-b' }]);
  });

  it('should return empty agents array when no agents registered', () => {
    const client = new Client({ secretKey: 'test-key', strictAuthentication: false });

    const output = client.discover();

    expect(output.agents).toEqual([]);
  });
});

describe('agent dispatch via NovuRequestHandler', () => {
  let client: Client;
  let fetchMock: ReturnType<typeof vi.fn>;
  const originalFetch = global.fetch;

  beforeEach(() => {
    client = new Client({ secretKey: 'test-secret-key', strictAuthentication: false });
    let counter = 0;
    fetchMock = vi.fn().mockImplementation(() => {
      counter += 1;
      const body = {
        data: { status: 'ok', messageId: `msg-${counter}`, platformThreadId: 'thread-1' },
      };

      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify(body)),
        json: () => Promise.resolve(body),
      });
    });
    global.fetch = fetchMock as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should ACK immediately and run onMessage handler in background', async () => {
    const onMessageSpy = vi.fn(async (_message: any, ctx: any) => {
      await ctx.reply('Echo: Hello bot!');
    });

    const testBot = agent('test-bot', { onMessage: onMessageSpy });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();
    const parsed = JSON.parse(result.body);

    expect(result.status).toBe(200);
    expect(parsed.status).toBe('ack');

    await vi.waitFor(() => expect(onMessageSpy).toHaveBeenCalledTimes(1));

    const replyCall = fetchMock.mock.calls.find(
      (call: any[]) => call[0] === 'https://api.novu.co/v1/agents/events/ingest'
    );
    expect(replyCall).toBeDefined();
    if (!replyCall) {
      throw new Error('expected ingest fetch call');
    }
    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply?.markdown).toBe('Echo: Hello bot!');
    expect(replyBody.conversationId).toBe('conv-456');

    const replyHeaders = replyCall[1].headers;
    expect(replyHeaders.Authorization).toBe('ApiKey test-secret-key');
  });

  it('streams a returned reply stream over SSE, then sends the reply marked as streamed', async () => {
    const testBot = agent('test-bot', {
      onMessage: async function* () {
        yield 'Hello ';
        yield 'world';
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: (key: string) => (key === 'accept' ? 'text/event-stream, application/json' : null),
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
          transformStreamResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();

    expect(result.headers['content-type']).toBe('text/event-stream');
    expect(result.headers['cache-control']).toBe('no-cache, no-transform');
    expect(result.headers['access-control-allow-origin']).toBeUndefined();
    const live = (await new Response(result.body).text())
      .split('\n\n')
      .filter((frame) => frame.startsWith('data: '))
      .map((frame) => JSON.parse(frame.replace(/^data: /, '')));
    expect(live.map((envelope) => envelope.event.type)).toEqual([
      'message-start',
      'message-delta',
      'message-delta',
      'message-end',
    ]);
    expect(live.every((envelope) => envelope.conversationId === 'conv-456')).toBe(true);

    const sentMessages = () =>
      ingestBatchesFromFetch(fetchMock)
        .flatMap((batch) => batch.events ?? [])
        .map((envelope) => envelope.event)
        .filter((event) => event.type === 'message');
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
    expect(sentMessages()[0]).toMatchObject({
      messageId: live[0].event.messageId,
      streamed: true,
      content: { markdown: 'Hello world' },
    });
  });

  it('posts run-start on its own once live text starts, so the run reads as running while it streams', async () => {
    let releaseStream!: () => void;
    const streamHeld = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    const testBot = agent('test-bot', {
      onMessage: async function* () {
        yield 'Hello ';
        await streamHeld;
        yield 'world';
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: (key: string) => (key === 'accept' ? 'text/event-stream, application/json' : null),
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
          transformStreamResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();
    const postedEventTypes = () =>
      ingestBatchesFromFetch(fetchMock)
        .flatMap((batch) => batch.events ?? [])
        .map((envelope) => envelope.event.type);

    await vi.waitFor(() => expect(postedEventTypes()).toEqual(['run-start']));

    releaseStream();
    await new Response(result.body).text();
    await vi.waitFor(() => expect(postedEventTypes()).toContain('run-finish'));
  });

  it('should return 404 for unknown agent', async () => {
    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [],
      client,
      handler: () => {
        const url = new URL(
          `http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=unknown-bot&event=onMessage`
        );

        return {
          body: () => ({}),
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();

    expect(result.status).toBe(404);
    expect(JSON.parse(result.body).error).toContain('unknown-bot');
  });

  it('should batch metadata signals with reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.metadata.set('turnCount', 1);
        ctx.metadata.set('language', 'en');
        await ctx.reply('Got it');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.markdown).toBe('Got it');
    expect(replyBody.signals).toHaveLength(2);
    expect(replyBody.signals[0]).toEqual({ type: 'metadata', action: 'set', key: 'turnCount', value: 1 });
    expect(replyBody.signals[1]).toEqual({ type: 'metadata', action: 'set', key: 'language', value: 'en' });
  });

  it('should edit a previously sent reply via the returned handle', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        const msg = await ctx.reply('Thinking...');
        await msg.edit('Done thinking');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();

    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2));

    const parsedBodies = asReplyBodiesFromFetch(fetchMock);
    const initialReply = parsedBodies.find((body: any) => body.reply)!;
    const editBody = parsedBodies.find((body: any) => body.edit)!;

    expect(initialReply).toBeDefined();
    expect(initialReply.reply.markdown).toBe('Thinking...');

    expect(editBody).toBeDefined();
    expect(editBody.edit.content.markdown).toBe('Done thinking');
    expect(editBody.edit.messageId).toEqual(expect.any(String));
    expect(editBody.reply).toBeUndefined();
    expect(editBody.signals).toBeUndefined();
  });

  it('should not attach signals or resolve to an edit call', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.metadata.set('step', 'thinking');
        const msg = await ctx.reply('Thinking...');
        await msg.edit('Done');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2));

    const bodies = asReplyBodiesFromFetch(fetchMock);

    const firstReply = bodies.find((b: any) => b.reply)!;
    const edit = bodies.find((b: any) => b.edit)!;

    expect(firstReply.signals).toHaveLength(1);
    expect(edit.signals).toBeUndefined();
    expect(edit.resolve).toBeUndefined();
  });

  it('should flush remaining signals after onResolve', async () => {
    const testBot = agent('test-bot', {
      onMessage: async () => {},
      onResolve: async (ctx) => {
        ctx.metadata.set('archived', true);
        ctx.trigger('post-resolve-workflow', { payload: { reason: 'done' } });
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({ event: 'onResolve', message: null });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onResolve`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const flushBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(flushBody.reply).toBeUndefined();
    expect(flushBody.signals).toHaveLength(2);
    expect(flushBody.signals[0]).toEqual({ type: 'metadata', action: 'set', key: 'archived', value: true });
    expect(flushBody.signals[1]).toEqual({
      type: 'trigger',
      workflowId: 'post-resolve-workflow',
      payload: { reason: 'done' },
    });
  });

  it('should batch ctx.ask / approve / choose / tell as human signals', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.ask('What environment?', { from: 'deploy-bot', ttlSeconds: 120 });
        ctx.approve('Deploy v2?');
        ctx.choose('Which region?', ['us-east', 'eu-west']);
        ctx.tell('Deploy finished.');
        await ctx.reply('Queued human interactions');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    const humanSignals = replyBody.signals.filter((signal: { type: string }) => signal.type === 'human');

    expect(humanSignals).toHaveLength(4);
    expect(humanSignals[0]).toMatchObject({
      type: 'human',
      kind: 'ask',
      card: { title: 'What environment?' },
      from: 'deploy-bot',
      ttlSeconds: 120,
    });
    expect(humanSignals[0].requestId).toMatch(/^hr_/);
    expect(humanSignals[0].prompt).toBeUndefined();
    expect(humanSignals[1]).toMatchObject({ type: 'human', kind: 'approve', card: { title: 'Deploy v2?' } });
    expect(humanSignals[2]).toMatchObject({
      type: 'human',
      kind: 'choose',
      card: { title: 'Which region?', options: ['us-east', 'eu-west'] },
    });
    expect(humanSignals[2].options).toBeUndefined();
    expect(humanSignals[3]).toMatchObject({ type: 'human', kind: 'tell', card: { title: 'Deploy finished.' } });
  });

  it('should pass ctx.ask/approve `to` onto the human signal', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.ask('What environment?', { to: 'alice' });
        ctx.approve('Deploy v2?', { to: ['alice', 'bob', 'alice'] });
        await ctx.reply('Queued');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    const humanSignals = replyBody.signals.filter((signal: { type: string }) => signal.type === 'human');

    expect(humanSignals[0]).toMatchObject({ kind: 'ask', to: ['alice'] });
    expect(humanSignals[1]).toMatchObject({ kind: 'approve', to: ['alice', 'bob'] });
  });

  it('should reject empty or oversized human `to` lists', async () => {
    const ctx = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');

    expect(() => ctx.ask('Env?', { to: '  ' })).toThrow('at least one subscriberId');
    expect(() => ctx.approve('Deploy?', { to: [] })).toThrow('at least one subscriberId');

    const tooMany = Array.from({ length: 51 }, (_, index) => `s${index}`);
    expect(() => ctx.approve('Deploy?', { to: tooMany })).toThrow('at most 50');
  });

  it('should queue card chrome on ask/approve/choose and let the string title win', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.ask({
          card: { title: 'Rollback SHA?', icon: 'github', subtitle: 'main', body: 'Use a commit from main.' },
        });
        ctx.approve({
          card: {
            title: 'Deploy to staging?',
            icon: 'stripe',
            extraActions: [{ id: 'trust-tool', label: 'Always allow this tool' }],
          },
        });
        ctx.approve('String wins', { card: { title: 'Object title', subtitle: 'kept' } });
        ctx.choose({
          card: {
            title: 'Which environment?',
            options: ['staging', 'production'],
            subtitle: 'This cannot be undone',
          },
        });
        await ctx.reply('Queued');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    const humanSignals = replyBody.signals.filter((signal: { type: string }) => signal.type === 'human');

    expect(humanSignals[0]).toMatchObject({
      kind: 'ask',
      card: { title: 'Rollback SHA?', icon: 'github', subtitle: 'main', body: 'Use a commit from main.' },
    });
    expect(humanSignals[1]).toMatchObject({
      kind: 'approve',
      card: {
        title: 'Deploy to staging?',
        icon: 'stripe',
        extraActions: [{ id: 'trust-tool', label: 'Always allow this tool' }],
      },
    });
    expect(humanSignals[2]).toMatchObject({
      kind: 'approve',
      card: { title: 'String wins', subtitle: 'kept' },
    });
    expect(humanSignals[3]).toMatchObject({
      kind: 'choose',
      card: { title: 'Which environment?', subtitle: 'This cannot be undone', options: ['staging', 'production'] },
    });
    for (const signal of humanSignals) {
      expect(signal.prompt).toBeUndefined();
      expect(signal.options).toBeUndefined();
    }
  });

  it('should reject object-form HITL helpers without card.title', () => {
    const ctx = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');

    expect(() => ctx.approve({ card: { subtitle: 'no title' } as unknown as { title: string } })).toThrow('card.title');
    expect(() => ctx.ask({ card: { body: 'no title' } as unknown as { title: string } })).toThrow('card.title');
  });

  it('should queue renderApprove chrome with requestId action identifiers', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.approve({
          render: ({ approveCard }) => approveCard({ title: 'Refund $25?', extraActions: ['Escalate'] }),
        });
        await ctx.reply('Queued');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    const humanSignals = replyBody.signals.filter((signal: { type: string }) => signal.type === 'human');

    expect(humanSignals).toHaveLength(1);
    expect(humanSignals[0]).toMatchObject({
      kind: 'approve',
      actionIdentifier: humanSignals[0].requestId,
      card: { title: 'Refund $25?', extraActions: ['Escalate'] },
    });
    expect(humanSignals[0].requestId).toMatch(/^hr_/);
    expect(humanSignals[0].prompt).toBeUndefined();
    expect(humanSignals[0].content).toBeUndefined();
  });

  it('should queue renderApprove custom cards as content with minted action ids', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.approve({
          render: ({ actionIds }) =>
            Card({
              title: 'Refund $25?',
              children: [
                Button({ id: actionIds.approve, label: 'OK', style: 'primary' }),
                Button({ id: actionIds.deny, label: 'No' }),
              ],
            }),
        });
        await ctx.reply('Queued');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    const signal = replyBody.signals.find((item: { type: string }) => item.type === 'human');

    expect(signal.actionIdentifier).toBe(signal.requestId);
    expect(signal.prompt).toBeUndefined();
    expect(signal.card.type).toBe('card');
    expect(signal.card.title).toBe('Refund $25?');
    const buttons = signal.card.children.filter((child: { type: string }) => child.type === 'button');
    expect(buttons.map((button: { id: string }) => button.id)).toEqual([
      `human:${signal.requestId}:approve`,
      `human:${signal.requestId}:deny`,
    ]);
  });

  it('should wrap a non-card chat element from render as a card element', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.ask({
          render: () => Card({ title: 'Which environment?', children: [CardText('Which environment?')] }),
        });
        await ctx.reply('Queued');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    const signal = replyBody.signals.find((item: { type: string }) => item.type === 'human');

    expect(signal.prompt).toBeUndefined();
    expect(signal.card.type).toBe('card');
    expect(signal.card.title).toBe('Which environment?');
    expect(signal.card.children).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'text', content: 'Which environment?' })])
    );
  });

  it('should queue render chrome for ask, choose, and tell', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.ask({ render: ({ askCard }) => askCard({ title: 'What environment?' }) });
        ctx.choose({
          render: ({ chooseCard }) => chooseCard({ title: 'Which region?', options: ['us-east', 'eu-west'] }),
        });
        ctx.tell({ render: ({ tellCard }) => tellCard({ title: 'Deploy finished.' }) });
        await ctx.reply('Queued');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    const humanSignals = replyBody.signals.filter((signal: { type: string }) => signal.type === 'human');

    expect(humanSignals).toHaveLength(3);
    expect(humanSignals[0]).toMatchObject({
      kind: 'ask',
      card: { title: 'What environment?' },
    });
    expect(humanSignals[0].actionIdentifier).toBeUndefined();
    expect(humanSignals[1]).toMatchObject({
      kind: 'choose',
      actionIdentifier: humanSignals[1].requestId,
      card: { title: 'Which region?', options: ['us-east', 'eu-west'] },
    });
    expect(humanSignals[2]).toMatchObject({
      kind: 'tell',
      card: { title: 'Deploy finished.' },
    });
    expect(humanSignals[2].actionIdentifier).toBeUndefined();
    for (const signal of humanSignals) {
      expect(signal.prompt).toBeUndefined();
      expect(signal.options).toBeUndefined();
    }
  });

  it('should mint choose option action ids from requestId', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.choose({
          render: ({ actionIds }) =>
            Card({
              title: 'Which region?',
              children: [
                Button({ id: actionIds.option('us-east'), label: 'US' }),
                Button({ id: actionIds.option('eu-west'), label: 'EU' }),
              ],
            }),
        });
        await ctx.reply('Queued');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    const signal = replyBody.signals.find((item: { type: string }) => item.type === 'human');
    const buttons = signal.card.children.filter((child: { type: string }) => child.type === 'button');

    expect(signal.prompt).toBeUndefined();
    expect(signal.card.type).toBe('card');

    expect(signal.actionIdentifier).toBe(signal.requestId);
    expect(signal.options).toBeUndefined();
    expect(signal.card.options).toBeUndefined();
    expect(buttons.map((button: { id: string }) => button.id)).toEqual([
      `human:${signal.requestId}:opt:us-east`,
      `human:${signal.requestId}:opt:eu-west`,
    ]);
  });

  it('should reject human render that returns a markdown string', async () => {
    const ctx = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    ctx.ask({
      render: () => 'please pick an environment' as never,
    });

    await expect(ctx.flush()).rejects.toThrow('not a markdown string');
  });

  it('should reject a rendered card element without a title', async () => {
    const ctx = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    ctx.ask({ render: () => CardText('Which environment?') });

    await expect(ctx.flush()).rejects.toThrow('requires a title');
  });

  it('should reject render chrome without a title', async () => {
    const ctx = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    ctx.approve({ render: ({ approveCard }) => approveCard() });

    await expect(ctx.flush()).rejects.toThrow('requires a title');
  });

  it('should reject a rendered approve card missing approve or deny actions', async () => {
    const ctx = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    ctx.approve({
      render: ({ actionIds }) =>
        Card({
          title: 'Refund $25?',
          children: [Button({ id: actionIds.approve, label: 'OK', style: 'primary' })],
        }),
    });

    await expect(ctx.flush()).rejects.toThrow('actionIds.deny');

    const missingApprove = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    missingApprove.approve({
      render: ({ actionIds }) =>
        Card({
          title: 'Refund $25?',
          children: [Button({ id: actionIds.deny, label: 'No' })],
        }),
    });

    await expect(missingApprove.flush()).rejects.toThrow('actionIds.approve');
  });

  it('should reject a rendered approve card with invalid extra actions', async () => {
    const reservedId = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    reservedId.approve({
      render: ({ actionIds }) =>
        Card({
          title: 'Refund $25?',
          children: [
            Button({ id: actionIds.approve, label: 'OK', style: 'primary' }),
            Button({ id: actionIds.deny, label: 'No' }),
            Button({ id: 'approve', label: 'Always allow' }),
          ],
        }),
    });

    await expect(reservedId.flush()).rejects.toThrow('cannot be approve or deny');

    const tooMany = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    tooMany.approve({
      render: ({ actionIds }) =>
        Card({
          title: 'Refund $25?',
          children: [
            Button({ id: actionIds.approve, label: 'OK', style: 'primary' }),
            Button({ id: actionIds.deny, label: 'No' }),
            Button({ id: 'a', label: 'A' }),
            Button({ id: 'b', label: 'B' }),
            Button({ id: 'c', label: 'C' }),
            Button({ id: 'd', label: 'D' }),
            Button({ id: 'e', label: 'E' }),
          ],
        }),
    });

    await expect(tooMany.flush()).rejects.toThrow('at most 4 buttons');
  });

  it('should reject a rendered choose card missing option actions', async () => {
    const ctx = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    ctx.choose({
      render: ({ actionIds }) =>
        Card({
          title: 'Which region?',
          children: [Button({ id: actionIds.option('us-east'), label: 'US' })],
        }),
    });

    await expect(ctx.flush()).rejects.toThrow('option action buttons');

    const noOptions = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');
    noOptions.choose({
      render: () => Card({ title: 'Which region?', children: [CardText('pick one')] }),
    });

    await expect(noOptions.flush()).rejects.toThrow('option action buttons');
  });

  it('should reject ctx.choose with fewer than two options', async () => {
    const ctx = new AgentContextImpl(createMockBridgeRequest(), 'test-secret-key');

    expect(() => ctx.choose('Which region?', ['only-one'])).toThrow('between 2 and 10 options');
    expect(() => ctx.choose('Which region?', ['us-east', '  '])).toThrow('non-empty strings');
  });

  it('should expose ctx.humanResponse on onAction when the HITL approve settles', async () => {
    const onActionSpy = vi.fn(async (_action, ctx) =>
      ctx.humanResponse?.expired ? 'Expired' : 'Approved — shipping it.'
    );
    const humanResponse = {
      requestId: 'hr_1',
      interactionId: 'hi_1',
      kind: 'approve' as const,
      status: 'approved',
      expired: false,
      optionId: 'approve',
    };
    const testBot = agent('test-bot', {
      onMessage: async () => {},
      onAction: onActionSpy,
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onAction',
          message: null,
          action: { id: 'human:hi_1:approve' },
          humanResponse,
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onAction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(onActionSpy).toHaveBeenCalledTimes(1));

    expect(onActionSpy.mock.calls[0][1].event).toBe('onAction');
    expect(onActionSpy.mock.calls[0][1].humanResponse).toEqual(humanResponse);

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply.markdown).toBe('Approved — shipping it.');
  });

  it('should expose ctx.humanResponse.expired on onMessage when the HITL ask timed out', async () => {
    const onMessageSpy = vi.fn(async (_message, ctx) =>
      ctx.humanResponse?.expired ? 'That ask expired.' : 'Unexpected'
    );
    const humanResponse = {
      requestId: 'hr_1',
      interactionId: 'hi_1',
      kind: 'ask' as const,
      status: 'expired',
      expired: true,
    };
    const testBot = agent('test-bot', {
      onMessage: onMessageSpy,
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({ event: 'onMessage', humanResponse });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(onMessageSpy).toHaveBeenCalledTimes(1));

    expect(onMessageSpy.mock.calls[0][1].humanResponse).toEqual(humanResponse);

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply.markdown).toBe('That ask expired.');
  });

  it('should provide read-only context properties from bridge payload', async () => {
    let capturedCtx: any;
    let capturedMessage: any;

    const testBot = agent('test-bot', {
      onMessage: async (message, ctx) => {
        capturedCtx = ctx;
        capturedMessage = message;
        await ctx.reply('ok');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.event).toBe('onMessage');
    expect(capturedMessage.text).toBe('Hello bot!');
    expect(capturedCtx.conversation.identifier).toBe('conv-456');
    expect(capturedCtx.subscriber?.subscriberId).toBe('sub-001');
    expect(capturedCtx.platform).toBe('slack');
    expect(capturedCtx.platformContext.threadId).toBe('t1');
    expect(capturedCtx.history).toEqual([]);
    // context defaults to null when the bridge payload omits it (backward-compatible wire)
    expect(capturedCtx.context).toBeNull();
  });

  it('should expose ctx.context when the bridge payload includes resolved connect context', async () => {
    let capturedCtx: any;

    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        capturedCtx = ctx;
        await ctx.reply('ok');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          context: { tenant: { id: 'org-123', data: { environmentId: 'env-1', userId: 'user-1' } } },
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.context).toEqual({
      tenant: { id: 'org-123', data: { environmentId: 'env-1', userId: 'user-1' } },
    });
  });

  it('should expose platformContext.message and platformContext.email for email agents', async () => {
    let capturedCtx: any;

    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        capturedCtx = ctx;
        await ctx.reply('ok');
      },
    });

    const emailRaw = {
      messageId: 'msg-1@example.com',
      subject: 'Hello',
      domain: { id: 'domain-1', name: 'inbox.example.com', data: { tier: 'pro' } },
      route: { address: 'support', data: { queue: 'tier-1' } },
    };

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          platform: 'email',
          platformContext: {
            threadId: 'email:user@example.com:abc',
            channelId: 'email:user@example.com',
            isDM: false,
            message: emailRaw,
            email: {
              domain: emailRaw.domain,
              route: emailRaw.route,
              rootMessageId: 'root@example.com',
            },
          },
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.platform).toBe('email');
    expect(capturedCtx.platformContext.message).toEqual(emailRaw);
    expect(capturedCtx.platformContext.email).toEqual({
      domain: emailRaw.domain,
      route: emailRaw.route,
      rootMessageId: 'root@example.com',
    });
  });

  it('should serialize markdown content on reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('**bold** text');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.markdown).toBe('**bold** text');
    expect(replyBody.reply.card).toBeUndefined();
  });

  it('should serialize markdown with file attachments', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('Here is the report', {
          files: [{ filename: 'report.pdf', url: 'https://example.com/report.pdf' }],
        });
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.markdown).toBe('Here is the report');
    expect(replyBody.reply.files).toHaveLength(1);
    expect(replyBody.reply.files[0]).toEqual({
      fileId: 'report.pdf',
      name: 'report.pdf',
      url: 'https://example.com/report.pdf',
    });
  });

  it.each([
    { label: 'Buffer', data: Buffer.from('hello') },
    { label: 'Uint8Array', data: new Uint8Array([104, 101, 108, 108, 111]) },
    { label: 'ArrayBuffer', data: new Uint8Array([104, 101, 108, 108, 111]).buffer },
    { label: 'Blob', data: new Blob(['hello'], { type: 'text/plain' }) },
  ])('should serialize markdown with $label file data as base64', async ({ data }) => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('Here is the report', {
          files: [{ filename: 'sample.txt', mimeType: 'text/plain', data }],
        });
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.files[0]).toEqual({
      fileId: 'sample.txt',
      name: 'sample.txt',
      mediaType: 'text/plain',
      data: 'aGVsbG8=',
    });
  });

  it('should serialize large Uint8Array file data without overflowing the call stack', async () => {
    const bytes = Uint8Array.from({ length: 200 * 1024 }, (_, index) => index % 256);
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('Here is the report', {
          files: [{ filename: 'sample.bin', data: bytes }],
        });
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.files[0].data).toBe(Buffer.from(bytes).toString('base64'));
  });

  it('should reject inline file data over 5 MB in aggregate before posting a reply', async () => {
    let caughtError: unknown;
    const bytes = new Uint8Array(3 * 1024 * 1024);
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        try {
          await ctx.reply('Here are the files', {
            files: [
              { filename: 'a.bin', data: bytes },
              { filename: 'b.bin', data: bytes },
            ],
          });
        } catch (err) {
          caughtError = err;
          throw err;
        }
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(caughtError).toBeDefined());

    expect((caughtError as Error).message).toBe(
      'Invalid files: total inline data must be 5 MB or smaller. Use publicly-accessible URLs for larger files.'
    );
  });

  it('should reject unsupported file data before posting a reply', async () => {
    let caughtError: unknown;
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        try {
          await ctx.reply('Here is the report', {
            files: [{ filename: 'sample.txt', data: { type: 'Buffer', data: [104, 101, 108, 108, 111] } } as any],
          });
        } catch (err) {
          caughtError = err;
          throw err;
        }
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(caughtError).toBeDefined());

    expect((caughtError as Error).message).toBe(
      'Invalid file "sample.txt": data must be a base64 string, Buffer, Uint8Array, ArrayBuffer, or Blob.'
    );
  });

  it('should serialize CardElement on reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply(
          Card({
            title: 'Order #123',
            children: [CardText('Your order is ready'), Button({ id: 'confirm', label: 'Confirm', style: 'primary' })],
          })
        );
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.card).toBeDefined();
    expect(replyBody.reply.card.type).toBe('card');
    expect(replyBody.reply.card.title).toBe('Order #123');
    expect(replyBody.reply.card.children).toHaveLength(2);
    expect(replyBody.reply.card.children[1].type).toBe('button');
    expect(replyBody.reply.card.children[1].id).toBe('confirm');
    expect(replyBody.reply.markdown).toBeUndefined();
  });

  it('should serialize JSX Card elements on reply', async () => {
    const jsxCard = jsx(Card, {
      title: 'JSX Card',
      children: [
        jsx(CardText, { children: 'Hello from JSX' }),
        jsx(Button, { id: 'ok', label: 'OK', style: 'primary' }),
      ],
    });

    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply(jsxCard);
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.card).toBeDefined();
    expect(replyBody.reply.card.type).toBe('card');
    expect(replyBody.reply.card.title).toBe('JSX Card');
    expect(replyBody.reply.markdown).toBeUndefined();
  });

  it('should serialize CardElement on edit', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        const msg = await ctx.reply('Loading...');
        await msg.edit(Card({ title: 'Loaded', children: [] }));
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2));

    const parsedBodies = asReplyBodiesFromFetch(fetchMock);

    const editBody = parsedBodies.find((body: any) => body.edit)!;
    expect(editBody.edit.content.card).toBeDefined();
    expect(editBody.edit.content.card.type).toBe('card');
    expect(editBody.edit.content.card.title).toBe('Loaded');
    expect(editBody.edit.messageId).toEqual(expect.any(String));

    const initialReply = parsedBodies.find((body: any) => body.reply)!;
    expect(initialReply.reply.markdown).toBe('Loading...');
  });

  it('should batch signals with card reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.metadata.set('intent', 'order_confirm');
        await ctx.reply(Card({ title: 'Confirm?', children: [Button({ id: 'yes', label: 'Yes', style: 'primary' })] }));
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.card.type).toBe('card');
    expect(replyBody.signals).toHaveLength(1);
    expect(replyBody.signals[0]).toEqual({ type: 'metadata', action: 'set', key: 'intent', value: 'order_confirm' });
  });

  it('should emit delete signal for ctx.metadata.delete()', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.metadata.delete('board');
        await ctx.reply('Deleted');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => ({
        body: () =>
          createMockBridgeRequest({
            conversation: {
              identifier: 'conv-456',
              status: 'active',
              metadata: { board: 'chess' },
              messageCount: 2,
              createdAt: new Date().toISOString(),
              lastActivityAt: new Date().toISOString(),
            },
          }),
        headers: () => null,
        method: () => 'POST',
        url: () => new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`),
        transformResponse: (res: any) => res,
      }),
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.signals).toHaveLength(1);
    expect(replyBody.signals[0]).toEqual({ type: 'metadata', action: 'delete', key: 'board' });
  });

  it('should emit clear signal for ctx.metadata.clear()', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.metadata.clear();
        await ctx.reply('Cleared');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => ({
        body: () => createMockBridgeRequest(),
        headers: () => null,
        method: () => 'POST',
        url: () => new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`),
        transformResponse: (res: any) => res,
      }),
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.signals).toHaveLength(1);
    expect(replyBody.signals[0]).toEqual({ type: 'metadata', action: 'clear' });
  });

  it('should stop following the thread with ctx.unsubscribe()', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.unsubscribe();
        await ctx.reply('Bye');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => ({
        body: () => createMockBridgeRequest(),
        headers: () => null,
        method: () => 'POST',
        url: () => new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`),
        transformResponse: (res: any) => res,
      }),
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.signals).toHaveLength(1);
    expect(replyBody.signals[0]).toEqual({
      type: 'metadata',
      action: 'set',
      key: '__novu:threadSubscribed',
      value: false,
    });
  });

  it('should preserve signal ordering for mixed clear, set, and delete', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.metadata.clear();
        ctx.metadata.set('newGame', true);
        ctx.metadata.delete('oldKey');
        await ctx.reply('Mixed');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => ({
        body: () => createMockBridgeRequest(),
        headers: () => null,
        method: () => 'POST',
        url: () => new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`),
        transformResponse: (res: any) => res,
      }),
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.signals).toHaveLength(3);
    expect(replyBody.signals[0]).toEqual({ type: 'metadata', action: 'clear' });
    expect(replyBody.signals[1]).toEqual({ type: 'metadata', action: 'set', key: 'newGame', value: true });
    expect(replyBody.signals[2]).toEqual({ type: 'metadata', action: 'delete', key: 'oldKey' });
  });

  it('should track local state across get, set, delete, and current', async () => {
    let getResult: unknown;
    let currentSnapshot: Record<string, unknown> | undefined;

    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.metadata.set('score', 42);
        getResult = ctx.metadata.get('score');
        ctx.metadata.delete('score');
        currentSnapshot = { ...ctx.metadata.current };
        await ctx.reply('Done');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => ({
        body: () => createMockBridgeRequest(),
        headers: () => null,
        method: () => 'POST',
        url: () => new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`),
        transformResponse: (res: any) => res,
      }),
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(getResult).toBe(42);
    expect(currentSnapshot).toEqual({});
  });

  it('should dispatch onAction event with action data on ctx', async () => {
    let capturedCtx: any;

    const testBot = agent('test-bot', {
      onMessage: async () => {},
      onAction: async (_action, ctx) => {
        capturedCtx = ctx;
        await ctx.reply('Action received');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onAction',
          action: { id: 'confirm', value: 'yes', sourceMessageId: 'msg-card-001' },
          message: null,
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onAction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.event).toBe('onAction');
    expect(capturedCtx.action).toEqual({ id: 'confirm', value: 'yes', sourceMessageId: 'msg-card-001' });

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply.markdown).toBe('Action received');
  });

  it('should expose sourceMessageId on action so handler can react to the card message', async () => {
    let capturedCtx: any;

    const testBot = agent('test-bot', {
      onMessage: async () => {},
      onAction: async (_action, ctx) => {
        capturedCtx = ctx;
        if (ctx.action?.sourceMessageId) {
          ctx.addReaction(ctx.action.sourceMessageId, 'eyes');
        }
        await ctx.reply('Acknowledged');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onAction',
          action: { id: 'play', sourceMessageId: 'msg-ttt-board' },
          message: null,
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onAction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.action?.sourceMessageId).toBe('msg-ttt-board');

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.addReactions).toEqual([{ messageId: 'msg-ttt-board', emojiName: 'eyes' }]);
  });

  it('should have null action on onMessage events', async () => {
    let capturedCtx: any;

    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        capturedCtx = ctx;
        await ctx.reply('ok');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.action).toBeNull();
  });

  it('should silently skip onAction when no handler registered', async () => {
    const testBot = agent('test-bot', {
      onMessage: async () => {},
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onAction',
          action: { id: 'btn-1' },
          message: null,
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onAction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body).status).toBe('ack');
  });

  it('should dispatch onMessageUpdated with previousMessage on ctx', async () => {
    let capturedText = '';
    let capturedPrevious = '';
    let capturedEvent = '';

    const testBot = agent('test-bot', {
      onMessage: async () => {},
      onMessageUpdated: async (message, ctx) => {
        capturedText = message.text;
        capturedPrevious = ctx.previousMessage?.text ?? '';
        capturedEvent = ctx.event;
        await ctx.reply(`updated to ${message.text}`);
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onMessageUpdated',
          previousMessage: {
            text: 'where is order 1234?',
            platformMessageId: 'msg-789',
            author: { userId: 'u1', fullName: 'Alice', userName: 'alice', isBot: false },
            timestamp: new Date().toISOString(),
          },
          message: {
            text: 'where is order 4321?',
            platformMessageId: 'msg-789',
            author: { userId: 'u1', fullName: 'Alice', userName: 'alice', isBot: false },
            timestamp: new Date().toISOString(),
          },
        });
        const url = new URL(
          `http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessageUpdated`
        );

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    expect(capturedEvent).toBe('onMessageUpdated');
    expect(capturedText).toBe('where is order 4321?');
    expect(capturedPrevious).toBe('where is order 1234?');
  });

  it('should expose per-message metadata on ctx.message', async () => {
    let capturedMetadata: Record<string, unknown> | undefined;

    const testBot = agent('test-bot', {
      onMessage: async (message) => {
        capturedMetadata = message.metadata;
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          platform: 'web_chat',
          message: {
            text: 'help me',
            platformMessageId: 'msg-789',
            author: { userId: 'u1', fullName: 'Alice', userName: 'alice', isBot: false },
            timestamp: new Date().toISOString(),
            metadata: { workflowId: 'wf_1', stepId: 'step_1' },
          },
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    expect(capturedMetadata).toEqual({ workflowId: 'wf_1', stepId: 'step_1' });
  });

  it('should dispatch onMessageDeleted with the removed message', async () => {
    let capturedId = '';

    const testBot = agent('test-bot', {
      onMessage: async () => {},
      onMessageDeleted: async (message, ctx) => {
        capturedId = message.platformMessageId;
        await ctx.reply('cancelled');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onMessageDeleted',
          message: {
            text: 'where is order 1234?',
            platformMessageId: 'msg-789',
            author: { userId: 'u1', fullName: 'Alice', userName: 'alice', isBot: false },
            timestamp: new Date().toISOString(),
          },
        });
        const url = new URL(
          `http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessageDeleted`
        );

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    expect(capturedId).toBe('msg-789');
  });

  it('should silently skip onReaction when no handler registered', async () => {
    const testBot = agent('test-bot', {
      onMessage: async () => {},
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onReaction',
          message: null,
          reaction: {
            messageId: 'msg-123',
            emoji: { name: 'thumbs_up' },
            added: true,
            message: null,
          },
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onReaction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    const result = await handler.createHandler()();
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body).status).toBe('ack');
  });

  it('should dispatch onReaction event with reaction data on ctx', async () => {
    let capturedCtx: any;

    const testBot = agent('test-bot', {
      onMessage: async () => {},
      onReaction: async (_reaction, ctx) => {
        capturedCtx = ctx;
        await ctx.reply('Reaction received');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onReaction',
          message: null,
          reaction: {
            messageId: 'msg-reacted',
            emoji: { name: 'thumbs_up' },
            added: true,
            message: {
              text: 'Hello bot!',
              platformMessageId: 'msg-reacted',
              author: { userId: 'u1', fullName: 'Alice', userName: 'alice', isBot: false },
              timestamp: new Date().toISOString(),
            },
          },
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onReaction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.event).toBe('onReaction');
    expect(capturedCtx.reaction).toBeDefined();
    expect(capturedCtx.reaction.messageId).toBe('msg-reacted');
    expect(capturedCtx.reaction.emoji.name).toBe('thumbs_up');
    expect(capturedCtx.reaction.added).toBe(true);
    expect(capturedCtx.reaction.message).toBeDefined();
    expect(capturedCtx.reaction.message.text).toBe('Hello bot!');
    expect(capturedCtx.reaction.message.platformMessageId).toBe('msg-reacted');

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply.markdown).toBe('Reaction received');
  });

  it('should have null reaction.message when messageText is not provided', async () => {
    let capturedCtx: any;

    const testBot = agent('test-bot', {
      onMessage: async () => {},
      onReaction: async (_reaction, ctx) => {
        capturedCtx = ctx;
        await ctx.reply('ok');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onReaction',
          message: null,
          reaction: {
            messageId: 'msg-456',
            emoji: { name: 'heart' },
            added: false,
            message: null,
          },
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onReaction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.reaction.emoji.name).toBe('heart');
    expect(capturedCtx.reaction.added).toBe(false);
    expect(capturedCtx.reaction.message).toBeNull();
  });

  it('should flush addReaction without a reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.addReaction('msg-123', 'eyes');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const flushBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(flushBody.reply).toBeUndefined();
    expect(flushBody.addReactions).toHaveLength(1);
    expect(flushBody.addReactions[0]).toEqual({ messageId: 'msg-123', emojiName: 'eyes' });
  });

  it('should batch addReaction with reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.addReaction('msg-reacted', 'thumbs_up');
        await ctx.reply('Got it');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(replyBody.reply.markdown).toBe('Got it');
    expect(replyBody.addReactions).toHaveLength(1);
    expect(replyBody.addReactions[0]).toEqual({ messageId: 'msg-reacted', emojiName: 'thumbs_up' });
  });

  it('should delete a previously sent reply via the returned handle', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        const msg = await ctx.reply('Temporary notice');
        await msg.delete();
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();

    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2));

    const parsedBodies = asReplyBodiesFromFetch(fetchMock);
    const deleteBody = parsedBodies.find((body: any) => body.deleteMessages)!;

    expect(deleteBody).toBeDefined();
    expect(deleteBody.deleteMessages).toEqual([{ messageId: expect.any(String) }]);
    expect(deleteBody.reply).toBeUndefined();
  });

  it('should flush deleteMessage without a reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.deleteMessage('msg-stale');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const flushBody = asReplyBodiesFromFetch(fetchMock)[0];

    expect(flushBody.reply).toBeUndefined();
    expect(flushBody.deleteMessages).toEqual([{ messageId: 'msg-stale' }]);
  });

  it('should batch deleteMessage with reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        ctx.deleteMessage('msg-stale');
        await ctx.reply('Got it');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyBody = asReplyBodiesFromFetch(fetchMock).find((body) => body.reply)!;

    expect(replyBody.reply.markdown).toBe('Got it');
    expect(replyBody.deleteMessages).toEqual([{ messageId: 'msg-stale' }]);
  });

  it('should have null reaction on non-reaction events', async () => {
    let capturedCtx: any;

    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        capturedCtx = ctx;
        await ctx.reply('ok');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(capturedCtx).toBeDefined());

    expect(capturedCtx.reaction).toBeNull();
  });

  it('should send handler return value as reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async () => 'hello from return',
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyCall = fetchMock.mock.calls.find(
      (call: any[]) => call[0] === 'https://api.novu.co/v1/agents/events/ingest'
    );
    expect(replyCall).toBeDefined();
    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply.markdown).toBe('hello from return');
  });

  it('should send onAction handler return value as reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('noop');
      },
      onAction: async () => 'action handled',
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({ event: 'onAction', action: { id: 'btn', value: '1' } });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onAction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyCall = fetchMock.mock.calls.find(
      (call: any[]) => call[0] === 'https://api.novu.co/v1/agents/events/ingest'
    );
    expect(replyCall).toBeDefined();
    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply.markdown).toBe('action handled');
  });

  it('should send onReaction handler return value as reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('noop');
      },
      onReaction: (reaction) => {
        if (!reaction.added) return;

        return "Sorry that wasn't helpful!";
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onReaction',
          message: null,
          reaction: {
            messageId: 'msg-reacted',
            emoji: { name: 'thumbs_down' },
            added: true,
            message: null,
          },
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onReaction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyCall = fetchMock.mock.calls.find(
      (call: any[]) => call[0] === 'https://api.novu.co/v1/agents/events/ingest'
    );
    expect(replyCall).toBeDefined();
    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply.markdown).toBe("Sorry that wasn't helpful!");
  });

  it.each([
    {
      status: 502,
      body: '<!DOCTYPE html><html><body><h1>502 Bad Gateway</h1></body></html>',
      label: 'gateway HTML page',
      message: 'Delivery failed: Bad Gateway',
    },
    {
      status: 401,
      body: '{"message":"Invalid API key"}',
      label: 'JSON credentials error',
      message: 'Delivery failed: Unauthorized: Invalid API key',
    },
    { status: 403, body: 'Forbidden', label: 'plain text forbidden', message: 'Delivery failed: Forbidden' },
    {
      status: 429,
      body: '{"statusCode":429,"message":"Rate limit exceeded"}',
      label: 'rate limit',
      message: 'Delivery failed: Too Many Requests: Rate limit exceeded',
    },
    { status: 500, body: '', label: 'empty body', message: 'Delivery failed: Internal Server Error' },
    { status: 599, body: 'weird', label: 'unknown status code', message: 'Delivery failed: 599' },
  ])('should throw AgentDeliveryError with clean message for $label ($status)', async ({ status, body, message }) => {
    fetchMock.mockResolvedValue({ ok: false, status, text: () => Promise.resolve(body) });

    let caughtError: unknown;
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        try {
          await ctx.reply('Hello');
        } catch (err) {
          caughtError = err;
          throw err;
        }
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(caughtError).toBeDefined());

    expect(caughtError).toBeInstanceOf(AgentDeliveryError);
    expect(caughtError).toBeInstanceOf(AgentError);
    const err = caughtError as AgentDeliveryError;
    expect(err.message).toBe(message);
    expect(err.statusCode).toBe(status);
    expect(err.responseBody).toBe(body);
    expect(err.delivery?.statusCode).toBe(status);
  });

  it('should include nested API delivery error details in AgentDeliveryError', async () => {
    const body = JSON.stringify({
      error: 'delivery_failed',
      message: {
        error: 'delivery_failed',
        message: 'Invalid file "sample.txt": data must be a base64-encoded string.',
      },
    });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, text: () => Promise.resolve(body) });

    let caughtError: unknown;
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        try {
          await ctx.reply('Hello');
        } catch (err) {
          caughtError = err;
          throw err;
        }
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const requestBody = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => requestBody,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(caughtError).toBeDefined());

    expect((caughtError as Error).message).toBe(
      'Delivery failed: Bad Request: Invalid file "sample.txt": data must be a base64-encoded string.'
    );
  });

  it('should log delivery errors without leaking the response body', async () => {
    const longBody = `<!DOCTYPE html>${'<p>error</p>'.repeat(500)}`;
    fetchMock.mockResolvedValue({ ok: false, status: 502, text: () => Promise.resolve(longBody) });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('Hello');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();

    const logged = () => errorSpy.mock.calls.map((call) => call.join(' ')).join('\n');
    await vi.waitFor(() =>
      expect(logged()).toContain('[agent:test-bot] Turn failed (onMessage): Delivery failed: Bad Gateway')
    );
    expect(logged()).not.toContain('<p>error</p>');

    errorSpy.mockRestore();
  });

  it('should not send a reply when onReaction returns nothing (reaction removed)', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('noop');
      },
      onReaction: (reaction) => {
        if (!reaction.added) return;

        return 'thumbs up noted';
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({
          event: 'onReaction',
          message: null,
          reaction: {
            messageId: 'msg-reacted',
            emoji: { name: 'thumbs_down' },
            added: false,
            message: null,
          },
        });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onReaction`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await new Promise((r) => setTimeout(r, 50));

    const replyBodies = asReplyBodiesFromFetch(fetchMock);
    expect(replyBodies.every((body) => body.reply === undefined)).toBe(true);
  });

  it('should send onResolve handler return value as reply', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('noop');
      },
      onResolve: async () => 'Conversation closed. Thanks for reaching out!',
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest({ event: 'onResolve', message: null });
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onResolve`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const replyCall = fetchMock.mock.calls.find(
      (call: any[]) => call[0] === 'https://api.novu.co/v1/agents/events/ingest'
    );
    expect(replyCall).toBeDefined();
    const replyBody = asReplyBodiesFromFetch(fetchMock)[0];
    expect(replyBody.reply.markdown).toBe('Conversation closed. Thanks for reaching out!');
  });

  it('should send two replies when ctx.reply() is called and handler also returns a value', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.reply('Thinking…');

        return 'Final answer';
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => {
        const body = createMockBridgeRequest();
        const url = new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`);

        return {
          body: () => body,
          headers: () => null,
          method: () => 'POST',
          url: () => url,
          transformResponse: (res: any) => res,
        };
      },
    });

    await handler.createHandler()();

    const collectReplyBodies = () => asReplyBodiesFromFetch(fetchMock).filter((body) => body.reply !== undefined);

    await vi.waitFor(() => expect(collectReplyBodies()).toHaveLength(2));

    const replyBodies = collectReplyBodies();
    expect(replyBodies[0].reply.markdown).toBe('Thinking…');
    expect(replyBodies[1].reply.markdown).toBe('Final answer');
  });

  it('should post a typing status op for ctx.typing(text)', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.typing('Searching the docs…');
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => ({
        body: () => createMockBridgeRequest(),
        headers: () => null,
        method: () => 'POST',
        url: () => new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`),
        transformResponse: (res: any) => res,
      }),
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const body = asReplyBodiesFromFetch(fetchMock)[0];

    expect(body.typing).toEqual({ status: 'Searching the docs…' });
    expect(body.reply).toBeUndefined();
    expect(body.conversationId).toBe('conv-456');
  });

  it('should post an empty status op for ctx.typing() with no text', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.typing();
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => ({
        body: () => createMockBridgeRequest(),
        headers: () => null,
        method: () => 'POST',
        url: () => new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`),
        transformResponse: (res: any) => res,
      }),
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const body = asReplyBodiesFromFetch(fetchMock)[0];

    expect(body.typing).toEqual({});
  });

  it('should post a stop op for ctx.typing.stop()', async () => {
    const testBot = agent('test-bot', {
      onMessage: async (_message, ctx) => {
        await ctx.typing.stop();
      },
    });

    const handler = new NovuRequestHandler({
      frameworkName: 'test',
      agents: [testBot],
      client,
      handler: () => ({
        body: () => createMockBridgeRequest(),
        headers: () => null,
        method: () => 'POST',
        url: () => new URL(`http://localhost?action=${PostActionEnum.AGENT_EVENT}&agentId=test-bot&event=onMessage`),
        transformResponse: (res: any) => res,
      }),
    });

    await handler.createHandler()();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const body = asReplyBodiesFromFetch(fetchMock)[0];

    expect(body.typing).toBe('stop');
    expect(body.reply).toBeUndefined();
  });
});

describe('turn error handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubReplyFetch() {
    const posts: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init: { body: string }) => {
        posts.push(JSON.parse(init.body));

        return new Response(JSON.stringify({ messageId: 'm', platformThreadId: 't' }), { status: 200 });
      })
    );

    return posts;
  }

  it('auto-reports turn failures when onError is not defined', async () => {
    const posts = stubReplyFetch();
    const testAgent = agent('a', {
      onMessage: async () => {
        throw new Error('handler blew up');
      },
    });

    await dispatchAgentEvent({
      agent: testAgent,
      event: 'onMessage',
      bridge: approvalBridge(),
      secretKey: 's',
    });

    const replyBodies = asReplyBodiesFromPosts(posts);
    expect(replyBodies.some((body) => body.error === true)).toBe(true);
    expect(replyBodies.some((body) => body.typing === 'stop')).toBe(true);
  });

  it('suppresses auto-report when onError returns { suppress: true }', async () => {
    const posts = stubReplyFetch();
    const testAgent = agent('a', {
      onMessage: async () => {
        throw new Error('handler blew up');
      },
      onError: async () => ({ suppress: true }),
    });

    await dispatchAgentEvent({
      agent: testAgent,
      event: 'onMessage',
      bridge: approvalBridge(),
      secretKey: 's',
    });

    const replyBodies = asReplyBodiesFromPosts(posts);
    expect(replyBodies.some((body) => body.error === true)).toBe(false);
    expect(replyBodies.some((body) => body.typing === 'stop')).toBe(true);
  });

  it('delivers a custom reply from onError instead of auto-reporting', async () => {
    const posts = stubReplyFetch();
    const testAgent = agent('a', {
      onMessage: async () => {
        throw new Error('handler blew up');
      },
      onError: async () => 'custom failure copy',
    });

    await dispatchAgentEvent({
      agent: testAgent,
      event: 'onMessage',
      bridge: approvalBridge(),
      secretKey: 's',
    });

    const replyBodies = asReplyBodiesFromPosts(posts);
    expect(replyBodies.some((body) => body.error === true)).toBe(false);
    expect(replyBodies.some((body) => (body.reply as { markdown?: string })?.markdown === 'custom failure copy')).toBe(
      true
    );
    expect(replyBodies.some((body) => body.typing === 'stop')).toBe(true);
  });

  it('passes onError through from agent registration', () => {
    const onError = async () => ({ suppress: true as const });
    const testAgent = agent('a', {
      onMessage: async () => undefined,
      onError,
    });

    expect(testAgent.handlers.onError).toBe(onError);
  });
});

function approvalBridge(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    timestamp: '',
    deliveryId: 'd',
    event: 'onMessage',
    agentId: 'a',
    replyUrl: 'https://example.test/reply',
    eventsUrl: 'https://example.test/events/ingest',
    conversationId: 'c',
    integrationIdentifier: 'i',
    message: { text: 'hi' },
    action: null,
    reaction: null,
    conversation: { metadata: {} },
    subscriber: null,
    history: [],
    platform: 'slack',
    platformContext: {},
    ...overrides,
  } as never;
}

describe('tool approval', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts an approval card and does not reply with the PendingApproval sentinel', async () => {
    const posts: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init: any) => {
        posts.push(JSON.parse(init.body));

        return new Response(JSON.stringify({ messageId: 'm', platformThreadId: 't' }), { status: 200 });
      })
    );

    const testAgent = {
      id: 'a',
      handlers: {
        onMessage: (_m: unknown, ctx: any) => ctx.toolApproval.request({ id: 'tc', name: 'doIt', input: { x: 1 } }),
        onToolApproval: async () => undefined,
      },
    };

    await dispatchAgentEvent({
      agent: testAgent as never,
      event: 'onMessage',
      bridge: approvalBridge(),
      secretKey: 's',
    });

    const replyBodies = asReplyBodiesFromPosts(posts);
    expect(replyBodies.filter((p) => p.reply !== undefined)).toHaveLength(1);
    expect(replyBodies[0].reply.toolApprovalCard).toEqual({ type: 'tool-approval-card' });
    expect(replyBodies[0].toolApprovalRequest).toMatchObject({
      approvalId: 'tc',
      toolCallId: 'tc',
      name: 'doIt',
      input: { x: 1 },
    });
    expect(JSON.stringify(replyBodies[0].reply)).not.toContain('"x":1');
    expect(replyBodies.some((p) => p.reply instanceof PendingApproval)).toBe(false);
  });

  it('routes an approval click to onToolApproval without auto card cleanup when user-defined', async () => {
    const posts: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init: any) => {
        posts.push(JSON.parse(init.body));

        return new Response(JSON.stringify({ messageId: 'm', platformThreadId: 't' }), { status: 200 });
      })
    );

    const seen: { decision?: { approved: boolean; toolCall: unknown } } = {};
    const testAgent = {
      id: 'a',
      userOnToolApproval: true,
      handlers: {
        onMessage: () => undefined,
        onToolApproval: (decision: { approved: boolean; toolCall: unknown }) => {
          seen.decision = decision;

          return undefined;
        },
      },
    };

    await dispatchAgentEvent({
      agent: testAgent as never,
      event: 'onAction',
      bridge: approvalBridge({
        event: 'onAction',
        message: null,
        // The tool call is reconstructed from persisted history, not the action id.
        history: [
          {
            role: 'agent',
            type: 'tool_approval_request',
            content: '',
            toolData: { approvalId: 'tc', toolCallId: 'tc', toolName: 'doIt', input: { x: 1 } },
            createdAt: '1',
          },
        ],
        action: { id: buildApprovalActionId('approve', 'tc'), sourceMessageId: 'm_prev' },
      }),
      secretKey: 's',
    });

    expect(seen.decision?.approved).toBe(true);
    expect(seen.decision?.toolCall).toMatchObject({ id: 'tc', name: 'doIt', input: { x: 1 } });
    const replyBodies = asReplyBodiesFromPosts(posts);
    expect(replyBodies.find((p) => p.edit?.messageId === 'm_prev')).toBeUndefined();
    expect(
      replyBodies.find((p) => p.deleteMessages?.some((d: { messageId: string }) => d.messageId === 'm_prev'))
    ).toBeUndefined();
  });

  it.each([
    [
      true,
      [
        {
          type: 'tool-use-result',
          toolUseId: 'tc',
          content: [
            { type: 'text', text: 'Tool "get_weather" approved' },
            { type: 'json', value: null },
          ],
        },
      ],
    ],
    [false, []],
  ])(
    'records a tool result for agent() only when the gated tool was approved (approved=%s)',
    async (approved, expectedResults) => {
      const posts: any[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url, init: any) => {
          posts.push(JSON.parse(init.body));

          return new Response(JSON.stringify({ messageId: 'm', platformThreadId: 't' }), { status: 200 });
        })
      );

      await dispatchAgentEvent({
        agent: agent('a', {
          onMessage: () => undefined,
          onToolApproval: (decision) => (decision.approved ? 'Sunny in Berlin' : 'Skipped'),
        }),
        event: 'onAction',
        bridge: approvalBridge({
          event: 'onAction',
          message: null,
          history: [
            {
              role: 'agent',
              type: 'tool_approval_request',
              content: '',
              toolData: { approvalId: 'tc', toolCallId: 'tc', toolName: 'get_weather', input: { city: 'Berlin' } },
              createdAt: '1',
            },
          ],
          action: { id: buildApprovalActionId(approved ? 'approve' : 'deny', 'tc'), sourceMessageId: 'm_prev' },
        }),
        secretKey: 's',
      });

      const results = posts
        .flatMap((post) => post.events ?? [])
        .filter((envelope) => envelope.event.type === 'tool-use-result')
        .map((envelope) => envelope.event);
      // The reply text ('Sunny in Berlin') must not leak into the recorded tool output.
      expect(results).toEqual(expectedResults);
    }
  );

  it('routes a HITL tool-gate settlement to onToolApproval from humanResponse', async () => {
    const seen: { decision?: { approved: boolean; toolCall: unknown } } = {};
    const testAgent = {
      id: 'a',
      userOnToolApproval: true,
      handlers: {
        onMessage: () => undefined,
        onToolApproval: (decision: { approved: boolean; toolCall: unknown }) => {
          seen.decision = decision;

          return undefined;
        },
      },
    };

    await dispatchAgentEvent({
      agent: testAgent as never,
      event: 'onAction',
      bridge: approvalBridge({
        event: 'onAction',
        message: null,
        humanResponse: {
          requestId: 'tool_approval:tc',
          interactionId: 'hi_1',
          kind: 'approve',
          status: 'approved',
          expired: false,
          optionId: 'approve',
        },
        history: [
          {
            role: 'agent',
            type: 'tool_approval_request',
            content: '',
            toolData: { approvalId: 'tc', toolCallId: 'tc', toolName: 'doIt', input: { x: 1 } },
            createdAt: '1',
          },
        ],
        action: { id: 'human:hi_1:approve', sourceMessageId: 'm_prev' },
      }),
      secretKey: 's',
    });

    expect(seen.decision?.approved).toBe(true);
    expect(seen.decision?.toolCall).toMatchObject({ id: 'tc', name: 'doIt', input: { x: 1 } });
  });

  it('routes a HITL tool-gate settlement from humanResponse when the action is absent (expiry/background)', async () => {
    // A background settlement (timeout / expiry) arrives with humanResponse set
    // but no action — the handler must still run, not throw on a null action.
    const seen: { decision?: { approved: boolean; toolCall: unknown }; ran: boolean } = { ran: false };
    const testAgent = {
      id: 'a',
      userOnToolApproval: true,
      handlers: {
        onMessage: () => undefined,
        onToolApproval: (decision: { approved: boolean; toolCall: unknown }) => {
          seen.decision = decision;
          seen.ran = true;

          return undefined;
        },
      },
    };

    await dispatchAgentEvent({
      agent: testAgent as never,
      event: 'onAction',
      bridge: approvalBridge({
        event: 'onAction',
        message: null,
        action: null,
        humanResponse: {
          requestId: 'tool_approval:tc',
          interactionId: 'hi_1',
          kind: 'approve',
          status: 'expired',
          expired: true,
          optionId: 'deny',
        },
        history: [
          {
            role: 'agent',
            type: 'tool_approval_request',
            content: '',
            toolData: { approvalId: 'tc', toolCallId: 'tc', toolName: 'doIt', input: { x: 1 } },
            createdAt: '1',
          },
        ],
      }),
      secretKey: 's',
    });

    expect(seen.ran).toBe(true);
    expect(seen.decision?.approved).toBe(false);
    expect(seen.decision?.toolCall).toMatchObject({ id: 'tc', name: 'doIt', input: { x: 1 } });
  });

  it('does not auto-delete when userOnToolApproval is unset on a hand-built agent', async () => {
    const posts: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init: any) => {
        posts.push(JSON.parse(init.body));

        return new Response(JSON.stringify({ messageId: 'm', platformThreadId: 't' }), { status: 200 });
      })
    );

    const testAgent = {
      id: 'a',
      handlers: {
        onMessage: () => undefined,
        onToolApproval: () => undefined,
      },
    };

    await dispatchAgentEvent({
      agent: testAgent as never,
      event: 'onAction',
      bridge: approvalBridge({
        event: 'onAction',
        message: null,
        history: [
          {
            role: 'agent',
            type: 'tool_approval_request',
            content: '',
            toolData: { approvalId: 'tc', toolCallId: 'tc', toolName: 'doIt', input: { x: 1 } },
            createdAt: '1',
          },
        ],
        action: { id: buildApprovalActionId('approve', 'tc'), sourceMessageId: 'm_prev' },
      }),
      secretKey: 's',
    });

    const replyBodies = asReplyBodiesFromPosts(posts);
    expect(replyBodies.find((p) => p.typing !== undefined && p.typing !== 'stop')).toBeUndefined();
    expect(
      replyBodies.find((p) => p.deleteMessages?.some((d: { messageId: string }) => d.messageId === 'm_prev'))
    ).toBeUndefined();
  });

  it('auto-deletes the approval card when onToolApproval is framework-provided', async () => {
    const posts: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init: any) => {
        posts.push(JSON.parse(init.body));

        return new Response(JSON.stringify({ messageId: 'm', platformThreadId: 't' }), { status: 200 });
      })
    );

    const testAgent = {
      id: 'a',
      userOnToolApproval: false,
      handlers: {
        onMessage: () => undefined,
        onToolApproval: async () => undefined,
      },
    };

    await dispatchAgentEvent({
      agent: testAgent as never,
      event: 'onAction',
      bridge: approvalBridge({
        event: 'onAction',
        message: null,
        history: [
          {
            role: 'agent',
            type: 'tool_approval_request',
            content: '',
            toolData: { approvalId: 'tc', toolCallId: 'tc', toolName: 'doIt', input: { x: 1 } },
            createdAt: '1',
          },
        ],
        action: { id: buildApprovalActionId('approve', 'tc'), sourceMessageId: 'm_prev' },
      }),
      secretKey: 's',
    });

    const replyBodies = asReplyBodiesFromPosts(posts);
    expect(replyBodies[0].typing).toEqual({});
    const deletePost = replyBodies.find((p) =>
      p.deleteMessages?.some((d: { messageId: string }) => d.messageId === 'm_prev')
    );
    expect(deletePost).toBeTruthy();
    if (!deletePost) {
      throw new Error('expected delete post');
    }
    expect(replyBodies.indexOf(deletePost)).toBe(1);
    expect(replyBodies.find((p) => p.edit?.messageId === 'm_prev')).toBeUndefined();
  });

  it('starts typing before handler when onToolApproval is framework-provided', async () => {
    const posts: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init: any) => {
        posts.push(JSON.parse(init.body));

        return new Response(JSON.stringify({ messageId: 'm', platformThreadId: 't' }), { status: 200 });
      })
    );

    const testAgent = {
      id: 'a',
      userOnToolApproval: false,
      handlers: {
        onMessage: () => undefined,
        onToolApproval: async (_decision: unknown, ctx: { reply: (text: string) => Promise<unknown> }) => {
          await ctx.reply('resumed');
        },
      },
    };

    await dispatchAgentEvent({
      agent: testAgent as never,
      event: 'onAction',
      bridge: approvalBridge({
        event: 'onAction',
        message: null,
        history: [
          {
            role: 'agent',
            type: 'tool_approval_request',
            content: '',
            toolData: { approvalId: 'tc', toolCallId: 'tc', toolName: 'doIt', input: { x: 1 } },
            createdAt: '1',
          },
        ],
        action: { id: buildApprovalActionId('approve', 'tc'), sourceMessageId: 'm_prev' },
      }),
      secretKey: 's',
    });

    const replyBodies = asReplyBodiesFromPosts(posts);
    expect(replyBodies[0].typing).toEqual({});
    expect(replyBodies[1].deleteMessages).toEqual([{ messageId: 'm_prev' }]);
    expect(replyBodies[2].reply).toMatchObject({ markdown: 'resumed' });
  });
});
