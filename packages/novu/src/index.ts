#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { Command, Option } from 'commander';
import { v4 as uuidv4 } from 'uuid';
import { DevCommandOptions, devCommand } from './commands';
import { connectCommand } from './commands/connect';
import { DASHBOARD_ONLY_CHANNELS, isDashboardOnlyChannel } from './commands/connect/dashboard-urls';
import { CONNECT_HELP_TEXT } from './commands/connect/help-text';
import type { LlmAuthCliChoice } from './commands/connect/pipeline/llm-auth/types';
import type { ConnectCommandInput } from './commands/connect/resolve-options';
import { resolveConnectCommandOptions } from './commands/connect/resolve-options';
import {
  AGENT_CONNECT_MODES,
  type AgentConnectMode,
  CHANNEL_CHOICES,
  type ChannelChoice,
  isBridgeConnectMode,
} from './commands/connect/types';
import { type CopilotOptions, copilotCommand, runCopilot } from './commands/copilot';
import { CloudRegionEnum } from './commands/dev/enums';
import { resolveRegionUrls } from './commands/dev/resolve-region-urls';
import { init } from './commands/init';
import {
  type CreateWorkflowOptions,
  describeSavedSession,
  type InitModeOptions,
  readOnboardingSession,
  resolveInitMode,
  runCreateWorkflow,
  runNext,
  runSendTest,
  runStatus,
  runStepDone,
  runWriteEnv,
  type SendTestOptions,
  type StepDoneOptions,
  savedSessionCredentials,
  setupCommand,
  setupSubcommand,
  type WriteEnvOptions,
} from './commands/setup';
import { type SavedCredentialsLookup, stepPublish } from './commands/step';
import { sync } from './commands/sync';
import { pullTranslations, pushTranslations } from './commands/translations';
// Wizard command is parked while we ship Connect. Re-enable by uncommenting
// these imports + the `program.command('wizard')` block below.
// import { wizardCommand } from './commands/wizard';
// import { WizardCommandOptions } from './commands/wizard/types';
import { NOVU_API_URL, NOVU_SECRET_KEY } from './constants';
import { AnalyticService, ConfigService } from './services';

const analytics = new AnalyticService();
export const config = new ConfigService();
if (process.env.NODE_ENV === 'development') {
  config.clearStore();
}
const anonymousIdLocalState = config.getValue('anonymousId');
const anonymousId = anonymousIdLocalState || uuidv4();
if (!anonymousIdLocalState) {
  config.setValue('anonymousId', anonymousId);
}
/**
 * Resolve the CLI version from package.json at runtime so `novu --version`
 * always matches the published package. `__dirname` differs between the
 * compiled build (`dist/src/index.js`) and local ts-node dev (`src/index.ts`),
 * so we try both relative locations and fall back gracefully.
 */
function getCliVersion(): string {
  for (const candidate of ['../../package.json', '../package.json']) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, candidate), 'utf8')) as { version?: string };
      if (pkg.version) {
        return pkg.version;
      }
    } catch {
      // Try the next candidate location.
    }
  }

  return '0.0.0';
}

/**
 * The saved sign-in's credentials, when it applies to what the caller chose. Says on stderr which environment the
 * command is about to act in.
 */
const savedCredentials: SavedCredentialsLookup = (chosen) => {
  const session = savedSessionCredentials(chosen, readOnboardingSession(config));
  if (!session) {
    return undefined;
  }

  console.error(describeSavedSession(session));

  return { secretKey: session.secretKey, apiUrl: session.apiUrl };
};

/**
 * A command that got no secret key uses the sign-in `novu init --onboarding` saved, so an agent that signed in
 * once does not have to pass the key to every command. A key from a flag or `NOVU_SECRET_KEY` always wins.
 */
function withSavedSession<T extends { secretKey?: string; apiUrl?: string }>(options: T, command: Command): T {
  // `--api-url` has a default on these commands; only a flag or `NOVU_API_URL` counts as a choice.
  const chosenApiUrl = command.getOptionValueSource('apiUrl') === 'cli' ? options.apiUrl : NOVU_API_URL;
  const saved = savedCredentials({ secretKey: options.secretKey, apiUrl: chosenApiUrl });

  return saved ? { ...options, ...saved } : options;
}

