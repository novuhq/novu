import type { NotificationTemplateEntity } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  copilotCreationActorOf,
  workflowEntityAuditView,
  workflowResource,
  workflowStatusReport,
  workflowUpdatedReport,
} from './workflow-audit';

function storedWorkflow(rawData: unknown): NotificationTemplateEntity {
  return {
    _id: 'wf-1',
    name: 'Welcome',
    triggers: [{ identifier: 'welcome' }],
    steps: [
      { stepId: 'send-email', name: 'send-email' },
      { stepId: 'send-sms', name: 'send-sms' },
    ],
    rawData,
  } as unknown as NotificationTemplateEntity;
}

const code = (emailSubject: string) => ({
  workflowId: 'welcome',
  payloadSchema: { type: 'object' },
  steps: [
    { stepId: 'send-email', type: 'email', controls: { schema: { default: emailSubject } } },
    { stepId: 'send-sms', type: 'sms', controls: { schema: {} } },
  ],
});

describe('workflow audit views', () => {
  it('names a workflow by its identifier and name', () => {
    expect(workflowResource({ _id: 'wf-1', name: 'Welcome', triggers: [{ identifier: 'welcome' }] })).toEqual({
      type: AuditResourceTypeEnum.WORKFLOW,
      id: 'wf-1',
      identifier: 'welcome',
      name: 'Welcome',
    });
  });

  it("changes a code workflow's fingerprint only for the step whose code changed", () => {
    const before = workflowEntityAuditView(storedWorkflow(code('Hi')));
    const after = workflowEntityAuditView(storedWorkflow(code('Hello')));

    expect(after.code).toEqual(before.code);
    expect(after.steps[0].code).not.toEqual(before.steps[0].code);
    expect(after.steps[1].code).toEqual(before.steps[1].code);
  });

  it('keeps the same fingerprint for the same code in another key order', () => {
    const reordered = {
      steps: code('Hi').steps.map(({ controls, type, stepId }) => ({ controls, type, stepId })),
      payloadSchema: { type: 'object' },
      workflowId: 'welcome',
    };

    expect(workflowEntityAuditView(storedWorkflow(reordered))).toEqual(
      workflowEntityAuditView(storedWorkflow(code('Hi')))
    );
  });

  it("shows a step's message, conditions and settings as the older API saves them", () => {
    const savedWith = (subject: string) =>
      ({
        _id: 'wf-1',
        name: 'Welcome',
        triggers: [{ identifier: 'welcome' }],
        steps: [
          {
            _id: 'step-1',
            _templateId: 'message-1',
            name: 'Email',
            active: true,
            filters: [{ isNegated: false, type: 'GROUP', value: 'AND', children: [] }],
            metadata: { amount: 5, unit: 'minutes' },
            template: { type: 'email', subject, content: 'Hello' },
          },
        ],
      }) as unknown as NotificationTemplateEntity;

    const before = workflowEntityAuditView(savedWith('Hi'));
    const after = workflowEntityAuditView(savedWith('Hi there'));

    expect(before.steps[0]).toMatchObject({
      id: 'message-1',
      active: true,
      metadata: { amount: 5, unit: 'minutes' },
      message: { type: 'email', subject: 'Hi', content: 'Hello' },
    });
    expect(after.steps[0].message?.subject).toBe('Hi there');
    expect({ ...after.steps[0], message: before.steps[0].message }).toEqual(before.steps[0]);
  });

  it("tells a step apart by its step id when it has one, and by its message's id otherwise", () => {
    const view = workflowEntityAuditView({
      name: 'Welcome',
      steps: [
        { _id: 'step-1', _templateId: 'message-1', stepId: 'send-email', name: 'Email' },
        { _id: 'step-2', _templateId: 'message-2', name: 'SMS' },
      ],
    } as unknown as NotificationTemplateEntity);

    expect(view.steps[0]).not.toHaveProperty('id');
    expect(view.steps[1]).toMatchObject({ id: 'message-2' });
  });

  it('keeps the order the steps run in, by the key each step is told apart by', () => {
    const view = workflowEntityAuditView({
      name: 'Welcome',
      steps: [
        { _id: 'step-2', _templateId: 'message-2', name: 'SMS' },
        { _id: 'step-1', _templateId: 'message-1', stepId: 'send-email', name: 'Email' },
      ],
    } as unknown as NotificationTemplateEntity);

    expect(view.stepOrder).toEqual(['message-2', 'send-email']);
  });

  it("changes only the step order when a save moves a step, so the move shows in the save's changes", () => {
    const steps = [
      { _id: 'step-1', _templateId: 'message-1', stepId: 'send-email', name: 'Email' },
      { _id: 'step-2', _templateId: 'message-2', stepId: 'send-sms', name: 'SMS' },
    ];
    const before = workflowEntityAuditView({ name: 'Welcome', steps } as unknown as NotificationTemplateEntity);
    const after = workflowEntityAuditView({
      name: 'Welcome',
      steps: [steps[1], steps[0]],
    } as unknown as NotificationTemplateEntity);

    expect(before.stepOrder).toEqual(['send-email', 'send-sms']);
    expect(after.stepOrder).toEqual(['send-sms', 'send-email']);
    expect({ ...after, steps: before.steps, stepOrder: before.stepOrder }).toEqual(before);
  });

  it('compares the preferences set on a workflow only when both sides were read for it', () => {
    const workflow = {
      ...storedWorkflow(code('Hi')),
      userPreferences: { all: { enabled: true, readOnly: true }, channels: {} },
      defaultPreferences: { all: { enabled: true, readOnly: false }, channels: {} },
    } as unknown as NotificationTemplateEntity;

    expect(workflowEntityAuditView(workflow)).not.toHaveProperty('preferences');
    expect(workflowEntityAuditView(workflow, { withPreferences: true }).preferences).toEqual({
      user: { all: { enabled: true, readOnly: true }, channels: {} },
      default: { all: { enabled: true, readOnly: false }, channels: {} },
    });
  });

  it("names each step's type in a save, by the key its changes use, including a step the save removed", () => {
    const resource = workflowResource({ _id: 'wf-1', name: 'Welcome' });
    const before = {
      steps: [
        { stepId: 'send-email', type: 'email' },
        { stepId: 'old-push', type: 'push' },
      ],
    };
    const after = workflowEntityAuditView({
      name: 'Welcome',
      steps: [
        { _id: 'step-1', _templateId: 'message-1', stepId: 'send-email', template: { type: 'email' } },
        { _id: 'step-2', _templateId: 'message-2', template: { type: 'sms' } },
      ],
    } as unknown as NotificationTemplateEntity);

    expect(workflowUpdatedReport('env-1', resource, before, after)).toEqual({
      action: AuditActionEnum.WORKFLOW_UPDATED,
      environmentId: 'env-1',
      resource,
      before,
      after,
      details: { stepTypes: { 'send-email': 'email', 'old-push': 'push', 'message-2': 'sms' } },
    });
  });

  it('adds no details to a save of a workflow without steps', () => {
    const resource = workflowResource({ _id: 'wf-1', name: 'Welcome' });

    expect(workflowUpdatedReport('env-1', resource, { name: 'Welcome' }, { name: 'Hello' })).not.toHaveProperty(
      'details'
    );
  });

  it('records a status change only when a save turned the workflow on or off', () => {
    const resource = workflowResource({ _id: 'wf-1', name: 'Welcome' });

    expect(workflowStatusReport('env-1', resource, true, true)).toBeUndefined();
    expect(workflowStatusReport('env-1', resource, true, false)).toEqual({
      action: AuditActionEnum.WORKFLOW_STATUS_CHANGED,
      environmentId: 'env-1',
      resource,
      before: { active: true },
      after: { active: false },
    });
  });
});

