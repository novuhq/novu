import type { IEnvironment } from '@novu/shared';
import type { FilterOption } from '@/components/primitives/form/faceted-filter/facated-form-filter';
import { ORGANIZATION_ENVIRONMENT } from '@/hooks/use-audit-logs-url-state';

/*
 * The Scope filter: where a change happened. The organization's own events, such as members and billing, happen in no
 * environment; every other event happens in an environment, or touches some.
 */

/** The Scope filter's choice for no filter: the organization's own events and every environment's. */
export const ALL_ENVIRONMENTS = 'all';

/** The Scope filter's choices: all of them, the organization, then each environment under an Environments heading. */
export function scopeOptionsOf(environments: Pick<IEnvironment, '_id' | 'name'>[]): FilterOption[] {
  return [
    { value: ALL_ENVIRONMENTS, label: 'All scopes' },
    { value: ORGANIZATION_ENVIRONMENT, label: 'Organization' },
    ...environments.map((environment) => ({ value: environment._id, label: environment.name, group: 'Environments' })),
  ];
}

/** What the Scope filter shows ticked: the chosen scopes, or All scopes when none is. */
export function checkedEnvironmentsOf(environments: string[]): string[] {
  return environments.length > 0 ? environments : [ALL_ENVIRONMENTS];
}

/**
 * The Scope filter's next value from what is ticked after a click. Ticking All scopes clears the others, and ticking
 * any other choice, the organization or an environment, takes All scopes' place beside the rest.
 */
export function nextEnvironmentsOf(environments: string[], checkedAfter: string[]): string[] {
  const checkedBefore = checkedEnvironmentsOf(environments);
  const isAllTicked = checkedAfter.includes(ALL_ENVIRONMENTS) && !checkedBefore.includes(ALL_ENVIRONMENTS);

  if (isAllTicked) {
    return [];
  }

  return checkedAfter.filter((value) => value !== ALL_ENVIRONMENTS);
}
