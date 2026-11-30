import axios from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';
import { ListMailgunDomainsCommand } from './list-mailgun-domains.command';
import { ListMailgunDomains } from './list-mailgun-domains.usecase';

const US_URL = 'https://api.mailgun.net/v4/domains';
const EU_URL = 'https://api.eu.mailgun.net/v4/domains';
const API_KEY = 'key-0123456789abcdef';

function httpError(status: number) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status },
  });
}

describe('ListMailgunDomains', () => {
  let get: sinon.SinonStub;
  let logger: { setContext: sinon.SinonStub; warn: sinon.SinonStub };
  let cache: { setIfNotExist: sinon.SinonStub; incrIfExistsAtomic: sinon.SinonStub };
  let usecase: ListMailgunDomains;

  const execute = (apiKey = API_KEY) =>
    usecase.execute(
      ListMailgunDomainsCommand.create({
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
    usecase = new ListMailgunDomains(logger as any, cache as any);
  });

  afterEach(() => {
    sinon.restore();
  });

  it('lists the domains of both regions, verified ones first, with only the fields the form shows', async () => {
    get.withArgs(US_URL).resolves({
      data: {
        items: [
          { name: 'sandbox123.mailgun.org', state: 'active', type: 'sandbox', smtp_password: 'secret' },
          { name: 'pending.acme.com', state: 'unverified', type: 'custom' },
          { name: 'off.acme.com', state: 'active', type: 'custom', is_disabled: true },
        ],
      },
    });
    get.withArgs(EU_URL).resolves({ data: { items: [{ name: 'mg.acme.eu', state: 'active', type: 'custom' }] } });

    const result = await execute(`  ${API_KEY}  `);

    expect(result).to.deep.equal({
      status: 'ok',
      domains: [
        { name: 'mg.acme.eu', state: 'active', isSandbox: false, region: 'eu' },
        { name: 'sandbox123.mailgun.org', state: 'active', isSandbox: true, region: 'us' },
        { name: 'pending.acme.com', state: 'unverified', isSandbox: false, region: 'us' },
      ],
    });
    expect(get.firstCall.args[1].auth).to.deep.equal({ username: 'api', password: API_KEY });
  });

  it('keeps the region that answered when the other one fails', async () => {
    get.withArgs(US_URL).rejects(new Error('socket hang up'));
    get.withArgs(EU_URL).resolves({ data: { items: [{ name: 'mg.acme.eu', state: 'active', type: 'custom' }] } });

    const result = await execute();

    expect(result.status).to.equal('ok');
    expect(result.domains.map((domain) => domain.name)).to.deep.equal(['mg.acme.eu']);
  });

  it('reports a key Mailgun refuses in both regions as unauthorized', async () => {
    get.rejects(httpError(401));

    expect(await execute()).to.deep.equal({ status: 'unauthorized', domains: [] });
  });

  it('reports unreachable when Mailgun did not answer, and never logs the key', async () => {
    get.withArgs(US_URL).rejects(httpError(401));
    get.withArgs(EU_URL).rejects(new Error('timeout of 10000ms exceeded'));

    expect(await execute()).to.deep.equal({ status: 'unreachable', domains: [] });
    expect(JSON.stringify(logger.warn.args)).to.not.contain(API_KEY);
  });
});

describe('ListMailgunDomains limit', () => {
  afterEach(() => sinon.restore());

  const run = (cache: object) =>
    new ListMailgunDomains({ setContext: sinon.stub(), warn: sinon.stub() } as any, cache as any).execute(
      ListMailgunDomainsCommand.create({
        environmentId: '69f84d848bed9b0a73216d98',
        organizationId: '69f84d848bed9b0a73216d99',
        apiKey: API_KEY,
      })
    );

  it('lets lookups through up to the per-organization limit', async () => {
    sinon.stub(axios, 'get').resolves({ data: { items: [] } });
    const cache = { setIfNotExist: sinon.stub().resolves(null), incrIfExistsAtomic: sinon.stub().resolves(30) };

    expect((await run(cache)).status).to.equal('ok');
  });

  it('refuses a lookup past the per-organization limit, without calling Mailgun', async () => {
    const get = sinon.stub(axios, 'get');
    const cache = { setIfNotExist: sinon.stub().resolves(null), incrIfExistsAtomic: sinon.stub().resolves(31) };

    const error = await run(cache).catch((caught) => caught);

    expect(error.getStatus()).to.equal(429);
    expect(get.called).to.equal(false);
    expect(cache.setIfNotExist.firstCall.args[0]).to.match(/^mailgun-domains-lookup:69f84d848bed9b0a73216d99:\d+$/);
    expect(cache.setIfNotExist.firstCall.args[2]).to.deep.equal({ ttl: 60, jitter: false });
  });

  it('lets lookups through when the cache is off', async () => {
    sinon.stub(axios, 'get').resolves({ data: { items: [] } });
    const cache = { setIfNotExist: sinon.stub().resolves(undefined), incrIfExistsAtomic: sinon.stub() };

    expect((await run(cache)).status).to.equal('ok');
    expect(cache.incrIfExistsAtomic.called).to.equal(false);
  });
});
