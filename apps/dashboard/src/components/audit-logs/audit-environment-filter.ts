/** The Environment filter's option for no filter: every environment and organization-wide events. */
export const ALL_ENVIRONMENTS = 'all';

/** What the Environment filter shows ticked: the chosen environments, or All environments when none is. */
export function checkedEnvironmentsOf(environments: string[]): string[] {
  return environments.length > 0 ? environments : [ALL_ENVIRONMENTS];
}

/**
 * The Environment filter's next value from what is ticked after a click. Ticking All environments clears the others,
 * and ticking any other choice, an environment or Organization, takes All environments' place beside the rest.
 */
export function nextEnvironmentsOf(environments: string[], checkedAfter: string[]): string[] {
  const checkedBefore = checkedEnvironmentsOf(environments);
  const isAllTicked = checkedAfter.includes(ALL_ENVIRONMENTS) && !checkedBefore.includes(ALL_ENVIRONMENTS);

  if (isAllTicked) {
    return [];
  }

  return checkedAfter.filter((value) => value !== ALL_ENVIRONMENTS);
}
