import { expect } from 'chai';
import sinon from 'sinon';
import type { SvixClient } from './svix-provider.service';
import {
  WEBHOOK_ENDPOINT_STATE_TTL_SECONDS,
  WebhookEndpointStates,
  webhookEndpointSettingsOf,
  webhookSecretFingerprint,
} from './webhook-endpoint-states';

const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';

describe('WebhookEndpointStates', () => {
  let stored: Map<string, string>;
  let cache: { get: sinon.SinonStub; set: sinon.SinonStub; del: sinon.SinonStub };
  let svix: { endpoint: { get: sinon.SinonStub; getSecret: sinon.SinonStub; list: sinon.SinonStub } };

  const endpoint = {
    id: 'ep_1',
    url: 'https://hooks.acme.com/novu',
    description: 'SIEM',
    filterTypes: ['b.event', 'a.event'],
    channels: null,
    rateLimit: null,
    disabled: false,
  };

  beforeEach(() => {
    stored = new Map();
    cache = {
      get: sinon.stub().callsFake(async (key: string) => stored.get(key)),
      set: sinon.stub().callsFake(async (key: string, value: string) => {
        stored.set(key, value);

        return 'OK';
      }),
      del: sinon.stub().callsFake(async (key: string) => (stored.delete(key) ? 1 : 0)),
    };
    svix = {
      endpoint: {
        get: sinon.stub().resolves(endpoint),
        getSecret: sinon.stub().resolves({ key: SECRET }),
        list: sinon.stub().resolves({ data: [endpoint], done: true, iterator: null }),
      },
    };
  });

  function build() {
    return new WebhookEndpointStates(svix as unknown as NonNullable<SvixClient>, cache);
  }

  it('compares settings with their lists in a stable order, and empty values filled in', () => {
    expect(webhookEndpointSettingsOf(endpoint)).to.deep.equal({
      url: 'https://hooks.acme.com/novu',
      description: 'SIEM',
      filterTypes: ['a.event', 'b.event'],
      channels: [],
      rateLimit: null,
      disabled: false,
    });
  });

  it('fingerprints a secret with 16 hex characters that change with it and never contain it', () => {
    const fingerprint = webhookSecretFingerprint(SECRET);

    expect(fingerprint).to.match(/^[a-f0-9]{16}$/);
    expect(webhookSecretFingerprint(SECRET)).to.equal(fingerprint);
    expect(webhookSecretFingerprint(`${SECRET}x`)).not.to.equal(fingerprint);
    expect(SECRET).not.to.include(fingerprint);
  });

  it('reads an endpoint now, and its secret only when asked to', async () => {
    expect(await build().current('app_1', 'ep_1', false)).to.deep.equal({
      settings: webhookEndpointSettingsOf(endpoint),
    });
    expect(svix.endpoint.getSecret.called).to.equal(false);

    expect(await build().current('app_1', 'ep_1', true)).to.deep.equal({
      settings: webhookEndpointSettingsOf(endpoint),
      secretFingerprint: webhookSecretFingerprint(SECRET),
    });
  });

  it('keeps a state in the cache for a while, and forgets it', async () => {
    const states = build();

    await states.save('ep_1', { settings: webhookEndpointSettingsOf(endpoint), secretFingerprint: 'aaaaaaaaaaaaaaaa' });

    expect(await states.load('ep_1')).to.deep.equal({
      settings: webhookEndpointSettingsOf(endpoint),
      secretFingerprint: 'aaaaaaaaaaaaaaaa',
    });
    expect(cache.set.firstCall.args[2]).to.deep.equal({ ttl: WEBHOOK_ENDPOINT_STATE_TTL_SECONDS });

    await states.forget('ep_1');

    expect(await states.load('ep_1')).to.equal(undefined);
  });

  it("remembers an app's endpoints it knows nothing of as the portal opens, with a fingerprint and never the secret", async () => {
    await build().rememberApp('app_1');

    expect(svix.endpoint.list.firstCall.args).to.deep.equal(['app_1', { limit: 250 }]);
    expect(await build().load('ep_1')).to.deep.equal({
      settings: webhookEndpointSettingsOf(endpoint),
      secretFingerprint: webhookSecretFingerprint(SECRET),
    });
    expect([...stored.values()].join()).not.to.include(SECRET);
  });

  it('keeps what it knew of an endpoint when the portal opens again, without reading the secret again', async () => {
    const known = {
      settings: { ...webhookEndpointSettingsOf(endpoint), url: 'https://hooks.acme.com/old' },
      secretFingerprint: 'aaaaaaaaaaaaaaaa',
    };
    await build().save('ep_1', known);
    svix.endpoint.getSecret.resetHistory();

    await build().rememberApp('app_1');

    expect(await build().load('ep_1')).to.deep.equal(known);
    expect(svix.endpoint.getSecret.called).to.equal(false);
  });

  it('remembers every endpoint of an app with more endpoints than it reads at once', async () => {
    const endpoints = Array.from({ length: 23 }, (_, index) => ({ ...endpoint, id: `ep_${index}` }));
    svix.endpoint.list.resolves({ data: endpoints, done: true, iterator: null });

    await build().rememberApp('app_1');

    expect(stored.size).to.equal(23);
    expect(svix.endpoint.getSecret.callCount).to.equal(23);
  });

  it('remembers the endpoints on every page Svix lists them on', async () => {
    const later = { ...endpoint, id: 'ep_2', url: 'https://hooks.acme.com/later' };
    svix.endpoint.list.onFirstCall().resolves({ data: [endpoint], done: false, iterator: 'iter_2' });
    svix.endpoint.list.onSecondCall().resolves({ data: [later], done: true, iterator: null });

    await build().rememberApp('app_1');

    expect(svix.endpoint.list.secondCall.args).to.deep.equal(['app_1', { limit: 250, iterator: 'iter_2' }]);
    expect(await build().load('ep_2')).to.deep.equal({
      settings: webhookEndpointSettingsOf(later),
      secretFingerprint: webhookSecretFingerprint(SECRET),
    });
  });
});
