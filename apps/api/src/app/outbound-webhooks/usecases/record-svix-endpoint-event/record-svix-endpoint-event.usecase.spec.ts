import { randomUUID } from 'node:crypto';
import {
  AuditLogService,
  AuditScopedReport,
  CacheService,
  PinoLogger,
  SvixClient,
  webhookSecretFingerprint,
} from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { AuditActionEnum, AuditActorTypeEnum, AuditSourceEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { Webhook } from 'svix';
import { RecordSvixEndpointEvent } from './record-svix-endpoint-event.usecase';

const ORGANIZATION_ID = '6b13313a860b9c38178941b6';
const ENVIRONMENT_ID = '6b13313b35551e3e5548c122';
const OPERATIONAL_SECRET = `whsec_${Buffer.from('record-svix-endpoint-event-spec').toString('base64')}`;
const FIRST_SECRET = 'whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD';
const ROTATED_SECRET = 'whsec_9Nh4bNyoW1sOvqzVJm2AyvJ3uE3G2rGK';

describe('RecordSvixEndpointEvent', () => {
  const savedSecret = process.env.SVIX_OPERATIONAL_WEBHOOK_SECRET;
  let endpoint: {
    id: string;
    url: string;
    description: string;
    filterTypes: string[] | null;
    channels: string[] | null;
    rateLimit: number | null;
    disabled: boolean;
  };
  let signingSecret: string;
  /** How long Svix takes to answer each next read of the endpoint, in milliseconds, in the order they are made. */
  let readDelays: number[];
  let svix: { endpoint: { get: sinon.SinonStub; getSecret: sinon.SinonStub } };
  let stored: Map<string, string>;
  let record: sinon.SinonStub;
  let isRecording: boolean;
  let logger: { setContext: sinon.SinonStub; warn: sinon.SinonStub; error: sinon.SinonStub };
  let usecase: RecordSvixEndpointEvent;
  let appUid: string;

  before(() => {
    process.env.SVIX_OPERATIONAL_WEBHOOK_SECRET = OPERATIONAL_SECRET;
  });

  after(() => {
    if (savedSecret === undefined) {
      delete process.env.SVIX_OPERATIONAL_WEBHOOK_SECRET;
    } else {
      process.env.SVIX_OPERATIONAL_WEBHOOK_SECRET = savedSecret;
    }
  });

  beforeEach(() => {
    endpoint = {
      id: 'ep_1',
      url: 'https://hooks.acme.com/novu',
      description: 'SIEM',
      filterTypes: null,
      channels: null,
      rateLimit: null,
      disabled: false,
    };
    signingSecret = FIRST_SECRET;
    readDelays = [];
    svix = {
      endpoint: {
        get: sinon.stub().callsFake(async () => {
          const readDelay = readDelays.shift();

          if (readDelay) {
            await delay(readDelay);
          }

          return { ...endpoint };
        }),
        getSecret: sinon.stub().callsFake(async () => ({ key: signingSecret })),
      },
    };
    stored = new Map();
    record = sinon.stub().resolves();
    isRecording = true;
    logger = { setContext: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };
    appUid = `o-${ORGANIZATION_ID}-e-${ENVIRONMENT_ID}`;

    const cache = {
      get: async (key: string) => stored.get(key),
      set: async (key: string, value: string) => {
        stored.set(key, value);

        return 'OK';
      },
      setIfNotExist: async (key: string, value: string) => {
        if (stored.has(key)) {
          return null;
        }

        stored.set(key, value);

        return 'OK';
      },
      del: async (key: string) => (stored.delete(key) ? 1 : 0),
    };
    const auditLogService = {
      forOrganization: async () => ({
        isRecording,
        read: async <T>(read: () => Promise<T>) => (isRecording ? read() : undefined),
        record,
      }),
    };
    const environmentRepository = {
      findOne: async () => ({ _id: ENVIRONMENT_ID, _organizationId: ORGANIZATION_ID }),
    };

    usecase = new RecordSvixEndpointEvent(
      environmentRepository as unknown as EnvironmentRepository,
      auditLogService as unknown as AuditLogService,
      cache as unknown as CacheService,
      logger as unknown as PinoLogger,
      svix as unknown as SvixClient
    );
    usecase.toggleWaitMs = 40;
  });

  /** One operational webhook Svix sends about the endpoint, signed as Svix signs it. */
  function message(type: string, data: Record<string, string> = {}) {
    const id = `msg_${randomUUID()}`;
    const sentAt = new Date();
    const payload = JSON.stringify({
      type,
      timestamp: sentAt.toISOString(),
      data: { appId: 'app_1', appUid, endpointId: 'ep_1', endpointUid: null, ...data },
    });

    return {
      payload,
      headers: {
        'svix-id': id,
        'svix-timestamp': String(Math.floor(sentAt.getTime() / 1000)),
        'svix-signature': new Webhook(OPERATIONAL_SECRET).sign(id, sentAt, payload),
      },
    };
  }

  function deliver({ payload, headers }: ReturnType<typeof message>) {
    return usecase.execute(payload, headers);
  }

  function send(type: string, data: Record<string, string> = {}) {
    return deliver(message(type, data));
  }

  function recorded(): AuditScopedReport[] {
    return record.getCalls().map((call) => call.args[0] as AuditScopedReport);
  }

  function actions(): string[] {
    return recorded().map((report) => report.action);
  }

  /** An endpoint the audit log has seen made, then everything recorded so far set aside. */
  async function created() {
    await send('endpoint.created');
    record.resetHistory();
  }

  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  describe('turning an endpoint on or off records one row', () => {
    it('when the toggle arrives before the update Svix sends with it', async () => {
      await created();
      endpoint.disabled = true;

      await send('endpoint.disabled', { trigger: 'manual' });
      await send('endpoint.updated');

      expect(actions()).to.deep.equal([AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED]);
    });

    it('when the update arrives first', async () => {
      await created();
      endpoint.disabled = true;

      await send('endpoint.updated');
      await send('endpoint.disabled', { trigger: 'manual' });

      expect(actions()).to.deep.equal([AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED]);
    });

    it('when both arrive at once, and when it is turned back on', async () => {
      await created();
      endpoint.disabled = true;
      await Promise.all([send('endpoint.updated'), send('endpoint.disabled', { trigger: 'manual' })]);
      endpoint.disabled = false;
      await Promise.all([send('endpoint.enabled'), send('endpoint.updated')]);

      expect(actions()).to.deep.equal([
        AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        AuditActionEnum.WEBHOOK_ENDPOINT_ENABLED,
      ]);
    });

    it("when its two messages are handled at once and the update's is saved first, and records an edit right after", async () => {
      await created();
      endpoint.disabled = true;
      // Both read the endpoint's old state before either saves, and Svix answers the toggle's read last.
      readDelays = [30];

      await Promise.all([send('endpoint.disabled', { trigger: 'manual' }), send('endpoint.updated')]);
      await send('endpoint.updated');

      expect(actions()).to.deep.equal([
        AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
      ]);
    });

    it('for an endpoint it has no state for, by waiting for the toggle when the update arrives first', async () => {
      endpoint.disabled = true;

      await Promise.all([
        send('endpoint.updated'),
        delay(5).then(() => send('endpoint.disabled', { trigger: 'manual' })),
      ]);

      expect(actions()).to.deep.equal([AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED]);
    });

    it('and records an update made right after it, such as to its headers', async () => {
      await created();
      endpoint.disabled = true;
      await send('endpoint.disabled', { trigger: 'manual' });
      await send('endpoint.updated');

      await send('endpoint.updated');

      expect(actions()).to.deep.equal([
        AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
      ]);
    });

    it('and records an update made right after it when its update came first', async () => {
      await created();
      endpoint.disabled = true;
      await send('endpoint.updated');
      await send('endpoint.disabled', { trigger: 'manual' });

      await send('endpoint.updated');

      expect(actions()).to.deep.equal([
        AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
      ]);
    });

    it('when a rotation comes between the toggle and its update', async () => {
      await created();
      endpoint.disabled = true;
      await send('endpoint.disabled', { trigger: 'manual' });
      signingSecret = ROTATED_SECRET;
      await send('endpoint.updated');

      // The toggle's own update, delivered late.
      await send('endpoint.updated');

      expect(actions()).to.deep.equal([
        AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED,
      ]);
    });

    it("when an edit comes between the toggle's early update and its event, and records the edits", async () => {
      await created();
      endpoint.disabled = true;
      await send('endpoint.updated');
      await send('endpoint.updated');
      await send('endpoint.disabled', { trigger: 'manual' });

      await send('endpoint.updated');

      expect(actions()).to.deep.equal([
        AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
        AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
      ]);
    });

    it("for the audit log's own endpoints too, apart from any environment", async () => {
      appUid = `o-${ORGANIZATION_ID}-audit`;
      await created();
      endpoint.disabled = true;

      await send('endpoint.updated');
      await send('endpoint.disabled', { trigger: 'manual' });

      expect(recorded()).to.have.length(1);
      expect(recorded()[0]).to.deep.include({
        action: AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        details: { webhooks: 'Audit logs' },
      });
      expect(recorded()[0].environmentId).to.equal(undefined);
    });

    it('naming Svix when it turns off an endpoint that keeps failing', async () => {
      await created();
      endpoint.disabled = true;

      await send('endpoint.disabled', { trigger: 'automatic' });
      await send('endpoint.updated');

      expect(recorded()).to.have.length(1);
      expect(recorded()[0]).to.deep.include({
        action: AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
        actor: { type: AuditActorTypeEnum.SERVICE, id: AuditSourceEnum.SVIX, name: 'Svix' },
        source: AuditSourceEnum.SVIX,
      });
    });
  });

  it('records a rotated signing secret once, as a rotation that holds neither secret nor a fingerprint of it', async () => {
    await created();
    signingSecret = ROTATED_SECRET;

    await send('endpoint.updated');

    expect(recorded()).to.have.length(1);
    expect(recorded()[0]).to.deep.include({
      action: AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED,
      environmentId: ENVIRONMENT_ID,
      actor: { type: AuditActorTypeEnum.UNKNOWN },
      source: AuditSourceEnum.DASHBOARD,
    });
    expect(recorded()[0].resource).to.deep.include({ id: 'ep_1', name: 'https://hooks.acme.com/novu' });
    expect(recorded()[0].before).to.equal(undefined);

    const json = JSON.stringify(record.getCalls().map((call) => call.args));
    for (const secret of [FIRST_SECRET, ROTATED_SECRET]) {
      expect(json).not.to.include(secret);
      expect(json).not.to.include(webhookSecretFingerprint(secret));
    }
  });

  it('records a rotation right after a toggle as a rotation', async () => {
    await created();
    endpoint.disabled = true;
    await send('endpoint.disabled', { trigger: 'manual' });
    await send('endpoint.updated');
    signingSecret = ROTATED_SECRET;

    await send('endpoint.updated');

    expect(actions()).to.deep.equal([
      AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
      AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED,
    ]);
  });

  it('records the settings an update changed, by their values', async () => {
    await created();
    endpoint.url = 'https://hooks.acme.com/v2';
    endpoint.filterTypes = ['workflow.updated'];

    await send('endpoint.updated');

    expect(recorded()).to.have.length(1);
    expect(recorded()[0]).to.deep.include({
      action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
      before: {
        url: 'https://hooks.acme.com/novu',
        description: 'SIEM',
        filterTypes: [],
        channels: [],
        rateLimit: null,
      },
      after: {
        url: 'https://hooks.acme.com/v2',
        description: 'SIEM',
        filterTypes: ['workflow.updated'],
        channels: [],
        rateLimit: null,
      },
    });
    expect(recorded()[0].resource.name).to.equal('https://hooks.acme.com/v2');
  });

  it("records an update the endpoint doesn't show, such as its headers, as an update without changes", async () => {
    await created();

    await send('endpoint.updated');

    expect(actions()).to.deep.equal([AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED]);
    expect(recorded()[0].before).to.equal(undefined);
  });

  it("records an update to an endpoint it knows nothing of as one it can't describe, then remembers it", async () => {
    await send('endpoint.updated');
    signingSecret = ROTATED_SECRET;
    await send('endpoint.updated');

    expect(actions()).to.deep.equal([
      AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
      AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED,
    ]);
  });

  it('names a deleted endpoint by the URL it last had, and forgets it', async () => {
    await created();

    await send('endpoint.deleted');

    expect(recorded()[0]).to.deep.include({ action: AuditActionEnum.WEBHOOK_ENDPOINT_DELETED });
    expect(recorded()[0].resource.name).to.equal('https://hooks.acme.com/novu');
    expect(stored.has('audit_webhooks:endpoint_state:ep_1')).to.equal(false);
  });

  it('names an endpoint by its URL without the parts that can hold a key, and records none of them', async () => {
    endpoint.url = 'https://siem:pw@http-intake.logs.datadoghq.eu/api/v2/logs?dd-api-key=first';
    await send('endpoint.created');
    endpoint.url = 'https://siem:pw@http-intake.logs.datadoghq.eu/api/v2/logs?dd-api-key=second';
    await send('endpoint.updated');
    await send('endpoint.deleted');

    expect(actions()).to.deep.equal([
      AuditActionEnum.WEBHOOK_ENDPOINT_CREATED,
      AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
      AuditActionEnum.WEBHOOK_ENDPOINT_DELETED,
    ]);
    expect(recorded().map((report) => report.resource.name)).to.deep.equal([
      'https://http-intake.logs.datadoghq.eu/api/v2/logs',
      'https://http-intake.logs.datadoghq.eu/api/v2/logs',
      'https://http-intake.logs.datadoghq.eu/api/v2/logs',
    ]);
    // Only the key changed: the update says the URL changed, and the recorder keeps no values of a secret field.
    expect(recorded()[1]).to.deep.include({ secretFields: ['url'] });

    const remembered = [...stored.entries()].filter(([key]) => key.startsWith('audit_webhooks:svix_message:'));
    expect(remembered).to.have.length(3);
    expect(JSON.stringify(recorded()) + JSON.stringify(remembered)).not.to.match(/dd-api-key|first|second|siem|pw@/);
  });

  it('keeps the secret itself out of the cache', async () => {
    await created();

    expect([...stored.values()].join()).not.to.include(FIRST_SECRET);
  });

  it('records each change once, however often Svix delivers its message', async () => {
    await created();
    signingSecret = ROTATED_SECRET;

    await send('endpoint.updated');

    expect(recorded()[0].idempotencyKey).to.match(/^svix:msg_[a-f0-9-]+:webhook_endpoint\.secret_rotated$/);
  });

  it('records what the first delivery of a message found when Svix delivers it again', async () => {
    await created();
    signingSecret = ROTATED_SECRET;
    const rotation = message('endpoint.updated');

    await deliver(rotation);
    await deliver(rotation);

    // The same change with the same key, which the audit log keeps once.
    expect(actions()).to.deep.equal([
      AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED,
      AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED,
    ]);
    expect(recorded()[1].idempotencyKey).to.equal(recorded()[0].idempotencyKey);
  });

  it("records nothing for a toggle's update when Svix delivers it again", async () => {
    await created();
    endpoint.disabled = true;
    await send('endpoint.disabled', { trigger: 'manual' });
    const update = message('endpoint.updated');

    await deliver(update);
    await deliver(update);

    expect(actions()).to.deep.equal([AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED]);
  });

  it('reads nothing from Svix or the cache while audit logs are off', async () => {
    isRecording = false;

    await send('endpoint.updated');

    expect(svix.endpoint.get.called).to.equal(false);
    expect(svix.endpoint.getSecret.called).to.equal(false);
    expect(stored.size).to.equal(0);
    expect(record.called).to.equal(false);
  });

  it("records the event as Svix sent it when Svix can't be read", async () => {
    svix.endpoint.get.rejects(Object.assign(new Error('Svix is down'), { code: 503 }));

    await send('endpoint.updated', { endpointUid: 'siem' });

    expect(actions()).to.deep.equal([AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED]);
    expect(recorded()[0].resource.name).to.equal('siem');
    expect(logger.warn.calledOnce).to.equal(true);
  });
});
