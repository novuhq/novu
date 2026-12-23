import { AuditResourceTypeEnum, type IAuditEvent, type IAuditEventChange } from '@novu/shared';
import { StepTypeEnum } from '@/utils/enums';
import {
  type AuditFieldName,
  payloadSchemaFieldNameOf,
  preferenceNameOf,
  resourceFieldNameOf,
  stepFieldNameOf,
} from './audit-field-names';

/** How much of a long value shows before "Show more": its first few lines, at most so many characters. */
export const CHANGE_PREVIEW_LINES = 3;
export const CHANGE_PREVIEW_CHARACTERS = 140;

/** Parts of a workflow's changes the drawer shows before "Show N more". */
export const VISIBLE_PARTS = 2;

/** One side of a changed field as the drawer reads it. Both are missing when the field had no value. */
export type ChangeValueText = {
  text?: string;
  /** The start of a long value, shown until "Show more"; missing when the whole value fits. */
  preview?: string;
};

/** One line of the drawer's changed fields: `field  before → after`, or only that a secret changed. */
export type ChangedFieldLine = {
  field: string;
  isSecret: boolean;
  /** The save changed more than its values can hold, so the log kept only this field's name. */
  isOmitted: boolean;
  before: ChangeValueText;
  after: ChangeValueText;
  /** The log kept only the start of a long value. */
  isCut: boolean;
};

/**
 * The lines for a list of changes, one per field, in the order given. Any list of changes reads the same way, such as
 * an event's or one save's.
 */
