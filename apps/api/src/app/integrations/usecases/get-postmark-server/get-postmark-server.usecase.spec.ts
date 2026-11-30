import axios from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';
import { GetPostmarkServerCommand } from './get-postmark-server.command';
import { GetPostmarkServer, parseFromAddress } from './get-postmark-server.usecase';

const SERVER_URL = 'https://api.postmarkapp.com/server';
const MESSAGES_URL = 'https://api.postmarkapp.com/messages/outbound';
const TOKEN = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';

function httpError(status: number, data?: unknown) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
}

describe('GetPostmarkServer', () => {
  let get: sinon.SinonStub;
  let logger: { setContext: sinon.SinonStub; warn: sinon.SinonStub };
  let cache: { setIfNotExist: sinon.SinonStub; incrIfExistsAtomic: sinon.SinonStub };
  let usecase: GetPostmarkServer;

  const execute = (apiKey = TOKEN) =>
    usecase.execute(
      GetPostmarkServerCommand.create({
        environmentId: '69f84d848bed9b0a73216d98',
        organizationId: '69f84d848bed9b0a73216d99',
        apiKey,
      })
    );

  beforeEach(() => {
    get = sinon.stub(axios, 'get');
    logger = { setContext: sinon.stub(), warn: sinon.stub() };
    // The first lookup in each test opens a fresh window.
    cache = { setIfNotExist: sinon.stub().resolves('OK'), incrIfExistsAtomic: sinon.stub().resolves(2) };
    usecase = new GetPostmarkServer(logger as any, cache as any);
  });

  afterEach(() => {
    sinon.restore();
  });

  it('reads the server and ranks the recent senders, most used first', async () => {
    get.withArgs(SERVER_URL).resolves({
      data: {
        Name: 'Acme Production',
        DeliveryType: 'Live',
        ServerLink: 'https://account.postmarkapp.com/servers/123/streams',
        TrackOpens: true,
        TrackLinks: 'HtmlOnly',
        ApiTokens: ['secret-token'],
      },
    });
    get.withArgs(MESSAGES_URL).resolves({
      data: {
        Messages: [
          { From: 'billing@acme.com' },
          { From: '"Acme" <Hello@acme.com>' },
          { From: 'hello@acme.com' },
          { From: 'not an address' },
        ],
      },
    });

    const result = await execute(`  ${TOKEN}  `);

    expect(result).to.deep.equal({
      status: 'ok',
      server: {
        name: 'Acme Production',
        deliveryType: 'Live',
        serverLink: 'https://account.postmarkapp.com/servers/123/streams',
        trackOpens: true,
        trackLinks: 'HtmlOnly',
      },
      senders: [{ email: 'hello@acme.com', name: 'Acme' }, { email: 'billing@acme.com' }],
    });
    expect(get.firstCall.args[1].headers['X-Postmark-Server-Token']).to.equal(TOKEN);
  });

  it('keeps the server when the recent messages cannot be read', async () => {
    get.withArgs(SERVER_URL).resolves({ data: { Name: 'Acme Sandbox', DeliveryType: 'Sandbox' } });
    get.withArgs(MESSAGES_URL).rejects(new Error('socket hang up'));

    const result = await execute();

    expect(result.status).to.equal('ok');
    expect(result.server?.deliveryType).to.equal('Sandbox');
    expect(result.senders).to.deep.equal([]);
  });

  it('reports a token Postmark refuses, such as an account token, as unauthorized', async () => {
    get.withArgs(SERVER_URL).rejects(httpError(401, { ErrorCode: 10 }));

    expect(await execute()).to.deep.equal({ status: 'unauthorized', senders: [] });
  });

  it('reports unreachable when Postmark did not answer, and never logs the token', async () => {
    get.withArgs(SERVER_URL).rejects(new Error('timeout of 10000ms exceeded'));

    expect(await execute()).to.deep.equal({ status: 'unreachable', senders: [] });
    expect(JSON.stringify(logger.warn.args)).to.not.contain(TOKEN);
  });
});

describe('GetPostmarkServer limit', () => {
  afterEach(() => sinon.restore());

  const run = (cache: object) =>
    new GetPostmarkServer({ setContext: sinon.stub(), warn: sinon.stub() } as any, cache as any).execute(
      GetPostmarkServerCommand.create({
        environmentId: '69f84d848bed9b0a73216d98',
        organizationId: '69f84d848bed9b0a73216d99',
        apiKey: TOKEN,
      })
    );

  it('refuses a lookup past the per-organization limit, without calling Postmark', async () => {
    const get = sinon.stub(axios, 'get');
    const cache = { setIfNotExist: sinon.stub().resolves(null), incrIfExistsAtomic: sinon.stub().resolves(31) };

    const error = await run(cache).catch((caught) => caught);

    expect(error.getStatus()).to.equal(429);
    expect(get.called).to.equal(false);
    expect(cache.setIfNotExist.firstCall.args[0]).to.match(/^postmark-server-lookup:69f84d848bed9b0a73216d99:\d+$/);
    // A jittered TTL could end the counter before its minute does.
    expect(cache.setIfNotExist.firstCall.args[2]).to.deep.equal({ ttl: 60, jitter: false });
  });

  it('lets lookups through when the cache is off', async () => {
    sinon.stub(axios, 'get').resolves({ data: { Name: 'Acme', DeliveryType: 'Live', Messages: [] } });
    const cache = { setIfNotExist: sinon.stub().resolves(undefined), incrIfExistsAtomic: sinon.stub() };

    expect((await run(cache)).status).to.equal('ok');
    expect(cache.incrIfExistsAtomic.called).to.equal(false);
  });
});

describe('parseFromAddress', () => {
  it('reads the name and address of the forms Postmark returns', () => {
    expect(parseFromAddress('"Acme Team" <team@acme.com>')).to.deep.equal({
      email: 'team@acme.com',
      name: 'Acme Team',
    });
    expect(parseFromAddress('Acme <team@acme.com>')).to.deep.equal({ email: 'team@acme.com', name: 'Acme' });
    expect(parseFromAddress('<team@acme.com>')).to.deep.equal({ email: 'team@acme.com' });
    expect(parseFromAddress('team@acme.com')).to.deep.equal({ email: 'team@acme.com' });
    expect(parseFromAddress('nobody')).to.equal(undefined);
  });
});
