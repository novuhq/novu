import type { IInitCommandOptions } from '../init';

/** `novu init` has two modes: create an application (`--framework`, the default) or sign an agent in (`--onboarding`). */
export type InitModeOptions = IInitCommandOptions & {
  framework?: boolean;
  onboarding?: boolean;
  dashboardUrl?: string;
  region?: string;
};

export type InitMode = { name: 'framework' } | { name: 'onboarding' } | { error: string };

/** Picks the mode, and refuses options that belong to the other one so a wrong call fails instead of doing something else. */
export function resolveInitMode(options: InitModeOptions, chosen: { region?: boolean } = {}): InitMode {
  if (options.framework && options.onboarding) {
    return { error: 'Use either --framework or --onboarding, not both.' };
  }

  if (options.onboarding) {
    const misplaced = [options.secretKey && '--secret-key', options.template && '--template'].filter(Boolean);

    if (misplaced.length > 0) {
      return {
        error: `${misplaced.join(' and ')} cannot be used with --onboarding, which signs in through the dashboard.`,
      };
    }

    return { name: 'onboarding' };
  }

  // `--region` has a default, so `chosen.region` says whether the caller passed it.
  const misplaced = [chosen.region && '--region', options.dashboardUrl && '--dashboard-url'].filter(Boolean);

  if (misplaced.length > 0) {
    return {
      error: `${misplaced.join(' and ')} can only be used with --onboarding. To create an application for another region, pass --api-url.`,
    };
  }

  return { name: 'framework' };
}
