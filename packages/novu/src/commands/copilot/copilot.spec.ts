import { describe, expect, it, vi } from 'vitest';
import { type CopilotApi, CopilotApiError, type CopilotWorkflow } from './api';
import { CopilotError, runCopilot } from './copilot';

const WORKFLOW: CopilotWorkflow = {
  id: 'wf-internal-1',
  workflowId: 'order-shipped',
  name: 'Order Shipped',
  steps: [
    { type: 'in_app', name: 'In-App Step', subject: 'Your order shipped' },
    { type: 'digest', name: 'Digest Step' },
  ],
  payload: [
    { name: 'orderNumber', required: true },
    { name: 'note', required: false },
  ],
  payloadExample: { orderNumber: 1001, note: "it's here" },
};

function setup(overrides: Partial<CopilotApi> = {}) {
  const lines: string[] = [];
  const api: CopilotApi = {
    getEnvironment: vi.fn(async () => ({ name: 'Development', type: 'dev' })),
    findWorkflow: vi.fn(async () => WORKFLOW),
    createChat: vi.fn(async () => 'chat-1'),
    send: vi.fn(async () => ({
      messageId: 'message-1',
      text: 'Created the workflow.',
      tools: ['setWorkflowMetadata', 'addStep'],
      failedTools: [],
      createdWorkflowId: 'wf-internal-1',
    })),
    keepChanges: vi.fn(async () => {}),
    ...overrides,
  };

  return { api, lines, deps: { api, apiUrl: 'https://api.example.test', print: (line: string) => lines.push(line) } };
}