export function changedFieldLinesOf(changes: IAuditEventChange[]): ChangedFieldLine[] {
  return changes.map((change) => {
    const isSecret = Boolean(change.secret);
    const hasValues = !isSecret && !change.omitted;

    return {
      field: change.field,
      isSecret,
      isOmitted: !isSecret && Boolean(change.omitted),
      // A secret's values are never kept; if any reached the event, they still don't show.
      before: hasValues ? valueTextOf(change.before) : {},
      after: hasValues ? valueTextOf(change.after) : {},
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
  /** The field as the dashboard names it, such as "Subject", in the part it belongs to; missing when it has no name. */
  name?: string;
  /** The field's path after its name, or its whole path in its part when it has no name; empty for a name alone. */
  path: string;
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
  /** A step the save added or removed whole. */
  status?: 'added' | 'removed';
  rows: ChangedFieldRow[];
};

const KIND_ORDER: ChangedFieldGroupKind[] = ['workflow', 'step', 'preferences', 'payloadSchema'];
// How the audit log writes a key in a path: plain, or as a JSON string in brackets when it has a dot, a bracket or a
// quote, or is empty, such as the step id in `steps["send.email"].name`.
const BRACKETED_KEY = /^\["(?:[^"\\]|\\.)*"\]/;
const PLAIN_KEY = /^[^.[]+/;
const NEEDS_BRACKETS = /[.[\]"]/;

/** A field's path as its keys, read the way the audit log writes it; a path it can't read is one key. */
export function fieldPathKeys(path: string): string[] {
  const keys: string[] = [];
  let rest = path;

  while (rest) {
    const bracketed = BRACKETED_KEY.exec(rest);
    const match = bracketed ?? PLAIN_KEY.exec(rest);

    if (!match) {
      return [path];
    }

    const key = bracketed ? jsonStringOf(match[0].slice(1, -1)) : match[0];

    if (key === undefined) {
      return [path];
    }

    keys.push(key);
    rest = rest.slice(match[0].length);

    if (rest.startsWith('.')) {
      rest = rest.slice(1);
    } else if (rest && !rest.startsWith('[')) {
      return [path];
    }
  }

  return keys;
}

/** Keys written back as a path, the way the audit log writes them. */
export function fieldPathOf(keys: string[]): string {
  return keys.reduce((path, key) => {
    if (key === '' || NEEDS_BRACKETS.test(key)) {
      return `${path}[${JSON.stringify(key)}]`;
    }

    return path ? `${path}.${key}` : key;
  }, '');
}

function jsonStringOf(text: string): string | undefined {
  try {
    const value = JSON.parse(text);

    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A workflow's changes by part: the workflow's own fields, each step, its preferences and its payload schema. Any other
 * event's changes are one group.
 */
export function changedFieldGroupsOf(
  changes: IAuditEventChange[],
  event: Pick<IAuditEvent, 'resource' | 'details'>
): ChangedFieldGroup[] {
  const lines = changedFieldLinesOf(changes);
  const groups = new Map<string, ChangedFieldGroup>();

  for (const [index, line] of lines.entries()) {
    const { group, fieldName } = placementOf(line.field, event);
    const { name, rest } = fieldName;
    const existing = groups.get(group.key) ?? { ...group, rows: [] };
    existing.rows.push({ ...withItems(line, changes[index]), name, path: fieldPathOf(rest) });
    groups.set(group.key, existing);
  }

  // A step reads by the name the event gave it, when the event renamed it; else by its id.
  for (const group of groups.values()) {
    if (group.kind === 'step') {
      group.title = stepTitleOf(group);
      markAddedOrRemoved(group);
    }
  }

  // Parts in a fixed order; steps in the order the changes name them.
  return [...groups.values()].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

/**
 * The parts the drawer shows at once, and those behind "Show N more" with the number of fields they hold. A save shows
 * all its parts, since the Saves section has the one "Show more" for all of them.
 */
export function partsShownOf(
  groups: ChangedFieldGroup[],
  showAll = false
): { shown: ChangedFieldGroup[]; rest: ChangedFieldGroup[]; restFields: number } {
  const shown = showAll ? groups : groups.slice(0, VISIBLE_PARTS);
  const rest = groups.slice(shown.length);

  return { shown, rest, restFields: rest.reduce((count, group) => count + group.rows.length, 0) };
}

/** Which part a change belongs to, and what its field is called there. */
function placementOf(
  field: string,
  event: Pick<IAuditEvent, 'resource' | 'details'>
): { group: Omit<ChangedFieldGroup, 'rows'>; fieldName: AuditFieldName } {
  const keys = fieldPathKeys(field);
  const [part, ...inside] = keys;

  if (event.resource.type !== AuditResourceTypeEnum.WORKFLOW) {
    return { group: { key: 'all', kind: 'all', title: '' }, fieldName: resourceFieldNameOf(keys, event) };
  }

  if (part === 'steps' && inside.length > 0) {
    const [stepId, ...stepField] = inside;
    const stepType = stepTypeOf(stepId, event);

    return {
      group: { key: `step:${stepId}`, kind: 'step', title: stepId, stepId, stepType },
      fieldName: stepField.length > 0 ? stepFieldNameOf(stepField, stepType) : { name: 'The whole step', rest: [] },
    };
  }

  if (part === 'preferences') {
    return {
      group: { key: 'preferences', kind: 'preferences', title: 'Preferences' },
      fieldName: inside.length > 0 ? preferenceNameOf(inside) : { name: 'All preferences', rest: [] },
    };
  }

  if (part === 'payloadSchema') {
    return {
      group: { key: 'payloadSchema', kind: 'payloadSchema', title: 'Payload schema' },
      fieldName: inside.length > 0 ? payloadSchemaFieldNameOf(inside) : { name: 'The whole schema', rest: [] },
    };
  }

  return {
    group: { key: 'workflow', kind: 'workflow', title: 'Workflow' },
    fieldName: resourceFieldNameOf(keys, event),
  };
}

/** The key of a step's own field, such as `name`; empty for one inside it, such as a digest's `controlValues.type`. */
function ownStepKeyOf(row: ChangedFieldRow): string {
  const [, , key, ...inside] = fieldPathKeys(row.field);

  return inside.length === 0 ? key : '';
}

/**
 * A step the save added or removed whole: its own id went from none to a value, or from a value to none (a cleared
 * field alone is not a removal). Its id and type rows go, as its header names them; a removed step reads by the name
 * it had.
 */
function markAddedOrRemoved(group: ChangedFieldGroup): void {
  const identity = group.rows.find((row) => ['stepId', 'id'].includes(ownStepKeyOf(row)));

  if (identity?.before.text !== undefined && identity.after.text === undefined) {
    group.status = 'removed';
    group.title = group.rows.find((row) => ownStepKeyOf(row) === 'name')?.before.text ?? group.title;
  } else if (identity && identity.before.text === undefined && identity.after.text !== undefined) {
    group.status = 'added';
  } else {
    return;
  }

  group.rows = group.rows.filter((row) => !['stepId', 'id', 'type'].includes(ownStepKeyOf(row)));
}

/** The name a step's part reads by: the one the event gave the step when it renamed it, else its id. */
function stepTitleOf(group: ChangedFieldGroup): string {
  return group.rows.find((row) => ownStepKeyOf(row) === 'name')?.after.text || group.title;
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

function withItems(
  line: ChangedFieldLine,
  change: IAuditEventChange | undefined
): Omit<ChangedFieldRow, 'name' | 'path'> {
  // A secret's values, or those a large save didn't keep, never show as items either.
  if (line.isSecret || line.isOmitted || !change) {
    return line;
  }

  return {
    ...line,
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
