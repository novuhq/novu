import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { toPublicSigningJwk } from '@novu/application-generic';

export const fakeJwks = (() => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const published = toPublicSigningJwk('ES256', privateKey);
  const server = createServer((req, res) => {
    if (req.url !== '/.well-known/jwks.json') {
      res.writeHead(404).end();

      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [published] }));
  });

  return {
    signingKey: { kid: published.kid, privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string },
    async start(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    stop(): Promise<void> {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
})();
