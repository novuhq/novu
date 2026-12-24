import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import axios from 'axios';
import { expect } from 'chai';

import { toLoggablePhotonError } from './photon-log-error';

const PROJECT_ID = 'proj-log-test';
const PROJECT_SECRET = 'super-secret-photon-value';
const BEARER_TOKEN = 'photon-access-token-value';

describe('toLoggablePhotonError', () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    server = createServer((_req, res) => {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ succeed: false, code: 'internal_error', message: 'Photon is down' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => {
    server.close();
  });

  async function captureError(request: () => Promise<unknown>): Promise<unknown> {
    try {
      await request();
    } catch (err) {
      return err;
    }
    throw new Error('expected the request to fail');
  }

  it('keeps no Basic auth credentials from a failed Axios request', async () => {
    const client = axios.create({
      baseURL: `${baseUrl}/projects/${PROJECT_ID}`,
      auth: { username: PROJECT_ID, password: PROJECT_SECRET },
    });
    const err = await captureError(() => client.post('/webhooks', { webhookUrl: 'https://example.com/hook' }));

    const serialized = JSON.stringify(toLoggablePhotonError(err));
    const basic = Buffer.from(`${PROJECT_ID}:${PROJECT_SECRET}`).toString('base64');

    expect(serialized).not.to.contain(PROJECT_SECRET);
    expect(serialized).not.to.contain(basic);
    expect(toLoggablePhotonError(err)).to.deep.include({
      status: 500,
      providerCode: 'internal_error',
      providerMessage: 'Photon is down',
      method: 'POST',
      path: '/webhooks',
    });
  });

  it('keeps no bearer token or request body from a failed Axios request', async () => {
    const err = await captureError(() =>
      axios.post(
        `${baseUrl}/api/projects?token=${BEARER_TOKEN}`,
        { device_code: BEARER_TOKEN },
        { headers: { Authorization: `Bearer ${BEARER_TOKEN}` } }
      )
    );

    const loggable = toLoggablePhotonError(err);

    expect(JSON.stringify(loggable)).not.to.contain(BEARER_TOKEN);
    expect(loggable.path).to.equal('/api/projects');
  });

  it('reduces non-Axios errors to name and message', () => {
    expect(toLoggablePhotonError(new TypeError('boom'))).to.deep.equal({ name: 'TypeError', message: 'boom' });
    expect(toLoggablePhotonError('plain')).to.deep.equal({ message: 'plain' });
  });
});
