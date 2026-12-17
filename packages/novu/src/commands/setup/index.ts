import type { ConfigService } from '../../services';
import { type AgentSession, fetchAgentEnvironment, runSetup, SetupCommandOptions, SetupError } from './setup';

export { type InitModeOptions, resolveInitMode } from './init-mode';
export type { AgentSession, SetupCommandOptions } from './setup';

/** `novu init --onboarding`: prints what happened as plain lines for an agent to read, and exits 1 with the reason on failure. */
export async function setupCommand(options: SetupCommandOptions, config: ConfigService): Promise<void> {
  try {
    const { lines } = await runSetup(options, {
      fetchEnvironment: fetchAgentEnvironment,
      saveSession: (session: AgentSession) => config.setValue('agentSession', JSON.stringify(session)),
      now: () => new Date(),
      env: process.env,
    });

    console.log(lines.join('\n'));
  } catch (error) {
    if (error instanceof SetupError) {
      console.error(`Novu init failed: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}
