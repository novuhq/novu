import { createHash } from 'node:crypto';
import type { MessageTemplateEntity, NotificationStepData, NotificationTemplateEntity } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  type IAuditEventResource,
  isRecord,
  type UserSessionData,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import type { WorkflowWithPreferencesResponseDto } from '../../dtos/get-workflow-with-preferences.dto';
import type { WorkflowResponseDto } from '../../dtos/workflow/workflow-response.dto';
import type { AuditActorInput, AuditScopedReport } from '../../services/audit-log/audit-log.types';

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
  | 'data'
  | '_notificationGroupId'
  | 'rawData'
  | 'triggers'
  | 'steps'
> &
  Partial<Pick<WorkflowWithPreferencesResponseDto, 'userPreferences' | 'defaultPreferences'>>;

export type WorkflowEntityAuditViewOptions = {
  /** Compares the preferences set on the workflow: only when both sides were read for it, as a code sync's aren't. */
  withPreferences?: boolean;
};

/**
 * Who the audit log credits with a workflow the dashboard creates for its Copilot to build, which it marks with the
 * `ai` creation source: the signed-in person through the Copilot, or Novu support while signed in as them. The source
 * is the client's word, so it changes only how the change reached Novu, and only for a person's own session: a
 * secret key, MCP or the Copilot's own calls keep the actor and source their request gives them.
 */
export function copilotCreationActorOf(
  user: Pick<UserSessionData, '_id' | 'scheme' | 'impersonatorId'>,
  creationSource: WorkflowCreationSourceEnum | undefined
): AuditActorInput | undefined {
  if (creationSource !== WorkflowCreationSourceEnum.AI || user.scheme !== ApiAuthSchemeEnum.BEARER) {
    return undefined;
  }

  return user.impersonatorId
    ? { type: AuditActorTypeEnum.NOVU_SUPPORT, id: user.impersonatorId, actingAs: { id: user._id } }
    : { type: AuditActorTypeEnum.MEMBER, id: user._id };
}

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

/** A workflow's step as an event about the workflow lists it in its details, such as a step resolver deploy's steps. */
export function workflowStepDetail(step: { _id: string; stepId?: string; name?: string }): {
  id: string;
  stepId?: string;
  name: string;
} {
  return { id: step._id, ...(step.stepId ? { stepId: step.stepId } : {}), name: step.name || step.stepId || step._id };
}

/**
 * A workflow as the editor and the API save it: its settings, its preferences (those people set, and its own
 * defaults), and each step's content. Whether it's active is left out; turning it on or off records as a status
 * change of its own.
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
    preferences: workflow.preferences
      ? { user: workflow.preferences.user ?? undefined, default: workflow.preferences.default }
      : undefined,
    steps: workflow.steps.map((step) => ({
      stepId: step.stepId,
      name: step.name,
      type: step.type,
      controlValues: step.controlValues ?? step.controls?.values,
      ...(step.providerOverrides ? { providerOverrides: step.providerOverrides } : {}),
      ...(step.integrationOverrides ? { integrationOverrides: step.integrationOverrides } : {}),
    })),
    // Steps are compared by id, so the order they run in shows only here: a save that moves a step changes this.
    stepOrder: workflow.steps.map((step) => step.stepId),
  };
}

/**
 * A workflow as it's stored: what the older API and a code sync save, with each step's conditions, settings and
 * message. A code workflow's definition shows as a short fingerprint, for the workflow and for each step, so a sync
 * that changes only code still shows where.
 */
export function workflowEntityAuditView(workflow: StoredWorkflow, options: WorkflowEntityAuditViewOptions = {}) {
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
    data: workflow.data,
    notificationGroupId: workflow._notificationGroupId,
    ...(options.withPreferences
      ? { preferences: { user: workflow.userPreferences ?? undefined, default: workflow.defaultPreferences } }
      : {}),
    ...(code ? { code: code.workflow } : {}),
    steps: (workflow.steps ?? []).map((step) => ({
      // A step the older API saved without a step id is told apart by its message, which a save keeps.
      ...(!step.stepId && step._templateId ? { id: String(step._templateId) } : {}),
      stepId: step.stepId,
      name: step.name,
      ...storedStepView(step),
      ...(step.stepId && code?.steps.has(step.stepId) ? { code: code.steps.get(step.stepId) } : {}),
    })),
    // The order the steps run in, by the same key each step is told apart by above.
    stepOrder: (workflow.steps ?? []).flatMap((step) => {
      const key = step.stepId || (step._templateId ? String(step._templateId) : undefined);

      return key ? [key] : [];
    }),
  };
}

/** What a stored step does: when it runs, how it behaves, and the message it sends. */
function storedStepView(step: NonNullable<StoredWorkflow['steps']>[number]) {
  return {
    active: step.active,
    shouldStopOnFail: step.shouldStopOnFail,
    replyCallback: step.replyCallback,
    filters: step.filters,
    metadata: step.metadata,
    ...(step.template ? { message: messageView(step.template) } : {}),
    ...(step.variants?.length ? { variants: step.variants.map(variantView) } : {}),
  };
}

function variantView(variant: NotificationStepData) {
  return {
    ...(variant._templateId ? { id: String(variant._templateId) } : {}),
    filters: variant.filters,
    ...(variant.template ? { message: messageView(variant.template) } : {}),
  };
}

/** A message as the older API writes it; a code step's message comes from its code, shown by its fingerprint. */
function messageView(template: MessageTemplateEntity) {
  return {
    type: template.type,
    subject: template.subject,
    content: template.content,
    contentType: template.contentType,
    title: template.title,
    preheader: template.preheader,
    senderName: template.senderName,
    cta: template.cta,
    actor: template.actor,
    variables: template.variables,
    layoutId: template._layoutId,
    feedId: template._feedId,
  };
}

/**
 * A save's changes to a workflow; the audit log drops it when nothing but the status changed. Its details name each
 * step's type by the key its changes use (`steps.<key>.…`): a step's type never changes, so its changes can't say it.
 */
export function workflowUpdatedReport(
  environmentId: string,
  resource: IAuditEventResource,
  before: object,
  after: object
): AuditScopedReport {
  // A step the save removed keeps the type it had.
  const stepTypes = { ...stepTypesOf(before), ...stepTypesOf(after) };

  return {
    action: AuditActionEnum.WORKFLOW_UPDATED,
    environmentId,
    resource,
    before,
    after,
    ...(Object.keys(stepTypes).length > 0 ? { details: { stepTypes } } : {}),
  };
}

/**
 * Each step's type by the key the audit log gives its changes: the step's id, or its message's id for an older step
 * without one. The type is the step's own, or its message's in the older API's view.
 */
function stepTypesOf(view: object): Record<string, string> {
  const steps = isRecord(view) ? view.steps : undefined;
  const types: Record<string, string> = {};

  for (const step of Array.isArray(steps) ? steps.filter(isRecord) : []) {
    const key = typeof step.stepId === 'string' && step.stepId ? step.stepId : step.id;
    const type = typeof step.type === 'string' ? step.type : isRecord(step.message) ? step.message.type : undefined;

    if (typeof key === 'string' && key && typeof type === 'string' && type) {
      types[key] = type;
    }
  }

  return types;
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