describe('runCopilot', () => {
  it('creates a workflow, keeps the changes and prints what was built', async () => {
    const { api, lines, deps } = setup();

    await runCopilot('  Tell the customer their order shipped  ', {}, deps);

    expect(api.createChat).toHaveBeenCalledWith(undefined);
    expect(api.send).toHaveBeenCalledWith('chat-1', 'Tell the customer their order shipped');
    expect(api.keepChanges).toHaveBeenCalledWith('chat-1', 'message-1');
    expect(api.findWorkflow).toHaveBeenCalledWith('wf-internal-1');
    expect(lines).toEqual([
      'Asking the Copilot to build a workflow. This can take a minute.',
      'Copilot: Created the workflow.',
      'Created workflow order-shipped (Order Shipped).',
      'Steps:',
      '- in_app "In-App Step": Your order shipped',
      '- digest "Digest Step"',
      'Payload: orderNumber (required), note',
      'Example payload: {"orderNumber":1001,"note":"it\'s here"}',
      'Trigger identifier: order-shipped',
      "Next: trigger it in the app's server code, where its event happens. Do not send a test yourself: the user sends the first notification from the Novu dashboard.",
      "This is not the US cloud: create the @novu/api client with `serverURL: 'https://api.example.test'`. Without it the client calls the US cloud, which does not accept this key.",
    ]);
  });

  it('asks the Copilot to use the event name as the identifier, and says nothing more when it did', async () => {
    const { api, lines, deps } = setup();

    await runCopilot('Tell the customer their order shipped', { event: 'order-shipped' }, deps);

    expect(api.send).toHaveBeenCalledWith(
      'chat-1',
      'Tell the customer their order shipped\n\nName the workflow "Order shipped", so that its identifier is exactly `order-shipped`.'
    );
    expect(lines.join('\n')).not.toContain('The Copilot named this workflow');
  });

  it('tells the agent which identifier to use when the Copilot chose another one', async () => {
    const { lines, deps } = setup();

    await runCopilot('Tell the customer their payment failed', { event: 'payment-failed' }, deps);

    expect(lines[lines.length - 1]).toBe(
      "The Copilot named this workflow order-shipped, not payment-failed. Use order-shipped in the app's code, and tell the user."
    );
  });

  it('refuses an event name that is not a plain name, before it asks the Copilot', async () => {
    const { api, deps } = setup();

    for (const event of ['Order Shipped', 'order_shipped', '$(whoami)', 'a`b']) {
      await expect(runCopilot('Tell the customer their order shipped', { event }, deps)).rejects.toThrow(
        /lowercase letters, digits and hyphens/
      );
    }
    expect(api.createChat).not.toHaveBeenCalled();
  });

  it('refuses --event together with --workflow', async () => {
    const { deps } = setup();

    await expect(
      runCopilot('Add a delay', { workflow: 'order-shipped', event: 'order-shipped' }, deps)
    ).rejects.toThrow(/--event names a new workflow/);
  });

  it('changes the workflow named by --workflow', async () => {
    const { api, lines, deps } = setup({
      send: vi.fn(async () => ({
        messageId: 'message-2',
        text: 'Added a digest.',
        tools: ['addStep'],
        failedTools: [],
      })),
    });

    await runCopilot('Add a digest', { workflow: 'order-shipped' }, deps);

    expect(api.findWorkflow).toHaveBeenNthCalledWith(1, 'order-shipped');
    expect(api.createChat).toHaveBeenCalledWith('wf-internal-1');
    expect(lines[0]).toBe('Asking the Copilot to change order-shipped. This can take a minute.');
    expect(lines).toContain('Changed workflow order-shipped (Order Shipped).');
  });

  it('says so when the Copilot answered without changing the workflow', async () => {
    const { api, lines, deps } = setup({
      send: vi.fn(async () => ({
        messageId: 'message-3',
        text: 'It already has a digest.',
        tools: [],
        failedTools: [],
      })),
    });

    await runCopilot('Add a digest', { workflow: 'order-shipped' }, deps);

    expect(api.keepChanges).not.toHaveBeenCalled();
    expect(lines).toContain('Did not change workflow order-shipped (Order Shipped).');
  });

  it('refuses a key that is not for Development before it asks the Copilot', async () => {
    const { api, deps } = setup({ getEnvironment: vi.fn(async () => ({ name: 'Production', type: 'prod' })) });

    await expect(runCopilot('Welcome email', {}, deps)).rejects.toThrow(/Production environment/);
    expect(api.createChat).not.toHaveBeenCalled();
  });

  it('fails when --workflow names a workflow that does not exist', async () => {
    const { api, deps } = setup({ findWorkflow: vi.fn(async () => undefined) });

    await expect(runCopilot('Add a digest', { workflow: 'missing' }, deps)).rejects.toThrow(
      /There is no workflow missing in Development/
    );
    expect(api.createChat).not.toHaveBeenCalled();
  });

  it('fails with the reason when the Copilot stops, and says when a workflow was already created', async () => {
    const { api, deps } = setup({
      send: vi.fn(async () => ({
        messageId: 'message-4',
        text: '',
        tools: ['setWorkflowMetadata'],
        failedTools: [],
        createdWorkflowId: 'wf-internal-1',
        error: 'Token budget used up',
      })),
    });

    await expect(runCopilot('Welcome email', {}, deps)).rejects.toThrow(
      'The Copilot stopped: Token budget used up It had already created a workflow; run `npx novu setup status` to see it.'
    );
    expect(api.keepChanges).not.toHaveBeenCalled();
  });

  it('fails when the Copilot only answered and created nothing', async () => {
    const { lines, deps } = setup({
      send: vi.fn(async () => ({
        messageId: 'message-5',
        text: 'Which channels do you want?',
        tools: [],
        failedTools: [],
      })),
    });

    await expect(runCopilot('Something', {}, deps)).rejects.toThrow(/did not create a workflow/);
    expect(lines).toContain('Copilot: Which channels do you want?');
  });

  it('points to the template command when the Copilot is not enabled', async () => {
    const { deps } = setup({
      createChat: vi.fn(async () => {
        throw new CopilotApiError('Feature not enabled', 404);
      }),
    });

    await expect(runCopilot('Welcome email', {}, deps)).rejects.toThrow(
      /The Copilot is not available .*npx novu setup workflow <event>/
    );
  });

  it('names the API address when the key is rejected', async () => {
    const { deps } = setup({
      getEnvironment: vi.fn(async () => {
        throw new CopilotApiError('API Key not found', 401);
      }),
    });

    const failure = await runCopilot('Welcome email', {}, deps).catch((error) => error);

    expect(failure).toBeInstanceOf(CopilotError);
    expect(failure.message).toContain('https://api.example.test did not accept the secret key');
  });

  it('prints no example payload when the API gives none', async () => {
    const { lines, deps } = setup({ findWorkflow: vi.fn(async () => ({ ...WORKFLOW, payloadExample: undefined })) });

    await runCopilot('Tell the customer their order shipped', {}, deps);

    expect(lines).toContain('Payload: orderNumber (required), note');
    expect(lines.join('\n')).not.toContain('Example payload');
  });

  it('fails when a tool call failed and was not made good, and does not keep the changes', async () => {
    const { api, lines, deps } = setup({
      send: vi.fn(async () => ({
        messageId: 'message-6',
        text: 'I could not add the digest.',
        tools: ['setWorkflowMetadata'],
        failedTools: [{ name: 'addStep', error: 'Tool call failed with TimeoutError.' }],
      })),
    });

    await expect(runCopilot('Add a digest', { workflow: 'order-shipped' }, deps)).rejects.toThrow(
      'The Copilot could not finish the request (addStep: Tool call failed with TimeoutError.). Part of the request was applied; run `npx novu setup status` to see the workflow.'
    );
    expect(lines).toContain('Copilot: I could not add the digest.');
    expect(lines.join('\n')).not.toContain('Changed workflow');
    expect(api.keepChanges).not.toHaveBeenCalled();
  });

  it('points to the template command when the API has no Copilot routes at all', async () => {
    const { deps } = setup({
      createChat: vi.fn(async () => {
        throw new CopilotApiError('Cannot POST /v2/ai/chat', 404);
      }),
    });

    await expect(runCopilot('Welcome email', {}, deps)).rejects.toThrow(
      /The Copilot is not available .*npx novu setup workflow <event>/
    );
  });

  it('refuses an empty request', async () => {
    const { api, deps } = setup();

    await expect(runCopilot('   ', {}, deps)).rejects.toThrow(/Say what to build/);
    expect(api.getEnvironment).not.toHaveBeenCalled();
  });
});
