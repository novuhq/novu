import { AgentSetupStepEnum } from '@novu/shared';
import { describe, expect, it, vi } from 'vitest';
import { CloudRegionEnum } from '../dev/enums';
import { type OnboardingSession, runSetup, type SetupDeps, SetupError } from './setup';

const APPROVED = {
  secretKey: 'sk_test_secret',
  environmentId: 'env_dev_123',
  environmentName: 'Development',
  organizationId: 'org_1',
};

function makeDeps(overrides: Partial<SetupDeps> = {}) {
  const lines: string[] = [];
  const saved: OnboardingSession[] = [];
  const signIn = vi.fn<SetupDeps['signIn']>(async (input) => {
    input.onApprovalUrl('https://dashboard.novu.co/cli/auth?device_code=abc');

    return APPROVED;
  });
  const deps: SetupDeps = {
    signIn,
    saveSession: (session) => saved.push(session),
    print: (line) => lines.push(line),
    env: {},
    ...overrides,
  };

  return { deps, lines, saved, signIn };
}

describe('novu init --onboarding', () => {
  it('prints the approval link before it waits, then says what it signed in to', async () => {
    const { deps, lines } = makeDeps();

    await runSetup({}, deps);

    const linkLine = lines.findIndex((line) => line.includes('https://dashboard.novu.co/cli/auth?device_code=abc'));
    const signedInLine = lines.indexOf('Signed in to Novu.');
    expect(linkLine).toBeGreaterThanOrEqual(0);
    expect(signedInLine).toBeGreaterThan(linkLine);
    expect(lines).toContain('Environment: Development (env_dev_123)');
    expect(lines).toContain('Organization: org_1');
    expect(lines).toContain('API: https://api.novu.co');
  });

  it('says that it signed in to the US cloud and how to sign in to another region', async () => {
    const { deps, lines } = makeDeps();

    await runSetup({}, deps);

    expect(lines.join('\n')).toContain(
      'This is the US cloud. If the user said that their Novu account is in another region'
    );
  });

  it('gives the URLs the app needs when it signed in to staging', async () => {
    const { deps, lines } = makeDeps();

    await runSetup({ region: 'staging' }, deps);

    expect(lines).toContain('API: https://api.novu-staging.co');
    expect(lines).toContain(
      '- Backend URL: https://api.novu-staging.co. Pass it to <Inbox /> as backendUrl and to the @novu/api client as serverURL.'
    );
    expect(lines).toContain('- Socket URL: wss://socket.novu-staging.co. Pass it to <Inbox /> as socketUrl.');
    expect(lines.join('\n')).not.toContain('This is the US cloud');
  });

  it('never prints the secret key', async () => {
    const { deps, lines } = makeDeps();

    await runSetup({}, deps);

    expect(lines.join('\n')).not.toContain(APPROVED.secretKey);
  });

  it('writes the key to the env file and says what it did, without the key', async () => {
    const writeEnv = vi.fn(() => ['Wrote NOVU_SECRET_KEY to .env.local.']);
    const { deps, lines } = makeDeps({ writeEnv });

    await runSetup({}, deps);

    expect(writeEnv).toHaveBeenCalledWith(APPROVED.secretKey);
    expect(lines.indexOf('Wrote NOVU_SECRET_KEY to .env.local.')).toBeGreaterThan(lines.indexOf('Signed in to Novu.'));
    expect(lines.join('\n')).not.toContain(APPROVED.secretKey);
  });

  it('keeps the session for the commands that follow', async () => {
    const { deps, saved } = makeDeps();

    await runSetup({}, deps);

    expect(saved).toEqual([
      {
        secretKey: 'sk_test_secret',
        apiUrl: 'https://api.novu.co',
        region: CloudRegionEnum.US,
        environmentId: 'env_dev_123',
        environmentName: 'Development',
        organizationId: 'org_1',
      },
    ]);
  });

  it('signs in against the region it was given', async () => {
    const { deps, signIn } = makeDeps();

    await runSetup({ region: 'eu' }, deps);

    expect(signIn).toHaveBeenCalledWith(
      expect.objectContaining({
        region: CloudRegionEnum.EU,
        apiUrl: 'https://eu.api.novu.co',
        dashboardUrl: 'https://eu.dashboard.novu.co',
      })
    );
  });

  it('lets --api-url, NOVU_API_URL and --dashboard-url override the region', async () => {
    const fromFlags = makeDeps();
    await runSetup({ apiUrl: 'http://localhost:3000/', dashboardUrl: 'http://localhost:4201' }, fromFlags.deps);
    expect(fromFlags.signIn).toHaveBeenCalledWith(
      expect.objectContaining({ apiUrl: 'http://localhost:3000', dashboardUrl: 'http://localhost:4201' })
    );

    const fromEnv = makeDeps({ env: { NOVU_API_URL: 'http://api.internal' } });
    await runSetup({}, fromEnv.deps);
    expect(fromEnv.signIn).toHaveBeenCalledWith(expect.objectContaining({ apiUrl: 'http://api.internal' }));
  });

  it('refuses an unknown region before it contacts anything', async () => {
    const { deps, signIn } = makeDeps();

    await expect(runSetup({ region: 'mars' }, deps)).rejects.toThrow(/Unknown region "mars"/);
    expect(signIn).not.toHaveBeenCalled();
  });

  it('says to run again when the approval expires, and saves nothing', async () => {
    const { deps, saved } = makeDeps({
      signIn: async () => {
        throw new Error('Authorization session expired. Please try again.');
      },
    });

    const error = await runSetup({}, deps).catch((caught) => caught);

    expect(error).toBeInstanceOf(SetupError);
    expect(error.message).toContain('Authorization session expired');
    expect(error.message).toContain('Run this command again');
    expect(saved).toEqual([]);
  });

  it('reports the sign-in and prints the next step when Novu keeps setup progress', async () => {
    const reportSignedIn = vi.fn(async () => ({
      steps: [
        { id: AgentSetupStepEnum.SIGNED_IN, status: 'completed' as const },
        { id: AgentSetupStepEnum.EVENTS_FOUND, status: 'pending' as const },
      ],
      currentStep: AgentSetupStepEnum.EVENTS_FOUND,
      workflows: [],
    }));
    const { deps, lines, saved } = makeDeps({ reportSignedIn });

    await runSetup({}, deps);

    expect(reportSignedIn).toHaveBeenCalledWith(saved[0]);
    expect(lines).toContain('Setup progress: 1 of 2 steps done.');
    expect(lines).toContain('Current step: Choose the app events to notify users about');
    expect(lines).not.toContain('Next: continue with the next step of your onboarding prompt.');
  });

  it('stays signed in and points to the prompt when the report fails or progress is not kept', async () => {
    const outcomes: NonNullable<SetupDeps['reportSignedIn']>[] = [
      async () => undefined,
      async () => {
        throw new Error('network');
      },
    ];
    for (const reportSignedIn of outcomes) {
      const { deps, lines, saved } = makeDeps({ reportSignedIn });

      await runSetup({}, deps);

      expect(saved).toHaveLength(1);
      expect(lines[lines.length - 1]).toBe('Next: continue with the next step of your onboarding prompt.');
    }
  });
});
