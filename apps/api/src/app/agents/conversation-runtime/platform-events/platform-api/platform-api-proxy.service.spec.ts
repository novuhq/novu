import { UnprocessableEntityException } from '@nestjs/common';
import { expect } from 'chai';
import sinon from 'sinon';
import { PlatformApiProxyService } from './platform-api-proxy.service';

const scope = {
  environmentId: 'env-1',
  organizationId: 'org-1',
  agentIdentifier: 'support',
  integrationIdentifier: 'slack-1',
};

describe('PlatformApiProxyService', () => {
  let fetchStub: sinon.SinonStub;
  let service: PlatformApiProxyService;
  let logger: { setContext: sinon.SinonStub; info: sinon.SinonStub; warn: sinon.SinonStub };

  beforeEach(() => {
    fetchStub = sinon.stub(globalThis, 'fetch');
    logger = { setContext: sinon.stub(), info: sinon.stub(), warn: sinon.stub() };
    service = new PlatformApiProxyService(
      logger as never,
      { findOne: sinon.stub().resolves({ _id: 'agent-1' }) } as never,
      { findOne: sinon.stub().resolves({ _id: 'int-1', providerId: 'slack' }) } as never,
      { findOne: sinon.stub().resolves({ _id: 'link-1' }) } as never,
      { resolveSlackBotToken: sinon.stub().resolves('xoxb-1') } as never,
      { isEnabled: sinon.stub().resolves(true) } as never
    );
  });

  afterEach(() => sinon.restore());

  const call = () => service.call(scope, { method: 'POST', path: '/chat.unfurl', body: { channel: 'C1' } });

  it('returns the platform status and body unchanged, with the bot token attached', async () => {
    fetchStub.resolves(
      new Response(JSON.stringify({ ok: false, error: 'cannot_unfurl_url' }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '9', 'x-slack-req-id': 'r1' },
      })
    );

    const result = await call();

    expect(result).to.deep.equal({
      status: 200,
      headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '9' },
      body: { ok: false, error: 'cannot_unfurl_url' },
    });
    const [url, init] = fetchStub.firstCall.args;
    expect(String(url)).to.equal('https://slack.com/api/chat.unfurl');
    expect(init.headers.Authorization).to.equal('Bearer xoxb-1');
  });

  it("logs Slack's ok flag and error code, and warns when the call failed inside a 200", async () => {
    fetchStub.resolves(
      new Response(JSON.stringify({ ok: false, error: 'cannot_unfurl_url' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    await call();

    expect(logger.info.called).to.equal(false);
    const [fields, message] = logger.warn.firstCall.args;
    expect(message).to.equal('Platform API call');
    expect(fields).to.include({ status: 200, platformOk: false, platformError: 'cannot_unfurl_url' });
  });

  it('logs a successful call at info', async () => {
    fetchStub.resolves(
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    );

    await call();

    expect(logger.warn.called).to.equal(false);
    expect(logger.info.firstCall.args[0]).to.include({ status: 200, platformOk: true });
  });

  it('stops reading a streamed body as soon as it passes 5 MB', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const pulled: number[] = [];
    const chunks = Array.from({ length: 50 }, () => chunk);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled.push(1);
        controller.enqueue(chunks[pulled.length - 1]);
      },
    });
    fetchStub.resolves(new Response(body, { status: 200 }));

    const error = await call().catch((err: unknown) => err);

    expect(error).to.be.instanceOf(UnprocessableEntityException);
    expect((error as Error).message).to.contain('larger than 5 MB');
    expect(pulled.length).to.be.lessThan(10);
  });

  it('keeps the platform status for the API Logs row when the body is too large', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
    });
    fetchStub.resolves(new Response(body, { status: 503 }));
    const info: { platformStatus?: number; timedOut?: boolean } = {};

    await service.call(scope, { method: 'POST', path: '/chat.unfurl', body: { channel: 'C1' } }, info).catch(() => {});

    expect(info).to.deep.include({ platformStatus: 503 });
    expect(info.timedOut).to.equal(undefined);
  });

  it('reports a body that stalls after the headers as a timeout', async () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    sinon.stub(AbortSignal, 'timeout').callsFake(() => realTimeout(50));
    fetchStub.callsFake(async (_url: unknown, init: RequestInit) => {
      // Like a real fetch body: headers arrived, the body stalls, and the abort errors the pending read.
      const stalled = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"ok":'));
          init.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
        },
      });

      return new Response(stalled, { status: 200 });
    });

    const error = await call().catch((err: unknown) => err);

    expect(error).to.be.instanceOf(UnprocessableEntityException);
    expect((error as Error).message).to.contain('did not answer in time');
  });
});
