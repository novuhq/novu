import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect } from 'chai';
import { SocketWorkerService } from './socket-worker.service';

const ENV_KEYS = ['SOCKET_WORKER_URL', 'INTERNAL_SERVICES_API_KEY'] as const;

describe('SocketWorkerService: INTERNAL_SERVICES_API_KEY holds a list', () => {
  const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  let server: http.Server;
  let authorizations: (string | undefined)[];

  beforeEach(async () => {
    authorizations = [];
    server = http.createServer((req, res) => {
      authorizations.push(req.headers.authorization);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    process.env.SOCKET_WORKER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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

  it('dispatches with the first listed key as the bearer', async () => {
    process.env.INTERNAL_SERVICES_API_KEY = 'old,new';
    const subscriberTokensRequirement = { isRequiredForDelivery: async () => false };
    const service = new SocketWorkerService({} as never, {} as never, subscriberTokensRequirement as never);

    await service.sendMessage({
      userId: 'subscriber-1',
      event: 'custom_event',
      organizationId: 'organization-1',
      environmentId: 'environment-1',
      contextKeys: [],
    });

    expect(authorizations).to.deep.equal(['Bearer old']);
  });
});