/**
 * `novu connect` uses the saved sign-in the way it uses `NOVU_SECRET_KEY`: only when nobody is at the terminal.
 * A person at a terminal still picks the environment in the dashboard.
 */
function withSavedConnectSession(options: ConnectCommandInput, command: Command): ConnectCommandInput {
  const isInteractive = Boolean(process.stdin.isTTY && process.stdout.isTTY) && process.env.CI !== 'true';
  if (isInteractive || options.keyless) {
    return options;
  }

  const choseRegion = options.staging || command.getOptionValueSource('region') === 'cli';
  const region = options.staging ? CloudRegionEnum.STAGING : options.region;
  const apiUrlOverride = options.apiUrl ?? NOVU_API_URL;
  const chosenApiUrl =
    choseRegion && Object.values(CloudRegionEnum).includes(region)
      ? resolveRegionUrls(region, { apiUrl: apiUrlOverride }).apiUrl
      : apiUrlOverride;
  const session = savedSessionCredentials(
    { secretKey: options.secretKey || NOVU_SECRET_KEY, apiUrl: chosenApiUrl },
    readOnboardingSession(config)
  );
  if (!session) {
    return options;
  }

  console.error(describeSavedSession(session));

  return {
    ...options,
    secretKey: session.secretKey,
    apiUrl: session.apiUrl,
    // The dashboard links follow the region, so an unchosen one follows the sign-in.
    region: choseRegion ? options.region : (session.region ?? options.region),
  };
}

const SAVED_SIGN_IN = 'the sign-in `novu init --onboarding` saved';

/**
 * The `--secret-key` option of a command that falls back to `NOVU_SECRET_KEY`. Commander prints default values in
 * `--help`, so the default always carries a description: help output ends up in agent transcripts and CI logs.
 */
function secretKeyOption(
  description: string,
  { flags = '-s, --secret-key <secret-key>', fallback = `NOVU_SECRET_KEY, else ${SAVED_SIGN_IN}` } = {}
): Option {
  return new Option(flags, description).default(NOVU_SECRET_KEY || '', fallback);
}

const program = new Command();

program
  .name('novu')
  .description(`A CLI tool to interact with Novu Cloud`)
  .version(getCliVersion(), '-v, --version', 'Output the Novu CLI version');

program
  .command('sync')
  .description(
    `Sync your state with Novu Cloud

  Specifying the Bridge URL and Secret Key:
  (e.g., npx novu@latest sync -b https://acme.org/api/novu -s NOVU_SECRET_KEY)

  Sync with Novu Cloud in Europe:
  (e.g., npx novu@latest sync -b https://acme.org/api/novu -s NOVU_SECRET_KEY -a https://eu.api.novu.co)`
  )
  .usage('-b <url> -s <secret-key> [-a <url>]')
  .option('-a, --api-url <url>', 'The Novu Cloud API URL', NOVU_API_URL || 'https://api.novu.co')
  .requiredOption(
    '-b, --bridge-url <url>',
    'The Novu endpoint URL hosted in the Bridge application, by convention ends in /api/novu'
  )
  .addOption(
    secretKeyOption('The Novu Secret Key. Obtainable at https://dashboard.novu.co/api-keys').makeOptionMandatory()
  )
  .action(async (rawOptions, command: Command) => {
    const options = withSavedSession(rawOptions, command);
    analytics.track({
      identity: {
        anonymousId,
      },
      data: {},
      event: 'Sync Novu Endpoint State',
    });
    await sync(options.bridgeUrl, options.secretKey, options.apiUrl);
  });

