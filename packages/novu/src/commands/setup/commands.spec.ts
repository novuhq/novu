import { describe, expect, it, vi } from 'vitest';
import { type SetupApi, SetupApiError } from './api';
import { runCreateWorkflow, runSendTest, runStatus } from './commands';
import { SetupError } from './setup';

const DEVELOPMENT = {
  id: 'env_dev_123',
  name: 'Development',
  type: 'dev',
  organizationId: 'org_1',
  applicationIdentifier: 'app_abc',
};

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
