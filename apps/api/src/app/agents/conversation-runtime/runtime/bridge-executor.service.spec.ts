import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { bridgeSigningScope, clearAcceptedSigningKeys, runWithAuditRequest } from '@novu/application-generic';
import { verifyNovuSignature } from '@novu/bridge-signature';
import { AgentEventEnum, HttpHeaderKeysEnum } from '@novu/framework/internal';
import * as safeOutboundHttp from '@novu/shared/utils/safe-outbound-http';
import * as ssrfUrlValidation from '@novu/shared/utils/ssrf-url-validation';
import { expect } from 'chai';
import sinon from 'sinon';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { esmImport } from '../../shared/util/esm-import';
import { resolveInboundReplyTo } from '../ingress/workflow-origin.helpers';
import { BridgeExecutorService } from './bridge-executor.service';

describe('BridgeExecutorService', () => {
  function makeLogger() {
    return {
      warn: sinon.stub(),
      error: sinon.stub(),
      debug: sinon.stub(),
      info: sinon.stub(),
      setContext: sinon.stub(),
    };
  }

  function makeService(overrides: { attachmentStorage?: { signRead: sinon.SinonStub }; secretKeys?: string[] } = {}) {
    const logger = makeLogger();
    const attachmentStorage = overrides.attachmentStorage ?? { signRead: sinon.stub().resolves('https://signed/read') };
    const conversationService = { listForView: sinon.stub().resolves({ data: [], hasMore: false }) };
    const turnAbortStore = {
      setActiveTurn: sinon.stub().resolves(),
      markBridgeHandlesOnAbort: sinon.stub().resolves(),
    };

    const getDecryptedSecretKey = { executeAll: sinon.stub().resolves(overrides.secretKeys ?? []) };

    const service = new BridgeExecutorService(
      getDecryptedSecretKey as any,
      logger as any,
      attachmentStorage as any,
      conversationService as any,
      turnAbortStore as any
    );

    return { service, logger, attachmentStorage, conversationService, turnAbortStore };
  }

  function makeExecutionParams() {
    return {
      event: AgentEventEnum.ON_MESSAGE,
      config: {
        agentIdentifier: 'agent-1',
        organizationId: 'org-1',
        environmentId: 'env-1',
        integrationIdentifier: 'integration-1',
        platform: 'slack',
      },
      conversation: {
        _id: 'conv-1',
        identifier: 'conv-identifier',
        status: 'active',
        metadata: {},
        messageCount: 0,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        lastActivityAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      subscriber: null,
      message: null,
      platformContext: {},
    };
  }

  function makeActivity(overrides: Record<string, unknown> = {}) {
    return {
      _id: 'activity-id',
      _organizationId: 'org',
      _environmentId: 'env',
      _conversationId: 'conv',
      ...overrides,
    };
  }

  function makeMessage() {
    return {
      id: 'message-id',
      text: 'hello',
      author: {
        userId: 'user-id',
        fullName: 'User',
        userName: 'user',
        isBot: false,
      },
      metadata: {
        dateSent: new Date('2026-01-01T00:00:00.000Z'),
      },
    };
  }

  describe('resolveBridgeUrl', () => {
    function resolve(
      config: Record<string, unknown>,
      bridgeUrlOverride?: string
    ): { url: string | null; logger: ReturnType<typeof makeLogger> } {
      const { service, logger } = makeService();
      const target = (service as any).resolveBridgeUrl(config, 'agent-1', AgentEventEnum.ON_MESSAGE, bridgeUrlOverride);

      return { url: target ? target.url.toString() : null, logger };
    }

    it('uses the agent default bridge URL when no override or dev bridge is set', () => {
      const { url } = resolve({ bridgeUrl: 'https://agent-default.example.com/api/novu' });

      expect(url).to.be.a('string');
      const parsed = new URL(url as string);
      expect(parsed.origin + parsed.pathname).to.equal('https://agent-default.example.com/api/novu');
      expect(parsed.searchParams.get('action')).to.equal('agent-event');
      expect(parsed.searchParams.get('agentId')).to.equal('agent-1');
    });

    it('prefers the per-context override over the agent default', () => {
      const { url, logger } = resolve(
        { bridgeUrl: 'https://agent-default.example.com/api/novu' },
        'https://tenant-acme.example.com/api/novu'
      );

      expect(new URL(url as string).host).to.equal('tenant-acme.example.com');
      expect(logger.info.calledOnce, 'logs when an override is applied').to.equal(true);
    });

    it('prefers the active dev bridge over the context override', () => {
      const { url } = resolve(
        {
          bridgeUrl: 'https://agent-default.example.com/api/novu',
          devBridgeActive: true,
          devBridgeUrl: 'https://dev.example.com/api/novu',
        },
        'https://tenant-acme.example.com/api/novu'
      );

      expect(new URL(url as string).host).to.equal('dev.example.com');
    });

    it('falls back to the context override when a dev bridge URL exists but is inactive', () => {
      const { url } = resolve(
        {
          bridgeUrl: 'https://agent-default.example.com/api/novu',
          devBridgeActive: false,
          devBridgeUrl: 'https://dev.example.com/api/novu',
        },
        'https://tenant-acme.example.com/api/novu'
      );

      expect(new URL(url as string).host).to.equal('tenant-acme.example.com');
    });

    it('returns null when neither an override nor an agent bridge URL is configured', () => {
      const { url, logger } = resolve({});

      expect(url).to.equal(null);
      expect(logger.warn.calledOnce).to.equal(true);
    });
  });

  describe('buildPayload', () => {
    it('should include eventsUrl on every bridge payload', async () => {
      const { service } = makeService();

      const payload = await (service as any).buildPayload(makeExecutionParams());

      expect(payload.eventsUrl).to.match(/\/v1\/agents\/events\/ingest$/);
      expect(payload.replyUrl).to.match(/\/v1\/agents\/agent-1\/reply$/);
      expect(payload.eventsUrl.replace(/\/v1\/agents\/events\/ingest$/, '')).to.equal(
        payload.replyUrl.replace(/\/v1\/agents\/agent-1\/reply$/, '')
      );
    });

    it('sends the conversation title so the agent can tell whether to rename it', async () => {
      const { service } = makeService();
      const params = makeExecutionParams();

      const payload = await (service as any).buildPayload({
        ...params,
        conversation: { ...params.conversation, title: 'Welcome email flow' },
      });

      expect(payload.conversation.title).to.equal('Welcome email flow');
    });

    describe('reply origin scheme', () => {
      let originalEnv: NodeJS.ProcessEnv;

      beforeEach(() => {
        originalEnv = { ...process.env };
        delete process.env.AGENT_API_HOSTNAME;
        delete process.env.NOVU_TLS_ENABLED;
        process.env.PORT = '3000';
        process.env.API_ROOT_URL = 'https://api.novu.localhost';
      });

      afterEach(() => {
        process.env = originalEnv;
      });

      async function replyOrigin() {
        const { service } = makeService();
        const payload = await (service as any).buildPayload(makeExecutionParams());

        return payload.replyUrl.replace('/v1/agents/agent-1/reply', '');
      }

      it('downgrades a loopback HTTPS root URL to plain HTTP when TLS is off', async () => {
        expect(await replyOrigin()).to.equal('http://localhost:3000');
      });

      it('keeps the HTTPS origin when TLS is on, since there is no plain-HTTP port to reach', async () => {
        process.env.NOVU_TLS_ENABLED = 'true';

        expect(await replyOrigin()).to.equal('https://api.novu.localhost');
      });

      it('still honours an explicit AGENT_API_HOSTNAME when TLS is on', async () => {
        process.env.NOVU_TLS_ENABLED = 'true';
        process.env.AGENT_API_HOSTNAME = 'https://agents.example.com';

        expect(await replyOrigin()).to.equal('https://agents.example.com');
      });
    });

    it('forwards the stopped turn on onAbort and keys its delivery by that turn', async () => {
      const { service } = makeService();

      const payload = await (service as any).buildPayload({
        ...makeExecutionParams(),
        event: AgentEventEnum.ON_ABORT,
        abortedTurn: { turnId: 'conv-1:msg-1', platformMessageId: 'msg-1' },
      });

      expect(payload.abortedTurn).to.deep.equal({ turnId: 'conv-1:msg-1', platformMessageId: 'msg-1' });
      expect(payload.deliveryId).to.equal(`conv-1:${AgentEventEnum.ON_ABORT}:conv-1:msg-1`);
    });

    it("keeps Novu's own record of the stopped turn off the wire", async () => {
      const { service } = makeService();

      const payload = await (service as any).buildPayload({
        ...makeExecutionParams(),
        event: AgentEventEnum.ON_ABORT,
        abortedTurn: { turnId: 'conv-1:msg-1', bridgeHandlesOnAbort: true },
      });

      expect(payload.abortedTurn).to.deep.equal({ turnId: 'conv-1:msg-1' });
    });

    it('sends no abortedTurn on other events', async () => {
      const { service } = makeService();

      const payload = await (service as any).buildPayload(makeExecutionParams());

      expect(payload).not.to.have.property('abortedTurn');
    });

    it('should map workflowOrigin onto notification for the bridge wire', async () => {
      const { service } = makeService();
      const workflowOrigin = {
        data: {
          notificationId: 'notif-1',
          workflowIdentifier: 'order-shipped',
          messageId: 'msg-1',
          platformMessageId: 'wamid.abc',
          sentAt: '2026-01-01T00:00:00.000Z',
          body: 'Your order ORD-1 shipped',
          payload: { orderId: 'ORD-1' },
          jobId: 'job-1',
        },
        source: 'existing' as const,
      };

      const payload = await (service as any).buildPayload({
        ...makeExecutionParams(),
        workflowOrigin,
      });

      expect(payload.notification).to.deep.equal({
        id: 'notif-1',
        workflowId: 'order-shipped',
        messageId: 'msg-1',
        platformMessageId: 'wamid.abc',
        sentAt: '2026-01-01T00:00:00.000Z',
        body: 'Your order ORD-1 shipped',
        payload: { orderId: 'ORD-1' },
      });
    });

    it('should send notification null when no workflow origin is present', async () => {
      const { service } = makeService();

      const payload = await (service as any).buildPayload(makeExecutionParams());

      expect(payload.notification).to.equal(null);
    });

    it('should map WhatsApp quote-reply onto message.replyTo', async () => {
      const { service } = makeService();

      const payload = await (service as any).buildPayload({
        ...makeExecutionParams(),
        config: {
          ...makeExecutionParams().config,
          platform: AgentPlatformEnum.WHATSAPP,
        },
        platformThreadId: 'whatsapp:+15551234567',
        message: {
          ...makeMessage(),
          raw: {
            message: {
              context: { id: 'wamid.quoted' },
            },
          },
        },
      });

      expect(payload.message?.replyTo).to.deep.equal({ messageId: 'wamid.quoted' });
    });

    it('should map Telegram quote-reply with chat-scoped message id', async () => {
      const { service } = makeService();

      const payload = await (service as any).buildPayload({
        ...makeExecutionParams(),
        config: {
          ...makeExecutionParams().config,
          platform: AgentPlatformEnum.TELEGRAM,
        },
        platformThreadId: 'telegram:777042',
        message: {
          ...makeMessage(),
          raw: {
            reply_to_message: { message_id: 42 },
          },
        },
      });

      expect(payload.message?.replyTo).to.deep.equal({ messageId: '777042:42' });
    });

    it('should omit Telegram replyTo when chat id cannot be resolved', () => {
      const replyTo = resolveInboundReplyTo(
        AgentPlatformEnum.TELEGRAM,
        {
          id: 'msg-1',
          text: 'reply',
          author: makeMessage().author,
          raw: { reply_to_message: { message_id: 42 } },
        } as any,
        'whatsapp:+15551234567'
      );

      expect(replyTo).to.equal(undefined);
    });
  });

  describe('execute', () => {
    const handlesOnAbortHeaders = {
      [HttpHeaderKeysEnum.NOVU_FRAMEWORK_AGENT_EVENTS]: 'onMessage,onMessageUpdated,onAction,onResolve,onAbort',
    };

    function stubDelivery(service: BridgeExecutorService, headers: Record<string, string> = {}) {
      (service as any).getDecryptedSecretKey = {
        execute: sinon.stub().resolves('secret'),
        executeAll: sinon.stub().resolves(['secret']),
      };
      sinon
        .stub(service as any, 'resolveBridgeUrl')
        .returns({ url: new URL('https://bridge.example.com'), signedParams: [] });
      sinon.stub(service as any, 'fireWithRetries').resolves({ headers, body: { resume: sinon.stub() } });
    }

    function flushDelivery(): Promise<void> {
      return new Promise((resolve) => {
        setImmediate(resolve);
      });
    }

    it('records the turn as the conversation active turn before calling the bridge', async () => {
      const { service, turnAbortStore } = makeService();
      stubDelivery(service);

      await service.execute({ ...makeExecutionParams(), message: makeMessage() } as any);

      expect(
        turnAbortStore.setActiveTurn.calledOnceWith('conv-1', {
          turnId: 'conv-1:message-id',
          platformMessageId: 'message-id',
        })
      ).to.equal(true);
    });

    it('never records onResolve or onAbort as the active turn', async () => {
      const { service, turnAbortStore } = makeService();
      stubDelivery(service, handlesOnAbortHeaders);

      await service.execute({ ...makeExecutionParams(), event: AgentEventEnum.ON_RESOLVE } as any);
      await service.execute({
        ...makeExecutionParams(),
        event: AgentEventEnum.ON_ABORT,
        abortedTurn: { turnId: 'conv-1:msg-1' },
      } as any);
      await flushDelivery();

      expect(turnAbortStore.setActiveTurn.called).to.equal(false);
      expect(turnAbortStore.markBridgeHandlesOnAbort.called).to.equal(false);
    });

    it('flags the active turn once the bridge answers listing onAbort among the events it handles', async () => {
      const { service, turnAbortStore } = makeService();
      stubDelivery(service, handlesOnAbortHeaders);

      await service.execute({ ...makeExecutionParams(), message: makeMessage() } as any);
      await flushDelivery();

      expect(turnAbortStore.markBridgeHandlesOnAbort.calledOnceWith('conv-1', 'conv-1:message-id')).to.equal(true);
    });

    it('leaves the turn unflagged for a bridge on a framework that predates onAbort', async () => {
      const withoutHeader = makeService();
      stubDelivery(withoutHeader.service);
      const withoutOnAbort = makeService();
      stubDelivery(withoutOnAbort.service, { [HttpHeaderKeysEnum.NOVU_FRAMEWORK_AGENT_EVENTS]: 'onMessage,onAction' });

      await withoutHeader.service.execute({ ...makeExecutionParams(), message: makeMessage() } as any);
      await withoutOnAbort.service.execute({ ...makeExecutionParams(), message: makeMessage() } as any);
      await flushDelivery();

      expect(withoutHeader.turnAbortStore.setActiveTurn.calledOnce).to.equal(true);
      expect(withoutHeader.turnAbortStore.markBridgeHandlesOnAbort.called).to.equal(false);
      expect(withoutOnAbort.turnAbortStore.markBridgeHandlesOnAbort.called).to.equal(false);
    });

    it('logs a bridge that fails to take onAbort as a warning, since the turn it follows is already stopped', async () => {
      const { service, logger } = makeService();
      (service as any).getDecryptedSecretKey = {
        execute: sinon.stub().resolves('secret'),
        executeAll: sinon.stub().resolves(['secret']),
      };
      sinon
        .stub(service as any, 'resolveBridgeUrl')
        .returns({ url: new URL('https://bridge.example.com'), signedParams: [] });
      sinon.stub(service as any, 'fireWithRetries').rejects(new Error('Bridge returned 503: Service Unavailable'));

      await service.execute({
        ...makeExecutionParams(),
        event: AgentEventEnum.ON_ABORT,
        abortedTurn: { turnId: 'conv-1:msg-1' },
      } as any);
      await new Promise((resolve) => setImmediate(resolve));

      expect(logger.warn.calledOnce).to.equal(true);
      expect(logger.error.called).to.equal(false);
    });
  });

  describe("the IP address and browser of the person's request, for Novu's own agents", () => {
    const NOVU_KEY = 'novu-own-secret-key';
    const fromTheBrowser = { ip: '198.51.100.7', userAgent: 'Mozilla/5.0' };
    const savedKeys = { internal: process.env.NOVU_INTERNAL_SECRET_KEY, alias: process.env.NOVU_SECRET_API_KEY };

    function restore(key: string, value: string | undefined): void {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }

    beforeEach(() => {
      process.env.NOVU_INTERNAL_SECRET_KEY = NOVU_KEY;
      delete process.env.NOVU_SECRET_API_KEY;
    });

    afterEach(() => {
      restore('NOVU_INTERNAL_SECRET_KEY', savedKeys.internal);
      restore('NOVU_SECRET_API_KEY', savedKeys.alias);
    });

    /** The turn `execute` sends from inside the person's request to the chat, signed with `secretKeys`. */
    async function sentTurn(overrides: Record<string, unknown> = {}, secretKeys = [NOVU_KEY]) {
      const { service } = makeService();
      (service as any).getDecryptedSecretKey = { executeAll: sinon.stub().resolves(secretKeys) };
      sinon
        .stub(service as any, 'resolveBridgeUrl')
        .returns({ url: new URL('https://api.novu.co/v1/bridge/novu'), signedParams: [] });
      const fire = sinon
        .stub(service as any, 'fireWithRetries')
        .resolves({ headers: {}, body: { resume: sinon.stub() } });
      const base = makeExecutionParams();
      const params = {
        ...base,
        message: makeMessage(),
        config: { ...base.config, platform: AgentPlatformEnum.WEB_CHAT },
        ...overrides,
      };

      await runWithAuditRequest(
        { headers: { 'user-agent': fromTheBrowser.userAgent } },
        () => fromTheBrowser.ip,
        () => service.execute(params as any)
      );

      return fire.firstCall.args[1];
    }

    it('sends them with a web-chat message or click to a bridge that verifies with Novu’s own key', async () => {
      expect((await sentTurn()).requestOrigin).to.deep.equal(fromTheBrowser);
      expect((await sentTurn({ event: AgentEventEnum.ON_ACTION })).requestOrigin).to.deep.equal(fromTheBrowser);

      process.env.NOVU_SECRET_API_KEY = 'alias-key';
      expect((await sentTurn({}, ['alias-key'])).requestOrigin).to.deep.equal(fromTheBrowser);
    });

    it("never sends them to another organization's agent", async () => {
      expect(await sentTurn({}, ['customer-secret-key'])).not.to.have.property('requestOrigin');
    });

    it("never sends a platform's webhook or Novu's own follow-up as the person's request", async () => {
      const base = makeExecutionParams();

      expect(await sentTurn({ config: { ...base.config, platform: AgentPlatformEnum.SLACK } })).not.to.have.property(
        'requestOrigin'
      );
      expect(await sentTurn({ event: AgentEventEnum.ON_RESOLVE, message: null })).not.to.have.property('requestOrigin');
    });

    it('sends nothing when no key is set for Novu’s own bridges', async () => {
      delete process.env.NOVU_INTERNAL_SECRET_KEY;

      expect(await sentTurn({}, [''])).not.to.have.property('requestOrigin');
    });
  });

  describe('fireWithRetries during a secret key rotation', () => {
    const bridgeUrl = 'https://93.184.216.34/api/novu';
    const payload = { deliveryId: 'conv-1:message-id', event: 'onMessage' } as any;
    let requestStub: sinon.SinonStub;
    let resolveStub: sinon.SinonStub;

    function firstSignatureMatches(header: string, secretKey: string): boolean {
      const parts = header.split(',');
      const timestamp = parts.find((part) => part.startsWith('t='))?.slice(2);
      const firstV1 = parts.find((part) => part.startsWith('v1='))?.slice(3);
      const expected = createHmac('sha256', secretKey)
        .update(`${timestamp}.${JSON.stringify(payload)}`)
        .digest('hex');

      return firstV1 === expected;
    }

    function respond(statusCode: number, body?: unknown) {
      return {
        statusCode,
        statusMessage: statusCode === 200 ? 'OK' : 'Unauthorized',
        headers: { 'content-type': 'application/json' },
        body: Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]),
      };
    }

    /** A bridge on an older SDK: checks only the first `v1`, plain 401 on a mismatch. */
    function bridgeOnKey(bridgeKey: string) {
      requestStub.callsFake(async (options: { headers: Record<string, string> }) =>
        firstSignatureMatches(options.headers[HttpHeaderKeysEnum.NOVU_SIGNATURE], bridgeKey)
          ? respond(200, { ok: true })
          : respond(401)
      );
    }

    function firstKeysSent(): string[] {
      return requestStub.getCalls().map((call) => {
        const header = call.args[0].headers[HttpHeaderKeysEnum.NOVU_SIGNATURE];

        return firstSignatureMatches(header, 'original-key') ? 'original-key' : 'rotated-key';
      });
    }

    beforeEach(() => {
      clearAcceptedSigningKeys();
      requestStub = sinon.stub(safeOutboundHttp, 'safeOutboundStreamRequest');
      resolveStub = sinon.stub(ssrfUrlValidation, 'resolvePublicAddresses').resolves(['93.184.216.34'] as any);
    });

    afterEach(() => {
      requestStub.restore();
      resolveStub.restore();
    });

    function fire(keys: string[]) {
      const { service } = makeService();
      sinon.stub(service as any, 'delay').resolves();

      return (service as any).fireWithRetries(
        { url: new URL(bridgeUrl), signedParams: [] },
        payload,
        keys,
        bridgeSigningScope('env-1', bridgeUrl),
        'agent-1',
        false
      );
    }

    it('puts the other key first on the retry after a 401 and remembers it', async () => {
      bridgeOnKey('rotated-key');

      const response = await fire(['original-key', 'rotated-key']);

      expect(response.statusCode).to.equal(200);
      expect(firstKeysSent()).to.deep.equal(['original-key', 'rotated-key']);

      requestStub.resetHistory();
      await fire(['original-key', 'rotated-key']);

      expect(firstKeysSent()).to.deep.equal(['rotated-key']);
    });

    it('sends one request when the bridge accepts the first signature', async () => {
      bridgeOnKey('original-key');

      await fire(['original-key', 'rotated-key']);

      expect(requestStub.callCount).to.equal(1);
    });

    it('keeps the same number of attempts when no key is accepted', async () => {
      bridgeOnKey('unknown-key');

      let thrown: unknown;
      try {
        await fire(['original-key', 'rotated-key']);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).to.be.instanceOf(Error);
      expect(requestStub.callCount).to.equal(3);
    });

    it('signs the agent event it sends so it verifies only for that agent, event and body', async () => {
      requestStub.callsFake(async () => respond(200, { ok: true }));
      const { service } = makeService();
      const target = (service as any).resolveBridgeUrl(
        { bridgeUrl: 'https://93.184.216.34/api/novu' },
        'agent-1',
        AgentEventEnum.ON_MESSAGE
      );
      const url = target.url.toString();

      await (service as any).fireWithRetries(
        target,
        payload,
        ['original-key'],
        bridgeSigningScope('env-1', url),
        'agent-1',
        false
      );

      const sent = requestStub.firstCall.args[0];
      const verifyAs = (request: { url: string; body: string }) =>
        verifyNovuSignature({
          header: sent.headers[HttpHeaderKeysEnum.NOVU_SIGNATURE],
          secretKeys: ['original-key'],
          request: { method: sent.method, url: new URL(request.url), body: request.body },
          requireV2: true,
        });

      expect(await verifyAs(sent)).to.deep.equal({ ok: true, version: 'v2' });
      expect(await verifyAs({ ...sent, url: url.replace('onMessage', 'onResolve') })).to.deep.equal({
        ok: false,
        reason: 'mismatch',
      });
      expect(await verifyAs({ ...sent, url: url.replace('agent-1', 'agent-2') })).to.deep.equal({
        ok: false,
        reason: 'mismatch',
      });
      expect(await verifyAs({ ...sent, body: JSON.stringify({ ...payload, event: 'onResolve' }) })).to.deep.equal({
        ok: false,
        reason: 'mismatch',
      });
    });

    it('keeps the key order on failures other than 401', async () => {
      requestStub.callsFake(async () => respond(503));

      try {
        await fire(['original-key', 'rotated-key']);
      } catch {
        // expected
      }

      expect(firstKeysSent()).to.deep.equal(['original-key', 'original-key', 'original-key']);
    });
  });

  describe('prepareSignedBridgeRequest', () => {
    it('signs the body it returns for the bridge URL it returns', async () => {
      const { service } = makeService({ secretKeys: ['original-key'] });
      const params = makeExecutionParams();
      params.config = { ...params.config, bridgeUrl: 'https://bridge.example.com/api/novu' } as any;

      const prepared = await service.prepareSignedBridgeRequest(params as any);
      const verifyAt = (url: string) =>
        verifyNovuSignature({
          header: prepared.signatureHeader,
          secretKeys: ['original-key'],
          request: { method: 'POST', url: new URL(url), body: prepared.body },
          requireV2: true,
        });

      expect(prepared.body).to.equal(JSON.stringify(prepared.payload));
      expect(await verifyAt(prepared.bridgeUrl)).to.deep.equal({ ok: true, version: 'v2' });
      expect(await verifyAt(prepared.bridgeUrl.replace('agent-event', 'execute'))).to.deep.equal({
        ok: false,
        reason: 'mismatch',
      });
    });
  });

  describe('mapRichContentForBridge', () => {
    it('should omit an attachment when signing fails without throwing', async () => {
      const { service, logger } = makeService({
        attachmentStorage: { signRead: sinon.stub().rejects(new Error('storage unavailable')) },
      });

      const result = await (service as any).mapRichContentForBridge(
        {
          attachments: [
            {
              type: 'image',
              storageKey: 'org/env/agents/conv/message/0-image.png',
              name: 'image.png',
              mimeType: 'image/png',
              size: 123,
            },
          ],
        },
        makeActivity()
      );

      expect(result).to.deep.equal({ attachments: [] });
      expect(logger.warn.calledOnce).to.equal(true);
    });

    it('should omit an attachment when storageKey is outside the activity namespace', async () => {
      const { service, logger, attachmentStorage } = makeService();

      const result = await (service as any).mapRichContentForBridge(
        {
          attachments: [
            {
              type: 'image',
              storageKey: 'other-org/env/agents/conv/message/0-image.png',
              name: 'image.png',
              mimeType: 'image/png',
              size: 123,
            },
          ],
        },
        makeActivity()
      );

      expect(result).to.deep.equal({ attachments: [] });
      expect(attachmentStorage.signRead.called).to.equal(false);
      expect(logger.warn.calledWithMatch({ expectedPrefix: 'org/env/agents/conv/' })).to.equal(true);
    });

    it('should omit malformed attachment entries without throwing', async () => {
      const { service, logger, attachmentStorage } = makeService();

      const result = await (service as any).mapRichContentForBridge(
        {
          attachments: [null, 'bad-entry'],
        },
        makeActivity()
      );

      expect(result).to.deep.equal({ attachments: [] });
      expect(attachmentStorage.signRead.called).to.equal(false);
      expect(logger.warn.callCount).to.equal(2);
    });

    it('should limit concurrent history attachment signing', async () => {
      let active = 0;
      let maxActive = 0;
      const { service, attachmentStorage } = makeService({
        attachmentStorage: {
          signRead: sinon.stub().callsFake(async () => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise((resolve) => setTimeout(resolve, 5));
            active -= 1;

            return 'https://signed/read';
          }),
        },
      });

      await (service as any).mapRichContentForBridge(
        {
          attachments: Array.from({ length: 10 }, (_, index) => ({
            type: 'image',
            storageKey: `org/env/agents/conv/message/${index}-image.png`,
          })),
        },
        makeActivity()
      );

      expect(maxActive).to.be.at.most(4);
      expect(attachmentStorage.signRead.callCount).to.equal(10);
    });

    it('should not multiply attachment signing concurrency across history entries', async () => {
      let active = 0;
      let maxActive = 0;
      const { service, attachmentStorage } = makeService({
        attachmentStorage: {
          signRead: sinon.stub().callsFake(async () => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise((resolve) => setTimeout(resolve, 5));
            active -= 1;

            return 'https://signed/read';
          }),
        },
      });

      await (service as any).mapHistory([
        makeActivity({
          _id: 'activity-1',
          richContent: {
            attachments: Array.from({ length: 10 }, (_, index) => ({
              type: 'image',
              storageKey: `org/env/agents/conv/message-a/${index}-image.png`,
            })),
          },
        }),
        makeActivity({
          _id: 'activity-2',
          richContent: {
            attachments: Array.from({ length: 10 }, (_, index) => ({
              type: 'image',
              storageKey: `org/env/agents/conv/message-b/${index}-image.png`,
            })),
          },
        }),
      ]);

      expect(maxActive).to.be.at.most(4);
      expect(attachmentStorage.signRead.callCount).to.equal(20);
    });
  });

  describe('mapMessage', () => {
    /** Real `@chat-adapter/slack` parsing; only the Slack `users.info` lookup is stubbed. */
    async function parseSlackEvent(event: Record<string, unknown>) {
      const { SlackAdapter } = await esmImport('@chat-adapter/slack');
      const adapter = new SlackAdapter({ signingSecret: 'test-secret', botToken: 'xoxb-test', botUserId: 'UBOT' });
      sinon
        .stub(adapter, 'lookupUser')
        .callsFake(async (userId: string) => ({ displayName: userId, realName: userId }));

      return adapter.parseSlackMessage({ channel: 'C1', ts: '1767225600.000100', ...event }, 'slack:C1:');
    }

    it('should flag Slackbot notices from USLACK as system messages without an email', async () => {
      const { service } = makeService();
      const message = await parseSlackEvent({ user: 'USLACK', text: 'Reminder: standup in 5 minutes' });

      const mapped = await (service as any).mapMessage(message);

      expect(mapped.author.isSystem).to.equal(true);
      expect(mapped.author).to.not.have.property('email');
    });

    it('should omit markdown for plain prose so the brain never reads Markdown escapes', async () => {
      const { service } = makeService();
      const message = await parseSlackEvent({ user: 'UALICE', text: 'run deploy_prod_eu at 5 * 3 minutes [draft]' });

      const mapped = await (service as any).mapMessage(message);

      expect(mapped.text).to.equal('run deploy_prod_eu at 5 * 3 minutes [draft]');
      expect(mapped).to.not.have.property('markdown');
    });

    it('should send plain text only when the formatted AST cannot be rendered', async () => {
      const { service, logger } = makeService();

      const mapped = await (service as any).mapMessage({
        ...makeMessage(),
        formatted: { type: 'root', children: [{ type: 'not-a-markdown-node' }] },
      });

      expect(mapped.text).to.equal('hello');
      expect(mapped).to.not.have.property('markdown');
      expect(logger.warn.calledOnce).to.equal(true);
    });

    it('should forward web-chat per-message metadata and leave other platforms untouched', async () => {
      const { service } = makeService();
      const message = { ...makeMessage(), raw: { metadata: { workflowId: 'wf_1', stepId: 'step_1' } } };
      const signing = (platform: AgentPlatformEnum) => ({
        organizationId: 'org',
        environmentId: 'env',
        conversationId: 'conv',
        platform,
      });

      const webChat = await (service as any).mapMessage(message, undefined, signing(AgentPlatformEnum.WEB_CHAT));
      const slack = await (service as any).mapMessage(message, undefined, signing(AgentPlatformEnum.SLACK));
      const empty = await (service as any).mapMessage(
        { ...makeMessage(), raw: {} },
        undefined,
        signing(AgentPlatformEnum.WEB_CHAT)
      );

      expect(webChat.metadata).to.deep.equal({ workflowId: 'wf_1', stepId: 'step_1' });
      expect(slack).to.not.have.property('metadata');
      expect(empty).to.not.have.property('metadata');
    });

    it('should re-sign stored attachments instead of reusing stored urls', async () => {
      const { service, attachmentStorage } = makeService({
        attachmentStorage: { signRead: sinon.stub().resolves('https://fresh-signed/read') },
      });

      const result = await (service as any).mapMessage(
        makeMessage(),
        [
          {
            type: 'image',
            storageKey: 'org/env/agents/conv/message/0-image.png',
            url: 'https://stale-signed/read',
            name: 'image.png',
            mimeType: 'image/png',
            size: 123,
          },
        ],
        {
          organizationId: 'org',
          environmentId: 'env',
          conversationId: 'conv',
        }
      );

      expect(result.attachments).to.deep.equal([
        {
          type: 'image',
          url: 'https://fresh-signed/read',
          name: 'image.png',
          mimeType: 'image/png',
          size: 123,
        },
      ]);
      expect(attachmentStorage.signRead.calledOnceWithExactly('org/env/agents/conv/message/0-image.png')).to.equal(
        true
      );
    });

    it('should omit stored attachments that cannot be signed', async () => {
      const { service, logger } = makeService({
        attachmentStorage: { signRead: sinon.stub().rejects(new Error('sign failed')) },
      });

      const result = await (service as any).mapMessage(
        makeMessage(),
        [
          {
            type: 'image',
            storageKey: 'org/env/agents/conv/message/0-image.png',
            url: 'https://stale-signed/read',
          },
        ],
        {
          organizationId: 'org',
          environmentId: 'env',
          conversationId: 'conv',
        }
      );

      expect(result.attachments).to.deep.equal([]);
      expect(logger.warn.calledOnce).to.equal(true);
    });

    it('should limit concurrent stored attachment signing', async () => {
      let active = 0;
      let maxActive = 0;
      const { service, attachmentStorage } = makeService({
        attachmentStorage: {
          signRead: sinon.stub().callsFake(async () => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise((resolve) => setTimeout(resolve, 5));
            active -= 1;

            return 'https://fresh-signed/read';
          }),
        },
      });

      const result = await (service as any).mapMessage(
        makeMessage(),
        Array.from({ length: 10 }, (_, index) => ({
          type: 'image',
          storageKey: `org/env/agents/conv/message/${index}-image.png`,
        })),
        {
          organizationId: 'org',
          environmentId: 'env',
          conversationId: 'conv',
        }
      );

      expect(result.attachments).to.have.length(10);
      expect(maxActive).to.be.at.most(4);
      expect(attachmentStorage.signRead.callCount).to.equal(10);
    });
  });
});