program
  .command('dev')
  .description(
    `Connect your local Bridge application to the Novu Dashboard through a local tunnel

  Running the Bridge application on port 4000:
  (e.g., npx novu@latest dev -p 4000)

  Running the Bridge application on a different route:
  (e.g., npx novu@latest dev -r /v1/api/novu)

  Running with a custom tunnel:
  (e.g., npx novu@latest dev --tunnel https://my-tunnel.ngrok.app)`
  )
  .usage('[-p <port>] [-r <route>] [-o <origin>] [-d <dashboard-url>] [-t <url>] [-H]')
  .option('-p, --port <port>', 'The local Bridge endpoint port', '4000')
  .option('-r, --route <route>', 'The Bridge endpoint route', '/api/novu')
  .option('-o, --origin <origin>', 'The Bridge endpoint origin')
  .option('-d, --dashboard-url <url>', 'The Novu Cloud Dashboard URL', 'https://dashboard.novu.co')
  .option(
    '-sp, --studio-port <port>',
    '[deprecated] Ignored — the local studio was replaced by the dashboard Local environment',
    '2022'
  )
  .option(
    '-sh, --studio-host <host>',
    '[deprecated] Ignored — the local studio was replaced by the dashboard Local environment',
    'localhost'
  )
  .option('-t, --tunnel <url>', 'Self hosted tunnel. e.g. https://my-tunnel.ngrok.app')
  .option('-H, --headless', 'Run without opening the browser', false)
  .option('--no-studio', 'Skip opening the dashboard Local environment (tunnel and agent sync still run)')
  .option('--run <command>', 'Spawn a local app server before opening the tunnel')
  .action(async (options: DevCommandOptions) => {
    analytics.track({
      identity: {
        anonymousId,
      },
      data: {},
      event: 'Open Dev Server',
    });

    return await devCommand(options, anonymousId);
  });

// Wizard command parked — shipping Connect first, will re-enable in a
// follow-up. Restoring is uncommenting this block + the two imports above.
// program
//   .command('wizard')
//   .description('Integrate Novu into your app with an autonomous AI agent (beta)')
//   .option('-s, --secret-key <secret-key>', 'Skip browser auth and use this Novu Secret Key')
//   .option('-a, --api-url <url>', 'Novu Cloud API URL', NOVU_API_URL || 'https://api.novu.co')
//   .option('-d, --dashboard-url <url>', 'Novu Cloud Dashboard URL', 'https://dashboard.novu.co')
//   .option('--mcp-url <url>', 'Override the Novu MCP server URL (default: https://mcp.novu.co/)')
//   .option('--region <region>', `Novu region (${Object.values(CloudRegionEnum).join(' | ')})`, CloudRegionEnum.US)
//   .option('--model <model>', 'Override default model')
//   .option('--goal <goal>', 'Default wizard goal: full | inbox | workflows (default: full)', 'full')
//   .option('--yes', 'Skip the bootstrap countdown and auto-pick the first detected MCP editor', false)
//   .option('--ci', 'Force non-interactive logging mode (no Bootstrap countdown, no MCP picker)', false)
//   .option('--skills-branch <branch>', 'Override the novuhq/skills git branch/tag/commit to install (default: main)')
//   .option('--debug', 'Show per-phase and per-todo durations in the UI and log a timing summary on exit', false)
//   .action(async (options: WizardCommandOptions) => {
//     analytics.track({
//       identity: {
//         anonymousId,
//       },
//       data: {},
//       event: 'Run Novu Wizard Command',
//     });
//     await wizardCommand(options, anonymousId);
//   });

