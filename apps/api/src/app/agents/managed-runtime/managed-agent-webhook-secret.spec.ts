import { createHmac } from 'node:crypto';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect } from 'chai';
import type { Request, Response } from 'express';
import sinon from 'sinon';
import { ManagedAgentService } from './managed-agent.service';
import { ManagedAgentProviderFactory } from './managed-agent-provider-factory.service';

const ENV_KEYS = ['THALAMUS_WEBHOOK_SECRET', 'THALAMUS_CF_URL', 'THALAMUS_CF_API_KEY', 'AGENT_API_HOSTNAME'] as const;

function restoreEnv(original: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    if (original[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = original[key];
    }
  }
}

function makeLogger() {
  return { warn: sinon.stub(), error: sinon.stub(), debug: sinon.stub(), info: sinon.stub(), setContext: sinon.stub() };
}

function signed(secret: string, body: string): string {
  const timestamp = Math.floor(Date.now() / 1000);

  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

describe('ManagedAgentService.handleWebhook: THALAMUS_WEBHOOK_SECRET holds a list', () => {
  const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const body = JSON.stringify({
    sessionId: 'session-1',
    runId: 'run-1',
    turnId: 'turn-1',
    sequence: 1,
    metadata: {},
    event: { type: 'finish' },
  });
  let onFinish: sinon.SinonStub;
  let service: ManagedAgentService;

  beforeEach(() => {
    process.env.THALAMUS_WEBHOOK_SECRET = 'old,new';
    onFinish = sinon.stub().resolves();
    const eventHandler = { createHandlers: () => ({ onFinish }) };
    service = new ManagedAgentService(
      {} as never,
      {} as never,
      eventHandler as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      makeLogger() as never
    );
    service.onModuleInit();
  });

  afterEach(() => restoreEnv(originalEnv));

  async function deliver(signature: string) {
    const req = { rawBody: Buffer.from(body), body: JSON.parse(body), headers: { 'x-thalamus-signature': signature } };
    const res = {
      status: sinon.stub(),
      setHeader: sinon.stub(),
      send: sinon.stub(),
      end: sinon.stub(),
      json: sinon.stub(),
    };
    res.status.returns(res);
    await service.handleWebhook(req as unknown as Request, res as unknown as Response);

    return res.status.firstCall.args[0];
  }

  for (const secret of ['new', 'old']) {
    it(`accepts an event signed with "${secret}" and handles it once`, async () => {
      expect(await deliver(signed(secret, body))).to.equal(200);
      expect(onFinish.callCount).to.equal(1);
    });
  }

  for (const secret of ['other', 'old,new']) {
    it(`refuses an event signed with "${secret}"`, async () => {
      expect(await deliver(signed(secret, body))).to.equal(401);
      expect(onFinish.callCount).to.equal(0);
    });
  }

  for (const secret of ['old', 'new']) {
    it(`returns the failure of an event signed with "${secret}" as is, handled once`, async () => {
      onFinish.rejects(new Error('handler failed'));

      expect(await deliver(signed(secret, body))).to.equal(500);
      expect(onFinish.callCount).to.equal(1);
    });
  }
});

describe('ManagedAgentProviderFactory observer: THALAMUS_WEBHOOK_SECRET holds a list', () => {
  const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  let server: http.Server;
  let enqueued: { webhook?: { secret?: string } }[];

  beforeEach(async () => {
    enqueued = [];
    server = http.createServer((req, res) => {
      let data = '';
      req.on('data', (chunk) => {
        data += chunk;
      });
      req.on('end', () => {
        enqueued.push(JSON.parse(data));
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'active' }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    process.env.THALAMUS_CF_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.AGENT_API_HOSTNAME = 'https://api.example.test';
    process.env.THALAMUS_WEBHOOK_SECRET = 'old,new';
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    restoreEnv(originalEnv);
  });

  it('sends the first listed secret for the observer to sign events with', async () => {
    const factory = new ManagedAgentProviderFactory({} as never, {} as never, makeLogger() as never);
    const observer = factory.getObserver();

    await observer.enqueue({
      sessionId: 'session-1',
      runId: 'run-1',
      turnId: 'turn-1',
      provider: 'anthropic',
      request: { messages: [] },
      webhook: { ...observer.webhook, metadata: {} },
    } as never);

    expect(enqueued.map(({ webhook }) => webhook?.secret)).to.deep.equal(['old']);
  });
});
