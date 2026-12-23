import { AUDIT_ACTION_GROUPS, AuditActionEnum, AuditActionGroupEnum, auditActionPrefixOf } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  checkedActionsOf,
  eventFilterLabelsOf,
  groupOfLabel,
  groupStateOf,
  groupWildcardsOf,
  nextEventFilterOf,
  toggleAction,
  toggleGroup,
} from './audit-event-filter';

const INTEGRATIONS = AuditActionGroupEnum.INTEGRATIONS;
const integrationActions = Object.values(AuditActionEnum).filter((action) => action.startsWith('integration.'));
const vercelActions = Object.values(AuditActionEnum).filter((action) => action.startsWith('vercel.'));

describe('audit Event filter groups', () => {
  it("picks a group as the kinds of its actions, so it takes in the kinds' later actions", () => {
    expect(groupWildcardsOf(INTEGRATIONS)).toEqual(['integration.*', 'vercel.*']);
    expect(groupWildcardsOf(AuditActionGroupEnum.ORGANIZATION)).toEqual(['organization.*']);
    // An agent's MCP servers and integrations are parts of it: one kind covers every change to agents.
    expect(groupWildcardsOf(AuditActionGroupEnum.AGENTS)).toEqual(['agent.*']);
  });

  it("ticks the organization's plan and usage limit changes under its heading", () => {
    expect(groupStateOf(AuditActionGroupEnum.ORGANIZATION, ['organization.*'])).toBe(true);
    expect(checkedActionsOf(['organization.*'])).toEqual([
      AuditActionEnum.ORGANIZATION_UPDATED,
      AuditActionEnum.ORGANIZATION_PLAN_CHANGED,
      AuditActionEnum.ORGANIZATION_USAGE_LIMIT_SET,
      AuditActionEnum.ORGANIZATION_USAGE_LIMIT_REMOVED,
    ]);
    expect(groupOfLabel('Billing')).toBeUndefined();
  });

  it('keeps every kind in one group, so a heading never picks part of another group', () => {
    const groupsOfKind = new Map<string, Set<AuditActionGroupEnum>>();

    for (const group of Object.keys(AUDIT_ACTION_GROUPS) as AuditActionGroupEnum[]) {
      for (const action of AUDIT_ACTION_GROUPS[group]) {
        const kind = auditActionPrefixOf(action);
        groupsOfKind.set(kind, new Set([...(groupsOfKind.get(kind) ?? []), group]));
      }
    }

    for (const [kind, groups] of groupsOfKind) {
      expect(groups.size, kind).toBe(1);
    }
  });

  it('finds a group by the name its heading shows', () => {
    expect(groupOfLabel('Integrations')).toBe(INTEGRATIONS);
    expect(groupOfLabel('Not a group')).toBeUndefined();
  });

  it('ticks a heading when its kinds are picked, partly when some of its actions are', () => {
    expect(groupStateOf(INTEGRATIONS, ['integration.*', 'vercel.*'])).toBe(true);
    expect(groupStateOf(INTEGRATIONS, ['vercel.*'])).toBe('indeterminate');
    expect(groupStateOf(INTEGRATIONS, [AuditActionEnum.INTEGRATION_UPDATED])).toBe('indeterminate');
    expect(groupStateOf(INTEGRATIONS, [AuditActionEnum.WORKFLOW_UPDATED])).toBe(false);
  });

  it('shows every action of a picked kind ticked, with the actions picked one by one', () => {
    expect(checkedActionsOf(['vercel.*', AuditActionEnum.MEMBER_INVITED])).toEqual([
      AuditActionEnum.MEMBER_INVITED,
      ...vercelActions,
    ]);
  });

  it("picks a heading's kinds in place of its single actions, and clears a ticked heading", () => {
    const picked = toggleGroup(INTEGRATIONS, [AuditActionEnum.INTEGRATION_UPDATED, AuditActionEnum.MEMBER_INVITED]);

    expect(picked).toEqual([AuditActionEnum.MEMBER_INVITED, 'integration.*', 'vercel.*']);
    expect(toggleGroup(INTEGRATIONS, picked)).toEqual([AuditActionEnum.MEMBER_INVITED]);
  });

  it('picks the whole group from a heading that is partly ticked', () => {
    expect(toggleGroup(INTEGRATIONS, ['vercel.*'])).toEqual(['integration.*', 'vercel.*']);
  });
});

describe('audit Event filter single actions', () => {
  it('ticks and unticks an action picked on its own', () => {
    expect(toggleAction(AuditActionEnum.MEMBER_INVITED, [])).toEqual([AuditActionEnum.MEMBER_INVITED]);
    expect(toggleAction(AuditActionEnum.MEMBER_INVITED, [AuditActionEnum.MEMBER_INVITED])).toEqual([]);
  });

  it('unticks one action of a picked kind by picking the rest of the kind one by one', () => {
    expect(toggleAction(AuditActionEnum.INTEGRATION_DELETED, ['integration.*', 'vercel.*'])).toEqual([
      'vercel.*',
      ...integrationActions.filter((action) => action !== AuditActionEnum.INTEGRATION_DELETED),
    ]);
  });

  it("clears a kind with one action when that action's tick is removed", () => {
    expect(toggleAction(AuditActionEnum.CLI_LOGIN_APPROVED, ['cli_login.*'])).toEqual([]);
  });

  it('reads the one action a click changed from the ticked list, and clears the filter when none is ticked', () => {
    const selected = ['integration.*'];
    const checked = checkedActionsOf(selected);

    expect(
      nextEventFilterOf(
        selected,
        checked.filter((action) => action !== AuditActionEnum.INTEGRATION_CREATED)
      )
    ).toEqual(integrationActions.filter((action) => action !== AuditActionEnum.INTEGRATION_CREATED));
    expect(nextEventFilterOf(selected, [...checked, AuditActionEnum.MEMBER_INVITED])).toEqual([
      'integration.*',
      AuditActionEnum.MEMBER_INVITED,
    ]);
    expect(nextEventFilterOf(selected, [])).toEqual([]);
  });
});

describe('audit Event filter button', () => {
  it('names a whole group by its heading, and other kinds and actions as written', () => {
    expect(eventFilterLabelsOf(['integration.*', 'vercel.*', AuditActionEnum.MEMBER_INVITED])).toEqual([
      'Integrations',
      AuditActionEnum.MEMBER_INVITED,
    ]);
    expect(eventFilterLabelsOf(['vercel.*'])).toEqual(['vercel.*']);
  });
});