program
  .command('connect')
  .description(
    `Create a managed agent and connect it to a channel (dashboard OAuth by default; use --ci for non-interactive agent/CI runs)`
  )
  .usage('[prompt] [--ci] [--channel <name>] [options]')
  .argument(
    '[prompt]',
    'Agent description. Required in --ci mode. When provided, skips the picker and creates a new agent from this prompt.'
  )
  .option(
    '-s, --secret-key <secret-key>',
    'Use an existing Novu account via secret key instead of dashboard OAuth (the default)'
  )
  .option(
    '--keyless',
    'Use a temporary keyless workspace instead of dashboard OAuth (creates a demo agent the user can claim later)',
    false
  )
  .option('-a, --api-url <url>', 'Override the Novu API URL (default follows --region)')
  .option('-d, --dashboard-url <url>', 'Override the Novu Dashboard URL (default follows --region)')
  .option(
    '--connect-dashboard-url <url>',
    'Override the Connect browser-auth URL (default follows --region, e.g. dashboard.novu.co)'
  )
  .option('--region <region>', `Novu region (${Object.values(CloudRegionEnum).join(' | ')})`, CloudRegionEnum.US)
  .option('--staging', 'Shorthand for --region staging', false)
  .option(
    '--prompt <text>',
    'Pre-fill the agent description (alternative to positional <prompt>; positional wins when both are set)'
  )
  .option(
    '--runtime <runtime>',
    `Agent connect mode (${AGENT_CONNECT_MODES.join(' | ')}). Defaults to demo — omit in --ci authenticated runs`
  )
  .option('--chat-sdk', 'Shorthand for --runtime chat-sdk', false)
  .option('--project-dir <path>', 'Project directory to inspect for an existing Chat SDK app (defaults to cwd)')
  .option('--scaffold-dir <name>', 'Subdirectory name when scaffolding a Chat SDK project into a non-empty parent')
  .option('--no-scaffold', 'Skip scaffolding even when the target directory is empty')
  .option(
    '--agent-integration-id <id>',
    'Use an existing agent-runtime integration (skips credential setup for BYOK runtimes)'
  )
  .option('--agent-identifier <identifier>', 'Use an existing agent by identifier (skips the agent picker)')
  .option('--anthropic-api-key <key>', 'Anthropic API key for --runtime claude non-interactive runs')
  .option(
    '--llm-auth <choice>',
    'LLM provider for ai-sdk/langchain scaffold (openai | anthropic | codex-subscription | claude-subscription | skip)'
  )
  .option('--openai-api-key <key>', 'OpenAI API key for --llm-auth openai non-interactive scaffold runs')
  .option('--aws-claude-api-key <key>', 'AWS Claude API key for --runtime claude-aws non-interactive runs')
  .option('--aws-claude-region <region>', 'AWS Claude commercial region for --runtime claude-aws')
  .option('--aws-claude-workspace-id <id>', 'AWS Claude workspace ID for --runtime claude-aws')
  .option(
    '--channel <name>',
    `Channel to connect (required in --ci mode). One of: ${CHANNEL_CHOICES.join(', ')}. ${DASHBOARD_ONLY_CHANNELS.join('/')} require dashboard OAuth (omit --keyless)`
  )
  .option('--skip-slack', 'Create the agent and exit; do not connect any channel (equivalent to --channel skip)', false)
  .option(
    '--slack-config-token <token>',
    'Slack App Configuration Token (xoxe.xoxp-…). CI-only escape hatch — omit to use the secure setup page'
  )
  .option(
    '--telegram-bot-token <token>',
    'Telegram bot token from @BotFather (123456:ABC-…). CI-only escape hatch — omit to use the secure setup page'
  )
  .option(
    '--sendblue-api-key <key>',
    'Sendblue API Key (dashboard.sendblue.com/settings/api). CI-only escape hatch — omit to enter interactively'
  )
  .option('--sendblue-secret-key <key>', 'Sendblue Secret Key. CI-only escape hatch — omit to enter interactively')
  .option(
    '--sendblue-from <phone>',
    'Sendblue phone number in E.164 (e.g. +14155551234). CI-only escape hatch — omit to enter interactively'
  )
  .option(
    '--sendblue-test-phone <phone>',
    'Recipient phone (E.164) for the Sendblue test message. CI-only escape hatch — omit to enter interactively'
  )
  .option(
    '--web-chat-setup <mode>',
    'Web Chat post-connect setup for --ci: scaffold | embed | skip (auto-detect when omitted)'
  )
  .option(
    '--ci',
    'Non-interactive mode (no Ink TUI). Requires a prompt (positional <prompt> or --prompt) and --channel; see examples below',
    false
  )
  .addHelpText('after', CONNECT_HELP_TEXT)
  .showHelpAfterError('(run `novu connect --help` for the non-interactive contract and examples)')
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: existing connect option handling is outside this change
  .action(async (positionalPrompt: string | undefined, rawOptions: ConnectCommandInput, command: Command) => {
    const options = withSavedConnectSession(rawOptions, command);
    analytics.track({
      identity: {
        anonymousId,
      },
      data: {},
      event: 'Run Novu Connect Command',
    });
    // Positional `prompt` wins over `--prompt` (the positional form is the
    // primary surface; the flag exists for parity with `--ci` workflows).
    if (options.ci) {
      const prompt = (positionalPrompt ?? options.prompt)?.trim();
      const channel = options.skipSlack ? 'skip' : options.channel;
      const connectMode = options.chatSdk ? 'chat-sdk' : options.brain === 'chat-sdk' ? 'chat-sdk' : options.runtime;

      if (!prompt && !options.agentIdentifier?.trim() && (!connectMode || !isBridgeConnectMode(connectMode))) {
        console.error(
          'Non-interactive mode requires a prompt (positional <prompt> or --prompt), --agent-identifier, or --runtime as a bridge mode (ai-sdk, langchain, custom-code, chat-sdk).\n(run `novu connect --help` for the non-interactive contract and examples)'
        );
        process.exit(1);
      }

      if (!channel) {
        console.error(
          'Non-interactive mode requires --channel <slack|email|telegram|whatsapp|sendblue|web-chat|skip> (or teams without --keyless).\n(run `novu connect --help` for the non-interactive contract and examples)'
        );
        process.exit(1);
      }

      if (options.channel && isDashboardOnlyChannel(options.channel as ChannelChoice) && options.keyless) {
        console.error(
          `Non-interactive mode does not support --channel ${options.channel} with --keyless. Omit --keyless to authenticate via the dashboard, or use the Novu dashboard instead.\n(run \`novu connect --help\` for the non-interactive contract and examples)`
        );
        process.exit(1);
      }
    }

    if (options.keyless && options.secretKey) {
      console.error(
        'Cannot use --keyless together with --secret-key. Omit --secret-key for keyless mode, or omit --keyless to authenticate with your account.'
      );
      process.exit(1);
    }
    if (options.channel && !(CHANNEL_CHOICES as readonly string[]).includes(options.channel)) {
      console.error(`Invalid --channel value: "${options.channel}". Expected one of: ${CHANNEL_CHOICES.join(', ')}.`);
      process.exit(1);
    }
    if (options.runtime && !(AGENT_CONNECT_MODES as readonly string[]).includes(options.runtime)) {
      console.error(
        `Invalid --runtime value: "${options.runtime}". Expected one of: ${AGENT_CONNECT_MODES.join(', ')}.`
      );
      process.exit(1);
    }
    const LLM_AUTH_CHOICES: readonly LlmAuthCliChoice[] = [
      'openai',
      'anthropic',
      'codex-subscription',
      'claude-subscription',
      'skip',
    ];
    if (options.llmAuth && !LLM_AUTH_CHOICES.includes(options.llmAuth as LlmAuthCliChoice)) {
      console.error(`Invalid --llm-auth value: "${options.llmAuth}". Expected one of: ${LLM_AUTH_CHOICES.join(', ')}.`);
      process.exit(1);
    }
    const WEB_CHAT_SETUP_CHOICES = ['scaffold', 'embed', 'skip'] as const;
    if (
      options.webChatSetup &&
      !WEB_CHAT_SETUP_CHOICES.includes(options.webChatSetup as 'scaffold' | 'embed' | 'skip')
    ) {
      console.error(
        `Invalid --web-chat-setup value: "${options.webChatSetup}". Expected one of: ${WEB_CHAT_SETUP_CHOICES.join(', ')}.`
      );
      process.exit(1);
    }
    let resolved: ReturnType<typeof resolveConnectCommandOptions>;
    try {
      resolved = resolveConnectCommandOptions({
        ...options,
        region: options.region as CloudRegionEnum,
        prompt: positionalPrompt ?? options.prompt,
        channel: options.channel as ChannelChoice | undefined,
        runtime: options.runtime as AgentConnectMode | undefined,
        chatSdk: options.chatSdk,
        webChatSetup: options.webChatSetup as import('./commands/connect/types').WebChatSetupMode | undefined,
        apiUrl: options.apiUrl ?? NOVU_API_URL,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      process.exit(1);
    }
    await connectCommand(resolved, anonymousId);
  });

program
  .command('init')
  .description('Sign a coding agent in for onboarding (the default), or create a new Novu application (--framework)')
  .option('--framework', 'Create a new Novu application from a template. Implied by --secret-key or --template')
  .option(
    '--onboarding',
    'Sign a coding agent in for onboarding (the default mode): prints a link the user approves in the Novu dashboard, then waits for it'
  )
  .option(
    '-s, --secret-key <secret-key>',
    `With --framework: the Novu development environment Secret Key. Note that your Novu app won't work outside of local mode without it.`
  )
  .option('-a, --api-url <url>', 'The Novu Cloud API URL', 'https://api.novu.co')
  .option('-t, --template <name>', 'With --framework: the template to use (notifications or chat-sdk)')
  .option('--dashboard-url <url>', 'For onboarding: override the Novu dashboard URL (default follows --region)')
  .option(
    '--region <region>',
    `For onboarding: Novu region (${Object.values(CloudRegionEnum).join(' | ')})`,
    CloudRegionEnum.US
  )
  .action(async (options: InitModeOptions, command: Command) => {
    const mode = resolveInitMode(options, { region: command.getOptionValueSource('region') === 'cli' });
    if ('error' in mode) {
      console.error(`Novu init failed: ${mode.error}`);
      process.exit(1);
    }

    if (mode.name === 'onboarding') {
      // `--api-url` has a default for the framework mode; here an unset one follows `--region` instead.
      const apiUrl = command.getOptionValueSource('apiUrl') === 'default' ? undefined : options.apiUrl;

      await setupCommand({ region: options.region, apiUrl, dashboardUrl: options.dashboardUrl }, config);

      return;
    }

    return await init(options, anonymousId);
  });

const setupGroup = program
  .command('setup')
  .description(
    'Commands a coding agent runs after `novu init --onboarding`: read the setup state, create workflows, send a test'
  );

/** The setup commands share how they get credentials: a flag, `NOVU_SECRET_KEY`, or the saved sign-in. */
function setupSubcommandOf(
  name: string,
  description: string,
  secretKey = secretKeyOption('The Novu Secret Key')
): Command {
  return setupGroup
    .command(name)
    .description(description)
    .addOption(secretKey)
    .option('-a, --api-url <url>', 'The Novu Cloud API URL', NOVU_API_URL || 'https://api.novu.co');
}

setupSubcommandOf(
  'status',
  'Print the Development environment, the application identifier for <Inbox /> and the existing workflows'
).action(async (options, command: Command) => {
  await setupSubcommand(withSavedSession(options, command), runStatus);
});

setupSubcommandOf('next', 'Print where the setup stands and what to do now').action(
  async (options, command: Command) => {
    await setupSubcommand(withSavedSession(options, command), runNext);
  }
);

setupSubcommandOf(
  'done <step>',
  'Report a step you finished (events-found, inbox-added), then print what to do next. The dashboard shows it to the user'
)
  .option('--note <text>', 'What you did in the step, for example the events the user chose')
  .action(
    async (step: string, options: StepDoneOptions & { secretKey?: string; apiUrl?: string }, command: Command) => {
      await setupSubcommand(withSavedSession(options, command), (deps) => runStepDone(step, options, deps));
    }
  );

setupSubcommandOf('workflow <event>', 'Create one In-app + Email workflow for an app event, for example order-shipped')
  .option('-n, --name <name>', 'The workflow name. Default: made from the event')
  .option('--subject <text>', 'The notification subject. Can use {{payload.*}} variables')
  .option('--body <text>', 'The notification body. Can use {{payload.*}} variables')
  .action(
    async (
      event: string,
      options: CreateWorkflowOptions & { secretKey?: string; apiUrl?: string },
      command: Command
    ) => {
      await setupSubcommand(withSavedSession(options, command), (deps) => runCreateWorkflow(event, options, deps));
    }
  );

setupSubcommandOf('test <workflow>', 'Send one test notification of a workflow to one subscriber')
  .option('--subscriber-id <id>', 'The subscriber to notify: the id your app gives <Inbox />')
  .option('--email <email>', 'The email address of the subscriber, for the Email step')
  .option('--payload <json>', 'The payload as a JSON object')
  .action(
    async (
      workflowId: string,
      options: SendTestOptions & { secretKey?: string; apiUrl?: string },
      command: Command
    ) => {
      await setupSubcommand(withSavedSession(options, command), (deps) => runSendTest(workflowId, options, deps));
    }
  );

setupSubcommandOf(
  'env',
  "Write NOVU_SECRET_KEY to the app's env file, so its server code can trigger workflows. Prints the file, never the key",
  // This command ignores `NOVU_SECRET_KEY`, see the action below.
  secretKeyOption('The Novu Secret Key', { fallback: SAVED_SIGN_IN })
)
  .option('--file <path>', 'The env file to write. Default: the .env.local or .env the project has')
  .option('--force', 'Replace a different NOVU_SECRET_KEY the file already has', false)
  .action(async (options: WriteEnvOptions & { secretKey?: string; apiUrl?: string }, command: Command) => {
    // The CLI loads the app's env file at start, so `NOVU_SECRET_KEY` may be the key this command is about to
    // replace. Only a key given with the flag counts; without it, the saved sign-in gives the key.
    const given = command.getOptionValueSource('secretKey') === 'cli' ? options.secretKey : '';
    const credentials = withSavedSession({ ...options, secretKey: given }, command);
    await setupSubcommand(credentials, (deps) =>
      runWriteEnv(options, { ...deps, secretKey: credentials.secretKey ?? '', projectDir: process.cwd() })
    );
  });

program
  .command('copilot <request>')
  .description(
    'Have the Novu Copilot build a workflow from a description, or change one with --workflow. The Copilot works on workflows only, and only where it is enabled'
  )
  .option('-w, --workflow <identifier>', 'The trigger identifier of an existing workflow to change')
  .option(
    '-e, --event <name>',
    'For a new workflow: the app event it is for, in lowercase letters, digits and hyphens. Asks the Copilot to use it as the trigger identifier'
  )
  .addOption(secretKeyOption('The Novu Secret Key of the Development environment'))
  .option('-a, --api-url <url>', 'The Novu Cloud API URL', NOVU_API_URL || 'https://api.novu.co')
  .addHelpText(
    'after',
    `
Examples:
  npx novu copilot "Tell the customer their order shipped, with a tracking link. In-app and email."
  npx novu copilot --workflow order-shipped "Add a 1 hour digest before the email"`
  )
  .action(
    async (request: string, options: CopilotOptions & { secretKey?: string; apiUrl?: string }, command: Command) => {
      await copilotCommand(withSavedSession(options, command), (deps) => runCopilot(request, options, deps), {
        apiUrl: command.getOptionValueSource('apiUrl') === 'cli',
        secretKey: command.getOptionValueSource('secretKey') === 'cli',
      });
    }
  );

const translationsCommand = program.command('translations').description('Manage Novu translations');

translationsCommand
  .command('pull')
  .description('Pull all translation files from Novu Cloud')
  .addOption(secretKeyOption('The Novu Secret Key'))
  .option('-a, --api-url <url>', 'The Novu Cloud API URL', NOVU_API_URL || 'https://api.novu.co')
  .option('-d, --directory <path>', 'Directory to save translation files', './translations')
  .action(async (options, command: Command) => {
    analytics.track({
      identity: {
        anonymousId,
      },
      data: {},
      event: 'Pull Translations',
    });
    await pullTranslations(withSavedSession(options, command));
  });

translationsCommand
  .command('push')
  .description('Push translation files to Novu Cloud')
  .addOption(secretKeyOption('The Novu Secret Key'))
  .option('-a, --api-url <url>', 'The Novu Cloud API URL', NOVU_API_URL || 'https://api.novu.co')
  .option('-d, --directory <path>', 'Directory containing translation files', './translations')
  .action(async (options, command: Command) => {
    analytics.track({
      identity: {
        anonymousId,
      },
      data: {},
      event: 'Push Translations',
    });
    await pushTranslations(withSavedSession(options, command));
  });

const stepCommand = program.command('step').description('Manage Novu step resolvers');

stepCommand
  .command('publish')
  .description('Bundle and deploy step handlers to Novu')
  .addOption(secretKeyOption('Novu API secret key', { flags: '-s, --secret-key <key>' }))
  .option('-a, --api-url <url>', 'Novu API URL')
  .option('-c, --config <path>', 'Path to config file')
  .option('--out <path>', 'Directory containing step handlers')
  .option('--workflow <id...>', 'Deploy only specific workflows')
  .option('--step <id...>', 'Deploy only specific steps (requires --workflow)')
  .option(
    '--template <path>',
    'Path to React Email template; scaffolds a React Email email handler if it does not exist'
  )
  .option('--bundle-out-dir [path]', 'Write bundled workflow artifacts to a directory for debugging')
  .option('--dry-run', 'Bundle without deploying')
  .action(async (options) => {
    analytics.track({
      identity: {
        anonymousId,
      },
      data: {},
      event: 'Step Publish Command',
    });
    // `stepPublish` reads the project's `novu.config` first, because it can choose the API.
    await stepPublish(options, savedCredentials);
  });

program.parse(process.argv);
