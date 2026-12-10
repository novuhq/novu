import {
  GetWorkflowCommand,
  GetWorkflowUseCase,
  UpsertWorkflowCommand,
  UpsertWorkflowUseCase,
  WorkflowResponseDto,
} from '@novu/application-generic';
import { SnapshotEntity, SnapshotRepository } from '@novu/dal';
import { WorkflowRevertStrategy } from '@novu/ee-ai';
import {
  AiResourceTypeEnum,
  ApiAuthSchemeEnum,
  DEFAULT_WORKFLOW_PREFERENCES,
  SnapshotSourceTypeEnum,
  StepTypeEnum,
  ToolProviderIdEnum,
  UserSessionData,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';

const PUSH_SKIP = { '==': [{ var: 'payload.mobile' }, false] };
const CHAT_SKIP = { '==': [{ var: 'subscriber.data.slack' }, false] };
const NO_SMS = {
  ...DEFAULT_WORKFLOW_PREFERENCES,
  channels: { ...DEFAULT_WORKFLOW_PREFERENCES.channels, sms: { enabled: false } },
};

describe('Copilot review revert (Discard) #novu-v2', () => {
  let session: UserSession;
  let user: UserSessionData;
  let upsertWorkflowUseCase: UpsertWorkflowUseCase;
  let getWorkflowUseCase: GetWorkflowUseCase;
  let snapshotRepository: SnapshotRepository;
  let workflowRevertStrategy: WorkflowRevertStrategy;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    user = {
      _id: session.user._id,
      firstName: session.user.firstName,
      lastName: session.user.lastName ?? undefined,
      email: session.user.email,
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      roles: [],
      permissions: [],
      scheme: ApiAuthSchemeEnum.BEARER,
    };
    upsertWorkflowUseCase = testServer.getService(UpsertWorkflowUseCase);
    getWorkflowUseCase = testServer.getService(GetWorkflowUseCase);
    snapshotRepository = testServer.getService(SnapshotRepository);
    workflowRevertStrategy = testServer.getService(WorkflowRevertStrategy);
  });

  function getWorkflow(workflowId: string) {
    return getWorkflowUseCase.execute(
      GetWorkflowCommand.create({ workflowIdOrInternalId: workflowId, user, skipPreferencesCache: true })
    );
  }

  async function createWorkflow(): Promise<WorkflowResponseDto> {
    const created = await upsertWorkflowUseCase.execute(
      UpsertWorkflowCommand.create({
        user,
        workflowDto: {
          name: 'Copilot revert',
          __source: WorkflowCreationSourceEnum.DASHBOARD,
          preferences: { user: null, workflow: NO_SMS },
          steps: [
            { name: 'In-App', type: StepTypeEnum.IN_APP, controlValues: { subject: 'Hi', body: 'In-app body' } },
            {
              name: 'Push',
              type: StepTypeEnum.PUSH,
              controlValues: { subject: 'Push title', body: 'Push body', skip: PUSH_SKIP },
            },
            { name: 'Chat', type: StepTypeEnum.CHAT, controlValues: { body: 'Chat body', skip: CHAT_SKIP } },
            {
              name: 'Tool',
              type: StepTypeEnum.TOOL,
              controlValues: { body: 'Alert' },
              providerOverrides: { [ToolProviderIdEnum.PagerDuty]: { severity: 'warning' } },
            },
          ],
        },
      })
    );

    return getWorkflow(created._id);
  }

  /** The review snapshot of the workflow as a Copilot turn starts, as Mongo hands it back. */
  function takeSnapshot(workflow: WorkflowResponseDto): Promise<SnapshotEntity> {
    return snapshotRepository.createSnapshot({
      _environmentId: user.environmentId,
      _organizationId: user.organizationId,
      resourceType: AiResourceTypeEnum.WORKFLOW,
      resourceId: workflow._id,
      sourceType: SnapshotSourceTypeEnum.COPILOT_WEB_CHAT,
      sourceId: `conversation-1:${workflow._id}`,
      data: workflow,
    });
  }

  /** A save of the whole workflow with new steps, the shape the Copilot tools and the dashboard editor send. */
  async function saveSteps(workflowId: string, edit: (steps: WorkflowResponseDto['steps']) => unknown[]) {
    const workflow = await getWorkflow(workflowId);

    return upsertWorkflowUseCase.execute(
      UpsertWorkflowCommand.create({
        user,
        workflowIdOrInternalId: workflow._id,
        workflowDto: {
          ...workflow,
          preferences: { user: workflow.preferences?.user ?? null, workflow: workflow.preferences?.default ?? null },
          steps: edit(workflow.steps) as never,
        },
      })
    );
  }

  /** A Copilot write: the save, then the snapshot write that follows each one. */
  async function copilotSaves(snapshot: SnapshotEntity, edit: (steps: WorkflowResponseDto['steps']) => unknown[]) {
    await saveSteps(snapshot.resourceId as string, edit);
    await snapshotRepository.update(
      { _id: snapshot._id, _environmentId: user.environmentId },
      { $set: { resourceId: snapshot.resourceId } }
    );

    return snapshotRepository.findOne({
      _id: snapshot._id,
      _environmentId: user.environmentId,
    }) as Promise<SnapshotEntity>;
  }

  const withBody = (body: string) => (step: WorkflowResponseDto['steps'][number]) => ({
    ...step,
    controlValues: { ...step.controlValues, body },
  });
  const stepOf = (workflow: WorkflowResponseDto, stepId: string) =>
    workflow.steps.find((step) => step.stepId === stepId);

  it('restores the content and conditions of steps the Copilot edited, under the same ids', async () => {
    const before = await createWorkflow();
    const snapshot = await copilotSaves(await takeSnapshot(before), (steps) =>
      steps.map((step) => (step.type === StepTypeEnum.IN_APP ? step : withBody('Copilot')(step)))
    );

    await workflowRevertStrategy.revert(snapshot, user);

    const after = await getWorkflow(before._id);
    expect(after.steps.map((step) => [step._id, step.stepId, step.controlValues])).to.deep.equal(
      before.steps.map((step) => [step._id, step.stepId, step.controlValues])
    );
  });

  it('brings back a step the Copilot removed with its content, conditions and overrides', async () => {
    const before = await createWorkflow();
    const snapshot = await copilotSaves(await takeSnapshot(before), (steps) =>
      steps.filter((step) => step.type !== StepTypeEnum.PUSH && step.type !== StepTypeEnum.TOOL)
    );

    await workflowRevertStrategy.revert(snapshot, user);

    const after = await getWorkflow(before._id);
    expect(after.steps.map((step) => step.stepId)).to.deep.equal(before.steps.map((step) => step.stepId));
    expect(stepOf(after, 'push')?.controlValues).to.deep.equal(stepOf(before, 'push')?.controlValues);
    expect(stepOf(after, 'tool')?.controlValues).to.deep.equal(stepOf(before, 'tool')?.controlValues);
    expect(stepOf(after, 'tool')?.providerOverrides).to.deep.equal({
      [ToolProviderIdEnum.PagerDuty]: { severity: 'warning' },
    });
  });

  it('brings back a step the Copilot replaced with another one', async () => {
    const before = await createWorkflow();
    const snapshot = await copilotSaves(await takeSnapshot(before), (steps) => [
      ...steps.filter((step) => step.type !== StepTypeEnum.CHAT),
      { name: 'Email', type: StepTypeEnum.EMAIL, stepId: 'email', controlValues: { subject: 'Hi', body: 'Body' } },
    ]);

    await workflowRevertStrategy.revert(snapshot, user);

    const after = await getWorkflow(before._id);
    expect(after.steps.map((step) => step.stepId)).to.deep.equal(before.steps.map((step) => step.stepId));
    expect(stepOf(after, 'chat')?.controlValues).to.deep.equal(stepOf(before, 'chat')?.controlValues);
  });

  it("keeps the workflow's channel defaults", async () => {
    const before = await createWorkflow();
    const snapshot = await copilotSaves(await takeSnapshot(before), (steps) => steps.map(withBody('Copilot')));

    await workflowRevertStrategy.revert(snapshot, user);

    const after = await getWorkflow(before._id);
    expect(after.preferences.default.channels.sms.enabled).to.equal(false);
    expect(after.preferences).to.deep.equal(before.preferences);
  });

  describe('changes saved after the review', () => {
    // The review card carries the `updatedAt` the Copilot's save returned; the dashboard compares it with a later read.
    it("leave the workflow's updatedAt as the Copilot's save returned it until someone saves", async () => {
      const before = await createWorkflow();
      const copilotSave = await saveSteps(before._id, (steps) => steps.map(withBody('Copilot')));

      const read = await getWorkflow(before._id);
      expect(new Date(read.updatedAt).getTime()).to.equal(new Date(copilotSave.updatedAt).getTime());

      await saveSteps(before._id, (steps) => steps.map(withBody('Edited by hand')));

      const edited = await getWorkflow(before._id);
      expect(new Date(edited.updatedAt).getTime()).to.be.greaterThan(new Date(copilotSave.updatedAt).getTime());
    });

    it("aren't reported after only the Copilot's own saves", async () => {
      const before = await createWorkflow();
      const snapshot = await copilotSaves(await takeSnapshot(before), (steps) => steps.map(withBody('Copilot')));
      const nextSnapshot = await copilotSaves(snapshot, (steps) => steps.map(withBody('Copilot again')));

      expect(await workflowRevertStrategy.findLaterSave(nextSnapshot, user)).to.equal(undefined);
    });

    it('are reported once the workflow is saved after the Copilot, on any step, with that save', async () => {
      const before = await createWorkflow();
      const snapshot = await copilotSaves(await takeSnapshot(before), (steps) =>
        steps.map((step) => (step.type === StepTypeEnum.PUSH ? withBody('Copilot')(step) : step))
      );

      await saveSteps(before._id, (steps) =>
        steps.map((step) => (step.type === StepTypeEnum.CHAT ? withBody('Edited by hand')(step) : step))
      );

      const laterSave = await workflowRevertStrategy.findLaterSave(snapshot, user);
      expect(laterSave?.getTime()).to.equal(new Date((await getWorkflow(before._id)).updatedAt).getTime());
    });

    it('are not reported up to the save the user confirmed undoing, and are after a newer one', async () => {
      const before = await createWorkflow();
      const snapshot = await copilotSaves(await takeSnapshot(before), (steps) => steps.map(withBody('Copilot')));
      await saveSteps(before._id, (steps) => steps.map(withBody('Edited by hand')));
      const confirmedUpdatedAt = new Date((await getWorkflow(before._id)).updatedAt);

      expect(await workflowRevertStrategy.findLaterSave(snapshot, user, confirmedUpdatedAt)).to.equal(undefined);

      await saveSteps(before._id, (steps) => steps.map(withBody('Edited by hand again')));

      expect(await workflowRevertStrategy.findLaterSave(snapshot, user, confirmedUpdatedAt)).to.be.instanceOf(Date);
    });

    it("aren't reported again once the review card's warning moved the snapshot past them", async () => {
      const before = await createWorkflow();
      const snapshot = await copilotSaves(await takeSnapshot(before), (steps) => steps.map(withBody('Copilot')));
      await saveSteps(before._id, (steps) => steps.map(withBody('Edited by hand')));

      // What the first Discard click writes before it warns.
      await snapshotRepository.update(
        { _id: snapshot._id, _environmentId: user.environmentId },
        { $set: { updatedAt: new Date() } }
      );
      const warned = (await snapshotRepository.findOne({
        _id: snapshot._id,
        _environmentId: user.environmentId,
      })) as SnapshotEntity;

      expect(await workflowRevertStrategy.findLaterSave(warned, user)).to.equal(undefined);

      await saveSteps(before._id, (steps) => steps.map(withBody('Edited by hand again')));

      expect(await workflowRevertStrategy.findLaterSave(warned, user)).to.be.instanceOf(Date);
    });
  });
});
