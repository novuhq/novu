import { ResourceValidatorService } from '@novu/application-generic';
import { MessageTemplateRepository } from '@novu/dal';
import { workflow } from '@novu/framework';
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
import { NotificationTemplateService } from '@novu/testing';
import { expect } from 'chai';
import getPort from 'get-port';
import sinon from 'sinon';
import { TestBridgeServer } from '../../../../e2e/test-bridge-server';
import { CloudflareStepResolverDeployService } from '../../step-resolvers/services/cloudflare-step-resolver-deploy.service';
import {
  changesByField,
  expectMemberFromDashboard,
  expectNoAuditEvent,
  expectOneAuditEvent,
  findAuditEvents,
  useAuditedSession,
} from './audit-e2e.helpers';

type SavedStep = { _id: string; stepId: string; name: string; type: string; controls: { values: unknown } };
type SavedWorkflow = { _id: string; workflowId: string; steps: SavedStep[] };
type WorkflowChanges = { name?: string; description?: string; active?: boolean };
type StepChanges = { controlValues?: Record<string, string> };
type NewWorkflow = {
  name?: string;
  workflowId?: string;
  description?: string;
  steps?: Array<{ name: string; type: StepTypeEnum; controlValues: Record<string, string> }>;
  tags?: string[];
};

const WORKFLOW_ACTIONS = [
  AuditActionEnum.WORKFLOW_CREATED,
  AuditActionEnum.WORKFLOW_UPDATED,
  AuditActionEnum.WORKFLOW_DELETED,
  AuditActionEnum.WORKFLOW_DUPLICATED,
  AuditActionEnum.WORKFLOW_STATUS_CHANGED,
  AuditActionEnum.WORKFLOW_PUBLISHED,
];