describe('a workflow created for the Copilot', () => {
  const member = { _id: 'user-1', scheme: ApiAuthSchemeEnum.BEARER };

  it('credits the signed-in member through the Copilot', () => {
    expect(copilotCreationActorOf(member, WorkflowCreationSourceEnum.AI)).toEqual({
      type: AuditActorTypeEnum.MEMBER,
      id: 'user-1',
    });
  });

  it('keeps Novu support, signed in as the member', () => {
    expect(copilotCreationActorOf({ ...member, impersonatorId: 'user_staff' }, WorkflowCreationSourceEnum.AI)).toEqual({
      type: AuditActorTypeEnum.NOVU_SUPPORT,
      id: 'user_staff',
      actingAs: { id: 'user-1' },
    });
  });

  it('leaves every other creation source to the request', () => {
    expect(copilotCreationActorOf(member, WorkflowCreationSourceEnum.DASHBOARD)).toBeUndefined();
    expect(copilotCreationActorOf(member, undefined)).toBeUndefined();
  });

  it("leaves a request that isn't a person's own session to its own actor", () => {
    for (const scheme of [
      ApiAuthSchemeEnum.API_KEY,
      ApiAuthSchemeEnum.OAUTH2,
      ApiAuthSchemeEnum.INTERNAL,
      ApiAuthSchemeEnum.KEYLESS,
    ]) {
      expect(copilotCreationActorOf({ ...member, scheme }, WorkflowCreationSourceEnum.AI)).toBeUndefined();
    }
  });
});
