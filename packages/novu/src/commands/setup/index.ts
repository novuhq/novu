import { AgentSetupStepEnum } from '@novu/shared';
import type { ConfigService } from '../../services';
import { createSetupApi, type SetupCredentials } from './api';
import { type SetupCommandDeps } from './commands';
import { writeEnvAtSignIn } from './env';
import {
  type OnboardingSession,
  runSetup,
  type SetupCommandOptions,
  SetupError,
  signInThroughDashboard,
} from './setup';

export {
  type CreateWorkflowOptions,
  runCreateWorkflow,
  runNext,
  runSendTest,
  runStatus,
  runStepDone,
  type SendTestOptions,
  type StepDoneOptions,
} from './commands';
export { runWriteEnv, type WriteEnvOptions } from './env';
export { type InitModeOptions, resolveInitMode } from './init-mode';
export { describeSavedSession, readOnboardingSession, savedSessionCredentials } from './saved-session';
export type { OnboardingSession, SetupCommandOptions } from './setup';

/** `novu init --onboarding`: prints what happens as plain lines for an agent to read, and exits 1 with the reason on failure. */
export async function setupCommand(options: SetupCommandOptions, config: ConfigService): Promise<void> {
  try {
    await runSetup(options, {
      signIn: signInThroughDashboard,
      saveSession: (session: OnboardingSession) => config.setValue('onboardingSession', JSON.stringify(session)),
      reportSignedIn: (session) =>
        createSetupApi({ secretKey: session.secretKey, apiUrl: session.apiUrl }).reportStep(
          AgentSetupStepEnum.SIGNED_IN
        ),
      writeEnv: (secretKey) => writeEnvAtSignIn({ secretKey, projectDir: process.cwd() }),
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

/**
 * Runs one `novu setup` command with the given credentials. Prints plain lines for an agent to read, and exits 1
 * with the reason on failure. With no secret key it says how to sign in instead of asking for one.
 */
export async function setupSubcommand(
  credentials: Partial<SetupCredentials>,
  run: (deps: SetupCommandDeps) => Promise<void>
): Promise<void> {
  try {
    if (!credentials.secretKey || !credentials.apiUrl) {
      throw new SetupError('Not signed in. Run `npx novu init --onboarding` first.');
    }

    await run({
      api: createSetupApi({ secretKey: credentials.secretKey, apiUrl: credentials.apiUrl }),
      apiUrl: credentials.apiUrl,
      print: (line) => console.log(line),
    });
  } catch (error) {
    if (error instanceof SetupError) {
      console.error(`Novu setup failed: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}
