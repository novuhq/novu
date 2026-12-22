import type { IInitCommandOptions } from '../init';

/**
 * `novu init` has two modes: sign a coding agent in (`--onboarding`, the default) or create an application
 * (`--framework`). A call with `--secret-key` or `--template` and no mode creates an application, as it did when
 * that was the default, so the commands in older docs and scripts continue to work.
 */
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

  const applicationOptions = [options.secretKey && '--secret-key', options.template && '--template'].filter(Boolean);
  // `--region` has a default, so `chosen.region` says whether the caller passed it.
  const onboardingOptions = [chosen.region && '--region', options.dashboardUrl && '--dashboard-url'].filter(Boolean);

  if (options.onboarding) {
    if (applicationOptions.length > 0) {
      return {
        error: `${applicationOptions.join(' and ')} cannot be used with --onboarding, which signs in through the dashboard.`,
      };
    }

    return { name: 'onboarding' };
  }

  if (options.framework || applicationOptions.length > 0) {
    if (onboardingOptions.length > 0) {
      return {
        error: `${onboardingOptions.join(' and ')} cannot be used when creating an application. To create one for another region, pass --api-url.`,
      };
    }

    return { name: 'framework' };
  }

  return { name: 'onboarding' };
}
