import axios from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';
import { GetBrevoAccountCommand } from './get-brevo-account.command';
import { GetBrevoAccount } from './get-brevo-account.usecase';

const ACCOUNT_URL = 'https://api.brevo.com/v3/account';
const SENDERS_URL = 'https://api.brevo.com/v3/senders';
// Not in Brevo's key format, so secret scanners don't take it for one.
const KEY = 'brevo-test-api-key';

function httpError(status: number, data?: unknown) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
}

describe('GetBrevoAccount', () => {
  let get: sinon.SinonStub;
  let cache: { setIfNotExist: sinon.SinonStub; incrIfExistsAtomic: sinon.SinonStub };
  let usecase: GetBrevoAccount;

  const execute = () =>
    usecase.execute(
      GetBrevoAccountCommand.create({
        environmentId: '69f84d848bed9b0a73216d98',
        organizationId: '69f84d848bed9b0a73216d99',
        apiKey: KEY,
      })
    );

  beforeEach(() => {
    get = sinon.stub(axios, 'get');
    cache = { setIfNotExist: sinon.stub().resolves('OK'), incrIfExistsAtomic: sinon.stub().resolves(2) };
    usecase = new GetBrevoAccount({ setContext: sinon.stub(), warn: sinon.stub() } as any, cache as any);
  });

  afterEach(() => {
    sinon.restore();
  });

  it('reads the account and its active senders', async () => {
    get.withArgs(ACCOUNT_URL).resolves({
      data: {
        companyName: 'Acme',
        email: 'owner@acme.com',
        plan: [
          { type: 'sms', credits: 0 },
          { type: 'free', credits: 300 },
        ],
      },
    });
    get.withArgs(SENDERS_URL).resolves({
      data: {
        senders: [
          { id: 1, name: 'Acme', email: 'Hello@acme.com', active: true },
          { id: 2, name: 'Old', email: 'old@acme.com', active: false },
          { id: 3, name: '', email: 'billing@acme.com', active: true },
        ],
      },
    });

    const result = await execute();

    expect(result).to.deep.equal({
      status: 'ok',
      account: { companyName: 'Acme', email: 'owner@acme.com', planType: 'free' },
      senders: [{ email: 'hello@acme.com', name: 'Acme' }, { email: 'billing@acme.com' }],
      areSendersListed: true,
    });
    expect(get.firstCall.args[1].headers['api-key']).to.equal(KEY);
  });

  it('reports a refused key', async () => {
    get.withArgs(ACCOUNT_URL).rejects(httpError(401, { code: 'unauthorized', message: 'Key not found' }));

    expect(await execute()).to.deep.equal({ status: 'unauthorized', senders: [], areSendersListed: false });
    expect(get.calledWith(SENDERS_URL)).to.equal(false);
  });

  it('tells an unauthorised IP apart from a wrong key', async () => {
    get.withArgs(ACCOUNT_URL).rejects(
      httpError(401, {
        code: 'unauthorized',
        message:
          'We have detected you are using an unrecognised IP address 1.2.3.4. If you performed this action make sure to add the new IP address in this link: https://app.brevo.com/security/authorised_ips',
      })
    );

    expect((await execute()).status).to.equal('ipBlocked');
  });

  it('reports Brevo as unreachable on other failures', async () => {
    get.withArgs(ACCOUNT_URL).rejects(httpError(503));

    expect((await execute()).status).to.equal('unreachable');
  });

  it('keeps the account when the senders cannot be listed', async () => {
    get.withArgs(ACCOUNT_URL).resolves({ data: { companyName: 'Acme', plan: [] } });
    get.withArgs(SENDERS_URL).rejects(httpError(500));

    const result = await execute();

    expect(result.status).to.equal('ok');
    expect(result.senders).to.deep.equal([]);
    expect(result.areSendersListed).to.equal(false);
  });

  it('refuses a lookup past the per-organization limit, without calling Brevo', async () => {
    cache.setIfNotExist.resolves(null);
    cache.incrIfExistsAtomic.resolves(31);

    const error = await execute().catch((caught) => caught);

    expect(error.getStatus()).to.equal(429);
    expect(get.called).to.equal(false);
    expect(cache.setIfNotExist.firstCall.args[0]).to.match(/^brevo-account-lookup:69f84d848bed9b0a73216d99:\d+$/);
  });
});
