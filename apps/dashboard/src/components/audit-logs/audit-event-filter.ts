import {
  AUDIT_ACTION_GROUPS,
  AuditActionEnum,
  AuditActionGroupEnum,
  auditActionPrefixOf,
  auditActionWildcardOf,
} from '@novu/shared';
import { AUDIT_ACTION_GROUP_LABELS } from './audit-log-format';

/*
 * The Event filter holds single actions, such as `workflow.updated`, and kinds, such as `integration.*`, which stand
 * for every action of that kind, now and added later. A group of the filter, such as Integrations, is picked as the
 * kinds of its actions: `integration.*` and `vercel.*`.
 */

const GROUPS = Object.keys(AUDIT_ACTION_GROUPS) as AuditActionGroupEnum[];
const ACTIONS = Object.values(AuditActionEnum) as string[];

function wildcardOfAction(action: string): string {
  return auditActionWildcardOf(auditActionPrefixOf(action));
}

/** The kinds a group's actions are of, such as `integration.*` and `vercel.*` for Integrations. */
export function groupWildcardsOf(group: AuditActionGroupEnum): string[] {
  return [...new Set(AUDIT_ACTION_GROUPS[group].map(wildcardOfAction))];
}

/** The group a heading of the filter names, such as Integrations for "Integrations". */
export function groupOfLabel(label: string): AuditActionGroupEnum | undefined {
  return GROUPS.find((group) => AUDIT_ACTION_GROUP_LABELS[group] === label);
}

function isPicked(selected: string[], action: string): boolean {
  return selected.includes(action) || selected.includes(wildcardOfAction(action));
}

/** The actions the filter shows ticked: those picked one by one, and every action of a picked kind. */
export function checkedActionsOf(selected: string[]): string[] {
  return GROUPS.flatMap((group) => AUDIT_ACTION_GROUPS[group]).filter((action) => isPicked(selected, action));
}

/** A group's heading: ticked when all its kinds are picked, partly when some of its actions are, else not. */
export function groupStateOf(group: AuditActionGroupEnum, selected: string[]): boolean | 'indeterminate' {
  if (groupWildcardsOf(group).every((wildcard) => selected.includes(wildcard))) {
    return true;
  }

  return AUDIT_ACTION_GROUPS[group].some((action) => isPicked(selected, action)) ? 'indeterminate' : false;
}

/**
 * Picking a group's heading picks its kinds in place of any of its actions picked one by one; picking a heading that
 * is ticked clears the group.
 */
export function toggleGroup(group: AuditActionGroupEnum, selected: string[]): string[] {
  const wildcards = groupWildcardsOf(group);
  const isGroupValue = (value: string) =>
    wildcards.includes(value) || (ACTIONS.includes(value) && wildcards.includes(wildcardOfAction(value)));
  const rest = selected.filter((value) => !isGroupValue(value));

  return groupStateOf(group, selected) === true ? rest : [...rest, ...wildcards];
}

/**
 * Ticking or unticking one action. An action whose kind is picked is unticked by picking the other actions of that
 * kind one by one, so the rest of the kind stays.
 */
export function toggleAction(action: string, selected: string[]): string[] {
  const wildcard = wildcardOfAction(action);

  if (selected.includes(wildcard)) {
    const others = ACTIONS.filter(
      (candidate) => candidate !== action && wildcardOfAction(candidate) === wildcard && !selected.includes(candidate)
    );

    return [...selected.filter((value) => value !== wildcard && value !== action), ...others];
  }

  return selected.includes(action) ? selected.filter((value) => value !== action) : [...selected, action];
}

/**
 * The filter's next value from the ticked actions the list reports after a click: the one action that changed is
 * toggled, and none ticked clears the filter.
 */
export function nextEventFilterOf(selected: string[], checkedAfter: string[]): string[] {
  if (checkedAfter.length === 0) {
    return [];
  }

  const checkedBefore = checkedActionsOf(selected);
  const changed = [
    ...checkedAfter.filter((action) => !checkedBefore.includes(action)),
    ...checkedBefore.filter((action) => !checkedAfter.includes(action)),
  ];

  return changed.length === 1 ? toggleAction(changed[0], selected) : checkedAfter;
}

/**
 * What the filter's button names: each group picked whole by its heading, each other kind as written, such as
 * `vercel.*`, and each action picked one by one.
 */
export function eventFilterLabelsOf(selected: string[]): string[] {
  const wholeGroups = GROUPS.filter((group) => groupStateOf(group, selected) === true);
  const groupWildcards = new Set(wholeGroups.flatMap(groupWildcardsOf));
  const others = selected.filter((value) => !groupWildcards.has(value));

  return [...wholeGroups.map((group) => AUDIT_ACTION_GROUP_LABELS[group]), ...others];
}
