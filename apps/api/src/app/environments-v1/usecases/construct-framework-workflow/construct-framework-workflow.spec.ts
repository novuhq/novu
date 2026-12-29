import { JsonSchemaTypeEnum, NotificationStepEntity, NotificationTemplateEntity } from '@novu/dal';
import { Client, providerSchemas } from '@novu/framework';
import { Event, PostActionEnum, Workflow } from '@novu/framework/internal';
import {
  CHAT_CONTENT_OVERRIDE_PROVIDER_IDS,
  ChatProviderIdEnum,
  DeepPartial,
  INTEGRATION_OVERRIDES_OUTPUT_KEY,
  PUSH_CONTENT_OVERRIDE_PROVIDER_IDS,
  PushProviderIdEnum,
  ResourceOriginEnum,
  StepTypeEnum,
  TOOL_CONTENT_OVERRIDE_PROVIDER_IDS,
  ToolProviderIdEnum,
} from '@novu/shared';
import { expect } from 'chai';
import { ConstructFrameworkWorkflow, withRequestControlValues } from './construct-framework-workflow.usecase';

type StepOptions = {
  controlSchema: { properties?: Record<string, unknown> };
  providers: Record<string, (args: { controls: Record<string, unknown> }) => Promise<unknown>>;
};

type ConstructFrameworkWorkflowTestDouble = {
  constructProviderOverrideStepOptions: (
    staticStep: NotificationStepEntity,
    skip: (controlValues: Record<string, unknown>) => Promise<boolean>,
    fullPayloadForRender: unknown,
    dbWorkflow: NotificationTemplateEntity,
    stepType: StepTypeEnum,
    organization?: unknown,
    locale?: string
  ) => StepOptions;
  translateContentOverrideControls: (
    controls: Record<string, unknown>,
    args: {
      fullPayloadForRender: unknown;
      dbWorkflow: NotificationTemplateEntity;
      organization?: unknown;
      locale?: string;
    }
  ) => Promise<Record<string, unknown>>;
  controlsTranslationService: {
    processTranslations: (args: { controls: Record<string, unknown> }) => Promise<Record<string, unknown>>;
  };
};

const usecase = Object.create(ConstructFrameworkWorkflow.prototype) as ConstructFrameworkWorkflowTestDouble;

/** Fixtures only carry the fields the step constructors read, so they are typed as deep partials. */
function asStepEntity(step: DeepPartial<NotificationStepEntity>): NotificationStepEntity {
  return step as NotificationStepEntity;
}

function asWorkflowEntity(workflow: DeepPartial<NotificationTemplateEntity>): NotificationTemplateEntity {
  return workflow as NotificationTemplateEntity;
}

function asEvent(event: DeepPartial<Event>): Event {
  return event as Event;
}

// Isolation: assert resolve/provider projection, not enterprise translation.
usecase.controlsTranslationService = {
  processTranslations: async ({ controls }) => controls,
};

const staticStep = asStepEntity({
  template: {
    type: StepTypeEnum.CHAT,
    controls: { schema: { type: JsonSchemaTypeEnum.OBJECT, properties: { body: {} } } },
  },
});

const dbWorkflow = {
  origin: ResourceOriginEnum.NOVU_CLOUD,
  _id: 'workflow-id',
  _environmentId: 'env-id',
  _organizationId: 'org-id',
} as NotificationTemplateEntity;

const translationArgs = {
  fullPayloadForRender: {},
  dbWorkflow,
};

const noopSkip = async () => false;

function buildOptions(stepType: StepTypeEnum): StepOptions {
  return usecase.constructProviderOverrideStepOptions(staticStep, noopSkip, {}, dbWorkflow, stepType);
}

