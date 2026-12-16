import { afterEach, describe, expect, it, vi } from 'vitest';
import { NovuWebChatAdapterImpl } from './adapter.js';
import type { WebChatAdapterConfig, WebChatSession } from './types.js';
import { sanitizeMessageMetadata } from './utils.js';

vi.mock('chat', () => {
  class Message {
    id: string;
    text: string;
    author: { userId: string };
    raw: unknown;
    constructor(data: { id: string; text: string; author: { userId: string }; raw?: unknown }) {
      this.id = data.id;
      this.text = data.text;
      this.author = data.author;
      this.raw = data.raw;
    }
  }

  return {
    Message,
    parseMarkdown: (md: string) => ({ type: 'root', children: [{ type: 'text', value: md }] }),
    BaseFormatConverter: class BaseFormatConverter {
      toAst(_text: string): unknown {
        throw new Error('implemented by subclass');
      }

      parseIncoming(text: string) {
        return { text, formatted: this.toAst(text) };
      }
    },
  };
});

const SESSION: WebChatSession = {
  subscriberId: 'sub_1',
  environmentId: 'env_1',
  organizationId: 'org_1',
  isTokenSession: false,
};

const TOKEN_SESSION: WebChatSession = { ...SESSION, isTokenSession: true };

function createConfig(overrides: Partial<WebChatAdapterConfig> = {}): WebChatAdapterConfig {
  return {
    deliverMessage: vi.fn(async ({ threadId }) => ({ id: 'act_delivered1ab', threadId })),
    editMessage: vi.fn(async ({ threadId, messageId }) => ({ id: messageId, threadId })),
    streamMessage: vi.fn(async ({ threadId }) => ({ id: 'act_streamed1ab', threadId })),
    deleteMessage: vi.fn(async () => undefined),
    startTyping: vi.fn(async () => undefined),
    ...overrides,
  };
}

async function createAdapter(config: WebChatAdapterConfig = createConfig()) {
  const adapter = new NovuWebChatAdapterImpl(config);
  const processMessage = vi.fn();
  const processAction = vi.fn();
  await adapter.initialize({ processMessage, processAction, getState: () => ({}) } as never);

  return { adapter, processMessage, processAction, config };
}

