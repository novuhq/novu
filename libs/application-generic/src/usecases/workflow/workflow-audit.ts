import { createHash } from 'node:crypto';
import type { NotificationTemplateEntity } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, type IAuditEventResource, isRecord } from '@novu/shared';
import type { WorkflowResponseDto } from '../../dtos/workflow/workflow-response.dto';
import type { AuditScopedReport } from '../../services/audit-log/audit-log.types';

type StoredWorkflow = Pick<
  NotificationTemplateEntity,
  | 'name'
  | 'description'
  | 'tags'
  | 'severity'
  | 'critical'
  | 'payloadSchema'
  | 'validatePayload'
  | 'isTranslationEnabled'
  | 'agent'
  | 'rawData'
  | 'triggers'
  | 'steps'
>;

/** A workflow in the audit log, named as people know it: by its identifier and name. */
export function workflowResource(workflow: {
  _id: string;
  name: string;
  workflowId?: string;
  triggers?: Array<{ identifier: string }>;
}): IAuditEventResource {
  const identifier = workflow.workflowId ?? workflow.triggers?.[0]?.identifier;

  return {
    type: AuditResourceTypeEnum.WORKFLOW,
    id: workflow._id,
    ...(identifier ? { identifier } : {}),
    name: workflow.name,
  };
}

/**
 * A workflow as the editor and the API save it: its settings, the preferences set on it, and each step's content.
 * Whether it's active is left out; turning it on or off records as a status change of its own.
 */
export function workflowAuditView(workflow: WorkflowResponseDto) {
  return {
    name: workflow.name,
    workflowId: workflow.workflowId,
    description: workflow.description,
    tags: workflow.tags,
    severity: workflow.severity,
    payloadSchema: workflow.payloadSchema,
    validatePayload: workflow.validatePayload,
    isTranslationEnabled: workflow.isTranslationEnabled,
    agent: workflow.agent ?? undefined,
    preferences: workflow.preferences?.user ?? undefined,
    steps: workflow.steps.map((step) => ({
      stepId: step.stepId,
      name: step.name,
      type: step.type,
      controlValues: step.controlValues ?? step.controls?.values,
      ...(step.providerOverrides ? { providerOverrides: step.providerOverrides } : {}),
      ...(step.integrationOverrides ? { integrationOverrides: step.integrationOverrides } : {}),
    })),
  };
}

/**
 * A workflow as it's stored: what the older API and a code sync save. A code workflow's definition shows as a short
 * fingerprint, for the workflow and for each step, so a sync that changes only code still shows where.
 */
export function workflowEntityAuditView(workflow: StoredWorkflow) {
  const code = codeFingerprints(workflow.rawData);

  return {
    name: workflow.name,
    workflowId: workflow.triggers?.[0]?.identifier,
    description: workflow.description,
    tags: workflow.tags,
    severity: workflow.severity,
    critical: workflow.critical,
    payloadSchema: workflow.payloadSchema,
    validatePayload: workflow.validatePayload,
    isTranslationEnabled: workflow.isTranslationEnabled,
    agent: workflow.agent ?? undefined,
    ...(code ? { code: code.workflow } : {}),
    steps: (workflow.steps ?? []).map((step) => ({
      stepId: step.stepId,
      name: step.name,
      ...(step.stepId && code?.steps.has(step.stepId) ? { code: code.steps.get(step.stepId) } : {}),
    })),
  };
}

/** A save's changes to a workflow; the audit log drops it when nothing but the status changed. */
export function workflowUpdatedReport(
  environmentId: string,
  resource: IAuditEventResource,
  before: object,
  after: object
): AuditScopedReport {
  return { action: AuditActionEnum.WORKFLOW_UPDATED, environmentId, resource, before, after };
}

/** A save that turned a workflow on or off; nothing when it stayed as it was. */
export function workflowStatusReport(
  environmentId: string,
  resource: IAuditEventResource,
  wasActive: boolean | undefined,
  isActive: boolean | undefined
): AuditScopedReport | undefined {
  if (Boolean(wasActive) === Boolean(isActive)) {
    return undefined;
  }

  return {
    action: AuditActionEnum.WORKFLOW_STATUS_CHANGED,
    environmentId,
    resource,
    before: { active: Boolean(wasActive) },
    after: { active: Boolean(isActive) },
  };
}

function codeFingerprints(rawData: unknown): { workflow: string; steps: Map<string, string> } | undefined {
  if (!isRecord(rawData)) {
    return undefined;
  }

  const { steps, ...workflow } = rawData;
  const codeSteps = Array.isArray(steps) ? steps.filter(isRecord) : [];

  return {
    workflow: fingerprint(workflow),
    steps: new Map(codeSteps.map((step) => [String(step.stepId), fingerprint(step)])),
  };
}

/** Short and stable: enough to tell two versions of a definition apart. */
function fingerprint(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex').slice(0, 12);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }

  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }

  return JSON.stringify(value) ?? 'null';
}
