import { type AgentSetupProgress, AgentSetupStepEnum } from '@novu/shared';
import { describe, expect, it, vi } from 'vitest';
import { type SetupApi, SetupApiError } from './api';
import { runCreateWorkflow, runNext, runSendTest, runStatus, runStepDone } from './commands';
import { SetupError } from './setup';

const DEVELOPMENT = {
  id: 'env_dev_123',
  name: 'Development',
  type: 'dev',
  organizationId: 'org_1',
  applicationIdentifier: 'app_abc',
};

const STEPS = [
  AgentSetupStepEnum.SIGNED_IN,
  AgentSetupStepEnum.EVENTS_FOUND,
  AgentSetupStepEnum.WORKFLOWS_CREATED,
  AgentSetupStepEnum.INBOX_ADDED,
  AgentSetupStepEnum.INBOX_LOADED,
  AgentSetupStepEnum.FIRST_NOTIFICATION,
];

/** Progress where every step before `current` is done. Without `current`, the setup is complete. */
function progress(
  current?: AgentSetupStepEnum,
  notes: Partial<Record<AgentSetupStepEnum, string>> = {}
): AgentSetupProgress {
  const currentIndex = current ? STEPS.indexOf(current) : STEPS.length;

  return {
    steps: STEPS.map((id, index) => ({
      id,
      status: index < currentIndex ? 'completed' : 'pending',
      ...(notes[id] ? { note: notes[id] } : {}),
    })),
    ...(current ? { currentStep: current } : {}),
    workflows: [],
  };
}

function makeDeps(overrides: Partial<SetupApi> = {}) {
  const lines: string[] = [];
  const api: SetupApi = {
    getEnvironment: vi.fn(async () => DEVELOPMENT),
    listWorkflows: vi.fn(async () => []),
    findWorkflow: vi.fn(async () => undefined),
    createWorkflow: vi.fn(async (workflow) => ({
      workflowId: workflow.workflowId,
      name: workflow.name,
      stepTypes: [],
    })),
    trigger: vi.fn(async () => ({ acknowledged: true, status: 'processed', transactionId: 'txn_1', errors: [] })),
    getProgress: vi.fn(async () => progress(AgentSetupStepEnum.EVENTS_FOUND)),
    reportStep: vi.fn(async () => progress(AgentSetupStepEnum.WORKFLOWS_CREATED)),
    ...overrides,
  };

  return { deps: { api, print: (line: string) => lines.push(line) }, lines, api };
}

describe('novu setup status', () => {
  it('prints the environment, the application identifier and the workflows', async () => {
    const { deps, lines } = makeDeps({
      listWorkflows: async () => [
        { workflowId: 'order-shipped', name: 'Order shipped', stepTypes: ['in_app', 'email'] },
      ],
    });

    await runStatus(deps);

    expect(lines).toContain('Environment: Development (env_dev_123)');
    expect(lines).toContain('Application identifier for <Inbox />: app_abc');
    expect(lines).toContain('- order-shipped (Order shipped): in_app, email');
  });

  it('says nothing about hosts on the US cloud', async () => {
    const { deps, lines } = makeDeps();

    await runStatus({ ...deps, apiUrl: 'https://api.novu.co' });

    expect(lines.join('\n')).not.toContain('Backend URL');
  });

  it('gives the backend and socket URLs of a region that is not the US', async () => {
    const { deps, lines } = makeDeps();

    await runStatus({ ...deps, apiUrl: 'https://eu.api.novu.co/' });

    expect(lines).toContain(
      '- Backend URL: https://eu.api.novu.co. Pass it to <Inbox /> as backendUrl and to the @novu/api client as serverURL.'
    );
    expect(lines).toContain('- Socket URL: wss://eu.socket.novu.co. Pass it to <Inbox /> as socketUrl.');
  });

  it('asks for the socket URL of an installation it does not know', async () => {
    const { deps, lines } = makeDeps();

    await runStatus({ ...deps, apiUrl: 'https://novu.internal.example' });

    expect(lines).toContain(
      '- Backend URL: https://novu.internal.example. Pass it to <Inbox /> as backendUrl and to the @novu/api client as serverURL.'
    );
    expect(lines.join('\n')).toContain('ask the user for the WebSocket address');
  });

  it('says what to do next when there are no workflows', async () => {
    const { deps, lines } = makeDeps();

    await runStatus(deps);

    expect(lines).toContain('Workflows: none yet.');
    expect(lines[lines.length - 1]).toContain('npx novu setup workflow <event>');
  });
});

