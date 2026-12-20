import { randomUUID } from 'node:crypto';
import { ControlValues, ControlValuesRepository } from '@novu/dal';
import { ControlValuesLevelEnum, StepTypeEnum, WorkflowCreationSourceEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import mongoose from 'mongoose';

const FILLER_MARKER = 'usage-load-filler';
const VARIABLE_KEY = 'USAGE_LOAD_KEY';
const FILLER_STEPS = 4;
const FILLER_BODY = `${FILLER_MARKER}-${'x'.repeat(64 * 1024)}`;

type ControlDocument = { controls?: unknown };
type UsageResponse = {
  status: number;
  body?: { data?: { workflows?: Array<{ workflowId?: string }> }; message?: string };
};
type QueryExec = (this: mongoose.Query<unknown, unknown>, ...args: unknown[]) => Promise<unknown>;
type AggregateExec = (this: mongoose.Aggregate<unknown>, ...args: unknown[]) => Promise<unknown>;

const materializedControlBytes: number[] = [];
const materializedFillerBytes: number[] = [];
const materializedDocuments: number[] = [];
let originalQueryExec: QueryExec | undefined;
let originalAggregateExec: AggregateExec | undefined;

function controlsByteLength(value: unknown): number {
  if (value == null) {
    return 0;
  }

  return Buffer.byteLength(JSON.stringify(value));
}

function recordMaterializedControls(result: unknown): void {
  const docs: ControlDocument[] = Array.isArray(result) ? result : [];
  let total = 0;
  let filler = 0;

  for (const doc of docs) {
    if (!doc || typeof doc !== 'object' || !('controls' in doc)) {
      continue;
    }

    const serialized = JSON.stringify(doc.controls ?? null);
    const bytes = Buffer.byteLength(serialized);
    total += bytes;

    if (serialized.includes(FILLER_MARKER)) {
      filler += bytes;
    }
  }

  materializedDocuments.push(docs.length);
  materializedControlBytes.push(total);
  materializedFillerBytes.push(filler);
}

function modelNameOf(query: { model?: { modelName?: string }; _model?: { modelName?: string } }): string | undefined {
  return query.model?.modelName ?? query._model?.modelName;
}

function installControlReadAccounting(): void {
  if (originalQueryExec) {
    return;
  }

  const queryExec = mongoose.Query.prototype.exec as QueryExec;
  originalQueryExec = queryExec;
  mongoose.Query.prototype.exec = async function execWithControlReadAccounting(
    this: mongoose.Query<unknown, unknown>,
    ...args: unknown[]
  ) {
    const result = await queryExec.apply(this, args);
    const modelName = modelNameOf(this as { model?: { modelName?: string } });

    if (modelName === ControlValues.modelName && (this.op === 'find' || this.op === 'aggregate')) {
      recordMaterializedControls(result);
    }

    return result;
  } as typeof mongoose.Query.prototype.exec;

  const aggregateExec = mongoose.Aggregate.prototype.exec as AggregateExec;
  originalAggregateExec = aggregateExec;
  mongoose.Aggregate.prototype.exec = async function execAggregateWithControlReadAccounting(
    this: mongoose.Aggregate<unknown>,
    ...args: unknown[]
  ) {
    const result = await aggregateExec.apply(this, args);
    const modelName = modelNameOf(this as { model?: { modelName?: string }; _model?: { modelName?: string } });

    if (modelName === ControlValues.modelName) {
      recordMaterializedControls(result);
    }

    return result;
  } as typeof mongoose.Aggregate.prototype.exec;
}

function restoreControlReadAccounting(): void {
  if (originalQueryExec) {
    mongoose.Query.prototype.exec = originalQueryExec as typeof mongoose.Query.prototype.exec;
    originalQueryExec = undefined;
  }

  if (originalAggregateExec) {
    mongoose.Aggregate.prototype.exec = originalAggregateExec as typeof mongoose.Aggregate.prototype.exec;
    originalAggregateExec = undefined;
  }
}

type UsageRead = {
  result: UsageResponse;
  observedBytes: number;
  observedFillerBytes: number;
  observedDocuments: number;
};

async function measureUsageRead(run: () => Promise<UsageResponse>): Promise<UsageRead> {
  materializedControlBytes.length = 0;
  materializedFillerBytes.length = 0;
  materializedDocuments.length = 0;

  const result = await run();

  return {
    result,
    observedBytes: materializedControlBytes.reduce((total, bytes) => total + bytes, 0),
    observedFillerBytes: materializedFillerBytes.reduce((total, bytes) => total + bytes, 0),
    observedDocuments: materializedDocuments.reduce((total, count) => total + count, 0),
  };
}

describe('Environment variable usage load #novu-v2', () => {
  let session: UserSession;
  const controlValuesRepository = new ControlValuesRepository();

  beforeEach(async () => {
    installControlReadAccounting();
    session = new UserSession();
    await session.initialize();
  });

  afterEach(() => {
    restoreControlReadAccounting();
  });

  async function persistedFillerBytes(): Promise<number> {
    const stored = await controlValuesRepository.find(
      {
        _organizationId: session.organization._id,
        level: ControlValuesLevelEnum.STEP_CONTROLS,
      },
      'controls'
    );
    let total = 0;

    for (const document of stored) {
      const controls = document.controls;

      if (!JSON.stringify(controls ?? {}).includes(FILLER_MARKER)) {
        continue;
      }

      total += controlsByteLength(controls);
    }

    return total;
  }

  async function assertUsageDoesNotLoadFiller(observed: UsageRead, storedFillerBytes: number, workflowId: string) {
    const workflows = observed.result.body?.data?.workflows ?? [];
    const workflowIds = workflows.map((workflow) => workflow.workflowId).join(',');
    const foundWorkflow = workflows.some((workflow) => workflow.workflowId === workflowId);
    const detail =
      `status ${observed.result.status} workflows [${workflowIds}] ` +
      `documents ${observed.observedDocuments} materialized ${observed.observedBytes} ` +
      `filler ${observed.observedFillerBytes} storedFiller ${storedFillerBytes}`;

    expect(observed.result.status, detail).to.be.lessThan(500);

    if (observed.result.status === 200 && foundWorkflow && observed.observedDocuments === 0) {
      expect.fail(`usage found the workflow but no step-control read was observed: ${detail}`);
    }

    expect(observed.observedFillerBytes, detail).to.equal(0);
  }

  it('does not load every stored step-control body when resolving variable usage', async () => {
    const workflowId = `usage-load-${randomUUID()}`;
    const createVariable = await session.testAgent.post('/v1/environment-variables').send({
      key: VARIABLE_KEY,
      values: [{ _environmentId: session.environment._id, value: 'https://example.test' }],
    });

    expect(createVariable.status).to.be.lessThan(300);

    const fillerSteps = Array.from({ length: FILLER_STEPS }, (_, index) => ({
      name: `Filler email ${index + 1}`,
      type: StepTypeEnum.EMAIL,
      controlValues: {
        subject: `Filler ${index + 1}`,
        body: FILLER_BODY,
      },
    }));
    const steps = [
      ...fillerSteps,
      {
        name: 'Matching email',
        type: StepTypeEnum.EMAIL,
        controlValues: {
          subject: 'Hello',
          body: `Hello {{env.${VARIABLE_KEY}}}`,
        },
      },
    ];

    const createWorkflow = await session.testAgent.post('/v2/workflows').send({
      __source: WorkflowCreationSourceEnum.EDITOR,
      name: 'Usage load workflow',
      workflowId,
      active: true,
      steps,
    });

    const fillerBytes = await persistedFillerBytes();

    if (fillerBytes === 0) {
      expect(createWorkflow.status, JSON.stringify(createWorkflow.body)).to.be.at.least(400);
      expect(createWorkflow.status).to.be.lessThan(500);

      return;
    }

    const sessionUsage = await measureUsageRead(() =>
      session.testAgent.get(`/v1/environment-variables/${VARIABLE_KEY}/usage`)
    );
    const apiKeyUsage = await measureUsageRead(() =>
      session.testAgent
        .get(`/v1/environment-variables/${VARIABLE_KEY}/usage`)
        .set('authorization', `ApiKey ${session.apiKey}`)
    );

    const failures: string[] = [];

    for (const usage of [
      { label: 'session', result: sessionUsage },
      { label: 'api key', result: apiKeyUsage },
    ]) {
      try {
        await assertUsageDoesNotLoadFiller(usage.result, fillerBytes, workflowId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push(`${usage.label}: ${message}`);
      }
    }

    expect(failures, failures.join('\n')).to.deep.equal([]);
  });
});
