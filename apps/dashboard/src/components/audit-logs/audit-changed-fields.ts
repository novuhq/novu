import { AuditResourceTypeEnum, type IAuditEvent, type IAuditEventChange } from '@novu/shared';
import { StepTypeEnum } from '@/utils/enums';
import { formatAuditChangedField } from './audit-log-format';

/** How much of a long value shows before "Show more": its first few lines, at most so many characters. */
export const CHANGE_PREVIEW_LINES = 3;
export const CHANGE_PREVIEW_CHARACTERS = 140;

/** One side of a changed field as the drawer reads it. Both are missing when the field had no value. */
export type ChangeValueText = {
  text?: string;
  /** The start of a long value, shown until "Show more"; missing when the whole value fits. */
  preview?: string;
};

/** One line of the drawer's changed fields: `field  before → after`, or only that a secret changed. */
export type ChangedFieldLine = {
  field: string;
  /** How the field reads: a variable's value as "<environment> value", any other field by its path. */
  label: string;
  isSecret: boolean;
  before: ChangeValueText;
  after: ChangeValueText;
  /** The log kept only the start of a long value. */
  isCut: boolean;
};

/**
 * The lines for a list of changes, one per field, in the order given. Any list of changes reads the same way, such as
 * an event's or one save's.
 */
export function changedFieldLinesOf(
  changes: IAuditEventChange[],
  event: Pick<IAuditEvent, 'resource' | 'details'>
): ChangedFieldLine[] {
  return changes.map((change) => {
    const isSecret = Boolean(change.secret);

    return {
      field: change.field,
      label: formatAuditChangedField(change, event),
      isSecret,
      // A secret's values are never kept; if any reached the event, they still don't show.
      before: isSecret ? {} : valueTextOf(change.before),
      after: isSecret ? {} : valueTextOf(change.after),
      isCut: Boolean(change.truncated),
    };
  });
}

/** How many fields changed, for the section's header. */
export function changedFieldsCountLabel(changes: IAuditEventChange[]): string {
  return changes.length === 1 ? '1 field' : `${changes.length} fields`;
}

/** A value as text: a string as it is, a number or a flag as written, anything else as JSON; none for no value. */
export function auditChangeValueText(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return JSON.stringify(value);
}

/** The start of a long value, or nothing when the whole value fits in the preview. */
export function changeValuePreviewOf(text: string): string | undefined {
  const firstLines = text.split('\n').slice(0, CHANGE_PREVIEW_LINES).join('\n');
  // Counted by characters as people see them, so an emoji is never split in two.
  const characters = Array.from(firstLines);
  const preview =
    characters.length > CHANGE_PREVIEW_CHARACTERS
      ? characters.slice(0, CHANGE_PREVIEW_CHARACTERS).join('')
      : firstLines;

  return preview.length < text.length ? preview.trimEnd() : undefined;
}

function valueTextOf(value: unknown): ChangeValueText {
  const text = auditChangeValueText(value);

  if (text === undefined) {
    return {};
  }

  const preview = changeValuePreviewOf(text);

  return preview === undefined ? { text } : { text, preview };
}

/** Which part of a workflow a change belongs to, in the order the drawer lists them. */
export type ChangedFieldGroupKind = 'workflow' | 'step' | 'preferences' | 'payloadSchema' | 'all';

export type ChangedFieldRow = ChangedFieldLine & {
  /** The field as its group names it: the path after the group's own part, such as `subject` in a step. */
  shortLabel: string;
  /** A list of plain values, shown one chip per item; missing for any other value. */
  beforeItems?: string[];
  afterItems?: string[];
};

export type ChangedFieldGroup = {
  key: string;
  kind: ChangedFieldGroupKind;
  /** The part's name: "Workflow", a step's name (or its id), "Preferences", "Payload schema". */
  title: string;
  /** A step's id, shown beside its name when the event renamed the step. */
  stepId?: string;
  /** A step's type, as the event names it; missing when it can't tell, as for older events with custom step ids. */
  stepType?: StepTypeEnum;
  rows: ChangedFieldRow[];
};

