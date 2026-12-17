import type { IInitCommandOptions } from '../init';

/** `novu init` has two modes: create an application (`--framework`, the default) or sign an agent in (`--onboarding`). */
export type InitModeOptions = IInitCommandOptions & {
  framework?: boolean;
  onboarding?: boolean;
  token?: string;
  region?: string;
};

export type InitMode = { name: 'framework' } | { name: 'onboarding' } | { error: string };

/** Picks the mode, and refuses options that belong to the other one so a wrong call fails instead of doing something else. */
export function resolveInitMode(options: InitModeOptions): InitMode {
  if (options.framework && options.onboarding) {
    return { error: 'Use either --framework or --onboarding, not both.' };
  }

  if (options.onboarding) {
    const misplaced = [options.secretKey && '--secret-key', options.template && '--template'].filter(Boolean);

    if (misplaced.length > 0) {
      return { error: `${misplaced.join(' and ')} cannot be used with --onboarding. Pass --token instead.` };
    }

    return { name: 'onboarding' };
  }

  if (options.token) {
    return { error: '--token is for onboarding. Run: novu init --onboarding --token <token>' };
  }

  return { name: 'framework' };
}