describe('ConstructFrameworkWorkflow content-override channel steps', () => {
  it('gives a chat step exactly the chat providers, and no tool providers', () => {
    const options = buildOptions(StepTypeEnum.CHAT);

    expect(Object.keys(options.providers).sort()).to.deep.equal([...CHAT_CONTENT_OVERRIDE_PROVIDER_IDS].sort());
    expect(options.providers[ToolProviderIdEnum.PagerDuty]).to.equal(undefined);
  });

  it('gives a tool step exactly the tool providers, and no chat providers', () => {
    const options = buildOptions(StepTypeEnum.TOOL);

    expect(Object.keys(options.providers).sort()).to.deep.equal([...TOOL_CONTENT_OVERRIDE_PROVIDER_IDS].sort());
    expect(options.providers[ChatProviderIdEnum.Slack]).to.equal(undefined);
  });

  it('gives a push step exactly the push providers, and no chat or tool providers', () => {
    const options = buildOptions(StepTypeEnum.PUSH);

    expect(Object.keys(options.providers).sort()).to.deep.equal([...PUSH_CONTENT_OVERRIDE_PROVIDER_IDS].sort());
    expect(options.providers[ChatProviderIdEnum.Slack]).to.equal(undefined);
    expect(options.providers[ToolProviderIdEnum.PagerDuty]).to.equal(undefined);
  });

  it('shares one translation across step resolve and provider resolvers', async () => {
    let translationCalls = 0;
    usecase.controlsTranslationService = {
      processTranslations: async ({ controls }) => {
        translationCalls += 1;

        return controls;
      },
    };

    const options = buildOptions(StepTypeEnum.CHAT);
    const controls = {
      body: 'hi',
      providerOverrides: { [ChatProviderIdEnum.Slack]: { text: 'compiled' } },
    };

    expect(await usecase.translateContentOverrideControls(controls, translationArgs)).to.deep.equal(controls);
    expect(await options.providers[ChatProviderIdEnum.Slack]({ controls })).to.deep.equal({ text: 'compiled' });
    expect(translationCalls).to.equal(1);
  });

  it('resolves an empty payload for a provider the step has no override for', async () => {
    const options = buildOptions(StepTypeEnum.CHAT);

    expect(await options.providers[ChatProviderIdEnum.Discord]({ controls: { body: 'hi' } })).to.deep.equal({});
  });

  /**
   * `discoverProviders` reads `providerSchemas[channel][providerId].output` without a guard, so a
   * provider id the framework does not know about crashes the whole bridge request — including
   * previews of unrelated steps in the same workflow (NV-8397 regression on `novu-slack`,
   * `webex-messaging`, and `line`).
   */
  it('only registers provider ids the framework has schemas for', () => {
    const chatSchemaIds = Object.keys(providerSchemas.chat);
    const toolSchemaIds = Object.keys(providerSchemas.tool);
    const pushSchemaIds = Object.keys(providerSchemas.push);

    expect(chatSchemaIds).to.include.members([...CHAT_CONTENT_OVERRIDE_PROVIDER_IDS]);
    expect(toolSchemaIds).to.include.members([...TOOL_CONTENT_OVERRIDE_PROVIDER_IDS]);
    expect(pushSchemaIds).to.include.members([...PUSH_CONTENT_OVERRIDE_PROVIDER_IDS]);
  });

  it('accepts the stitched providerOverrides field the framework would otherwise strip', () => {
    const options = buildOptions(StepTypeEnum.CHAT);
    const providerOverrides = options.controlSchema.properties?.providerOverrides as {
      additionalProperties?: { additionalProperties?: boolean };
    };

    expect(options.controlSchema.properties?.body, 'the step\u2019s own controls must survive').to.exist;
    expect(providerOverrides?.additionalProperties?.additionalProperties).to.equal(true);
  });

  it('accepts stitched providerOverrides on a push step control schema', () => {
    const options = buildOptions(StepTypeEnum.PUSH);
    const providerOverrides = options.controlSchema.properties?.providerOverrides as {
      additionalProperties?: { additionalProperties?: boolean };
    };

    expect(providerOverrides?.additionalProperties?.additionalProperties).to.equal(true);
    expect(options.providers[PushProviderIdEnum.FCM]).to.be.a('function');
  });

  describe('integration overrides', () => {
    const webhookIntegrationOverrides = {
      'prod-alerts': { alert_type: 'incident' },
      'staging-alerts': { alert_type: 'test' },
    };

    it('carries the provider\u2019s integration overrides under the reserved key, next to its provider override', async () => {
      const options = buildOptions(StepTypeEnum.TOOL);
      const controls = {
        body: 'hi',
        providerOverrides: { [ToolProviderIdEnum.Webhook]: { alert_type: 'all' } },
        integrationOverrides: { [ToolProviderIdEnum.Webhook]: webhookIntegrationOverrides },
      };

      expect(await options.providers[ToolProviderIdEnum.Webhook]({ controls })).to.deep.equal({
        alert_type: 'all',
        [INTEGRATION_OVERRIDES_OUTPUT_KEY]: webhookIntegrationOverrides,
      });
    });

    it('carries integration overrides alone when the provider has no provider override', async () => {
      const options = buildOptions(StepTypeEnum.TOOL);
      const controls = {
        body: 'hi',
        integrationOverrides: { [ToolProviderIdEnum.Webhook]: webhookIntegrationOverrides },
      };

      expect(await options.providers[ToolProviderIdEnum.Webhook]({ controls })).to.deep.equal({
        [INTEGRATION_OVERRIDES_OUTPUT_KEY]: webhookIntegrationOverrides,
      });
    });

    it('leaves a provider\u2019s output untouched when its integration overrides are absent or empty', async () => {
      const options = buildOptions(StepTypeEnum.CHAT);
      const controls = {
        body: 'hi',
        providerOverrides: { [ChatProviderIdEnum.Slack]: { text: 'compiled' } },
        integrationOverrides: {
          [ChatProviderIdEnum.Slack]: {},
          [ChatProviderIdEnum.Discord]: { 'discord-main': { content: 'other provider' } },
        },
      };

      expect(await options.providers[ChatProviderIdEnum.Slack]({ controls })).to.deep.equal({ text: 'compiled' });
      expect(await options.providers[ChatProviderIdEnum.MsTeams]({ controls })).to.deep.equal({});
    });

    it('never forwards a reserved key authored inside a provider override', async () => {
      const options = buildOptions(StepTypeEnum.TOOL);
      const controls = {
        body: 'hi',
        providerOverrides: {
          [ToolProviderIdEnum.Webhook]: {
            alert_type: 'all',
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: { 'prod-alerts': { alert_type: 'spoofed' } },
          },
        },
      };

      expect(await options.providers[ToolProviderIdEnum.Webhook]({ controls })).to.deep.equal({ alert_type: 'all' });
    });

    it('accepts the stitched integrationOverrides field the framework would otherwise strip', () => {
      const options = buildOptions(StepTypeEnum.TOOL);

      expect(options.controlSchema.properties?.integrationOverrides).to.exist;
    });
  });
});

