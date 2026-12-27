import { PreviewStep } from '@novu/application-generic';
import { AgentRepository, ContextRepository, EnvironmentRepository } from '@novu/dal';
import { ApiServiceLevelEnum, MemberRoleEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon, { type SinonStub } from 'sinon';
import { apiKeyHeader, signInAsAuthor, signInAsOwner, useDataPrivacyEnv } from '../../../../e2e/data-privacy-hide';
import { ParseEventRequest } from '../../events/usecases/parse-event-request';
import { ProcessBulkTrigger } from '../../events/usecases/process-bulk-trigger';
import { DiscoverVirtualWorkflows } from '../usecases/discover-virtual-workflows';
import { GetBridgeStatus } from '../usecases/get-bridge-status/get-bridge-status.usecase';
import { Sync } from '../usecases/sync/sync.usecase';

const SAVED_URL = 'https://example.com/saved';
const NEW_URL = 'https://example.com/new';
const REFUSAL = 'Only Owners and Admins can set a bridge URL in Production.';

type Send = (session: UserSession) => ReturnType<UserSession['testAgent']['post']>;

/** Every request that sets, changes or clears a bridge URL, or has Novu sign a request to one. */
const REQUESTS_WITH_A_BRIDGE_URL: Array<[string, number, Send]> = [
  [
    'POST /v1/events/trigger',
    201,
    ({ testAgent }) => testAgent.post('/v1/events/trigger').send({ name: 'wf', to: 'sub', bridgeUrl: NEW_URL }),
  ],
  [
    'POST /v1/events/trigger/bulk with one in a single event',
    201,
    ({ testAgent }) =>
      testAgent.post('/v1/events/trigger/bulk').send({
        events: [
          { name: 'wf', to: 'sub', payload: {} },
          { name: 'wf', to: 'sub', payload: {}, bridgeUrl: NEW_URL },
        ],
      }),
  ],
  ['POST /v1/bridge/sync', 201, ({ testAgent }) => testAgent.post('/v1/bridge/sync').send({ bridgeUrl: NEW_URL })],
  [
    'PUT /v1/agents/:identifier/bridge',
    200,
    ({ testAgent }) => testAgent.put('/v1/agents/support/bridge').send({ bridgeUrl: NEW_URL }),
  ],
  [
    'PATCH /v1/agents/:identifier',
    200,
    ({ testAgent }) => testAgent.patch('/v1/agents/support').send({ active: true, bridgeUrl: NEW_URL }),
  ],
  [
    'PATCH /v1/agents/:identifier clearing it',
    200,
    ({ testAgent }) => testAgent.patch('/v1/agents/support').send({ bridgeUrl: null }),
  ],
  [
    'POST /v2/contexts',
    201,
    ({ testAgent }) => testAgent.post('/v2/contexts').send({ type: 'tenant', id: 'new', bridgeUrl: NEW_URL }),
  ],
  [
    'PATCH /v2/contexts/:type/:id',
    200,
    ({ testAgent }) => testAgent.patch('/v2/contexts/tenant/saved').send({ data: { a: 2 }, bridgeUrl: NEW_URL }),
  ],
  [
    'PATCH /v2/contexts/:type/:id clearing it',
    200,
    ({ testAgent }) => testAgent.patch('/v2/contexts/tenant/saved').send({ data: { a: 2 }, bridgeUrl: null }),
  ],
  [
    'POST /v1/bridge/validate',
    201,
    ({ testAgent }) => testAgent.post('/v1/bridge/validate').send({ bridgeUrl: NEW_URL }),
  ],
  [
    'POST /v1/bridge/stateless/status',
    201,
    ({ testAgent }) => testAgent.post('/v1/bridge/stateless/status').send({ bridgeUrl: NEW_URL }),
  ],
  [
    'POST /v1/bridge/stateless/discover',
    201,
    ({ testAgent }) => testAgent.post('/v1/bridge/stateless/discover').send({ bridgeUrl: NEW_URL }),
  ],
  [
    'POST /v1/bridge/stateless/preview/:workflowId/:stepId',
    201,
    ({ testAgent }) =>
      testAgent.post('/v1/bridge/stateless/preview/wf/step').send({ bridgeUrl: NEW_URL, stepType: 'in_app' }),
  ],
];

/**
 * In Production only Owners, Admins and API keys set a bridge URL, because Novu sends customer details to it. The rule
 * goes by role, so Data privacy is off here. The use cases that would call a bridge are stubbed: no worker or bridge runs.
 */
describe('Who can set a bridge URL #novu-v2', () => {
  useDataPrivacyEnv({ IS_DATA_PRIVACY_ENABLED: 'false' });
  const agentRepository = new AgentRepository();
  const contextRepository = new ContextRepository();
  const environmentRepository = new EnvironmentRepository();
  let session: UserSession;
  let useCases: SinonStub[];

  /** An organization on a plan with roles, in Production, with a bridge URL saved on an agent and on a context. */
  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
    await session.switchToProdEnvironment();
    await seedSavedBridgeUrls();

    useCases = [
      sinon.stub(ParseEventRequest.prototype, 'execute').resolves({ acknowledged: true, status: 'processed' } as never),
      sinon.stub(ProcessBulkTrigger.prototype, 'execute').resolves([]),
      sinon.stub(Sync.prototype, 'execute').resolves([]),
      sinon.stub(GetBridgeStatus.prototype, 'execute').resolves({ status: 'ok' } as never),
      sinon.stub(DiscoverVirtualWorkflows.prototype, 'execute').resolves({ workflows: [] }),
      sinon.stub(PreviewStep.prototype, 'execute').resolves({ outputs: {} } as never),
    ];
  });

  /** Saved with the environment's own key, since a member can't create an agent in Production. */
  async function seedSavedBridgeUrls() {
    const authorization = apiKeyHeader(session);
    await session.testAgent
      .post('/v1/agents')
      .set('authorization', authorization)
      .send({ name: 'Support', identifier: 'support' })
      .expect(201);
    await session.testAgent
      .put('/v1/agents/support/bridge')
      .set('authorization', authorization)
      .send({ bridgeUrl: SAVED_URL })
      .expect(200);
    await session.testAgent
      .post('/v2/contexts')
      .set('authorization', authorization)
      .send({ type: 'tenant', id: 'saved', data: { a: 1 }, bridgeUrl: SAVED_URL })
      .expect(201);
  }

  /** What is stored where a bridge URL can be saved, and how many requests got past the route. */
  async function readState() {
    const scope = { _environmentId: session.environment._id, _organizationId: session.organization._id };
    const [agent, contexts, environment] = await Promise.all([
      agentRepository.findOne({ ...scope, identifier: 'support' }, '*'),
      contextRepository.find(scope),
      environmentRepository.findOne({ _id: session.environment._id }),
    ]);

    return {
      agent: { bridgeUrl: agent?.bridgeUrl, active: agent?.active },
      contexts: contexts.map(({ key, data, bridgeUrl }) => ({ key, data, bridgeUrl })),
      environment: environment?.bridge?.url,
      useCaseCalls: useCases.reduce((calls, { callCount }) => calls + callCount, 0),
    };
  }

  describe('an Author in Production', () => {
    beforeEach(() => signInAsAuthor(session));

    for (const [name, , send] of REQUESTS_WITH_A_BRIDGE_URL) {
      it(`is refused ${name}, with no effect`, async () => {
        const before = await readState();

        const { body, status } = await send(session);

        expect(status, JSON.stringify(body)).to.equal(403);
        expect(body.message).to.equal(REFUSAL);
        expect(await readState()).to.deep.equal(before);
      });
    }

    it('still triggers, turns an agent on and edits a context without a bridge URL', async () => {
      await session.testAgent.post('/v1/events/trigger').send({ name: 'wf', to: 'sub' }).expect(201);
      await session.testAgent.post('/v1/events/trigger').send({ name: 'wf', to: 'sub', bridgeUrl: '' }).expect(201);
      await session.testAgent
        .post('/v1/events/trigger/bulk')
        .send({ events: [{ name: 'wf', to: 'sub', payload: {} }] })
        .expect(201);
      await session.testAgent.patch('/v1/agents/support').send({ active: true }).expect(200);
      await session.testAgent
        .patch('/v2/contexts/tenant/saved')
        .send({ data: { a: 2 } })
        .expect(200);

      const state = await readState();
      expect(state.useCaseCalls).to.equal(3);
      expect(state.agent).to.deep.equal({ bridgeUrl: SAVED_URL, active: true });
      expect(state.contexts).to.deep.equal([{ key: 'tenant:saved', data: { a: 2 }, bridgeUrl: SAVED_URL }]);
    });
  });

  for (const [name, status, send] of REQUESTS_WITH_A_BRIDGE_URL) {
    it(`lets an Owner and an Admin send ${name} in Production`, async () => {
      await signInAsOwner(session);
      await send(session).expect(status);

      await session.updateEETokenClaims({ org_role: MemberRoleEnum.ADMIN });
      await contextRepository.delete({ _environmentId: session.environment._id, key: 'tenant:new' });
      await send(session).expect(status);
    });

    // The stateless routes serve the dashboard's local mode only, so they take no API key.
    if (!name.includes('/stateless/')) {
      it(`lets an API key send ${name} in Production`, async () => {
        await send(session).set('authorization', apiKeyHeader(session)).expect(status);
      });
    }

    it(`lets an Author send ${name} in Development`, async () => {
      await session.switchToDevEnvironment();
      await seedSavedBridgeUrls();
      await signInAsAuthor(session);

      await send(session).expect(status);
    });

    it(`lets an Author send ${name} in Production while roles are off`, async () => {
      process.env.IS_RBAC_ENABLED = 'false';
      await signInAsAuthor(session);

      await send(session).expect(status);
    });
  }
});
