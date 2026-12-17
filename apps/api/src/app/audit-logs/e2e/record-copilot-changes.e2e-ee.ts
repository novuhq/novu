import type { AuditEventEntity } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditSourceEnum,
  INTERNAL_AUTH_AUDIENCE,
  MemberRoleEnum,
  PermissionsEnum,
} from '@novu/shared';
import { expect } from 'chai';
import jwt from 'jsonwebtoken';
import sinon from 'sinon';
import { changesByField, expectOneAuditEvent, findAuditEvents, useAuditedSession } from './audit-e2e.helpers';

const SECRET = 'audit-copilot-e2e-secret';
const FROM_THE_BROWSER = { ip: '198.51.100.7', userAgent: 'Mozilla/5.0 (audit-e2e)' };
const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * The Copilot changes config through the API with a short-lived internal token, over loopback. The token names the
 * person it acts for and where their request to the chat came from.
 */
describe('Audit log: the Copilot #novu-v2', () => {
  const { EEOrganizationRepository } = require('@novu/ee-auth');
  const session = useAuditedSession();
  let savedSecret: string | undefined;
  let membershipStub: sinon.SinonStub;

  before(() => {
    savedSecret = process.env.NOVU_INTERNAL_AUTH_SECRET;
    process.env.NOVU_INTERNAL_AUTH_SECRET = SECRET;
  });

  after(() => {
    process.env.NOVU_INTERNAL_AUTH_SECRET = savedSecret ?? '';
  });

  beforeEach(() => {
    // The API reads membership from Clerk, which the test server cannot reach.
    membershipStub = sinon
      .stub(EEOrganizationRepository.prototype, 'getUserOrganizationMembership')
      .callsFake(async (userId: string, organizationId: string) =>
        userId === session().user._id && organizationId === session().organization._id
          ? { role: MemberRoleEnum.OWNER, permissions: [PermissionsEnum.WORKFLOW_READ, PermissionsEnum.WORKFLOW_WRITE] }
          : null
      );
  });

  afterEach(() => {
    membershipStub.restore();
  });

  function internalToken(claims: Record<string, unknown> = {}): string {
    return jwt.sign(
      {
        sub: session().user._id,
        organizationId: session().organization._id,
        environmentId: session().environment._id,
        aud: INTERNAL_AUTH_AUDIENCE,
        iat: nowSeconds(),
        exp: nowSeconds() + 60,
        ...claims,
      },
      SECRET,
      { algorithm: 'HS256' }
    );
  }

  /** A workflow the Copilot creates, as its MCP tool does, from the loopback call's own browser. */
  function createWithCopilotToken(claims: Record<string, unknown> = {}) {
    return session()
      .testAgent.post('/v2/workflows')
      .set('Authorization', `${ApiAuthSchemeEnum.INTERNAL} ${internalToken(claims)}`)
      .set('User-Agent', 'node')
      .send({ name: 'Order shipped', workflowId: 'order-shipped', active: true, steps: [] })
      .expect(201);
  }

  /** A save with the Copilot's token, the whole workflow as the editor sends it. */
  function saveWithCopilotToken(
    saved: { _id: string },
    changes: { name: string },
    claims: Record<string, unknown> = {}
  ) {
    return session()
      .testAgent.put(`/v2/workflows/${saved._id}`)
      .set('Authorization', `${ApiAuthSchemeEnum.INTERNAL} ${internalToken(claims)}`)
      .set('User-Agent', 'node')
      .send({ ...saved, steps: [], ...changes })
      .expect(200);
  }

  it("records the member's change through the Copilot with the IP address and browser of their request to the chat", async () => {
    await createWithCopilotToken({ origin: FROM_THE_BROWSER });

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_CREATED);
    expect(event.actor).to.deep.include({ type: AuditActorTypeEnum.MEMBER, id: session().user._id });
    expect(event).to.deep.include({ source: AuditSourceEnum.COPILOT, ...FROM_THE_BROWSER });
  });

  it("records no IP address or browser for a token that names none, rather than the loopback call's own", async () => {
    await createWithCopilotToken();

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_CREATED);
    expect(event.source).to.equal(AuditSourceEnum.COPILOT);
    expect([event.ip, event.userAgent]).to.deep.equal([undefined, undefined]);
  });

  describe("the member's Discard of the Copilot's edit", () => {
    const DISCARD = { ...FROM_THE_BROWSER, source: AuditSourceEnum.DASHBOARD };

    it("records it as their own change in the dashboard, apart from the Copilot's run, which keeps the edit", async () => {
      const { body } = await createWithCopilotToken({ origin: FROM_THE_BROWSER });
      await saveWithCopilotToken(body.data, { name: 'Order on its way' }, { origin: FROM_THE_BROWSER });
      await saveWithCopilotToken(body.data, { name: 'Order shipped' }, { origin: DISCARD });

      const updates = await findAuditEvents(session(), AuditActionEnum.WORKFLOW_UPDATED);
      const bySource = new Map(updates.map((update) => [update.source, update]));
      const copilotSave = bySource.get(AuditSourceEnum.COPILOT) as AuditEventEntity;
      const discard = bySource.get(AuditSourceEnum.DASHBOARD) as AuditEventEntity;

      expect(updates).to.have.length(2);
      expect([...bySource.keys()].sort()).to.deep.equal([AuditSourceEnum.COPILOT, AuditSourceEnum.DASHBOARD]);
      expect(changesByField(copilotSave).name).to.deep.include({ before: 'Order shipped', after: 'Order on its way' });
      expect(discard.actor).to.deep.include({ type: AuditActorTypeEnum.MEMBER, id: session().user._id });
      expect(discard).to.deep.include(FROM_THE_BROWSER);
      expect(changesByField(discard).name).to.deep.include({ before: 'Order on its way', after: 'Order shipped' });
    });

    it('records the Discard of a workflow the Copilot created as their own deletion in the dashboard', async () => {
      const { body } = await createWithCopilotToken({ origin: FROM_THE_BROWSER });

      await session()
        .testAgent.delete(`/v2/workflows/${body.data._id}`)
        .set('Authorization', `${ApiAuthSchemeEnum.INTERNAL} ${internalToken({ origin: DISCARD })}`)
        .expect(204);

      const created = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_CREATED);
      const deleted = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_DELETED);
      expect(created.source).to.equal(AuditSourceEnum.COPILOT);
      expect(deleted.actor).to.deep.include({ type: AuditActorTypeEnum.MEMBER, id: session().user._id });
      expect(deleted).to.deep.include({ source: AuditSourceEnum.DASHBOARD, ...FROM_THE_BROWSER });
    });
  });
});