describe('novu setup workflow', () => {
  it('creates a workflow with an In-app step and an Email step for the event', async () => {
    const { deps, lines, api } = makeDeps();

    await runCreateWorkflow(
      'order-shipped',
      { subject: 'Order {{payload.orderId}} shipped', body: 'It is on <its> way' },
      deps
    );

    expect(api.createWorkflow).toHaveBeenCalledWith({
      workflowId: 'order-shipped',
      name: 'Order shipped',
      steps: [
        {
          name: 'In-App',
          type: 'in_app',
          controlValues: { subject: 'Order {{payload.orderId}} shipped', body: 'It is on <its> way' },
        },
        {
          name: 'Email',
          type: 'email',
          controlValues: {
            subject: 'Order {{payload.orderId}} shipped',
            body: '<p>It is on &lt;its&gt; way</p>',
            editorType: 'html',
          },
        },
      ],
    });
    expect(lines).toContain('Trigger identifier: order-shipped');
    expect(lines.join('\n')).not.toContain('npx novu setup test');
  });

  it('makes a valid identifier from an event name that is not one', async () => {
    const { deps, api } = makeDeps();

    await runCreateWorkflow('  Order Shipped! ', {}, deps);

    expect(api.createWorkflow).toHaveBeenCalledWith(expect.objectContaining({ workflowId: 'order-shipped' }));
  });

  it('changes nothing when the workflow already exists', async () => {
    const { deps, lines, api } = makeDeps({
      findWorkflow: async () => ({ workflowId: 'order-shipped', name: 'Order shipped', stepTypes: [] }),
    });

    await runCreateWorkflow('order-shipped', {}, deps);

    expect(api.createWorkflow).not.toHaveBeenCalled();
    expect(lines[0]).toContain('already exists');
  });
});

describe('novu setup test', () => {
  it('triggers the workflow for the subscriber with the payload', async () => {
    const { deps, lines, api } = makeDeps();

    await runSendTest(
      'order-shipped',
      { subscriberId: 'user_1', email: 'a@example.com', payload: '{"orderId":"123"}' },
      deps
    );

    expect(api.trigger).toHaveBeenCalledWith({
      workflowId: 'order-shipped',
      subscriberId: 'user_1',
      email: 'a@example.com',
      payload: { orderId: '123' },
    });
    expect(lines).toContain('Transaction: txn_1');
  });

  it('refuses a payload that is not a JSON object, before it calls the API', async () => {
    const { deps, api } = makeDeps();

    await expect(runSendTest('order-shipped', { subscriberId: 'user_1', payload: '[1]' }, deps)).rejects.toThrow(
      SetupError
    );
    expect(api.getEnvironment).not.toHaveBeenCalled();
  });

  it('fails with the reason when Novu does not accept the trigger', async () => {
    const { deps } = makeDeps({
      trigger: async () => ({ acknowledged: true, status: 'error', errors: ['workflow_not_found'] }),
    });

    await expect(runSendTest('missing', { subscriberId: 'user_1' }, deps)).rejects.toThrow('workflow_not_found');
  });

  it('fails when Novu acknowledges the trigger but does not run it', async () => {
    const { deps, lines } = makeDeps({
      trigger: async () => ({ acknowledged: true, status: 'trigger_not_active', errors: [] }),
    });

    await expect(runSendTest('order-shipped', { subscriberId: 'user_1' }, deps)).rejects.toThrow('trigger_not_active');
    expect(lines).toEqual([]);
  });
});

