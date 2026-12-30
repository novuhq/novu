import { type AgentSetupProgress, CLI_DEVICE_SESSION_NAME_NOVU_SETUP } from '@novu/shared';
import { CloudRegionEnum } from '../dev/enums';
import { resolveRegionUrls } from '../dev/resolve-region-urls';
import { browserDeviceAuth } from '../wizard/auth/device-auth';
import { guideLines } from './guide';
import { signedInHostLines } from './inbox-hosts';
import { resolveProjectName } from './project-name';

export type SetupCommandOptions = {
  apiUrl?: string;
  dashboardUrl?: string;
  region?: string;
};

/** What the dashboard hands back once the member approves: the environment's secret key and where it belongs. */
export type ApprovedSignIn = {
  secretKey: string;
  environmentId: string;
  environmentName?: string | null;
  organizationId?: string | null;
};

/** What later commands need to act in the environment. Kept in the CLI config, never printed. */
export type OnboardingSession = {
  secretKey: string;
  apiUrl: string;
  region?: CloudRegionEnum;
  environmentId: string;
  environmentName?: string;
  organizationId?: string;
};

export type SetupDeps = {
  /**
   * Starts a sign-in the member approves in the dashboard and resolves once they did. `onApprovalUrl` gets the
   * link to approve at, before the wait starts. Rejects when the approval expires or the API can't be reached.
   */
  signIn: (input: {
    apiUrl: string;
    dashboardUrl: string;
    region: CloudRegionEnum;
    onApprovalUrl: (url: string) => void;
  }) => Promise<ApprovedSignIn>;
  saveSession: (session: OnboardingSession) => void;
  /**
   * Tells Novu that the agent signed in, so the dashboard shows it, and gives the setup progress. Gives nothing when
   * this Novu installation does not keep setup progress.
   */
  reportSignedIn?: (session: OnboardingSession) => Promise<AgentSetupProgress | undefined>;
  /**
   * Puts the secret key in the env file of the app the command runs in, and gives the lines that say what it did.
   * The key goes to the file only, never into those lines.
   */
  writeEnv?: (secretKey: string) => string[];
  /** Lines go out as they happen, because the approval link has to be read before the wait ends. */
  print: (line: string) => void;
  env: Record<string, string | undefined>;
};

/** A failure the agent can act on: `message` says what went wrong and what to do next. */
export class SetupError extends Error {}

/**
 * The first command a coding agent runs from the onboarding prompt. It signs in the same way `novu connect`
 * does: the member approves in the dashboard, and the CLI receives the secret key of their Development
 * environment, and writes that key to the app's env file. It never reads from the keyboard; the only thing it needs
 * from a person is that approval.
 */
export async function runSetup(options: SetupCommandOptions, deps: SetupDeps): Promise<OnboardingSession> {
  const { region, apiUrl, dashboardUrl } = resolveUrls(options, deps.env);

  let approved: ApprovedSignIn;
  try {
    approved = await deps.signIn({
      apiUrl,
      dashboardUrl,
      region,
      onApprovalUrl: (url) => {
        deps.print('Waiting for approval in the Novu dashboard.');
        deps.print(`Ask the user to open this link and approve, if their browser did not open it: ${url}`);
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SetupError(`${reason} Run this command again to get a new approval link.`);
  }

  const session: OnboardingSession = {
    secretKey: approved.secretKey,
    apiUrl,
    region,
    environmentId: approved.environmentId,
    ...(approved.environmentName ? { environmentName: approved.environmentName } : {}),
    ...(approved.organizationId ? { organizationId: approved.organizationId } : {}),
  };
  deps.saveSession(session);

  deps.print('Signed in to Novu.');
  deps.print(`Environment: ${session.environmentName ?? 'Development'} (${session.environmentId})`);
  if (session.organizationId) {
    deps.print(`Organization: ${session.organizationId}`);
  }
  deps.print(`API: ${apiUrl}`);
  for (const line of signedInHostLines(apiUrl)) {
    deps.print(line);
  }
  for (const line of deps.writeEnv?.(session.secretKey) ?? []) {
    deps.print(line);
  }

  const progress = await reportSignedIn(session, deps);
  if (!progress) {
    deps.print('Next: continue with the next step of your onboarding prompt.');

    return session;
  }
  for (const line of guideLines(progress, apiUrl)) {
    deps.print(line);
  }

  return session;
}

/** The sign-in already worked and is saved. A report that fails must not make the command fail. */
async function reportSignedIn(session: OnboardingSession, deps: SetupDeps): Promise<AgentSetupProgress | undefined> {
  try {
    return await deps.reportSignedIn?.(session);
  } catch {
    return undefined;
  }
}

function resolveUrls(options: SetupCommandOptions, env: Record<string, string | undefined>) {
  const region = options.region?.trim().toLowerCase() || CloudRegionEnum.US;
  if (!Object.values(CloudRegionEnum).includes(region as CloudRegionEnum)) {
    throw new SetupError(
      `Unknown region "${options.region}". Use one of: ${Object.values(CloudRegionEnum).join(', ')}.`
    );
  }

  const urls = resolveRegionUrls(region as CloudRegionEnum, {
    apiUrl: options.apiUrl ?? env.NOVU_API_URL,
    dashboardUrl: options.dashboardUrl,
  });

  return { region: region as CloudRegionEnum, apiUrl: urls.apiUrl, dashboardUrl: urls.dashboardUrl };
}

/**
 * The dashboard approval `novu connect` uses, reporting the link once instead of drawing a spinner. It signs in
 * under its own name, so the dashboard shows the screens of the setup with the project's name on them.
 */
export const signInThroughDashboard: SetupDeps['signIn'] = async (input) => {
  let reported = false;

  return await browserDeviceAuth({
    apiUrl: input.apiUrl,
    dashboardUrl: input.dashboardUrl,
    region: input.region,
    name: CLI_DEVICE_SESSION_NAME_NOVU_SETUP,
    projectName: resolveProjectName(process.cwd()),
    onStatus: () => {},
    onDashboardUrl: (url) => {
      if (url && !reported) {
        reported = true;
        input.onApprovalUrl(url);
      }
    },
  });
};
