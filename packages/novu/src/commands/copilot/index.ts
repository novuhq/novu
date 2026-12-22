import { type CopilotCredentials, createCopilotApi } from './api';
import { type CopilotCommandDeps, CopilotError } from './copilot';

export { type CopilotOptions, runCopilot } from './copilot';

/**
 * Runs `novu copilot` with the given credentials. Prints plain lines for an agent to read, and exits 1 with the
 * reason on failure. With no secret key it says how to sign in instead of asking for one.
 */
export async function copilotCommand(
  credentials: Partial<CopilotCredentials>,
  run: (deps: CopilotCommandDeps) => Promise<void>,
  givenFlags: CopilotCommandDeps['givenFlags'] = {}
): Promise<void> {
  try {
    if (!credentials.secretKey || !credentials.apiUrl) {
      throw new CopilotError('Not signed in. Run `npx novu init --onboarding` first, or pass --secret-key.');
    }

    await run({
      api: createCopilotApi({ secretKey: credentials.secretKey, apiUrl: credentials.apiUrl }),
      apiUrl: credentials.apiUrl,
      givenFlags,
      print: (line) => console.log(line),
    });
  } catch (error) {
    if (error instanceof CopilotError) {
      console.error(`Novu Copilot failed: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}
