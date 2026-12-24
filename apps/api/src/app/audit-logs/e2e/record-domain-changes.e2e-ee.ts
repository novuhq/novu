import { randomBytes } from 'node:crypto';
import dns from 'node:dns';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import {
  expectMemberFromDashboard,
  expectNoAuditEvent,
  expectOneAuditEvent,
  useAuditedSession,
} from './audit-e2e.helpers';

describe('Audit log: domains #novu-v2', () => {
  const session = useAuditedSession();
  const mailServer = 'mail.e2e.example.test';
  const savedMailServer = process.env.MAIL_SERVER_DOMAIN;

  before(() => {
    process.env.MAIL_SERVER_DOMAIN = mailServer;
  });

  after(() => {
    process.env.MAIL_SERVER_DOMAIN = savedMailServer;
  });

  afterEach(() => {
    sinon.restore();
  });

  async function createDomain(): Promise<{ id: string; name: string }> {
    const name = `e2e-${randomBytes(6).toString('hex')}.example.test`;
    const { body } = await session().testAgent.post('/v1/domains').send({ name }).expect(201);

    return { id: body.data._id, name };
  }

  it('records a created domain once, named as itself', async () => {
    const domain = await createDomain();

    const event = await expectOneAuditEvent(session(), AuditActionEnum.DOMAIN_CREATED);

    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ type: AuditResourceTypeEnum.DOMAIN, id: domain.id, name: domain.name });
    expect(event._environmentId).to.equal(session().environment._id);
  });

  it('records a domain once it is verified, and not on later checks that find it verified', async () => {
    const domain = await createDomain();
    sinon.stub(dns.promises, 'resolveMx').resolves([{ exchange: mailServer, priority: 10 }]);

    await session().testAgent.post(`/v1/domains/${domain.name}/verify`).expect(200);
    await session().testAgent.post(`/v1/domains/${domain.name}/verify`).expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.DOMAIN_VERIFIED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id: domain.id, name: domain.name });
  });

  it('records nothing when a check finds the domain not set up yet', async () => {
    const domain = await createDomain();
    sinon.stub(dns.promises, 'resolveMx').resolves([]);

    await session().testAgent.post(`/v1/domains/${domain.name}/verify`).expect(200);

    await expectNoAuditEvent(session(), AuditActionEnum.DOMAIN_VERIFIED);
  });

  it('records an updated domain with its data before and after', async () => {
    const domain = await createDomain();

    await session()
      .testAgent.patch(`/v1/domains/${domain.name}`)
      .send({ data: { team: 'support' } })
      .expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.DOMAIN_UPDATED);
    expectMemberFromDashboard(event, session());
    expect(event.changes).to.deep.equal([{ field: 'data.team', after: 'support' }]);
  });

  it('records a deleted domain once, with no row for the routes that go with it', async () => {
    const domain = await createDomain();
    await session().testAgent.post(`/v1/domains/${domain.name}/routes`).send({ address: 'support', type: 'webhook' });

    await session().testAgent.delete(`/v1/domains/${domain.name}`).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.DOMAIN_DELETED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id: domain.id, name: domain.name });
    await expectNoAuditEvent(session(), AuditActionEnum.DOMAIN_ROUTE_DELETED);
  });

  describe('routes', () => {
    it('records a created route, named by its full address', async () => {
      const domain = await createDomain();

      const { body } = await session()
        .testAgent.post(`/v1/domains/${domain.name}/routes`)
        .send({ address: 'support', type: 'webhook' })
        .expect(201);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.DOMAIN_ROUTE_CREATED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({
        type: AuditResourceTypeEnum.DOMAIN_ROUTE,
        id: body.data._id,
        name: `support@${domain.name}`,
      });
    });

    it('records an updated route with what changed', async () => {
      const domain = await createDomain();
      await session().testAgent.post(`/v1/domains/${domain.name}/routes`).send({ address: 'support', type: 'webhook' });

      await session()
        .testAgent.patch(`/v1/domains/${domain.name}/routes/support`)
        .send({ data: { queue: 'billing' } })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.DOMAIN_ROUTE_UPDATED);
      expectMemberFromDashboard(event, session());
      expect(event.changes).to.deep.equal([{ field: 'data.queue', after: 'billing' }]);
    });

    it('records a deleted route', async () => {
      const domain = await createDomain();
      await session().testAgent.post(`/v1/domains/${domain.name}/routes`).send({ address: 'support', type: 'webhook' });

      await session().testAgent.delete(`/v1/domains/${domain.name}/routes/support`).expect(204);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.DOMAIN_ROUTE_DELETED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ name: `support@${domain.name}` });
    });
  });
});
