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
import { expectOneAuditEvent, useAuditedSession } from './audit-e2e.helpers';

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
});
