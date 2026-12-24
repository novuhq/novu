import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import {
  expectMemberFromDashboard,
  expectNoAuditEvent,
  expectOneAuditEvent,
  findAuditEvents,
  useAuditedSession,
} from './audit-e2e.helpers';

describe('Audit log: layouts #novu-v2', () => {
  const session = useAuditedSession();

  async function createLayout(layoutId = 'audit-layout', name = 'Audit layout'): Promise<string> {
    const { body } = await session()
      .testAgent.post('/v2/layouts')
      .send({ layoutId, name, __source: 'dashboard' })
      .expect(201);

    return body.data._id;
  }

  it('records a layout created in the editor once, though the editor saves it through older code', async () => {
    const id = await createLayout();

    const event = await expectOneAuditEvent(session(), AuditActionEnum.LAYOUT_CREATED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.LAYOUT,
      id,
      identifier: 'audit-layout',
      name: 'Audit layout',
    });
  });

  it('records one update per save of the editor, with the fields it changed', async () => {
    await createLayout();

    await session().testAgent.put('/v2/layouts/audit-layout').send({ name: 'Renamed layout' }).expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.LAYOUT_UPDATED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ name: 'Renamed layout' });
    expect(event.changes).to.deep.include({ field: 'name', before: 'Audit layout', after: 'Renamed layout' });
  });

  it('records a deleted layout', async () => {
    await createLayout('first-layout', 'First layout');
    const id = await createLayout();

    await session().testAgent.delete('/v2/layouts/audit-layout').expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.LAYOUT_DELETED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id, name: 'Audit layout' });
  });

  it('records a duplicate once, naming the layout it copies by id and name, with no separate created row', async () => {
    const originalId = await createLayout();

    const { body } = await session()
      .testAgent.post('/v2/layouts/audit-layout/duplicate')
      .send({ name: 'Audit layout copy' })
      .expect(201);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.LAYOUT_DUPLICATED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id: body.data._id, name: 'Audit layout copy' });
    expect(event.details).to.deep.equal({ duplicatedFrom: { id: originalId, name: 'Audit layout' } });
    expect(await findAuditEvents(session(), AuditActionEnum.LAYOUT_CREATED)).to.have.length(1);
  });

  it('records a new default layout, naming the one it replaces', async () => {
    const { body } = await session()
      .testAgent.post('/v1/layouts')
      .send({ name: 'Brand', identifier: 'brand', content: '<div>{{{body}}}</div>', isDefault: false })
      .expect(201);

    await session().testAgent.post(`/v1/layouts/${body.data._id}/default`).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.LAYOUT_DEFAULT_SET);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ id: body.data._id, name: 'Brand' });
    expect(event.details).to.deep.equal({ previousDefaultLayout: 'Default' });
    await expectNoAuditEvent(session(), AuditActionEnum.LAYOUT_UPDATED);
  });
});