/**
 * Integration overrides reach the worker only inside a provider's bridge output, so both the
 * control schema (AJV strips unknown controls) and the provider output validation must keep them.
 */
describe('ConstructFrameworkWorkflow integration override bridge transport', () => {
  const TOOL_STEP_ID = 'tool-step';
  const WORKFLOW_ID = 'tool-integration-overrides-workflow';

  function buildToolWorkflow(): Workflow {
    const transportUsecase = Object.create(ConstructFrameworkWorkflow.prototype) as {
      logger: { setContext: () => void; warn: () => void; error: () => void };
      controlsTranslationService: ConstructFrameworkWorkflowTestDouble['controlsTranslationService'];
      toolOutputRendererUseCase: { execute: (controls: Record<string, unknown>) => { body: string } };
      constructFrameworkWorkflow: (args: { dbWorkflow: NotificationTemplateEntity }) => Workflow;
    };

    transportUsecase.logger = { setContext: () => {}, warn: () => {}, error: () => {} };
    transportUsecase.controlsTranslationService = { processTranslations: async ({ controls }) => controls };
    transportUsecase.toolOutputRendererUseCase = { execute: (controls) => ({ body: String(controls.body ?? '') }) };

    return transportUsecase.constructFrameworkWorkflow({
      dbWorkflow: asWorkflowEntity({
        _id: 'workflow-id',
        _environmentId: 'env-id',
        _organizationId: 'org-id',
        name: 'Tool integration overrides',
        origin: ResourceOriginEnum.NOVU_CLOUD,
        triggers: [{ identifier: WORKFLOW_ID }],
        steps: [
          {
            stepId: TOOL_STEP_ID,
            template: {
              type: StepTypeEnum.TOOL,
              controls: { schema: { type: JsonSchemaTypeEnum.OBJECT, properties: { body: {} } } },
            },
          },
        ],
      }),
    });
  }

  it('returns the rendered integration overrides inside the provider output of the executed step', async () => {
    const client = new Client({ secretKey: 'construct-framework-workflow-secret' });
    await client.addWorkflows([buildToolWorkflow()]);

    const result = await client.executeWorkflow(
      asEvent({
        action: PostActionEnum.EXECUTE,
        workflowId: WORKFLOW_ID,
        stepId: TOOL_STEP_ID,
        subscriber: {},
        payload: { severity: 'sev1' },
        controls: {
          body: 'Disk full',
          providerOverrides: { [ToolProviderIdEnum.Webhook]: { alert_type: 'all' } },
          integrationOverrides: {
            [ToolProviderIdEnum.Webhook]: { 'prod-alerts': { alert_type: '{{payload.severity}}' } },
          },
        },
        state: [],
        context: {},
        env: { name: 'Test', type: 'dev' },
      })
    );

    expect(result.outputs.body).to.equal('Disk full');
    expect(result.providers?.[ToolProviderIdEnum.Webhook]).to.deep.include({
      alert_type: 'all',
      [INTEGRATION_OVERRIDES_OUTPUT_KEY]: { 'prod-alerts': { alert_type: 'sev1' } },
    });
  });
});

