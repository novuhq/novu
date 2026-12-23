import { NotificationTemplateEntity } from '@novu/dal';
import { TriggerBroadcast } from '../trigger-broadcast/trigger-broadcast.usecase';
import { TriggerMulticast } from '../trigger-multicast/trigger-multicast.usecase';

vi.mock('@launchdarkly/node-server-sdk', () => ({ init: vi.fn() }));

const STORED_WORKFLOW_ID = 'aaaaaaaaaaaaaaaaaaaaaaa4';

// biome-ignore lint/plugin: mirrors TriggerEvent, which passes a discovered bridge workflow as the template
const bridgeTemplate = { workflowId: 'bridge-workflow', steps: [] } as unknown as NotificationTemplateEntity;
const storedTemplate = {
  _id: STORED_WORKFLOW_ID,
  triggers: [{ identifier: 'bridge-workflow' }],
} as NotificationTemplateEntity;

function buildDependencies() {
  return {
    queue: { addBulk: vi.fn().mockResolvedValue(undefined) },
    cache: { incrIfExistsAtomic: vi.fn().mockResolvedValue(1) },
    featureFlags: { getFlag: vi.fn().mockResolvedValue(false) },
    logger: { setContext: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
    traceLogRepository: { createRequest: vi.fn().mockResolvedValue(undefined) },
  };
}

type Dependencies = ReturnType<typeof buildDependencies>;

function buildCommand(template: NotificationTemplateEntity) {
  return {
    environmentId: 'aaaaaaaaaaaaaaaaaaaaaaa1',
    organizationId: 'aaaaaaaaaaaaaaaaaaaaaaa2',
    userId: 'aaaaaaaaaaaaaaaaaaaaaaa3',
    transactionId: 'tx_1',
    requestId: 'req_1',
    identifier: 'bridge-workflow',
    payload: {},
    overrides: {},
    to: [{ subscriberId: 'subscriber-1' }],
    template,
    contextKeys: [],
    tenant: null,
  };
}

function executeMulticast(deps: Dependencies, template: NotificationTemplateEntity) {
  const topicSubscribersRepository = { getTopicDistinctSubscribers: async function* () {} };
  const topicRepository = { find: vi.fn().mockResolvedValue([]) };

  return new TriggerMulticast(
    deps.queue as never,
    topicSubscribersRepository as never,
    topicRepository as never,
    deps.cache as never,
    deps.featureFlags as never,
    deps.logger as never,
    deps.traceLogRepository as never
  ).execute(buildCommand(template) as never);
}

function executeBroadcast(deps: Dependencies, template: NotificationTemplateEntity) {
  const subscriberRepository = {
    findBatch: async function* () {
      yield { subscriberId: 'subscriber-1' };
    },
  };

  return new TriggerBroadcast(
    subscriberRepository as never,
    deps.queue as never,
    deps.cache as never,
    deps.featureFlags as never,
    deps.logger as never,
    deps.traceLogRepository as never
  ).execute(buildCommand(template) as never);
}

describe.each([
  { name: 'TriggerMulticast', execute: executeMulticast },
  { name: 'TriggerBroadcast', execute: executeBroadcast },
])('$name request trace', ({ execute }) => {
  it.each([
    { kind: 'bridge', template: bridgeTemplate, workflowId: '' },
    { kind: 'stored', template: storedTemplate, workflowId: STORED_WORKFLOW_ID },
  ])('should be written for a $kind workflow', async ({ template, workflowId }) => {
    const deps = buildDependencies();

    await execute(deps, template);

    expect(deps.traceLogRepository.createRequest).toHaveBeenCalledWith([
      expect.objectContaining({
        event_type: 'request_subscriber_processing_completed',
        workflow_run_identifier: 'bridge-workflow',
        workflow_id: workflowId,
      }),
    ]);
    expect(deps.logger.error).not.toHaveBeenCalled();
  });

  it('should log a trace failure under err, the key pino serializes', async () => {
    const deps = buildDependencies();
    const failure = new Error('trace failed');
    deps.traceLogRepository.createRequest.mockRejectedValue(failure);

    await execute(deps, storedTemplate);

    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: failure }),
      expect.stringMatching(/^Failed to create (multicast|broadcast) trace$/)
    );
  });
});
