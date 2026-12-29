import type { AuditEventEntity } from '@novu/dal';
import {
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  type IAuditEvent,
  type IAuditEventsPage,
  StepTypeEnum,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import { expect } from 'chai';
import {
  changesByField,
  expectMemberFromDashboard,
  expectOneAuditEvent,
  findAuditEvents,
  useAuditedSession,
} from './audit-e2e.helpers';

describe('Audit log: translations #novu-v2', () => {
  const session = useAuditedSession();
  let workflowId: string;

  async function createWorkflow(overrides: Record<string, unknown> = {}) {
    const { body } = await session()
      .testAgent.post('/v2/workflows')
      .send({
        name: 'Welcome email',
        workflowId: 'welcome-email',
        source: WorkflowCreationSourceEnum.EDITOR,
        active: true,
        isTranslationEnabled: true,
        steps: [{ name: 'In-App Step', type: StepTypeEnum.IN_APP, controlValues: { body: '{{t.welcome}}' } }],
        ...overrides,
      })
      .expect(201);

    return body.data;
  }

  beforeEach(async () => {
    workflowId = (await createWorkflow()).workflowId;
  });

  /** The one event of a translation's creation, by the resource and locale it names. */
  async function expectCreatedTranslation(identifier: string): Promise<AuditEventEntity> {
    const events = await findAuditEvents(session(), AuditActionEnum.TRANSLATION_CREATED);
    const ofTranslation = events.filter((event) => event.resource.identifier === identifier);

    expect(ofTranslation, `created events of ${identifier}`).to.have.length(1);

    return ofTranslation[0];
  }

  /** Every action in the log, newest first, as the Audit logs page lists it. */
  async function listedActions(): Promise<string[]> {
    const { body } = await session().testAgent.get('/v2/audit-logs').expect(200);

    return (body as IAuditEventsPage).data.map((event) => event.action);
  }

  function saveTranslation(content: Record<string, unknown>) {
    return session()
      .testAgent.post('/v2/translations')
      .send({ resourceId: workflowId, resourceType: 'workflow', locale: 'de_DE', content })
      .expect(200);
  }

  it("records the default locale's translation that a workflow created with translations on starts with", async () => {
    const event = await expectCreatedTranslation(`${workflowId}/en_US`);
    expectMemberFromDashboard(event, session());
    expect(String(event._environmentId)).to.equal(session().environment._id);
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.TRANSLATION,
      name: 'Welcome email (en_US)',
    });
    // It starts with no keys.
    expect(event.changes).to.deep.equal([]);
    expect(await listedActions()).to.deep.equal([
      AuditActionEnum.TRANSLATION_CREATED,
      AuditActionEnum.WORKFLOW_CREATED,
    ]);
  });

  it("credits the default locale's translation of a workflow made for the Copilot to build as the workflow is", async () => {
    await createWorkflow({
      name: 'Forgot password',
      workflowId: 'forgot-password',
      __source: WorkflowCreationSourceEnum.AI,
    });

    const event = await expectCreatedTranslation('forgot-password/en_US');
    expect(event.actor).to.deep.include({ type: AuditActorTypeEnum.MEMBER, id: session().user._id });
    expect(event.source).to.equal(AuditSourceEnum.COPILOT);
  });

  describe('a workflow created with translations off', () => {
    const identifier = 'order-shipped/en_US';
    let saved: { _id: string; steps: Array<Record<string, unknown> & { controls: { values: unknown } }> };

    beforeEach(async () => {
      saved = await createWorkflow({
        name: 'Order shipped',
        workflowId: 'order-shipped',
        isTranslationEnabled: false,
      });
    });

    /** A save as the editor sends it: the whole workflow. */
    function saveWithTranslationsOn(description: string) {
      return session()
        .testAgent.put(`/v2/workflows/${saved._id}`)
        .send({
          ...saved,
          description,
          isTranslationEnabled: true,
          steps: saved.steps.map(({ _id, stepId, name, type, controls }) => ({
            _id,
            stepId,
            name,
            type,
            controlValues: controls.values,
          })),
        })
        .expect(200);
    }

    it("records the default locale's translation once, after the save that turned translations on", async () => {
      await saveWithTranslationsOn('Sent when the order leaves');
      await saveWithTranslationsOn('Sent when the order is on its way');

      const event = await expectCreatedTranslation(identifier);
      expectMemberFromDashboard(event, session());
      expect((await listedActions()).slice(0, 2)).to.deep.equal([
        AuditActionEnum.TRANSLATION_CREATED,
        AuditActionEnum.WORKFLOW_UPDATED,
      ]);
    });

    it('records it when translations are turned on through a patch', async () => {
      await session().testAgent.patch(`/v2/workflows/${saved._id}`).send({ isTranslationEnabled: true }).expect(200);

      expectMemberFromDashboard(await expectCreatedTranslation(identifier), session());
    });
  });

  it("records the default locale's translation of a layout saved with translations on", async () => {
    await session()
      .testAgent.post('/v2/layouts')
      .send({ layoutId: 'brand', name: 'Brand', isTranslationEnabled: true, __source: 'dashboard' })
      .expect(201);

    const event = await expectCreatedTranslation('brand/en_US');
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ type: AuditResourceTypeEnum.TRANSLATION, name: 'Brand (en_US)' });
    expect((await listedActions()).slice(0, 2)).to.deep.equal([
      AuditActionEnum.TRANSLATION_CREATED,
      AuditActionEnum.LAYOUT_CREATED,
    ]);
  });

  it('records a new locale of a workflow, named by the workflow and the locale, with what it was saved with', async () => {
    await saveTranslation({ welcome: 'Willkommen', email: { subject: 'Hallo' } });

    const event = await expectCreatedTranslation(`${workflowId}/de_DE`);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.TRANSLATION,
      name: 'Welcome email (de_DE)',
    });
    expect(event.changes).to.deep.equal([
      { field: 'content.email.subject', after: 'Hallo' },
      { field: 'content.welcome', after: 'Willkommen' },
    ]);
  });

  it('records nothing of its own for the translations a duplicate copies', async () => {
    await saveTranslation({ welcome: 'Willkommen' });

    await session()
      .testAgent.post(`/v2/workflows/${workflowId}/duplicate`)
      .send({ name: 'Welcome email (Copy)' })
      .expect(201);

    await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_DUPLICATED);
    const created = await findAuditEvents(session(), AuditActionEnum.TRANSLATION_CREATED);
    expect(created.map((event) => event.resource.identifier)).to.have.members([
      `${workflowId}/en_US`,
      `${workflowId}/de_DE`,
    ]);
  });

  it('records an updated locale with the keys that changed', async () => {
    await saveTranslation({ welcome: 'Willkommen', goodbye: 'Tschüss' });

    await saveTranslation({ welcome: 'Hallo', goodbye: 'Tschüss' });

    const event = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_UPDATED);
    expectMemberFromDashboard(event, session());
    expect(changesByField(event)).to.deep.equal({
      'content.welcome': { field: 'content.welcome', before: 'Willkommen', after: 'Hallo' },
    });
  });

  describe('saves of the same locale in a row', () => {
    /** What each save of a merged update changed the `welcome` key from and to, in the order the saves were kept. */
    function welcomeOfSaves(event: Pick<IAuditEvent | AuditEventEntity, 'saves'>) {
      return event.saves?.map(({ changes }) => {
        expect(changes.map((change) => change.field)).to.deep.equal(['content.welcome']);

        return [changes[0].before, changes[0].after] as const;
      });
    }

    it('become one row that keeps each save and is found by the id of any of them', async () => {
      await saveTranslation({ welcome: '[welcome]' });

      for (const welcome of ['W', 'Will', 'Willkommen']) {
        await saveTranslation({ welcome });
      }

      const row = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_UPDATED);
      const { body } = await session().testAgent.get(`/v2/audit-logs/${row.saves?.[1].id}`).expect(200);
      const event: IAuditEvent = body.data;

      expect(event.id).to.equal(String(row._id));
      expect(event.run?.saves).to.equal(3);
      expect(event.changes).to.deep.equal([{ field: 'content.welcome', before: '[welcome]', after: 'Willkommen' }]);
      expect(welcomeOfSaves(event)).to.deep.equal([
        ['[welcome]', 'W'],
        ['W', 'Will'],
        ['Will', 'Willkommen'],
      ]);
    });

    it('stay apart from the saves of another locale', async () => {
      const saveFrench = (welcome: string) =>
        session()
          .testAgent.post('/v2/translations')
          .send({ resourceId: workflowId, resourceType: 'workflow', locale: 'fr_FR', content: { welcome } })
          .expect(200);
      await saveTranslation({ welcome: 'Hallo' });
      await saveFrench('Salut');

      await saveTranslation({ welcome: 'Willkommen' });
      await saveFrench('Bienvenue');
      await saveTranslation({ welcome: 'Servus' });

      const rows = await findAuditEvents(session(), AuditActionEnum.TRANSLATION_UPDATED);
      const saves = Object.fromEntries(rows.map((row) => [row.resource.name, row.run?.saves]));

      expect(rows).to.have.length(2);
      expect(saves).to.deep.equal({ 'Welcome email (de_DE)': 2, 'Welcome email (fr_FR)': 1 });
    });

    it('record the same content sent several times at the same moment once', async () => {
      await saveTranslation({ welcome: 'Hallo' });

      await Promise.all(Array.from({ length: 5 }, () => saveTranslation({ welcome: 'Willkommen' })));

      const row = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_UPDATED);
      expect(welcomeOfSaves(row)).to.deep.equal([['Hallo', 'Willkommen']]);
    });

    it('each record the value they replaced when they are sent at the same moment', async () => {
      const burst = Array.from({ length: 10 }, (_, index) => `burst-${index}`);
      await saveTranslation({ welcome: 'Hallo' });

      await Promise.all(burst.map((welcome) => saveTranslation({ welcome })));

      const row = await expectOneAuditEvent(session(), AuditActionEnum.TRANSLATION_UPDATED);
      const replacedBy = new Map(welcomeOfSaves(row));

      // The saves land in no set order, but they form one chain that starts at the value before the burst.
      const chain: unknown[] = [];
      for (let value = replacedBy.get('Hallo'); value && !chain.includes(value); value = replacedBy.get(value)) {
        chain.push(value);
      }

      expect(row.saves).to.have.length(burst.length);
      expect(chain).to.have.members(burst);

      const { body } = await session().testAgent.get(`/v2/translations/workflow/${workflowId}/de_DE`).expect(200);
      expect(body.data.content).to.deep.equal({ welcome: chain.at(-1) });
    });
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
