import { AuditActionEnum, AuditResourceTypeEnum, StepTypeEnum, WorkflowCreationSourceEnum } from '@novu/shared';
import { expect } from 'chai';
import { changesByField, expectMemberFromDashboard, expectOneAuditEvent, useAuditedSession } from './audit-e2e.helpers';

describe('Audit log: translations #novu-v2', () => {
  const session = useAuditedSession();
  let workflowId: string;

  beforeEach(async () => {
    const { body } = await session()
      .testAgent.post('/v2/workflows')
      .send({
        name: 'Welcome email',
        workflowId: 'welcome-email',
        source: WorkflowCreationSourceEnum.EDITOR,
        active: true,
        isTranslationEnabled: true,
        steps: [{ name: 'In-App Step', type: StepTypeEnum.IN_APP, controlValues: { body: '{{t.welcome}}' } }],
      })
      .expect(201);
    workflowId = body.data.workflowId;
  });

  function saveTranslation(content: Record<string, unknown>) {
    return session()
      .testAgent.post('/v2/translations')
      .send({ resourceId: workflowId, resourceType: 'workflow', locale: 'de_DE', content })
      .expect(200);
  }

  it('records a new locale of a workflow, named by the workflow and the locale', async () => {
    await saveTranslation({ welcome: 'Willkommen' });

    const event = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_CREATED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.TRANSLATION,
      identifier: `${workflowId}/de_DE`,
      name: 'Welcome email (de_DE)',
    });
  });

  it('records an updated locale with the keys that changed', async () => {
    await saveTranslation({ welcome: 'Willkommen', goodbye: 'Tschüss' });

    await saveTranslation({ welcome: 'Hallo', goodbye: 'Tschüss' });

    const event = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_UPDATED);
    expectMemberFromDashboard(event, session());
    expect(event.changes).to.deep.equal([{ field: 'content.welcome', before: 'Willkommen', after: 'Hallo' }]);
  });

  it('records a deleted locale', async () => {
    await saveTranslation({ welcome: 'Willkommen' });

    await session().testAgent.delete(`/v2/translations/workflow/${workflowId}/de_DE`).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_DELETED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ name: 'Welcome email (de_DE)' });
  });

  it("records deleting all of a workflow's translations once", async () => {
    await saveTranslation({ welcome: 'Willkommen' });

    await session().testAgent.delete(`/v2/translations/workflow/${workflowId}`).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_GROUP_DELETED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.TRANSLATION_GROUP,
      identifier: workflowId,
      name: 'Welcome email',
    });
  });

  it('records one import of a translations file, naming what it changed', async () => {
    await session()
      .testAgent.post('/v2/translations/master-json')
      .send({ locale: 'de_DE', masterJson: { workflows: { [workflowId]: { welcome: 'Willkommen' } } } })
      .expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_IMPORTED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ identifier: 'de_DE' });
    expect(event.details?.resources).to.deep.equal([workflowId]);
  });

  it('records a translation group created, updated and deleted through the older translations API', async () => {
    // The older API needs a default locale before it creates a group.
    await session().testAgent.patch('/v1/translations/language').send({ locale: 'en_US' }).expect(204);
    await session()
      .testAgent.post('/v1/translations/groups')
      .send({ name: 'Onboarding', identifier: 'onboarding', locales: ['en_US', 'de_DE'] })
      .expect(201);

    const created = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_GROUP_CREATED);
    expectMemberFromDashboard(created, session());
    expect(created._environmentId).to.equal(session().environment._id);
    expect(created.resource).to.deep.include({
      type: AuditResourceTypeEnum.TRANSLATION_GROUP,
      identifier: 'onboarding',
      name: 'Onboarding',
    });
    expect((created.details as { locales: string[] }).locales).to.have.members(['en_US', 'de_DE']);

    await session()
      .testAgent.patch('/v1/translations/groups/onboarding')
      .send({ name: 'Onboarding emails', identifier: 'onboarding', locales: ['en_US'] })
      .expect(200);

    const updated = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_GROUP_UPDATED);
    expect(updated.resource).to.deep.include({ identifier: 'onboarding', name: 'Onboarding emails' });
    expect(changesByField(updated)).to.deep.include({
      name: { field: 'name', before: 'Onboarding', after: 'Onboarding emails' },
      locales: { field: 'locales', before: ['de_DE', 'en_US'], after: ['en_US'] },
    });

    await session().testAgent.delete('/v1/translations/groups/onboarding').expect(204);

    const deleted = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_GROUP_DELETED);
    expect(deleted.resource).to.deep.include({
      type: AuditResourceTypeEnum.TRANSLATION_GROUP,
      identifier: 'onboarding',
    });
  });

  it('records a new default locale set through the older translations API', async () => {
    await session().testAgent.patch('/v1/translations/language').send({ locale: 'de_DE' }).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_DEFAULT_LOCALE_CHANGED);
    expectMemberFromDashboard(event, session());
    expect(event.changes).to.deep.equal([{ field: 'defaultLocale', before: 'en_US', after: 'de_DE' }]);
    expect(event._environmentId).to.equal(undefined);
  });
});