const STEP_FIELD = /^steps\.([^.]+)(?:\.(.+))?$/;
const KIND_ORDER: ChangedFieldGroupKind[] = ['workflow', 'step', 'preferences', 'payloadSchema'];

/**
 * A workflow's changes by part: the workflow's own fields, each step, its preferences and its payload schema, each
 * field named by its path within that part. Any other event's changes are one group, named as before.
 */
export function changedFieldGroupsOf(
  changes: IAuditEventChange[],
  event: Pick<IAuditEvent, 'resource' | 'details'>
): ChangedFieldGroup[] {
  const lines = changedFieldLinesOf(changes, event);
  const rows = lines.map((line, index) => withItems(line, changes[index]));

  if (event.resource.type !== AuditResourceTypeEnum.WORKFLOW) {
    return [{ key: 'all', kind: 'all', title: '', rows: rows.map((row) => ({ ...row, shortLabel: row.label })) }];
  }

  const groups = new Map<string, ChangedFieldGroup>();
  const place = (key: string, group: Omit<ChangedFieldGroup, 'rows'>, row: ChangedFieldRow) => {
    const existing = groups.get(key) ?? { ...group, rows: [] };
    existing.rows.push(row);
    groups.set(key, existing);
  };

  for (const row of rows) {
    const step = STEP_FIELD.exec(row.field);

    if (step) {
      const [, stepId, rest = ''] = step;
      place(
        `step:${stepId}`,
        { key: `step:${stepId}`, kind: 'step', title: stepId, stepId, stepType: stepTypeOf(stepId, event) },
        { ...row, shortLabel: rest.replace(/^controlValues\./, '') || 'the whole step' }
      );
    } else if (row.field === 'preferences' || row.field.startsWith('preferences.')) {
      place(
        'preferences',
        { key: 'preferences', kind: 'preferences', title: 'Preferences' },
        { ...row, shortLabel: row.field.slice('preferences.'.length) || 'all preferences' }
      );
    } else if (row.field === 'payloadSchema' || row.field.startsWith('payloadSchema.')) {
      place(
        'payloadSchema',
        { key: 'payloadSchema', kind: 'payloadSchema', title: 'Payload schema' },
        { ...row, shortLabel: row.field.slice('payloadSchema.'.length) || 'the whole schema' }
      );
    } else {
      place('workflow', { key: 'workflow', kind: 'workflow', title: 'Workflow' }, { ...row, shortLabel: row.label });
    }
  }

  // A step reads by the name the event gave it, when the event renamed it; else by its id.
  for (const group of groups.values()) {
    const renamed = group.rows.find((row) => row.field === `steps.${group.stepId}.name`)?.after.text;

    if (group.kind === 'step' && renamed) {
      group.title = renamed;
    }
  }

  // Parts in a fixed order; steps in the order the changes name them.
  return [...groups.values()].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

const STEP_TYPES = new Set<string>(Object.values(StepTypeEnum));

/**
 * A step's type: as the event's `details.stepTypes` names it, else read from an id that is itself a type, such as
 * `email` or `in-app`, as in events recorded before the types were kept.
 */
function stepTypeOf(stepId: string, event: Pick<IAuditEvent, 'details'>): StepTypeEnum | undefined {
  const named = (event.details?.stepTypes as Record<string, unknown> | undefined)?.[stepId];
  const candidate = typeof named === 'string' ? named : stepId.replace(/-/g, '_');

  return STEP_TYPES.has(candidate) ? (candidate as StepTypeEnum) : undefined;
}

function withItems(line: ChangedFieldLine, change: IAuditEventChange | undefined): ChangedFieldRow {
  if (line.isSecret || !change) {
    return { ...line, shortLabel: line.label };
  }

  return {
    ...line,
    shortLabel: line.label,
    ...(plainItemsOf(change.before) ? { beforeItems: plainItemsOf(change.before) } : {}),
    ...(plainItemsOf(change.after) ? { afterItems: plainItemsOf(change.after) } : {}),
  };
}

/** A short list of plain values, such as tags, one string per item; nothing for any other value. */
function plainItemsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 20) {
    return undefined;
  }

  const isPlain = value.every((item) => ['string', 'number', 'boolean'].includes(typeof item));

  return isPlain ? value.map(String) : undefined;
}