describe('Audit log: workflows #novu-v2', () => {
  const session = useAuditedSession();

  async function createWorkflow(overrides: NewWorkflow = {}): Promise<SavedWorkflow> {
    const { body } = await session()
      .testAgent.post('/v2/workflows')
      .send({
        name: 'Welcome email',
        workflowId: 'welcome-email',
        source: WorkflowCreationSourceEnum.EDITOR,
        active: true,
        steps: [{ name: 'In-App Step', type: StepTypeEnum.IN_APP, controlValues: { body: 'Hello' } }],
        ...overrides,
      })
      .expect(201);

    return body.data;
  }

  /** A save as the editor sends it: the whole workflow, with `changes` and each step's `stepChanges`. */
  function saveWorkflow(saved: SavedWorkflow, changes: WorkflowChanges = {}, stepChanges: StepChanges = {}) {
    return session()
      .testAgent.put(`/v2/workflows/${saved._id}`)
      .send({
        ...saved,
        steps: saved.steps.map((step) => ({
          _id: step._id,
          stepId: step.stepId,
          name: step.name,
          type: step.type,
          controlValues: step.controls.values,
          ...stepChanges,
        })),
        ...changes,
      })
      .expect(200);
  }

  /** The actions of a workflow's history, newest first, as View history reads it: by the workflow's identifier. */
  async function workflowHistory(identifier: string): Promise<string[]> {
    const { body } = await session().testAgent.get(`/v2/audit-logs?resourceId=${identifier}`).expect(200);

    return (body as IAuditEventsPage).data.map((event) => event.action);
  }

  it('records a workflow created in the dashboard once', async () => {
    await createWorkflow();

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_CREATED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.WORKFLOW,
      identifier: 'welcome-email',
      name: 'Welcome email',
    });
    await expectNoAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
  });

  describe('a workflow the dashboard creates for the Copilot to build', () => {
    const FROM = { ip: '198.51.100.21', userAgent: 'audit-e2e/1.0' };

    /** The empty workflow the guided tab creates, from `FROM`, marked with `creationSource` as the dashboard marks it. */
    function createFromDashboard(creationSource?: WorkflowCreationSourceEnum, authorization?: string) {
      const request = session()
        .testAgent.post('/v2/workflows')
        .set('User-Agent', FROM.userAgent)
        .set('CF-Connecting-IP', FROM.ip)
        .set('X-Forwarded-For', FROM.ip);

      return (authorization ? request.set('Authorization', authorization) : request)
        .send({
          name: 'Forgot password',
          workflowId: 'forgot-password',
          active: true,
          steps: [],
          ...(creationSource ? { __source: creationSource } : {}),
        })
        .expect(201);
    }

    it('records it as made by the member through the Copilot, from their IP and browser', async () => {
      await createFromDashboard(WorkflowCreationSourceEnum.AI);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_CREATED);
      expect(event.actor).to.deep.include({ type: AuditActorTypeEnum.MEMBER, id: session().user._id });
      expect(event).to.deep.include({ source: AuditSourceEnum.COPILOT, ip: FROM.ip, userAgent: FROM.userAgent });
      expect(event.resource).to.deep.include({ identifier: 'forgot-password', name: 'Forgot password' });
    });

    it('records any other creation source as the dashboard', async () => {
      await createFromDashboard(WorkflowCreationSourceEnum.DASHBOARD);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_CREATED);
      expectMemberFromDashboard(event, session());
      expect(event).to.deep.include({ ip: FROM.ip, userAgent: FROM.userAgent });
    });

    it('records Novu support, signed in as the member, through the Copilot', async () => {
      await session().updateEETokenClaims({ act: { sub: 'user_novu_staff' } });

      await createFromDashboard(WorkflowCreationSourceEnum.AI);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_CREATED);
      expect(event.actor).to.deep.include({ type: AuditActorTypeEnum.NOVU_SUPPORT, id: 'user_novu_staff' });
      expect(event.actor.actingAs).to.deep.include({ id: session().user._id });
      expect(event).to.deep.include({ source: AuditSourceEnum.COPILOT, ip: FROM.ip, userAgent: FROM.userAgent });
    });

    it('keeps a secret key as the actor, whatever creation source its request names', async () => {
      await createFromDashboard(WorkflowCreationSourceEnum.AI, `ApiKey ${session().apiKey}`);

      const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_CREATED);
      expect(event.actor).to.deep.include({ type: AuditActorTypeEnum.SECRET_KEY });
      expect(event.source).to.equal(AuditSourceEnum.API);
    });
  });

  /** A save of the workflow with these steps, in this order, each as it was saved. */
  function saveSteps(saved: SavedWorkflow, steps: SavedStep[]) {
    return session()
      .testAgent.put(`/v2/workflows/${saved._id}`)
      .send({
        ...saved,
        steps: steps.map((step) => ({
          _id: step._id,
          stepId: step.stepId,
          name: step.name,
          type: step.type,
          controlValues: step.controls.values,
        })),
      })
      .expect(200);
  }

  const twoSteps: NewWorkflow = {
    steps: [
      { name: 'In-App Step', type: StepTypeEnum.IN_APP, controlValues: { body: 'Hello' } },
      { name: 'Email Step', type: StepTypeEnum.EMAIL, controlValues: { subject: 'Hi', body: 'Hello' } },
    ],
  };

  it('records a save that only moves a step, as a change of the step order', async () => {
    const saved = await createWorkflow(twoSteps);
    const [first, second] = saved.steps;

    await saveSteps(saved, [second, first]);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
    expect(changesByField(event).stepOrder).to.deep.include({
      before: [first.stepId, second.stepId],
      after: [second.stepId, first.stepId],
    });
  });

  it('records a removed step with the new step order, and keeps its type', async () => {
    const saved = await createWorkflow(twoSteps);
    const [kept, removed] = saved.steps;

    await saveSteps(saved, [kept]);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
    const changes = changesByField(event);
    expect(changes.stepOrder).to.deep.include({ before: [kept.stepId, removed.stepId], after: [kept.stepId] });
    expect(changes[`steps.${removed.stepId}.stepId`]).to.deep.include({ before: removed.stepId });
    expect(changes[`steps.${removed.stepId}.stepId`]).to.not.have.property('after');
    expect(event.details?.stepTypes).to.deep.include({ [removed.stepId]: StepTypeEnum.EMAIL });
  });

  it("records a save with the settings and the steps' content it changed", async () => {
    const saved = await createWorkflow();

    await saveWorkflow(saved, { name: 'Welcome' }, { controlValues: { body: 'Hello there' } });

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
    expectMemberFromDashboard(event, session());
    const changes = changesByField(event);
    expect(changes.name).to.deep.include({ before: 'Welcome email', after: 'Welcome' });
    expect(Object.keys(changes).some((field) => field.includes('controlValues.body'))).to.equal(true);
    // Each step's type, by the key its changes use, so the drawer can say which kind of step changed.
    const [step] = saved.steps;
    expect(Object.keys(changes)).to.include(`steps.${step.stepId}.controlValues.body`);
    expect(event.details?.stepTypes).to.deep.equal({ [step.stepId]: StepTypeEnum.IN_APP });
  });

  it('merges saves in a row by the same member into one row', async () => {
    const saved = await createWorkflow();

    await saveWorkflow(saved, { description: 'First' });
    await saveWorkflow(saved, { description: 'Second' });

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
    expect(event.run?.saves).to.equal(2);
    expect(event.saves).to.have.length(2);
  });

  describe('a merged update', () => {
    /** One save as an API client sends it, from `ip` when given. */
    function patchWorkflow(saved: SavedWorkflow, body: Record<string, unknown>, ip?: string) {
      const request = session().testAgent.patch(`/v2/workflows/${saved._id}`);

      return (ip ? request.set('CF-Connecting-IP', ip).set('X-Forwarded-For', ip) : request).send(body).expect(200);
    }

    async function readEvent(eventId: string): Promise<IAuditEvent> {
      const { body } = await session().testAgent.get(`/v2/audit-logs/${eventId}`).expect(200);

      return body.data;
    }

    it('keeps each save, so a change undone inside the run still shows, and stays at its first save', async () => {
      const saved = await createWorkflow({ tags: ['team-a'] });

      await patchWorkflow(saved, { tags: ['EVIL-INTERMEDIATE'] });
      await patchWorkflow(saved, { tags: ['team-a'], name: 'Welcome' });

      const row = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
      const event = await readEvent(row._id);

      expect(event.saves).to.have.length(2);
      expect(event.saves?.[0].changes).to.deep.equal([
        { field: 'tags', before: ['team-a'], after: ['EVIL-INTERMEDIATE'] },
      ]);
      expect(event.saves?.[1].changes).to.deep.include({
        field: 'tags',
        before: ['EVIL-INTERMEDIATE'],
        after: ['team-a'],
      });
      // The tags ended where they started, so only the name is a net change; the saves still show the tags.
      expect(event.changes).to.deep.equal([{ field: 'name', before: 'Welcome email', after: 'Welcome' }]);
      expect(event.occurredAt).to.equal(event.saves?.[0].occurredAt);
      expect(event.run?.firstSaveAt).to.equal(event.saves?.[0].occurredAt);
      expect(event.run?.lastSaveAt).to.equal(event.saves?.[1].occurredAt);
    });

    it('finds the merged update that holds a save by the id its audit webhook carries', async () => {
      const saved = await createWorkflow();

      await patchWorkflow(saved, { description: 'First' });
      await patchWorkflow(saved, { description: 'Second' });

      const row = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
      const second = row.saves?.[1];
      const event = await readEvent(String(second?.id));

      expect(event.id).to.equal(String(row._id));
      expect(event.saves?.map((save) => save.id)).to.deep.equal(row.saves?.map((save) => save.id));
      expect(event.saves?.[1].changes).to.deep.equal([{ field: 'description', before: 'First', after: 'Second' }]);
    });

    it('puts saves sent at the same moment into one row, each once, with its own values', async () => {
      const saved = await createWorkflow({ description: 'desc v1' });
      const bursts = Array.from({ length: 10 }, (_, index) => `burst-${index}`);

      await patchWorkflow(saved, { description: 'desc v2' });
      await Promise.all(bursts.map((description) => patchWorkflow(saved, { description })));

      const row = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
      const descriptions = row.saves?.map((save) => save.changes.find((change) => change.field === 'description'));
      const afters = descriptions?.map((change) => change?.after);

      expect(row.run?.saves).to.equal(11);
      expect(row.saves).to.have.length(11);
      expect(new Set(row.saves?.map((save) => save.id)).size).to.equal(11);
      expect(afters?.[0]).to.equal('desc v2');
      expect([...(afters ?? [])].slice(1).sort()).to.deep.equal([...bursts].sort());
      // Each save keeps the value it found. The first save found the workflow's own value. A save in the burst found
      // 'desc v2' or a value another save in the burst wrote: the burst runs in no set order.
      expect(descriptions?.[0]?.before).to.equal('desc v1');
      for (const change of descriptions?.slice(1) ?? []) {
        expect(['desc v2', ...bursts]).to.include(change?.before);
      }
      // The row's net change starts at the workflow's own value.
      expect(changesByField(row).description).to.deep.include({ before: 'desc v1', after: afters?.slice(-1)[0] });
    });

    it('starts a new row for a save from another IP address', async () => {
      const saved = await createWorkflow();

      await patchWorkflow(saved, { description: 'From the office' }, '198.51.100.7');
      await patchWorkflow(saved, { description: 'From home' }, '203.0.113.9');

      const rows = await findAuditEvents(session(), AuditActionEnum.WORKFLOW_UPDATED);

      expect(rows.map((row) => row.ip).sort()).to.deep.equal(['198.51.100.7', '203.0.113.9']);
      expect(rows.every((row) => row.run?.saves === 1)).to.equal(true);
    });

    it('starts a new row once a row holds 50 saves, keeping every save', async () => {
      const saved = await createWorkflow();

      for (let index = 0; index < 51; index += 1) {
        await patchWorkflow(saved, { description: `Save ${index}` });
      }

      const rows = await findAuditEvents(session(), AuditActionEnum.WORKFLOW_UPDATED);
      const counts = rows.map((row) => row.saves?.length).sort((a = 0, b = 0) => b - a);

      expect(counts).to.deep.equal([50, 1]);
      expect(rows.map((row) => row.run?.saves).sort((a = 0, b = 0) => b - a)).to.deep.equal([50, 1]);
    });
  });

  it('records turning a workflow off as a status change, without an update', async () => {
    const saved = await createWorkflow();

    await session().testAgent.patch(`/v2/workflows/${saved._id}`).send({ active: false }).expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_STATUS_CHANGED);
    expectMemberFromDashboard(event, session());
    expect(changesByField(event).active).to.deep.include({ before: true, after: false });
    await expectNoAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
  });

  it('records a save that renames a workflow and turns it off as an update and a status change', async () => {
    const saved = await createWorkflow();

    await saveWorkflow(saved, { name: 'Welcome', active: false });

    const update = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
    expect(Object.keys(changesByField(update))).to.deep.equal(['name']);
    await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_STATUS_CHANGED);
  });

  it('records the older status route as a status change', async () => {
    const saved = await createWorkflow();

    await session().testAgent.put(`/v1/workflows/${saved._id}/status`).send({ active: false }).expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_STATUS_CHANGED);
    expect(changesByField(event).active).to.deep.include({ before: true, after: false });
  });

  it("records a step's message edited through the older workflows API", async () => {
    const workflow = await new NotificationTemplateService(
      session().user._id,
      session().organization._id,
      session().environment._id
    ).createTemplate({ steps: [{ type: StepTypeEnum.EMAIL, subject: 'Welcome', content: 'Hello' }] });
    const [step] = workflow.steps;

    await session()
      .testAgent.put(`/v1/workflows/${workflow._id}`)
      .send({
        steps: [
          {
            _id: step._id,
            _templateId: step._templateId,
            template: { type: StepTypeEnum.EMAIL, subject: 'Welcome aboard', content: 'Hello' },
          },
        ],
      })
      .expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
    expectMemberFromDashboard(event, session());
    const subject = Object.entries(changesByField(event)).find(([field]) => field.endsWith('message.subject'));
    expect(subject?.[1]).to.deep.include({ before: 'Welcome', after: 'Welcome aboard' });
    // The older API's step is named by the same key its changes use, with its message's type.
    const stepKey = String(subject?.[0].split('.')[1]);
    expect(event.details?.stepTypes).to.deep.equal({ [stepKey]: StepTypeEnum.EMAIL });
  });

  it('records a deleted workflow', async () => {
    const saved = await createWorkflow();

    await session().testAgent.delete(`/v2/workflows/${saved._id}`).expect(204);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_DELETED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({ identifier: 'welcome-email', name: 'Welcome email' });
  });

  it('records a duplicate once, naming the workflow it copies, with no separate created row', async () => {
    const saved = await createWorkflow();

    const { body } = await session()
      .testAgent.post(`/v2/workflows/${saved._id}/duplicate`)
      .send({ name: 'Welcome email (Copy)' })
      .expect(201);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_DUPLICATED);
    expectMemberFromDashboard(event, session());
    expect(String(event._environmentId)).to.equal(session().environment._id);
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.WORKFLOW,
      id: body.data._id,
      name: 'Welcome email (Copy)',
    });
    expect(event.details).to.deep.equal({ duplicatedFrom: { id: saved._id, name: 'Welcome email' } });
    // The original's create is the only one: the copy records nothing of its own.
    expect(await findAuditEvents(session(), AuditActionEnum.WORKFLOW_CREATED)).to.have.length(1);
    await expectNoAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);

    const { body: page } = await session()
      .testAgent.get(`/v2/audit-logs?actions=${AuditActionEnum.WORKFLOW_DUPLICATED}`)
      .expect(200);
    expect(page.data.map((listed: { id: string }) => listed.id)).to.deep.equal([String(event._id)]);
  });

  it("sums up a workflow the same by its id and by its identifier, and answers 404 for a value the log doesn't know", async () => {
    const saved = await createWorkflow();
    await saveWorkflow(saved, { name: 'Welcome' });

    const byId = await session().testAgent.get(`/v2/audit-logs/resources/${saved._id}`).expect(200);
    const byIdentifier = await session().testAgent.get('/v2/audit-logs/resources/welcome-email').expect(200);

    expect(byIdentifier.body.data).to.deep.equal(byId.body.data);
    expect(byId.body.data).to.deep.include({
      environments: [{ id: session().environment._id, name: 'Development' }],
      isDeleted: false,
    });
    await session().testAgent.get('/v2/audit-logs/resources/no-such-workflow').expect(404);
  });

  it('records a publish once, in the environment it went to, and nothing for the copy it saves there', async () => {
    const saved = await createWorkflow();
    const devEnvironmentId = session().environment._id;
    await session().switchToProdEnvironment();
    const prodEnvironmentId = session().environment._id;
    await session().switchToDevEnvironment();

    await session()
      .testAgent.put(`/v2/workflows/${saved._id}/sync`)
      .send({ targetEnvironmentId: prodEnvironmentId })
      .expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_PUBLISHED);
    expectMemberFromDashboard(event, session());
    expect(String(event._environmentId)).to.equal(prodEnvironmentId);
    expect(event.details).to.deep.include({ fromEnvironment: { id: devEnvironmentId, name: 'Development' } });
    const created = await findAuditEvents(session(), AuditActionEnum.WORKFLOW_CREATED);
    expect(created.map((createdEvent) => String(createdEvent._environmentId))).to.deep.equal([devEnvironmentId]);
    await expectNoAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
  });

  it('records preferences set through the older preferences route', async () => {
    const saved = await createWorkflow();

    await session()
      .testAgent.post('/v1/preferences')
      .send({
        workflowId: saved._id,
        preferences: {
          all: { enabled: true, readOnly: false },
          channels: {
            email: { enabled: true },
            sms: { enabled: true },
            in_app: { enabled: false },
            chat: { enabled: true },
            push: { enabled: true },
            tool: { enabled: true },
          },
        },
      })
      .expect(201);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_PREFERENCES_UPDATED);
    expectMemberFromDashboard(event, session());
    expect(event.action).to.equal('workflow.preferences_updated');
    expect(event.resource).to.deep.include({ type: AuditResourceTypeEnum.WORKFLOW, identifier: 'welcome-email' });
    expect(event.changes.length).to.be.greaterThan(0);
    expect(await workflowHistory('welcome-email')).to.deep.equal([
      AuditActionEnum.WORKFLOW_PREFERENCES_UPDATED,
      AuditActionEnum.WORKFLOW_CREATED,
    ]);
  });

  it("records disconnecting a step resolver on the step's workflow, naming the step", async () => {
    const saved = await createWorkflow({
      steps: [{ name: 'Email Step', type: StepTypeEnum.EMAIL, controlValues: { subject: 'Hi', body: 'Hello' } }],
    });
    const step = saved.steps[0];
    await new MessageTemplateRepository().update(
      { _id: step._id, _environmentId: session().environment._id },
      { $set: { stepResolverHash: 'abc12-def34' } }
    );

    await session()
      .testAgent.delete(`/v2/step-resolvers/${step._id}/disconnect`)
      .send({ stepType: StepTypeEnum.EMAIL })
      .expect(200);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_STEP_RESOLVER_DISCONNECTED);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.WORKFLOW,
      id: saved._id,
      identifier: 'welcome-email',
      name: 'Welcome email',
    });
    expect(event.details).to.deep.equal({
      stepResolverHash: 'abc12-def34',
      steps: [{ id: step._id, stepId: step.stepId, name: 'Email Step' }],
    });
    expect(await workflowHistory('welcome-email')).to.deep.equal([
      AuditActionEnum.WORKFLOW_STEP_RESOLVER_DISCONNECTED,
      AuditActionEnum.WORKFLOW_CREATED,
    ]);
  });

  describe('a step resolver deploy', () => {
    let sandbox: sinon.SinonSandbox;
    const savedFlag = process.env.IS_STEP_RESOLVER_ENABLED;

    beforeEach(() => {
      process.env.IS_STEP_RESOLVER_ENABLED = 'true';
      sandbox = sinon.createSandbox();
      sandbox.stub(CloudflareStepResolverDeployService.prototype, 'deploy').resolves();
    });

    afterEach(() => {
      sandbox.restore();

      if (savedFlag === undefined) {
        delete process.env.IS_STEP_RESOLVER_ENABLED;
      } else {
        process.env.IS_STEP_RESOLVER_ENABLED = savedFlag;
      }
    });

    function emailStep(name: string) {
      return { name, type: StepTypeEnum.EMAIL, controlValues: { subject: 'Hi', body: 'Hello' } };
    }

    /** A deploy as the CLI sends it: one bundle, and a manifest of the steps that run it. */
    function deploy(steps: Array<{ workflow: SavedWorkflow; step: SavedStep }>) {
      const manifest = steps.map(({ workflow, step }) => ({
        workflowId: workflow.workflowId,
        stepId: step.stepId,
        stepType: step.type,
      }));

      return session()
        .testAgent.post('/v2/step-resolvers/deploy')
        .attach('bundle', Buffer.from('export default { fetch: () => new Response("ok") }'), {
          filename: 'worker.mjs',
          contentType: 'application/javascript+module',
        })
        .field('manifest', JSON.stringify({ steps: manifest }))
        .expect(201);
    }

    it('records one event on each workflow it reached, with its steps and those the plan skipped', async () => {
      const welcome = await createWorkflow({ steps: [emailStep('Email Step'), emailStep('Reminder Email')] });
      const shipped = await createWorkflow({
        name: 'Order shipped',
        workflowId: 'order-shipped',
        steps: [emailStep('Shipped Email')],
      });
      const reset = await createWorkflow({
        name: 'Password reset',
        workflowId: 'password-reset',
        steps: [emailStep('Reset Email')],
      });
      // The plan has room for two more code steps: the third and fourth in the manifest are skipped.
      sandbox.stub(ResourceValidatorService.prototype, 'getStepResolversAvailableSlots').resolves(2);

      const { body } = await deploy([
        { workflow: welcome, step: welcome.steps[0] },
        { workflow: shipped, step: shipped.steps[0] },
        { workflow: welcome, step: welcome.steps[1] },
        { workflow: reset, step: reset.steps[0] },
      ]);
      const hash = body.data.stepResolverHash;
      const detailOf = (step: SavedStep) => ({ id: step._id, stepId: step.stepId, name: step.name });

      const events = await findAuditEvents(session(), AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED);
      const byWorkflow = new Map(events.map((event) => [event.resource.identifier, event]));

      expect(events).to.have.length(3);
      expect(byWorkflow.get('welcome-email')?.resource).to.deep.include({
        type: AuditResourceTypeEnum.WORKFLOW,
        id: welcome._id,
        name: 'Welcome email',
      });
      expect(byWorkflow.get('welcome-email')?.details).to.deep.equal({
        stepResolverHash: hash,
        steps: [detailOf(welcome.steps[0])],
        skipped: [detailOf(welcome.steps[1])],
      });
      expect(byWorkflow.get('order-shipped')?.details).to.deep.equal({
        stepResolverHash: hash,
        steps: [detailOf(shipped.steps[0])],
      });
      // Every step of this one was skipped: its event shows the deploy reached it, and deployed nothing.
      expect(byWorkflow.get('password-reset')?.details).to.deep.equal({
        stepResolverHash: hash,
        steps: [],
        skipped: [detailOf(reset.steps[0])],
      });
      expectMemberFromDashboard(events[0], session());

      for (const identifier of ['welcome-email', 'order-shipped', 'password-reset']) {
        expect(await workflowHistory(identifier), identifier).to.deep.equal([
          AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED,
          AuditActionEnum.WORKFLOW_CREATED,
        ]);
      }

      const { body: page } = await session().testAgent.get('/v2/audit-logs?actions=workflow.*&limit=100').expect(200);
      expect((page as IAuditEventsPage).data.map((listed) => listed.id)).to.include.members(
        events.map((event) => String(event._id))
      );
    });
  });

  it('records nothing while audit logs are off', async () => {
    delete process.env.IS_AUDIT_LOGS_ENABLED;

    const saved = await createWorkflow();
    await saveWorkflow(saved, { name: 'Welcome' });
    await session().testAgent.post(`/v2/workflows/${saved._id}/duplicate`).send({ name: 'Welcome (Copy)' }).expect(201);
    await session().testAgent.delete(`/v2/workflows/${saved._id}`).expect(204);

    for (const action of WORKFLOW_ACTIONS) {
      await expectNoAuditEvent(session(), action);
    }
  });

  describe('a code sync', () => {
    let bridgeServer: TestBridgeServer;

    afterEach(async () => {
      await bridgeServer?.stop();
    });

    function emailWorkflow(workflowId: string, subjectDefault: string) {
      return workflow(workflowId, async ({ step }) => {
        await step.email('send-email', async (controls) => ({ subject: controls.subject, body: 'Body' }), {
          controlSchema: {
            type: 'object',
            properties: { subject: { type: 'string', default: subjectDefault } },
          } as const,
        });
      });
    }

    async function syncCode(workflows: ReturnType<typeof emailWorkflow>[]) {
      await bridgeServer?.stop();
      bridgeServer = new TestBridgeServer(await getPort());
      await bridgeServer.start({ workflows });
      await session().testAgent.post('/v1/bridge/sync').send({ bridgeUrl: bridgeServer.serverPath }).expect(201);
    }

    it('records each workflow it creates, changes and removes, and nothing for what it leaves as it was', async () => {
      await syncCode([emailWorkflow('welcome', 'Hi'), emailWorkflow('farewell', 'Bye')]);

      expect(await findAuditEvents(session(), AuditActionEnum.WORKFLOW_CREATED)).to.have.length(2);

      await syncCode([emailWorkflow('welcome', 'Hello'), emailWorkflow('reminder', 'Remember')]);

      const updated = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_UPDATED);
      expect(updated.resource).to.deep.include({ identifier: 'welcome' });
      expect(Object.keys(changesByField(updated)).every((field) => field.includes('code'))).to.equal(true);
      const deleted = await expectOneAuditEvent(session(), AuditActionEnum.WORKFLOW_DELETED);
      expect(deleted.resource).to.deep.include({ identifier: 'farewell' });
      expect(await findAuditEvents(session(), AuditActionEnum.WORKFLOW_CREATED)).to.have.length(3);

      await syncCode([emailWorkflow('welcome', 'Hello'), emailWorkflow('reminder', 'Remember')]);

      expect(await findAuditEvents(session(), AuditActionEnum.WORKFLOW_UPDATED)).to.have.length(1);
      expect(await findAuditEvents(session(), AuditActionEnum.WORKFLOW_CREATED)).to.have.length(3);
      expect(await findAuditEvents(session(), AuditActionEnum.WORKFLOW_DELETED)).to.have.length(1);
    });
  });
});