describe('every setup command', () => {
  it('refuses an environment that is not Development, and changes nothing', async () => {
    const { deps, api } = makeDeps({
      getEnvironment: async () => ({ ...DEVELOPMENT, name: 'Production', type: 'prod' }),
    });

    await expect(runCreateWorkflow('order-shipped', {}, deps)).rejects.toThrow('Development only');
    await expect(runSendTest('order-shipped', { subscriberId: 'user_1' }, deps)).rejects.toThrow('Development only');
    await expect(runStatus(deps)).rejects.toThrow('Development only');
    expect(api.createWorkflow).not.toHaveBeenCalled();
    expect(api.trigger).not.toHaveBeenCalled();
  });

  it('tells the agent to sign in again when Novu no longer accepts the key', async () => {
    const { deps } = makeDeps({
      getEnvironment: async () => {
        throw new SetupApiError('Unauthorized', 401);
      },
    });

    await expect(runStatus(deps)).rejects.toThrow('npx novu init --onboarding');
  });
});

describe('novu setup next', () => {
  it('prints the progress and what to do in the current step', async () => {
    const { deps, lines } = makeDeps({
      getProgress: async () =>
        progress(AgentSetupStepEnum.WORKFLOWS_CREATED, { [AgentSetupStepEnum.EVENTS_FOUND]: 'order-shipped' }),
    });

    await runNext(deps);

    expect(lines.slice(0, 5)).toEqual([
      'Setup progress: 2 of 6 steps done.',
      '[x] Sign in to Novu',
      '[x] Choose the app events to notify users about (order-shipped)',
      '[ ] Create a workflow for each chosen event',
      '[ ] Add the Inbox to the app',
    ]);
    expect(lines).toContain('Current step: Create a workflow for each chosen event');
    expect(lines[lines.length - 1]).toBe('Then run `npx novu setup next`.');
  });

  it('leaves the first notification to the user', async () => {
    const { deps, lines } = makeDeps({ getProgress: async () => progress(AgentSetupStepEnum.FIRST_NOTIFICATION) });

    await runNext(deps);

    const output = lines.join('\n');
    expect(output).toContain('Do not send a notification yourself');
    expect(output).toContain('Ask the user to send it from the Novu dashboard');
    expect(output).toContain('tell the user which subscriber to select');
    expect(output).not.toContain('npx novu setup test');
  });

  it('says so when every step is done', async () => {
    const { deps, lines } = makeDeps({ getProgress: async () => progress() });

    await runNext(deps);

    expect(lines[0]).toBe('Setup progress: 6 of 6 steps done.');
    expect(lines[lines.length - 1]).toMatch(/^The setup is complete\./);
  });

  it('prints every step at once when Novu does not keep setup progress', async () => {
    const { deps, lines } = makeDeps({ getProgress: async () => undefined });

    await runNext(deps);

    expect(lines[0]).toBe('This Novu installation does not keep setup progress. Do these steps in order:');
    expect(lines).toContain('6. The user sends the first notification');
    expect(lines.join('\n')).not.toContain('npx novu setup done');
    expect(lines.join('\n')).not.toContain('npx novu setup next');
  });

  it('tells the agent to style the Inbox like the app and check it before it reports the step', async () => {
    const { deps, lines } = makeDeps({ getProgress: async () => progress(AgentSetupStepEnum.INBOX_ADDED) });

    await runNext(deps);

    const output = lines.join('\n');
    expect(output).toContain('Make the Inbox look like a part of the app');
    expect(output).toContain('`appearance` prop');
    expect(output).toContain('compare it with the UI around it');
    expect(lines[lines.length - 1]).toBe('Then run `npx novu setup done inbox-added`.');
  });
});

