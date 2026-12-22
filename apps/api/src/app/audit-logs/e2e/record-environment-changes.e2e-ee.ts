import { AgentRepository, EnvironmentRepository, LayoutRepository, NotificationTemplateRepository } from '@novu/dal';
import {
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  IAuditEvent,
  IAuditEventsPage,
  ResourceOriginEnum,
  StepTypeEnum,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import { expect } from 'chai';
import {
  changesByField,
  expectMemberFromDashboard,
  expectNoAuditEvent,
  expectOneAuditEvent,
  findAuditEvents,
  useAuditedSession,
} from './audit-e2e.helpers';

describe('Audit log: environments, variables, API keys and CLI logins #novu-v2', () => {
  const session = useAuditedSession();
  const environmentRepository = new EnvironmentRepository();

  async function createEnvironment(name = 'Staging'): Promise<string> {
    const { body } = await session().testAgent.post('/v1/environments').send({ name, color: '#2a9d8f' }).expect(201);

    return body.data._id;
  }

  async function productionEnvironmentId(): Promise<string> {
    const production = await environmentRepository.findOne({
      _organizationId: session().organization._id,
      name: 'Production',
    });

    return production?._id as string;
  }

  describe('environments', () => {
    it('records a created environment once, with nothing for the key, layout and integrations made with it', async () => {
      const id = await createEnvironment();

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_CREATED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ type: AuditResourceTypeEnum.ENVIRONMENT, id, name: 'Staging' });
      await expectNoAuditEvent(session(), AuditActionEnum.INTEGRATION_CREATED);
      await expectNoAuditEvent(session(), AuditActionEnum.LAYOUT_CREATED);
      await expectNoAuditEvent(session(), AuditActionEnum.API_KEY_CREATED);
    });

    it('records an updated environment with its new name and color', async () => {
      const id = await createEnvironment();

      await session().testAgent.put(`/v1/environments/${id}`).send({ name: 'QA', color: '#e76f51' }).expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_UPDATED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ id, name: 'QA' });
      expect(changesByField(event)).to.deep.equal({
        color: { field: 'color', before: '#2a9d8f', after: '#e76f51' },
        name: { field: 'name', before: 'Staging', after: 'QA' },
      });
      await expectNoAuditEvent(session(), AuditActionEnum.ENVIRONMENT_BRIDGE_URL_UPDATED);
    });

    it('records a new bridge URL apart from the other settings', async () => {
      const id = await createEnvironment();

      await session()
        .testAgent.put(`/v1/environments/${id}`)
        .send({ bridge: { url: 'https://1.1.1.1/api/novu' } })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_BRIDGE_URL_UPDATED);
      expectMemberFromDashboard(event, session());
      expect(event.changes).to.deep.equal([{ field: 'bridgeUrl', after: 'https://1.1.1.1/api/novu' }]);
      await expectNoAuditEvent(session(), AuditActionEnum.ENVIRONMENT_UPDATED);
    });

    it('records a deleted environment once, with nothing for the integrations removed with it', async () => {
      const id = await createEnvironment();

      await session().testAgent.delete(`/v1/environments/${id}`).expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_DELETED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ id, name: 'Staging' });
      await expectNoAuditEvent(session(), AuditActionEnum.INTEGRATION_DELETED);
    });

    it('records one publish, with nothing for the layouts it copies into the target', async () => {
      await session()
        .testAgent.post('/v2/layouts')
        .send({ layoutId: 'audit-layout', name: 'Audit layout', __source: 'dashboard' })
        .expect(201);
      const productionId = await productionEnvironmentId();

      await session().testAgent.post(`/v2/environments/${productionId}/publish`).send({}).expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED);
      const layout = await new LayoutRepository().findOne(
        { _environmentId: productionId, _organizationId: session().organization._id, identifier: 'audit-layout' },
        '_id'
      );
      expectMemberFromDashboard(event, session());
      expect(event._environmentId).to.equal(productionId);
      expect(event.details).to.deep.include({
        fromEnvironment: { id: session().environment._id, name: 'Development' },
      });
      expect(event.details?.published).to.deep.include({
        type: 'layout',
        id: layout?._id,
        identifier: 'audit-layout',
        name: 'Audit layout',
        action: 'created',
      });
      expect(event.relatedResourceIds).to.include(layout?._id);

      const layoutsCreated = await findAuditEvents(session(), AuditActionEnum.LAYOUT_CREATED);
      expect(layoutsCreated.map((created) => created._environmentId)).to.deep.equal([session().environment._id]);
    });

    it('lists each published workflow by its id there, and its history finds the publish, which shows no search ids', async () => {
      await session()
        .testAgent.post('/v2/workflows')
        .send({
          name: 'Audit publish',
          workflowId: 'audit-publish',
          source: WorkflowCreationSourceEnum.EDITOR,
          active: true,
          steps: [{ name: 'In-App Step', type: StepTypeEnum.IN_APP, controlValues: { body: 'Hello' } }],
        })
        .expect(201);
      const productionId = await productionEnvironmentId();

      await session().testAgent.post(`/v2/environments/${productionId}/publish`).send({}).expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED);
      const workflow = await new NotificationTemplateRepository().findByTriggerIdentifier(
        productionId,
        'audit-publish'
      );
      const workflowId = workflow?._id as string;
      expect(event.details?.published).to.deep.include({
        type: 'workflow',
        id: workflowId,
        identifier: 'audit-publish',
        name: 'Audit publish',
        action: 'created',
      });
      expect(event.details?.publishedCount).to.equal((event.details?.published as unknown[]).length);
      expect(event.relatedResourceIds).to.include.members([workflowId, 'audit-publish']);

      // View history reads a workflow by its identifier; a pasted id finds it too.
      for (const resourceId of ['audit-publish', workflowId]) {
        const { body } = await session().testAgent.get(`/v2/audit-logs?resourceId=${resourceId}`).expect(200);
        const listed = (body as IAuditEventsPage).data.find((row) => row.id === event._id);

        expect(listed, `found by ${resourceId}`).not.to.equal(undefined);
        expect(listed).not.to.have.property('relatedResourceIds');
      }

      const { body: one } = await session().testAgent.get(`/v2/audit-logs/${event._id}`).expect(200);
      expect((one.data as IAuditEvent).details).to.deep.include({ publishedCount: event.details?.publishedCount });
      expect(one.data).not.to.have.property('relatedResourceIds');
    });

    /** A layout and an email workflow that uses it, both only in Development. */
    async function createEmailWorkflowWithLayout(name: string): Promise<string> {
      await session()
        .testAgent.post('/v2/layouts')
        .send({ layoutId: `${name}-layout`, name: `${name} layout`, __source: 'dashboard' })
        .expect(201);
      const { body } = await session()
        .testAgent.post('/v2/workflows')
        .send({
          name: `${name} email`,
          workflowId: `${name}-email`,
          source: WorkflowCreationSourceEnum.EDITOR,
          active: true,
          steps: [
            {
              name: 'Email Step',
              type: StepTypeEnum.EMAIL,
              controlValues: { subject: 'Hello', body: 'Hello', layoutId: `${name}-layout` },
            },
          ],
        })
        .expect(201);

      return body.data._id;
    }

    /** The publish lists the layout the workflow copied along once, by its id in Production. */
    async function expectCopiedLayoutListed(productionId: string, name: string): Promise<void> {
      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED);
      const layout = await new LayoutRepository().findOne(
        { _environmentId: productionId, _organizationId: session().organization._id, identifier: `${name}-layout` },
        '_id'
      );
      const published = event.details?.published as Array<Record<string, unknown>>;

      expect(published.filter((item) => item.identifier === `${name}-layout`)).to.deep.equal([
        { type: 'layout', id: layout?._id, identifier: `${name}-layout`, name: `${name} layout`, action: 'created' },
      ]);
      expect(published.map((item) => item.identifier)).to.include(`${name}-email`);
      expect(event.details?.publishedCount).to.equal(published.length);
      expect(event.relatedResourceIds).to.include(layout?._id);
    }

    it('lists the layout a published workflow copies along, by its id there, when the publish takes in just the workflow', async () => {
      await createEmailWorkflowWithLayout('audit-copied');
      const productionId = await productionEnvironmentId();

      await session()
        .testAgent.post(`/v2/environments/${productionId}/publish`)
        .send({ resources: [{ resourceType: 'workflow', resourceId: 'audit-copied-email' }] })
        .expect(200);

      await expectCopiedLayoutListed(productionId, 'audit-copied');
    });

    it('lists the layout a workflow copies along once when the publish takes in everything', async () => {
      await createEmailWorkflowWithLayout('audit-everything');
      const productionId = await productionEnvironmentId();

      await session().testAgent.post(`/v2/environments/${productionId}/publish`).send({}).expect(200);

      await expectCopiedLayoutListed(productionId, 'audit-everything');
    });

    it('leaves out a layout a workflow copies along unchanged', async () => {
      const workflowId = await createEmailWorkflowWithLayout('audit-unchanged');
      const productionId = await productionEnvironmentId();
      await session().testAgent.post(`/v2/environments/${productionId}/publish`).send({}).expect(200);

      // Only the workflow changes, so its next publish copies the layout along unchanged.
      await session().testAgent.patch(`/v2/workflows/${workflowId}`).send({ active: false }).expect(200);
      await session()
        .testAgent.post(`/v2/environments/${productionId}/publish`)
        .send({ resources: [{ resourceType: 'workflow', resourceId: 'audit-unchanged-email' }] })
        .expect(200);

      const [latest] = (await findAuditEvents(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED)).sort((first, second) =>
        String(second._id).localeCompare(String(first._id))
      );
      const published = latest.details?.published as Array<Record<string, unknown>>;
      expect(published.map((item) => item.identifier)).to.deep.equal(['audit-unchanged-email']);
    });

    it('lists the layout a failed workflow saved before it failed, by its id there, with the failure counted', async () => {
      const production = await productionEnvironmentId();
      await session()
        .testAgent.post('/v2/layouts')
        .send({ layoutId: 'audit-saved-layout', name: 'audit-saved layout', __source: 'dashboard' })
        .expect(201);
      await session()
        .testAgent.post('/v2/layouts')
        .send({ layoutId: 'audit-code-first-layout', name: 'audit-code-first layout', __source: 'dashboard' })
        .expect(201);
      await session()
        .testAgent.post('/v2/workflows')
        .send({
          name: 'audit-failing email',
          workflowId: 'audit-failing-email',
          source: WorkflowCreationSourceEnum.EDITOR,
          active: true,
          steps: [
            {
              name: 'Saved Layout Email',
              type: StepTypeEnum.EMAIL,
              controlValues: { subject: 'Hello', body: 'Hello', layoutId: 'audit-saved-layout' },
            },
            {
              name: 'Code-first Layout Email',
              type: StepTypeEnum.EMAIL,
              controlValues: { subject: 'Hello', body: 'Hello', layoutId: 'audit-code-first-layout' },
            },
          ],
        })
        .expect(201);
      // A publish can't copy a code-first layout: that copy fails, while the other layout's copy saves it in Production.
      await new LayoutRepository().update(
        {
          _environmentId: session().environment._id,
          _organizationId: session().organization._id,
          identifier: 'audit-code-first-layout',
        },
        { $set: { origin: ResourceOriginEnum.EXTERNAL } }
      );

      const { status } = await session()
        .testAgent.post(`/v2/environments/${production}/publish`)
        .send({ resources: [{ resourceType: 'workflow', resourceId: 'audit-failing-email' }] });

      expect(status).to.be.at.least(400);
      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED);
      const layout = await new LayoutRepository().findOne(
        { _environmentId: production, _organizationId: session().organization._id, identifier: 'audit-saved-layout' },
        '_id'
      );
      expect(layout?._id).to.be.a('string');
      expect(event.details?.published).to.deep.equal([
        {
          type: 'layout',
          id: layout?._id,
          identifier: 'audit-saved-layout',
          name: 'audit-saved layout',
          action: 'created',
        },
      ]);
      expect(event.details).to.deep.include({ publishedCount: 1, failed: 1 });
      expect(event.relatedResourceIds).to.include(layout?._id);
    });

    it('lists a layout two published workflows share once', async () => {
      await session()
        .testAgent.post('/v2/layouts')
        .send({ layoutId: 'audit-shared-layout', name: 'audit-shared layout', __source: 'dashboard' })
        .expect(201);
      const emailWorkflow = (name: string) => ({
        name: `${name} email`,
        workflowId: `${name}-email`,
        source: WorkflowCreationSourceEnum.EDITOR,
        active: true,
        steps: [
          {
            name: 'Email Step',
            type: StepTypeEnum.EMAIL,
            controlValues: { subject: 'Hello', body: 'Hello', layoutId: 'audit-shared-layout' },
          },
        ],
      });
      await session().testAgent.post('/v2/workflows').send(emailWorkflow('audit-first')).expect(201);
      await session().testAgent.post('/v2/workflows').send(emailWorkflow('audit-second')).expect(201);
      const production = await productionEnvironmentId();

      await session()
        .testAgent.post(`/v2/environments/${production}/publish`)
        .send({
          resources: [
            { resourceType: 'workflow', resourceId: 'audit-first-email' },
            { resourceType: 'workflow', resourceId: 'audit-second-email' },
          ],
        })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED);
      const published = event.details?.published as Array<Record<string, unknown>>;
      expect(published.filter((item) => item.identifier === 'audit-shared-layout')).to.have.length(1);
      expect(published.map((item) => item.identifier)).to.include.members(['audit-first-email', 'audit-second-email']);
      expect(event.details?.publishedCount).to.equal(published.length);
    });

    it('lists the agent a published workflow copies along, by its id there', async () => {
      await session().testAgent.post('/v1/agents').send({ name: 'Audit Agent', identifier: 'audit-agent' }).expect(201);
      await session()
        .testAgent.post('/v2/workflows')
        .send({
          name: 'audit-agent chat',
          workflowId: 'audit-agent-chat',
          source: WorkflowCreationSourceEnum.EDITOR,
          active: true,
          agent: { identifier: 'audit-agent' },
          steps: [{ name: 'Chat Step', type: StepTypeEnum.CHAT, controlValues: { body: 'Hello' } }],
        })
        .expect(201);
      const production = await productionEnvironmentId();

      await session()
        .testAgent.post(`/v2/environments/${production}/publish`)
        .send({ resources: [{ resourceType: 'workflow', resourceId: 'audit-agent-chat' }] })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED);
      const agent = await new AgentRepository().findOne(
        { _environmentId: production, _organizationId: session().organization._id, identifier: 'audit-agent' },
        ['_id']
      );
      const agentId = String(agent?._id);
      const published = event.details?.published as Array<Record<string, unknown>>;
      expect(published.filter((item) => item.type === 'agent')).to.deep.equal([
        { type: 'agent', id: agentId, identifier: 'audit-agent', name: 'Audit Agent', action: 'created' },
      ]);
      expect(published.map((item) => item.identifier)).to.include('audit-agent-chat');
      expect(event.relatedResourceIds).to.include(agentId);
    });

    it('records nothing for a dry run, nor for a publish that changes nothing', async () => {
      await createEmailWorkflowWithLayout('audit-dry');
      const production = await productionEnvironmentId();

      await session().testAgent.post(`/v2/environments/${production}/publish`).send({ dryRun: true }).expect(200);
      await expectNoAuditEvent(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED);

      await session().testAgent.post(`/v2/environments/${production}/publish`).send({}).expect(200);
      await session().testAgent.post(`/v2/environments/${production}/publish`).send({}).expect(200);

      expect(await findAuditEvents(session(), AuditActionEnum.ENVIRONMENT_PUBLISHED)).to.have.length(1);
    });

    describe('a Production environment locked to signed subscriber tokens', () => {
      const savedFlag = process.env.IS_SUBSCRIBER_TOKENS_ENABLED;

      beforeEach(() => {
        process.env.IS_SUBSCRIBER_TOKENS_ENABLED = 'true';
      });

      afterEach(() => {
        if (savedFlag === undefined) {
          delete process.env.IS_SUBSCRIBER_TOKENS_ENABLED;
        } else {
          process.env.IS_SUBSCRIBER_TOKENS_ENABLED = savedFlag;
        }
      });

      it('records Novu support, acting as the member, unlocking it', async () => {
        const id = await createEnvironment();
        await session().updateEETokenClaims({ act: { sub: 'user_novu_staff' } });

        await session().testAgent.put(`/v1/environments/${id}/subscriber-tokens`).send({ required: false }).expect(200);

        const [event] = (await findAuditEvents(session(), AuditActionEnum.ENVIRONMENT_UPDATED)).filter(
          (updated) => updated._environmentId === id
        );
        expect(event.actor).to.deep.include({ type: AuditActorTypeEnum.NOVU_SUPPORT, id: 'user_novu_staff' });
        expect(event.actor.actingAs).to.deep.include({ id: session().user._id });
        expect(changesByField(event)).to.deep.equal({
          subscriberTokensRequired: { field: 'subscriberTokensRequired', before: true, after: false },
          subscriberTokensLocked: { field: 'subscriberTokensLocked', before: true, after: false },
        });
      });

      it('records nothing when a member is refused', async () => {
        const id = await createEnvironment();

        await session().testAgent.put(`/v1/environments/${id}/subscriber-tokens`).send({ required: false }).expect(403);

        const updates = await findAuditEvents(session(), AuditActionEnum.ENVIRONMENT_UPDATED);
        expect(updates.filter((updated) => updated._environmentId === id)).to.have.length(0);
      });
    });
  });

  describe('environment variables', () => {
    const SECRET_VALUE = 'sk_live_9f8e7d6c5b4a';

    async function createVariable(isSecret: boolean) {
      await session()
        .testAgent.post('/v1/environment-variables')
        .send({
          key: 'PAYMENTS_KEY',
          isSecret,
          values: [{ _environmentId: session().environment._id, value: SECRET_VALUE }],
        })
        .expect(200);
    }

    it('records a created variable, named by its key', async () => {
      await createVariable(true);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_VARIABLE_CREATED, [SECRET_VALUE]);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({
        type: AuditResourceTypeEnum.ENVIRONMENT_VARIABLE,
        identifier: 'PAYMENTS_KEY',
        name: 'PAYMENTS_KEY',
      });
      expect(event._environmentId).to.equal(undefined);
    });

    it("shows only that a secret variable's value changed, never the value", async () => {
      await createVariable(true);

      await session()
        .testAgent.patch('/v1/environment-variables/PAYMENTS_KEY')
        .send({ values: [{ _environmentId: session().environment._id, value: 'sk_live_rotated_1234' }] })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED, [
        SECRET_VALUE,
        'sk_live_rotated_1234',
      ]);
      expectMemberFromDashboard(event, session());
      expect(event.changes).to.deep.equal([{ field: `values.${session().environment._id}`, secret: true }]);
      expect(event.details).to.deep.equal({ environments: { [session().environment._id]: 'Development' } });
    });

    it('records a value added for another environment as one change, naming that environment apart', async () => {
      await createVariable(false);
      const productionId = await productionEnvironmentId();

      await session()
        .testAgent.patch('/v1/environment-variables/PAYMENTS_KEY')
        .send({
          values: [
            { _environmentId: session().environment._id, value: SECRET_VALUE },
            { _environmentId: productionId, value: 'pk_live_production' },
          ],
        })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED);

      expect(event.changes).to.deep.equal([{ field: `values.${productionId}`, after: 'pk_live_production' }]);
      expect(event.details).to.deep.equal({ environments: { [productionId]: 'Production' } });
    });

    it("finds a value change under that value's environment only, and a secret switch under none", async () => {
      await createVariable(false);
      const productionId = await productionEnvironmentId();
      const developmentId = session().environment._id;

      await session()
        .testAgent.patch('/v1/environment-variables/PAYMENTS_KEY')
        .send({
          values: [
            { _environmentId: developmentId, value: SECRET_VALUE },
            { _environmentId: productionId, value: 'pk_live_production' },
          ],
        })
        .expect(200);
      await session().testAgent.patch('/v1/environment-variables/PAYMENTS_KEY').send({ isSecret: true }).expect(200);

      const updates = await findAuditEvents(session(), AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED);
      const valueChange = updates.find((event) => event.changes.some((change) => change.field.startsWith('values.')));
      const secretSwitch = updates.find((event) => event.changes.some((change) => change.field === 'isSecret'));
      const [created] = await findAuditEvents(session(), AuditActionEnum.ENVIRONMENT_VARIABLE_CREATED);

      expect(updates).to.have.length(2);
      expect(valueChange?.environmentIds?.map(String)).to.deep.equal([productionId]);
      expect(secretSwitch?.environmentIds).to.equal(undefined);
      // A variable made with a value is found under the environment that value is for.
      expect(created.environmentIds?.map(String)).to.deep.equal([developmentId]);

      async function listedUnder(environmentId: string) {
        const { body } = await session()
          .testAgent.get(`/v2/audit-logs?environmentIds=${environmentId}&limit=100`)
          .expect(200);

        return body.data as Array<{ id: string; environmentIds?: string[] }>;
      }

      const underProduction = await listedUnder(productionId);
      const underDevelopment = (await listedUnder(developmentId)).map((event) => event.id);

      expect(underProduction.map((event) => event.id))
        .to.include(String(valueChange?._id))
        .and.not.include(String(secretSwitch?._id))
        .and.not.include(String(created._id));
      expect(underProduction.find((event) => event.id === String(valueChange?._id))?.environmentIds).to.deep.equal([
        productionId,
      ]);
      expect(underDevelopment)
        .to.include(String(created._id))
        .and.not.include(String(valueChange?._id))
        .and.not.include(String(secretSwitch?._id));
    });

    it('records nothing when a save leaves the values as they were', async () => {
      await createVariable(true);

      await session()
        .testAgent.patch('/v1/environment-variables/PAYMENTS_KEY')
        .send({ values: [{ _environmentId: session().environment._id, value: SECRET_VALUE }] })
        .expect(200);

      await expectNoAuditEvent(session(), AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED);
    });

    it('records a deleted variable', async () => {
      await createVariable(false);

      await session().testAgent.delete('/v1/environment-variables/PAYMENTS_KEY').expect(204);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_VARIABLE_DELETED);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ name: 'PAYMENTS_KEY' });
    });
  });

  describe('API keys', () => {
    const savedFlag = process.env.IS_MULTIPLE_SECRET_KEYS_ALLOWED;

    before(() => {
      process.env.IS_MULTIPLE_SECRET_KEYS_ALLOWED = 'true';
    });

    after(() => {
      process.env.IS_MULTIPLE_SECRET_KEYS_ALLOWED = savedFlag;
    });

    async function createKey(): Promise<{ key: string; hash: string }> {
      const { body } = await session().testAgent.post('/v1/environments/api-keys').send({}).expect(201);

      return body.data.find((apiKey: { key: string }) => apiKey.key !== session().apiKey);
    }

    it('records a created key by its hash and last four characters, never the key', async () => {
      const created = await createKey();

      const event = await expectOneAuditEvent(session(), AuditActionEnum.API_KEY_CREATED, [created.key]);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.equal({
        type: AuditResourceTypeEnum.API_KEY,
        id: created.hash,
        name: `…${created.key.slice(-4)}`,
      });
    });

    it('records a deleted key', async () => {
      const created = await createKey();

      await session().testAgent.delete(`/v1/environments/api-keys/${created.hash}`).expect(204);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.API_KEY_DELETED, [created.key]);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ id: created.hash, name: `…${created.key.slice(-4)}` });
    });

    it('records regenerated keys, naming the keys they replaced', async () => {
      const oldKey = session().apiKey;

      const { body } = await session().testAgent.post('/v1/environments/api-keys/regenerate').send({}).expect(201);
      const [newKey] = body.data;

      const event = await expectOneAuditEvent(session(), AuditActionEnum.API_KEY_REGENERATED, [oldKey, newKey.key]);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ id: newKey.hash, name: `…${newKey.key.slice(-4)}` });
      expect(event.details).to.deep.equal({ replacedKeys: [`…${oldKey.slice(-4)}`] });
    });

    it('credits a change made with a secret key to that key, not to the person who created it', async () => {
      await session()
        .testAgent.post('/v1/environment-variables')
        .set('Authorization', `ApiKey ${session().apiKey}`)
        .send({ key: 'FROM_A_KEY', values: [{ _environmentId: session().environment._id, value: 'x' }] })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.ENVIRONMENT_VARIABLE_CREATED, [
        session().apiKey,
      ]);
      expect(event.actor).to.deep.include({
        type: AuditActorTypeEnum.SECRET_KEY,
        keyLast4: session().apiKey.slice(-4),
      });
      expect(event.source).to.equal(AuditSourceEnum.API);
    });
  });

  describe('CLI logins', () => {
    it('records an approved CLI login once, by a hash of its device code, with the key it handed over', async () => {
      const { body: started } = await session()
        .testAgent.post('/v1/cli/device-sessions')
        .set('Authorization', '')
        .send({ name: 'novu-cli' })
        .expect(201);
      const { deviceCode } = started.data;

      await session()
        .testAgent.post(`/v1/cli/device-sessions/${deviceCode}/approve`)
        .send({ apiKey: session().apiKey, environmentId: session().environment._id })
        .expect(200);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.CLI_LOGIN_APPROVED, [
        deviceCode,
        session().apiKey,
      ]);
      expectMemberFromDashboard(event, session());
      expect(event.resource).to.deep.include({ type: AuditResourceTypeEnum.CLI_LOGIN, name: 'novu-cli' });
      expect(event.details).to.deep.equal({ secretKey: `…${session().apiKey.slice(-4)}` });
    });
  });
});
