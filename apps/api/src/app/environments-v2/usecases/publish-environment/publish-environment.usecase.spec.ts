import { NotFoundException } from '@nestjs/common';
import {
  AuditLogService,
  AuditReportBuilder,
  AuditScope,
  AuditScopedReport,
  PinoLogger,
} from '@novu/application-generic';
import { AgentRepository, LayoutRepository } from '@novu/dal';
import { AuditActionEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { EnvironmentValidationService } from '../../services';
import { ISyncContext, ISyncResult, publishedIdKey, ResourceTypeEnum, SyncActionEnum } from '../../types/sync.types';
import { AgentSyncStrategy } from '../sync-strategies/agent-sync.strategy';
import { keepPartialSyncResult } from '../sync-strategies/base/operations/partial-sync-result';
import { LayoutSyncStrategy } from '../sync-strategies/layout-sync.strategy';
import { WorkflowSyncStrategy } from '../sync-strategies/workflow-sync.strategy';
import { PublishEnvironmentCommand } from './publish-environment.command';
import { PublishEnvironmentUseCase } from './publish-environment.usecase';

const DEVELOPMENT_ID = '6b0000000000000000000001';
const PRODUCTION_ID = '6b0000000000000000000002';
const LAYOUT = { identifier: 'welcome-layout', name: 'Welcome layout', developmentId: 'dev-layout-id' };
const WORKFLOW = { identifier: 'welcome-email', name: 'Welcome' };

function resultOf(
  resourceType: ResourceTypeEnum,
  { successful = [], failed = [] }: Partial<Pick<ISyncResult, 'successful' | 'failed'>> = {}
): ISyncResult {
  return { resourceType, successful, failed, skipped: [], totalProcessed: successful.length + failed.length };
}

/** An audit scope that behaves like the real one: a read that throws stops the event, and reports are kept. */
function auditScope(isRecording = true): { scope: AuditScope; reports: AuditScopedReport[] } {
  const reports: AuditScopedReport[] = [];
  let hasFailedRead = false;
  const scope: AuditScope = {
    isRecording,
    read: async <T>(read: () => T | Promise<T>): Promise<T | undefined> => {
      if (!isRecording) {
        return undefined;
      }

      try {
        return await read();
      } catch {
        hasFailedRead = true;

        return undefined;
      }
    },
    record: async (report: AuditScopedReport | AuditReportBuilder): Promise<void> => {
      if (!isRecording || hasFailedRead) {
        return;
      }

      // As the real hand-over does, a builder that throws loses the event and never fails the change.
      const built = await Promise.resolve(typeof report === 'function' ? report() : report).catch(() => undefined);

      if (built) {
        reports.push(built);
      }
    },
  };

  return { scope, reports };
}

describe('PublishEnvironmentUseCase: the environment.published event', () => {
  let workflowStrategy: { execute: sinon.SinonStub };
  let layoutStrategy: { execute: sinon.SinonStub; pendingChangesFor: sinon.SinonStub };
  let agentStrategy: { execute: sinon.SinonStub; pendingChangesFor: sinon.SinonStub };
  let layoutRepository: { find: sinon.SinonStub };
  let agentRepository: { find: sinon.SinonStub };
  let forOrganization: sinon.SinonStub;
  let recorded: AuditScopedReport[];

  function useCase(): PublishEnvironmentUseCase {
    const environmentValidationService = {
      getDevelopmentEnvironmentId: sinon.stub().resolves(DEVELOPMENT_ID),
      validateEnvironments: sinon.stub().resolves({
        sourceEnvironment: { _id: DEVELOPMENT_ID, name: 'Development' },
        targetEnvironment: { _id: PRODUCTION_ID, name: 'Production' },
      }),
    };

    return new PublishEnvironmentUseCase(
      sinon.createStubInstance(PinoLogger) as unknown as PinoLogger,
      environmentValidationService as unknown as EnvironmentValidationService,
      workflowStrategy as unknown as WorkflowSyncStrategy,
      layoutStrategy as unknown as LayoutSyncStrategy,
      agentStrategy as unknown as AgentSyncStrategy,
      { forOrganization } as unknown as AuditLogService,
      layoutRepository as unknown as LayoutRepository,
      agentRepository as unknown as AgentRepository
    );
  }

  function command(overrides: Partial<PublishEnvironmentCommand> = {}): PublishEnvironmentCommand {
    return {
      user: { _id: 'user-id', organizationId: 'org-id', environmentId: DEVELOPMENT_ID },
      sourceEnvironmentId: DEVELOPMENT_ID,
      targetEnvironmentId: PRODUCTION_ID,
      ...overrides,
    } as unknown as PublishEnvironmentCommand;
  }

  /** The workflow strategy copies the workflow's layout along, as `SyncToEnvironmentUseCase` tells the listener. */
  async function copyLayoutAlong(context: ISyncContext): Promise<void> {
    await context.workflowParts?.beforeCopying({ layouts: [LAYOUT.identifier] });
    context.workflowParts?.copied({ layouts: [LAYOUT.identifier] });
  }

  function publishedWorkflow(context: ISyncContext): ISyncResult {
    context.publishedIds?.set(publishedIdKey(ResourceTypeEnum.WORKFLOW, WORKFLOW.identifier), 'prod-workflow-id');

    return resultOf(ResourceTypeEnum.WORKFLOW, {
      successful: [
        {
          resourceType: ResourceTypeEnum.WORKFLOW,
          resourceId: WORKFLOW.identifier,
          resourceName: WORKFLOW.name,
          action: SyncActionEnum.CREATED,
        },
      ],
    });
  }

  beforeEach(() => {
    const audit = auditScope();
    recorded = audit.reports;
    forOrganization = sinon.stub().resolves(audit.scope);
    workflowStrategy = { execute: sinon.stub() };
    layoutStrategy = {
      execute: sinon.stub().resolves(resultOf(ResourceTypeEnum.LAYOUT)),
      pendingChangesFor: sinon.stub().resolves([
        {
          resourceType: ResourceTypeEnum.LAYOUT,
          resourceId: LAYOUT.identifier,
          resourceName: LAYOUT.name,
          action: SyncActionEnum.CREATED,
          sourceId: LAYOUT.developmentId,
        },
      ]),
    };
    agentStrategy = {
      execute: sinon.stub().resolves(resultOf(ResourceTypeEnum.AGENT)),
      pendingChangesFor: sinon.stub().resolves([]),
    };
    layoutRepository = { find: sinon.stub().resolves([{ _id: 'prod-layout-id', identifier: LAYOUT.identifier }]) };
    agentRepository = { find: sinon.stub().resolves([]) };
  });

  afterEach(() => sinon.restore());

  it('records the layout a failed workflow copied along, by its id in the target, with the failure counted', async () => {
    const layoutNotFound = new NotFoundException('Layout not found');
    workflowStrategy.execute.callsFake(async (context: ISyncContext) => {
      await copyLayoutAlong(context);
      throw keepPartialSyncResult(
        layoutNotFound,
        resultOf(ResourceTypeEnum.WORKFLOW, {
          failed: [
            {
              resourceType: ResourceTypeEnum.WORKFLOW,
              resourceId: WORKFLOW.identifier,
              resourceName: WORKFLOW.name,
              error: 'Layout not found',
            },
          ],
        })
      );
    });

    const error = await useCase()
      .execute(command())
      .catch((caught: unknown) => caught);

    expect(error).to.equal(layoutNotFound);
    expect(recorded).to.have.length(1);
    expect(recorded[0].action).to.equal(AuditActionEnum.ENVIRONMENT_PUBLISHED);
    expect(recorded[0].details).to.deep.include({
      published: [
        {
          type: ResourceTypeEnum.LAYOUT,
          id: 'prod-layout-id',
          identifier: LAYOUT.identifier,
          name: LAYOUT.name,
          action: SyncActionEnum.CREATED,
        },
      ],
      publishedCount: 1,
      failed: 1,
    });
    expect(recorded[0].relatedResourceIds).to.include('prod-layout-id');
  });

  it('reads nothing and records nothing on a dry run', async () => {
    workflowStrategy.execute.callsFake(async (context: ISyncContext) => {
      expect(context.workflowParts).to.equal(undefined);

      return publishedWorkflow(context);
    });

    await useCase().execute(command({ dryRun: true }));

    expect(forOrganization.called).to.equal(false);
    expect(layoutStrategy.pendingChangesFor.called).to.equal(false);
    expect(layoutRepository.find.called).to.equal(false);
    expect(recorded).to.deep.equal([]);
  });

  it('asks nothing about copied parts while audit logs are off', async () => {
    const audit = auditScope(false);
    recorded = audit.reports;
    forOrganization.resolves(audit.scope);
    workflowStrategy.execute.callsFake(async (context: ISyncContext) => {
      expect(context.workflowParts).to.equal(undefined);

      return publishedWorkflow(context);
    });

    await useCase().execute(command());

    expect(layoutStrategy.pendingChangesFor.called).to.equal(false);
    expect(agentStrategy.pendingChangesFor.called).to.equal(false);
    expect(recorded).to.deep.equal([]);
  });

  it('still records the publish when checking a copied part fails, leaving that part out', async () => {
    layoutStrategy.pendingChangesFor.rejects(new Error('Mongo timed out'));
    workflowStrategy.execute.callsFake(async (context: ISyncContext) => {
      await copyLayoutAlong(context);

      return publishedWorkflow(context);
    });

    await useCase().execute(command());

    expect(recorded).to.have.length(1);
    expect(recorded[0].details?.published).to.deep.equal([
      {
        type: ResourceTypeEnum.WORKFLOW,
        id: 'prod-workflow-id',
        identifier: WORKFLOW.identifier,
        name: WORKFLOW.name,
        action: SyncActionEnum.CREATED,
      },
    ]);
  });

  it('still records the publish when looking up copied parts in the target fails, listing them without ids', async () => {
    layoutRepository.find.rejects(new Error('Mongo timed out'));
    workflowStrategy.execute.callsFake(async (context: ISyncContext) => {
      await copyLayoutAlong(context);

      return publishedWorkflow(context);
    });

    await useCase().execute(command());

    expect(recorded).to.have.length(1);
    expect(recorded[0].details?.published).to.deep.equal([
      {
        type: ResourceTypeEnum.WORKFLOW,
        id: 'prod-workflow-id',
        identifier: WORKFLOW.identifier,
        name: WORKFLOW.name,
        action: SyncActionEnum.CREATED,
      },
      {
        type: ResourceTypeEnum.LAYOUT,
        identifier: LAYOUT.identifier,
        name: LAYOUT.name,
        action: SyncActionEnum.CREATED,
      },
    ]);
  });
});