describe('novu setup done', () => {
  it('saves the step with its note, then prints what comes next', async () => {
    const { deps, lines, api } = makeDeps();

    await runStepDone('Events-Found', { note: '  order-shipped, payment-failed ' }, deps);

    expect(api.reportStep).toHaveBeenCalledWith(AgentSetupStepEnum.EVENTS_FOUND, 'order-shipped, payment-failed');
    expect(lines[0]).toBe('Recorded: Choose the app events to notify users about.');
    expect(lines).toContain('Current step: Create a workflow for each chosen event');
  });

  it('saves nothing for a step Novu checks by itself, and shows where the setup stands', async () => {
    const { deps, lines, api } = makeDeps();

    await runStepDone('workflows-created', {}, deps);

    expect(api.reportStep).not.toHaveBeenCalled();
    expect(lines[0]).toBe('Novu checks "Create a workflow for each chosen event" by itself. Nothing to report.');
    expect(lines[1]).toBe('Setup progress: 1 of 6 steps done.');
  });

  it('refuses a step it does not know, before it calls the API', async () => {
    const { deps, api } = makeDeps();

    await expect(runStepDone('deployed', {}, deps)).rejects.toThrow(/Unknown step "deployed"\. Use one of: signed-in,/);
    expect(api.getEnvironment).not.toHaveBeenCalled();
  });

  it('refuses a note that is too long', async () => {
    const { deps, api } = makeDeps();

    await expect(runStepDone('events-found', { note: 'x'.repeat(501) }, deps)).rejects.toThrow(/at most 500/);
    expect(api.reportStep).not.toHaveBeenCalled();
  });

  it('prints every step at once when Novu does not keep setup progress', async () => {
    const { deps, lines } = makeDeps({ reportStep: async () => undefined });

    await runStepDone('inbox-added', {}, deps);

    expect(lines[0]).toBe('This Novu installation does not keep setup progress. Do these steps in order:');
  });
});

describe('the hosts of a Novu that is not the US cloud', () => {
  const STAGING = 'https://api.novu-staging.co';

  it('names the server URL in the step that writes the trigger code', async () => {
    const { deps, lines } = makeDeps({ getProgress: async () => progress(AgentSetupStepEnum.WORKFLOWS_CREATED) });

    await runNext({ ...deps, apiUrl: STAGING });

    expect(lines.join('\n')).toContain("create the @novu/api client with `serverURL: 'https://api.novu-staging.co'`");
  });

  it('names the backend and socket URLs in the step that adds the Inbox', async () => {
    const { deps, lines } = makeDeps({ getProgress: async () => progress(AgentSetupStepEnum.INBOX_ADDED) });

    await runNext({ ...deps, apiUrl: STAGING });

    expect(lines).toContain(
      '- Backend URL: https://api.novu-staging.co. Pass it to <Inbox /> as backendUrl and to the @novu/api client as serverURL.'
    );
    expect(lines).toContain('- Socket URL: wss://socket.novu-staging.co. Pass it to <Inbox /> as socketUrl.');
  });

  it('names them after a reported step and with a new workflow', async () => {
    const { deps, lines } = makeDeps();

    await runStepDone('events-found', {}, { ...deps, apiUrl: STAGING });
    await runCreateWorkflow('order-shipped', {}, { ...deps, apiUrl: STAGING });

    expect(lines.filter((line) => line.includes('serverURL: '))).toHaveLength(2);
  });

  it('names them in every step when Novu does not keep setup progress', async () => {
    const { deps, lines } = makeDeps({ getProgress: async () => undefined });

    await runNext({ ...deps, apiUrl: STAGING });

    const text = lines.join('\n');
    expect(text).toContain("serverURL: 'https://api.novu-staging.co'");
    expect(text).toContain('Socket URL: wss://socket.novu-staging.co');
  });

  it('says nothing about hosts on the US cloud', async () => {
    for (const step of [AgentSetupStepEnum.WORKFLOWS_CREATED, AgentSetupStepEnum.INBOX_ADDED]) {
      const { deps, lines } = makeDeps({ getProgress: async () => progress(step) });

      await runNext({ ...deps, apiUrl: 'https://api.novu.co' });

      const text = lines.join('\n');
      expect(text).not.toContain('serverURL');
      expect(text).not.toContain('Backend URL');
      expect(text).not.toContain('{');
    }
  });
});