function jsonRequest(body: unknown, headers?: Record<string, string>): Request {
  return new Request('https://api.novu.test/v1/web-chat/conversations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('NovuWebChatAdapterImpl', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 401 without dispatching when no verified session is passed', async () => {
    const { adapter, processMessage } = await createAdapter();

    const response = await adapter.handleWebhook(jsonRequest({ agentId: 'a', text: 'hi' }));

    expect(response.status).toBe(401);
    expect(processMessage).not.toHaveBeenCalled();
  });

  it('returns 400 for empty text and malformed conversation id', async () => {
    const { adapter } = await createAdapter();

    const empty = await adapter.handleWebhook(jsonRequest({ agentId: 'a', text: '   ' }), { verifiedSession: SESSION });
    const badId = await adapter.handleWebhook(jsonRequest({ agentId: 'a', text: 'hi', id: 'not-a-conv' }), {
      verifiedSession: SESSION,
    });

    expect(empty.status).toBe(400);
    expect(await empty.json()).toEqual({ message: 'text or actionId is required' });
    expect(badId.status).toBe(400);
  });

  it('returns 400 when both text and actionId are provided', async () => {
    const { adapter, processMessage, processAction } = await createAdapter();

    const response = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        text: 'hi',
        actionId: 'tool-approval:approve:tc1',
        sourceMessageId: 'act_card0000001',
        conversationIdentifier: 'conv_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );

    expect(response.status).toBe(400);
    expect(processMessage).not.toHaveBeenCalled();
    expect(processAction).not.toHaveBeenCalled();
  });

  it('returns 402 when checkAcceptLimits blocks a new thread', async () => {
    const checkAcceptLimits = vi.fn(async () => ({
      reason: 'agents' as const,
      message: 'Upgrade your plan',
    }));
    const { adapter, processMessage } = await createAdapter(createConfig({ checkAcceptLimits }));

    const response = await adapter.handleWebhook(jsonRequest({ agentId: 'agent_1', text: 'Hello' }), {
      verifiedSession: SESSION,
    });
    const body = await response.json();

    expect(response.status).toBe(402);
    expect(body).toEqual({ reason: 'agents', message: 'Upgrade your plan' });
    expect(processMessage).not.toHaveBeenCalled();
    expect(checkAcceptLimits).toHaveBeenCalledWith({
      session: SESSION,
      isNewThread: true,
      conversationId: undefined,
    });
  });

  it('returns 402 on resume when checkAcceptLimits blocks agent/channel limits', async () => {
    const checkAcceptLimits = vi.fn(async () => ({
      reason: 'channels' as const,
      message: 'Channel limit reached',
    }));
    const { adapter, processMessage } = await createAdapter(
      createConfig({ checkAcceptLimits, authorizeResume: async () => true })
    );

    const response = await adapter.handleWebhook(
      jsonRequest({ agentId: 'a', text: 'follow up', conversationIdentifier: 'conv_abcdefghijkl' }),
      { verifiedSession: SESSION }
    );

    expect(response.status).toBe(402);
    expect(processMessage).not.toHaveBeenCalled();
    expect(checkAcceptLimits).toHaveBeenCalledWith({
      session: SESSION,
      isNewThread: false,
      conversationId: 'conv_abcdefghijkl',
    });
  });

  it('returns 404 before 402 when resume is unauthorized even if limits would block', async () => {
    const checkAcceptLimits = vi.fn(async () => ({
      reason: 'agents' as const,
      message: 'Upgrade your plan',
    }));
    const { adapter, processMessage } = await createAdapter(
      createConfig({ checkAcceptLimits, authorizeResume: async () => false })
    );

    const response = await adapter.handleWebhook(
      jsonRequest({ agentId: 'a', text: 'nope', conversationIdentifier: 'conv_abcdefghijkl' }),
      { verifiedSession: SESSION }
    );

    expect(response.status).toBe(404);
    expect(processMessage).not.toHaveBeenCalled();
    expect(checkAcceptLimits).not.toHaveBeenCalled();
  });

  it('dispatches processMessage then returns 201', async () => {
    const { adapter, processMessage } = await createAdapter();

    const response = await adapter.handleWebhook(jsonRequest({ agentId: 'agent_1', text: 'Hello' }), {
      verifiedSession: SESSION,
    });
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.identifier).toMatch(/^conv_[0-9a-z]{12}$/);
    expect(body.data.messageId).toMatch(/^msg_[0-9a-z]{12}$/);
    expect(processMessage).toHaveBeenCalledOnce();
    expect(processMessage.mock.calls[0]?.[1]).toBe(`web_chat:${body.data.identifier}`);
    expect(processMessage.mock.calls[0]?.[2].id).toBe(body.data.messageId);
  });

  it('uses a valid client messageId as the platform message id', async () => {
    const { adapter, processMessage } = await createAdapter();

    const response = await adapter.handleWebhook(
      jsonRequest({ agentId: 'a', text: 'retry me', messageId: 'msg_abcdefghijkl' }),
      { verifiedSession: SESSION }
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.messageId).toBe('msg_abcdefghijkl');
    expect(processMessage.mock.calls[0]?.[2].id).toBe('msg_abcdefghijkl');
  });

  it('rejects an invalid client messageId', async () => {
    const { adapter, processMessage } = await createAdapter();

    const response = await adapter.handleWebhook(
      jsonRequest({ agentId: 'a', text: 'retry me', messageId: 'not-a-message-id' }),
      { verifiedSession: SESSION }
    );

    expect(response.status).toBe(400);
    expect(processMessage).not.toHaveBeenCalled();
  });

  it('acks a retry without re-dispatching when claimInbound is duplicate', async () => {
    const claimInbound = vi.fn(async () => ({
      outcome: 'duplicate' as const,
      conversationId: 'conv_original0001',
    }));
    const { adapter, processMessage } = await createAdapter(
      createConfig({
        claimInbound,
      })
    );

    const response = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        text: 'retry me',
        messageId: 'msg_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.identifier).toBe('conv_original0001');
    expect(body.data.messageId).toBe('msg_abcdefghijkl');
    expect(processMessage).not.toHaveBeenCalled();
  });

  it('returns 409 when claimInbound is in progress', async () => {
    const { adapter, processMessage } = await createAdapter(
      createConfig({
        claimInbound: async () => ({
          outcome: 'in_progress',
          conversationId: 'conv_original0001',
        }),
      })
    );

    const response = await adapter.handleWebhook(
      jsonRequest({ agentId: 'a', text: 'retry me', messageId: 'msg_abcdefghijkl' }),
      { verifiedSession: SESSION }
    );

    expect(response.status).toBe(409);
    expect(processMessage).not.toHaveBeenCalled();
  });

  it('returns 503 when claimInbound is unavailable', async () => {
    const { adapter, processMessage } = await createAdapter(
      createConfig({
        claimInbound: async () => ({ outcome: 'unavailable' }),
      })
    );

    const response = await adapter.handleWebhook(
      jsonRequest({ agentId: 'a', text: 'retry me', messageId: 'msg_abcdefghijkl' }),
      { verifiedSession: SESSION }
    );

    expect(response.status).toBe(503);
    expect(processMessage).not.toHaveBeenCalled();
  });

  it('releases the inbound claim when processMessage throws', async () => {
    const releaseInbound = vi.fn(async () => undefined);
    const completeInbound = vi.fn(async () => undefined);
    const { adapter, processMessage } = await createAdapter(
      createConfig({
        claimInbound: async () => ({
          outcome: 'acquired' as const,
          conversationId: 'conv_new000000001',
          claimToken: 'claim-token-1',
        }),
        releaseInbound,
        completeInbound,
      })
    );
    processMessage.mockRejectedValueOnce(new Error('dispatch failed'));

    await expect(
      adapter.handleWebhook(jsonRequest({ agentId: 'a', text: 'retry me', messageId: 'msg_abcdefghijkl' }), {
        verifiedSession: SESSION,
      })
    ).rejects.toThrow('dispatch failed');
    expect(releaseInbound).toHaveBeenCalledWith({
      session: SESSION,
      key: 'msg_abcdefghijkl',
      conversationId: expect.any(String),
      claimToken: 'claim-token-1',
    });
    expect(completeInbound).not.toHaveBeenCalled();
  });

  it('completes the inbound claim after a successful message dispatch', async () => {
    const completeInbound = vi.fn(async () => undefined);
    const { adapter } = await createAdapter(
      createConfig({
        claimInbound: async () => ({
          outcome: 'acquired' as const,
          conversationId: 'conv_new000000001',
          claimToken: 'claim-token-1',
        }),
        completeInbound,
      })
    );

    await adapter.handleWebhook(jsonRequest({ agentId: 'a', text: 'retry me', messageId: 'msg_abcdefghijkl' }), {
      verifiedSession: SESSION,
    });

    expect(completeInbound).toHaveBeenCalledWith({
      session: SESSION,
      key: 'msg_abcdefghijkl',
      conversationId: expect.any(String),
      claimToken: 'claim-token-1',
      messageId: 'msg_abcdefghijkl',
    });
  });

  it('completes the inbound claim after a successful action dispatch', async () => {
    const completeInbound = vi.fn(async () => undefined);
    const { adapter } = await createAdapter(
      createConfig({
        authorizeResume: async () => true,
        claimInbound: async () => ({
          outcome: 'acquired' as const,
          conversationId: 'conv_abcdefghijkl',
          claimToken: 'claim-token-2',
        }),
        completeInbound,
      })
    );

    await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        actionId: 'tool-approval:approve:tc1',
        sourceMessageId: 'act_card0000001',
        conversationIdentifier: 'conv_abcdefghijkl',
        idempotencyKey: 'idem_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );

    expect(completeInbound).toHaveBeenCalledWith({
      session: SESSION,
      key: 'idem_abcdefghijkl',
      conversationId: 'conv_abcdefghijkl',
      claimToken: 'claim-token-2',
    });
  });

  it('rejects an invalid action idempotency key', async () => {
    const { adapter, processAction } = await createAdapter(
      createConfig({
        authorizeResume: async () => true,
      })
    );

    const response = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        actionId: 'topic-billing',
        sourceMessageId: 'act_card0000001',
        idempotencyKey: 'not-an-idem-key',
        conversationIdentifier: 'conv_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );

    expect(response.status).toBe(400);
    expect(processAction).not.toHaveBeenCalled();
  });

  it('acks a duplicate action without re-dispatching when claimInbound is duplicate', async () => {
    const claimInbound = vi.fn(async () => ({
      outcome: 'duplicate' as const,
      conversationId: 'conv_abcdefghijkl',
    }));
    const { adapter, processAction } = await createAdapter(
      createConfig({
        authorizeResume: async () => true,
        claimInbound,
      })
    );

    const response = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        actionId: 'tool-approval:approve:tc1',
        sourceMessageId: 'act_card0000001',
        idempotencyKey: 'idem_abcdefghijkl',
        conversationIdentifier: 'conv_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.identifier).toBe('conv_abcdefghijkl');
    expect(processAction).not.toHaveBeenCalled();
    expect(claimInbound).toHaveBeenCalledWith({
      session: SESSION,
      key: 'idem_abcdefghijkl',
      conversationId: 'conv_abcdefghijkl',
    });
  });

  it('resumes with conversationIdentifier when authorizeResume allows', async () => {
    const authorizeResume = vi.fn(async () => true);
    const { adapter, processMessage } = await createAdapter(createConfig({ authorizeResume }));

    const response = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        text: 'follow up',
        conversationIdentifier: 'conv_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.identifier).toBe('conv_abcdefghijkl');
    expect(authorizeResume).toHaveBeenCalledWith({
      conversationId: 'conv_abcdefghijkl',
      session: SESSION,
    });
    expect(processMessage.mock.calls[0]?.[1]).toBe('web_chat:conv_abcdefghijkl');
  });

  it('resumes with id alias when authorizeResume allows', async () => {
    const { adapter, processMessage } = await createAdapter(createConfig({ authorizeResume: async () => true }));

    const response = await adapter.handleWebhook(
      jsonRequest({ agentId: 'a', text: 'follow up', id: 'conv_abcdefghijkl' }),
      { verifiedSession: SESSION }
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data.identifier).toBe('conv_abcdefghijkl');
    expect(processMessage.mock.calls[0]?.[1]).toBe('web_chat:conv_abcdefghijkl');
  });

  it('returns 404 when authorizeResume denies resume', async () => {
    const { adapter, processMessage } = await createAdapter(createConfig({ authorizeResume: async () => false }));

    const response = await adapter.handleWebhook(
      jsonRequest({ agentId: 'a', text: 'nope', conversationIdentifier: 'conv_abcdefghijkl' }),
      { verifiedSession: SESSION }
    );

    expect(response.status).toBe(404);
    expect(processMessage).not.toHaveBeenCalled();
  });

  it('returns 404 when resume id is present but authorizeResume is not configured', async () => {
    const { adapter, processMessage } = await createAdapter();

    const response = await adapter.handleWebhook(jsonRequest({ agentId: 'a', text: 'nope', id: 'conv_abcdefghijkl' }), {
      verifiedSession: SESSION,
    });

    expect(response.status).toBe(404);
    expect(processMessage).not.toHaveBeenCalled();
  });

  it('sanitizes metadata on the action raw payload', async () => {
    const { adapter, processAction } = await createAdapter(createConfig({ authorizeResume: async () => true }));

    await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        actionId: 'tool-approval:approve:tc1',
        sourceMessageId: 'act_card0000001',
        value: 'Approve once',
        conversationIdentifier: 'conv_abcdefghijkl',
        metadata: JSON.parse('{"__proto__":{"polluted":true},"keep":"x","nested":{"a":1}}'),
      }),
      { verifiedSession: SESSION }
    );

    const raw = processAction.mock.calls[0]?.[0].raw;
    expect(raw.metadata).toEqual(
      sanitizeMessageMetadata(JSON.parse('{"__proto__":{"polluted":true},"keep":"x","nested":{"a":1}}'))
    );
    expect(Object.prototype.hasOwnProperty.call(raw.metadata ?? {}, '__proto__')).toBe(false);
  });

  describe('contextVerified', () => {
    const ACTION_BODY = {
      agentId: 'a',
      actionId: 'tool-approval:approve:tc1',
      conversationIdentifier: 'conv_abcdefghijkl',
    };

    it("stamps the session's contextVerified on the message raw, never the client's", async () => {
      const token = await createAdapter();
      const unsigned = await createAdapter();

      await token.adapter.handleWebhook(jsonRequest({ agentId: 'a', text: 'hi', contextVerified: false }), {
        verifiedSession: TOKEN_SESSION,
      });
      await unsigned.adapter.handleWebhook(jsonRequest({ agentId: 'a', text: 'hi', contextVerified: true }), {
        verifiedSession: SESSION,
      });

      expect(token.processMessage.mock.calls[0][2].raw.contextVerified).toBe(true);
      expect(unsigned.processMessage.mock.calls[0][2].raw.contextVerified).toBe(false);
    });

    it("stamps the session's contextVerified on the action raw over the client's", async () => {
      const token = await createAdapter(createConfig({ authorizeResume: async () => true }));
      const unsigned = await createAdapter(createConfig({ authorizeResume: async () => true }));

      await token.adapter.handleWebhook(jsonRequest({ ...ACTION_BODY, contextVerified: false }), {
        verifiedSession: TOKEN_SESSION,
      });
      const response = await unsigned.adapter.handleWebhook(jsonRequest({ ...ACTION_BODY, contextVerified: true }), {
        verifiedSession: SESSION,
      });

      expect(response.status).toBe(200);
      expect(token.processAction.mock.calls[0]?.[0].raw.contextVerified).toBe(true);
      expect(unsigned.processAction.mock.calls[0]?.[0].raw.contextVerified).toBe(false);
    });
  });

  it('dispatches processAction then returns 200 for actionId ingress', async () => {
    const authorizeResume = vi.fn(async () => true);
    const { adapter, processMessage, processAction } = await createAdapter(createConfig({ authorizeResume }));

    const response = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        actionId: 'tool-approval:approve:tc1',
        sourceMessageId: 'act_card0000001',
        value: 'Approve once',
        conversationIdentifier: 'conv_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.identifier).toBe('conv_abcdefghijkl');
    expect(processMessage).not.toHaveBeenCalled();
    expect(processAction).toHaveBeenCalledOnce();
    expect(processAction.mock.calls[0]?.[0]).toMatchObject({
      actionId: 'tool-approval:approve:tc1',
      messageId: 'act_card0000001',
      value: 'Approve once',
      threadId: 'web_chat:conv_abcdefghijkl',
      user: { userId: 'sub_1' },
    });
  });

  it('returns 400 when actionId is missing conversationIdentifier or non-approval sourceMessageId', async () => {
    const { adapter, processAction } = await createAdapter(createConfig({ authorizeResume: async () => true }));

    const missingConv = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        actionId: 'some-button-id',
        sourceMessageId: 'act_card0000001',
      }),
      { verifiedSession: SESSION }
    );
    const missingSource = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        actionId: 'some-button-id',
        conversationIdentifier: 'conv_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );

    expect(missingConv.status).toBe(400);
    expect(missingSource.status).toBe(400);
    expect(processAction).not.toHaveBeenCalled();
  });

  it('dispatches approval actionId without sourceMessageId', async () => {
    const { adapter, processAction } = await createAdapter(createConfig({ authorizeResume: async () => true }));

    const response = await adapter.handleWebhook(
      jsonRequest({
        agentId: 'a',
        actionId: 'tool-approval:approve:tc1',
        conversationIdentifier: 'conv_abcdefghijkl',
      }),
      { verifiedSession: SESSION }
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.identifier).toBe('conv_abcdefghijkl');
    expect(processAction).toHaveBeenCalledOnce();
    expect(processAction.mock.calls[0]?.[0]).toMatchObject({
      actionId: 'tool-approval:approve:tc1',
      messageId: '',
      threadId: 'web_chat:conv_abcdefghijkl',
    });
  });

  it('postMessage delegates to deliverMessage without inventing mongo semantics', async () => {
    const config = createConfig();
    const { adapter } = await createAdapter(config);

    const sent = await adapter.postMessage('web_chat:conv_abcdefghijkl', { markdown: 'Agent hi' });

    expect(config.deliverMessage).toHaveBeenCalledWith({
      threadId: 'web_chat:conv_abcdefghijkl',
      content: 'Agent hi',
      richContent: undefined,
    });
    expect(sent.id).toBe('act_delivered1ab');
  });

  it('postMessage extracts plain text from bare CardElement posts', async () => {
    const config = createConfig();
    const { adapter } = await createAdapter(config);

    await adapter.postMessage('web_chat:conv_abcdefghijkl', {
      type: 'card',
      children: [{ type: 'text', content: 'Upgrade your plan to activate it.' }],
    } as never);

    expect(config.deliverMessage).toHaveBeenCalledWith({
      threadId: 'web_chat:conv_abcdefghijkl',
      content: 'Upgrade your plan to activate it.',
      richContent: {
        card: {
          type: 'card',
          children: [{ type: 'text', content: 'Upgrade your plan to activate it.' }],
        },
      },
    });
  });

  it('postMessage includes link children in the plain-text fallback', async () => {
    const config = createConfig();
    const { adapter } = await createAdapter(config);

    await adapter.postMessage('web_chat:conv_abcdefghijkl', {
      type: 'card',
      children: [
        { type: 'text', content: 'See the release notes.' },
        { type: 'link', label: 'Release notes', url: 'https://novu.co/notes' },
      ],
    } as never);

    expect(config.deliverMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'See the release notes.\nRelease notes (https://novu.co/notes)',
      })
    );
  });

  it('editMessage and deleteMessage delegate to injected callbacks', async () => {
    const config = createConfig();
    const { adapter } = await createAdapter(config);

    await adapter.editMessage('web_chat:conv_abcdefghijkl', 'act_message0001', { markdown: 'edited' });
    await adapter.deleteMessage('web_chat:conv_abcdefghijkl', 'act_message0001');

    expect(config.editMessage).toHaveBeenCalledWith({
      threadId: 'web_chat:conv_abcdefghijkl',
      messageId: 'act_message0001',
      content: 'edited',
      richContent: undefined,
    });
    expect(config.deleteMessage).toHaveBeenCalledWith({
      threadId: 'web_chat:conv_abcdefghijkl',
      messageId: 'act_message0001',
    });
  });

  it('stream forwards only text to streamMessage and returns the full text on the streamed message', async () => {
    const received: string[] = [];
    const config = createConfig({
      streamMessage: vi.fn(async ({ threadId, textStream }) => {
        for await (const text of textStream) received.push(text);

        return { id: 'act_streamed1ab', threadId };
      }),
    });
    const { adapter } = await createAdapter(config);

    async function* chunks() {
      yield 'Checking';
      yield { type: 'task_update' as const, id: 't1', title: 'Look up order', status: 'in_progress' as const };
      yield { type: 'markdown_text' as const, text: ' your order' };
      yield '';
      yield '.';
    }
    const sent = await adapter.stream('web_chat:conv_abcdefghijkl', chunks());

    expect(received).toEqual(['Checking', ' your order', '.']);
    expect(sent).toMatchObject({
      id: 'act_streamed1ab',
      threadId: 'web_chat:conv_abcdefghijkl',
      raw: { text: 'Checking your order.' },
    });
  });

  it('declares history off, thread lock scope, and typing via injected callback', async () => {
    const config = createConfig();
    const { adapter } = await createAdapter(config);

    expect(adapter.persistMessageHistory).toBe(false);
    expect(adapter.persistThreadHistory).toBe(false);
    expect(adapter.lockScope).toBe('thread');
    await adapter.startTyping('web_chat:conv_abcdefghijkl', 'Thinking...');
    expect(config.startTyping).toHaveBeenCalledWith({
      threadId: 'web_chat:conv_abcdefghijkl',
      status: 'Thinking...',
    });
    expect(adapter.encodeThreadId({ conversationId: 'conv_abcdefghijkl' })).toBe('web_chat:conv_abcdefghijkl');
    expect(adapter.decodeThreadId('web_chat:conv_abcdefghijkl')).toEqual({ conversationId: 'conv_abcdefghijkl' });
  });

  it('declares supportsClientMessageIds and forwards an embedded messageId to deliverMessage', async () => {
    const config = createConfig();
    const { adapter } = await createAdapter(config);

    expect(adapter.supportsClientMessageIds).toBe(true);

    const sent = await adapter.postMessage('web_chat:conv_abcdefghijkl', {
      markdown: 'Agent hi',
      messageId: 'msg_fromruntime1',
    } as never);

    expect(config.deliverMessage).toHaveBeenCalledWith({
      threadId: 'web_chat:conv_abcdefghijkl',
      content: 'Agent hi',
      richContent: undefined,
      messageId: 'msg_fromruntime1',
    });
    // The delivery callback owns the final id (hint honored or minted).
    expect(sent.id).toBe('act_delivered1ab');
  });

  it('stopTyping delegates to startTyping callback without a status', async () => {
    const config = createConfig();
    const { adapter } = await createAdapter(config);

    await adapter.stopTyping('web_chat:conv_abcdefghijkl');

    expect(config.startTyping).toHaveBeenCalledWith({ threadId: 'web_chat:conv_abcdefghijkl' });
  });

  describe('per-message metadata', () => {
    async function rawMetadataFor(metadata: unknown) {
      const { adapter, processMessage } = await createAdapter();
      const response = await adapter.handleWebhook(jsonRequest({ agentId: 'a', text: 'hi', metadata }), {
        verifiedSession: SESSION,
      });
      expect(response.status).toBe(201);

      return (processMessage.mock.calls[0][2] as { raw: { metadata?: Record<string, unknown> } }).raw.metadata;
    }

    it('forwards sanitized scalar metadata on the raw message', async () => {
      const metadata = await rawMetadataFor({ workflowId: 'wf_1', stepId: 's1', n: 2, ok: true, none: null });

      expect(metadata).toEqual({ workflowId: 'wf_1', stepId: 's1', n: 2, ok: true, none: null });
    });

    it('drops non-scalar values, long keys and oversized strings', async () => {
      const metadata = await rawMetadataFor({
        keep: 'x',
        nested: { a: 1 },
        list: [1],
        long: 'a'.repeat(513),
        ['k'.repeat(65)]: 'v',
      });

      expect(metadata).toEqual({ keep: 'x' });
    });

    it('ignores a __proto__ key instead of reassigning the prototype', () => {
      const direct = sanitizeMessageMetadata(JSON.parse('{"__proto__":null,"keep":"x"}'));

      expect(Object.getPrototypeOf(direct)).toBe(Object.prototype);
      expect(direct).toEqual({ keep: 'x' });
    });

    it('caps metadata at 20 keys', async () => {
      const input = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i]));
      const metadata = await rawMetadataFor(input);

      expect(Object.keys(metadata ?? {})).toHaveLength(20);
    });

    it('omits metadata when it is not a plain object or ends up empty', async () => {
      expect(await rawMetadataFor('str')).toBeUndefined();
      expect(await rawMetadataFor([1, 2])).toBeUndefined();
      expect(await rawMetadataFor(null)).toBeUndefined();
      expect(await rawMetadataFor({ nested: {} })).toBeUndefined();
      expect(await rawMetadataFor(undefined)).toBeUndefined();
    });
  });
});
