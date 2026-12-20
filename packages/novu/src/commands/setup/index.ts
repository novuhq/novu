import type { ConfigService } from '../../services';
import {
  type OnboardingSession,
  runSetup,
  type SetupCommandOptions,
  SetupError,
  signInThroughDashboard,
} from './setup';

export { type InitModeOptions, resolveInitMode } from './init-mode';
export { describeSavedSession, readOnboardingSession, savedSessionCredentials } from './saved-session';
export type { OnboardingSession, SetupCommandOptions } from './setup';

/** `novu init --onboarding`: prints what happens as plain lines for an agent to read, and exits 1 with the reason on failure. */
export async function setupCommand(options: SetupCommandOptions, config: ConfigService): Promise<void> {
  try {
    await runSetup(options, {
      signIn: signInThroughDashboard,
      saveSession: (session: OnboardingSession) => config.setValue('onboardingSession', JSON.stringify(session)),
      print: (line) => console.log(line),
      env: process.env,
    });
  } catch (error) {
    if (error instanceof SetupError) {
      console.error(`Novu init failed: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}
