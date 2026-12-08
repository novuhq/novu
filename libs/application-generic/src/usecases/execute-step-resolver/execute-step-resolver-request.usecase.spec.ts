import { createHmac } from 'node:crypto';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpQueryKeysEnum, PostActionEnum } from '@novu/framework/internal';
import { ResourceOriginEnum } from '@novu/shared';
import { expect } from 'chai';
import type { ExecuteBridgeRequestCommand } from '../execute-bridge-request/execute-bridge-request.command';
import { ExecuteStepResolverRequest } from './execute-step-resolver-request.usecase';

type Received = { signature: string; body: string };

const ENV_KEYS = ['STEP_RESOLVER_DISPATCH_URL', 'STEP_RESOLVER_HMAC_SECRET'] as const;

function signatureFor(key: string, timestamp: string, body: string): string {
  return createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex');
}

describe('ExecuteStepResolverRequest: STEP_RESOLVER_HMAC_SECRET holds a list', () => {
  const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  let server: http.Server;
  let received: Received[];

  beforeEach(async () => {
    received = [];
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        received.push({ signature: String(req.headers['x-novu-signature']), body });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ outputs: {}, options: { skip: false }, metadata: { status: 'success' } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    process.env.STEP_RESOLVER_DISPATCH_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const key of ENV_KEYS) {
      if (originalEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalEnv[key];
      }
    }
  });

  it('signs with the first listed key, trimmed', async () => {
    process.env.STEP_RESOLVER_HMAC_SECRET = ' old , new ';
    const logger = { setContext: () => {}, debug: () => {}, error: () => {} };
    const usecase = new ExecuteStepResolverRequest(logger as never);

    await usecase.execute({
      organizationId: 'a'.repeat(24),
      stepResolverHash: 'hash',
      searchParams: { [HttpQueryKeysEnum.WORKFLOW_ID]: 'workflow', [HttpQueryKeysEnum.STEP_ID]: 'step' },
      event: { payload: {} },
      action: PostActionEnum.EXECUTE,
      workflowOrigin: ResourceOriginEnum.NOVU_CLOUD,
    } as unknown as ExecuteBridgeRequestCommand);

    expect(received).to.have.length(1);
    const [{ signature, body }] = received;
    const [, timestamp, hmac] = signature.match(/^t=(\d+),v1=([0-9a-f]+)$/) ?? [];
    expect(hmac).to.equal(signatureFor('old', timestamp, body));
    expect(hmac).not.to.equal(signatureFor(' old , new ', timestamp, body));
  });
});