/**
 * Worker-executed steps are hydrated from the job state on the bridge, and the framework validates
 * that state against the step's output schema with AJV set to strip additional properties. Without
 * an explicit schema the whole HTTP response body was removed, so conditions on its fields never
 * matched and the next step was always skipped (NV-8604).
 */
describe('ConstructFrameworkWorkflow worker-executed step hydration', () => {
  const HTTP_STEP_ID = 'http-request-step';
  const IN_APP_STEP_ID = 'in-app-step';
  const WORKFLOW_ID = 'http-conditions-workflow';

  const hydrationDbWorkflow = asWorkflowEntity({
    _id: 'workflow-id',
    _environmentId: 'env-id',
    _organizationId: 'org-id',
    name: 'HTTP request conditions',
    origin: ResourceOriginEnum.NOVU_CLOUD,
    triggers: [{ identifier: WORKFLOW_ID }],
    steps: [
      {
        stepId: HTTP_STEP_ID,
        template: {
          type: StepTypeEnum.HTTP_REQUEST,
          controls: {
            schema: {
              type: JsonSchemaTypeEnum.OBJECT,
              properties: {
                url: { type: JsonSchemaTypeEnum.STRING },
                method: { type: JsonSchemaTypeEnum.STRING },
              },
              additionalProperties: false,
            },
          },
        },
      },
      {
        stepId: IN_APP_STEP_ID,
        template: {
          type: StepTypeEnum.IN_APP,
          controls: {
            schema: {
              type: JsonSchemaTypeEnum.OBJECT,
              properties: {
                body: { type: JsonSchemaTypeEnum.STRING },
                skip: { type: JsonSchemaTypeEnum.OBJECT, additionalProperties: true },
              },
              additionalProperties: false,
            },
          },
        },
      },
    ],
  });

  function buildHydrationWorkflow(): Workflow {
    const hydrationUsecase = Object.create(ConstructFrameworkWorkflow.prototype) as {
      logger: { setContext: () => void; warn: () => void; error: () => void };
      inAppOutputRendererUseCase: { execute: () => Promise<Record<string, unknown>> };
      constructFrameworkWorkflow: (args: { dbWorkflow: NotificationTemplateEntity }) => Workflow;
    };

    hydrationUsecase.logger = { setContext: () => {}, warn: () => {}, error: () => {} };
    hydrationUsecase.inAppOutputRendererUseCase = { execute: async () => ({ body: 'Enrolled' }) };

    return hydrationUsecase.constructFrameworkWorkflow({ dbWorkflow: hydrationDbWorkflow });
  }

  function buildEvent(enrolmentCount: number): Event {
    return asEvent({
      action: PostActionEnum.EXECUTE,
      workflowId: WORKFLOW_ID,
      stepId: IN_APP_STEP_ID,
      subscriber: {},
      payload: {},
      controls: {
        body: 'Enrolled',
        skip: { and: [{ '==': [{ var: `steps.${HTTP_STEP_ID}.enrolmentCount` }, 1] }] },
      },
      state: [
        {
          stepId: HTTP_STEP_ID,
          outputs: { id: '123', message: { text: 'pawan' }, enrolmentCount },
          state: { status: 'completed' },
        },
      ],
      context: {},
      env: { name: 'Test', type: 'dev' },
    });
  }

  async function executeInAppStep(enrolmentCount: number) {
    const client = new Client({ secretKey: 'construct-framework-workflow-secret' });
    await client.addWorkflows([buildHydrationWorkflow()]);

    return client.executeWorkflow(buildEvent(enrolmentCount));
  }

  it('runs the next step when a condition matches a field of the hydrated HTTP response', async () => {
    const result = await executeInAppStep(1);

    expect(result.options?.skip).to.equal(false);
    expect(result.outputs.body).to.equal('Enrolled');
  });

  it('skips the next step when the hydrated HTTP response does not satisfy the condition', async () => {
    const result = await executeInAppStep(2);

    expect(result.options?.skip).to.equal(true);
  });

  it('runs the next step when a workflow.workflowId skip condition matches the trigger identifier', async () => {
    const client = new Client({ secretKey: 'construct-framework-workflow-secret' });
    await client.addWorkflows([buildHydrationWorkflow()]);

    const result = await client.executeWorkflow({
      ...buildEvent(1),
      controls: {
        body: 'Enrolled',
        skip: { '==': [{ var: 'workflow.workflowId' }, WORKFLOW_ID] },
      },
    });

    expect(result.options?.skip).to.equal(false);
  });

  it('skips the next step when a workflow.workflowId skip condition does not match', async () => {
    const client = new Client({ secretKey: 'construct-framework-workflow-secret' });
    await client.addWorkflows([buildHydrationWorkflow()]);

    const result = await client.executeWorkflow({
      ...buildEvent(1),
      controls: {
        body: 'Enrolled',
        skip: { '==': [{ var: 'workflow.workflowId' }, 'other-workflow'] },
      },
    });

    expect(result.options?.skip).to.equal(true);
  });
});

