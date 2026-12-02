import type { NotificationTemplateEntity } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { workflowEntityAuditView, workflowResource, workflowStatusReport } from './workflow-audit';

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