describe('ConstructFrameworkWorkflow step conditions trace', () => {
  it("writes the trace with the run's sensitive fields, which the job read from Mongo lacks", async () => {
    const notificationReads: unknown[][] = [];
    const tracedJobs: Array<{ sensitiveFields?: string[] }> = [];
    const traceUsecase = Object.create(ConstructFrameworkWorkflow.prototype) as {
      logger: { error: () => void };
      jobRepository: { findOne: () => Promise<Record<string, unknown>> };
      notificationRepository: { findOne: (...args: unknown[]) => Promise<{ sensitiveFields: string[] }> };
      createStepConditionEvaluationDetail: {
        isEnabled: () => Promise<boolean>;
        executeAfterEnabledCheck: (params: { job: { sensitiveFields?: string[] } }) => Promise<boolean>;
      };
      traceConditionsEvaluated: (args: Record<string, unknown>) => Promise<void>;
    };

    traceUsecase.logger = { error: () => {} };
    traceUsecase.jobRepository = {
      findOne: async () => ({ _id: 'job-id', _notificationId: 'notification-id', _environmentId: 'env-id' }),
    };
    traceUsecase.notificationRepository = {
      findOne: async (...args) => {
        notificationReads.push(args);

        return { sensitiveFields: ['otp'] };
      },
    };
    traceUsecase.createStepConditionEvaluationDetail = {
      isEnabled: async () => true,
      executeAfterEnabledCheck: async ({ job }) => {
        tracedJobs.push(job);

        return true;
      },
    };

    await traceUsecase.traceConditionsEvaluated({
      conditions: { '==': [{ var: 'payload.otp' }, '123456'] },
      evaluationData: { payload: { otp: '123456' } },
      skipContext: { jobId: 'job-id', organizationId: 'org-id', environmentId: 'env-id' },
      passed: true,
    });

    expect(notificationReads).to.deep.equal([
      [{ _id: 'notification-id', _environmentId: 'env-id' }, 'sensitiveFields'],
    ]);
    expect(tracedJobs.map((job) => job.sensitiveFields)).to.deep.equal([['otp']]);
  });
});

describe('withRequestControlValues', () => {
  const storedWorkflow = asWorkflowEntity({
    _id: 'workflow-id',
    steps: [{ stepId: 'digest-step', controlVariables: { amount: 5 } }, { stepId: 'email-step' }],
  });

  it('puts the request controls on every step of a copy and leaves the stored workflow unchanged', () => {
    const controlValues = { amount: 10, unit: 'minutes' };

    const workflow = withRequestControlValues(storedWorkflow, controlValues);

    expect(workflow).to.not.equal(storedWorkflow);
    expect(workflow.steps.map((step) => step.controlVariables)).to.deep.equal([controlValues, controlValues]);
    expect(storedWorkflow.steps[0].controlVariables).to.deep.equal({ amount: 5 });
    expect(storedWorkflow.steps[1].controlVariables).to.equal(undefined);
  });

  it('returns the stored workflow when the request has no controls', () => {
    expect(withRequestControlValues(storedWorkflow, undefined)).to.equal(storedWorkflow);
  });
});
