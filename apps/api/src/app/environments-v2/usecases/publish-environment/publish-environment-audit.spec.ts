import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import {
  IPendingChange,
  ISyncedEntity,
  ISyncResult,
  publishedIdKey,
  ResourceTypeEnum,
  SyncActionEnum,
} from '../../types/sync.types';
import { copiedAlongTracker, environmentPublishReport, MAX_AUDITED_RESOURCES } from './publish-environment-audit';

describe('environmentPublishReport', () => {
  const source = { _id: 'env-dev', name: 'Development' };
  const target = { _id: 'env-prod', name: 'Production' };

  function resultOf(
    resourceType: ResourceTypeEnum,
    successful: Array<Omit<ISyncedEntity, 'resourceType'>>,
    failed = 0
  ): ISyncResult {
    return {
      resourceType,
      successful: successful.map((entity) => ({ ...entity, resourceType })),
      failed: Array.from({ length: failed }, (_, index) => ({
        resourceType,
        resourceId: `failed-${index}`,
        resourceName: `Failed ${index}`,
        error: 'Stopped',
      })),
      skipped: [],
      totalProcessed: successful.length + failed,
    };
  }

  const publishedIds = new Map([
    [publishedIdKey(ResourceTypeEnum.WORKFLOW, 'payment-failed'), 'wf-prod-1'],
    [publishedIdKey(ResourceTypeEnum.WORKFLOW, 'welcome'), 'wf-prod-2'],
    [publishedIdKey(ResourceTypeEnum.LAYOUT, 'brand'), 'layout-prod-1'],
    [publishedIdKey(ResourceTypeEnum.WORKFLOW, 'old-digest'), 'wf-prod-3'],
  ]);

  it('lists each resource the publish changed by type, id in the target, identifier, name and action', () => {
    const report = environmentPublishReport({
      source,
      target,
      results: [
        resultOf(ResourceTypeEnum.WORKFLOW, [
          { resourceId: 'payment-failed', resourceName: 'Payment Failed', action: SyncActionEnum.UPDATED },
          { resourceId: 'welcome', resourceName: 'Welcome', action: SyncActionEnum.CREATED },
          { resourceId: 'unchanged', resourceName: 'Unchanged', action: SyncActionEnum.SKIPPED },
          { resourceId: 'old-digest', resourceName: 'Old Digest', action: SyncActionEnum.DELETED },
        ]),
        resultOf(ResourceTypeEnum.LAYOUT, [
          { resourceId: 'brand', resourceName: 'Brand', action: SyncActionEnum.UPDATED },
        ]),
      ],
      publishedIds,
    });

    expect(report).to.deep.equal({
      action: AuditActionEnum.ENVIRONMENT_PUBLISHED,
      environmentId: 'env-prod',
      resource: { type: AuditResourceTypeEnum.ENVIRONMENT, id: 'env-prod', name: 'Production' },
      relatedResourceIds: [
        'wf-prod-1',
        'payment-failed',
        'wf-prod-2',
        'welcome',
        'wf-prod-3',
        'old-digest',
        'layout-prod-1',
      ],
      details: {
        fromEnvironment: { id: 'env-dev', name: 'Development' },
        published: [
          {
            type: 'workflow',
            id: 'wf-prod-1',
            identifier: 'payment-failed',
            name: 'Payment Failed',
            action: 'updated',
          },
          { type: 'workflow', id: 'wf-prod-2', identifier: 'welcome', name: 'Welcome', action: 'created' },
          { type: 'workflow', id: 'wf-prod-3', identifier: 'old-digest', name: 'Old Digest', action: 'deleted' },
          { type: 'layout', id: 'layout-prod-1', identifier: 'brand', name: 'Brand', action: 'updated' },
        ],
        publishedCount: 4,
      },
    });
  });

  it(`lists up to ${MAX_AUDITED_RESOURCES} resources and counts the rest, which the Resource ID filter doesn't find`, () => {
    const workflows = Array.from({ length: MAX_AUDITED_RESOURCES + 2 }, (_, index) => ({
      resourceId: `workflow-${index}`,
      resourceName: `Workflow ${index}`,
      action: SyncActionEnum.CREATED,
    }));

    const report = environmentPublishReport({
      source,
      target,
      results: [resultOf(ResourceTypeEnum.WORKFLOW, workflows)],
      publishedIds: new Map(),
    });

    expect(report?.details?.published).to.have.length(MAX_AUDITED_RESOURCES);
    expect(report?.details).to.deep.include({ publishedCount: MAX_AUDITED_RESOURCES + 2, moreCount: 2 });
    expect(report?.relatedResourceIds).to.have.length(MAX_AUDITED_RESOURCES);
    expect(report?.relatedResourceIds).not.to.include(`workflow-${MAX_AUDITED_RESOURCES}`);
  });

  it('keeps a resource whose id in the target is not known by its identifier alone', () => {
    const report = environmentPublishReport({
      source,
      target,
      results: [
        resultOf(ResourceTypeEnum.AGENT, [
          { resourceId: 'support-bot', resourceName: 'Support bot', action: SyncActionEnum.CREATED },
        ]),
      ],
      publishedIds: new Map(),
    });

    expect(report?.details?.published).to.deep.equal([
      { type: 'agent', identifier: 'support-bot', name: 'Support bot', action: 'created' },
    ]);
    expect(report?.relatedResourceIds).to.deep.equal([]);
  });

  it('counts the resources that failed to publish', () => {
    const report = environmentPublishReport({
      source,
      target,
      results: [
        resultOf(
          ResourceTypeEnum.WORKFLOW,
          [{ resourceId: 'welcome', resourceName: 'Welcome', action: SyncActionEnum.CREATED }],
          2
        ),
      ],
      publishedIds,
    });

    expect(report?.details).to.deep.include({ publishedCount: 1, failed: 2 });
  });

  it('records nothing for a publish that changed nothing', () => {
    const report = environmentPublishReport({
      source,
      target,
      results: [
        resultOf(ResourceTypeEnum.WORKFLOW, [
          { resourceId: 'unchanged', resourceName: 'Unchanged', action: SyncActionEnum.SKIPPED },
        ]),
      ],
      publishedIds,
    });

    expect(report).to.equal(undefined);
  });
  describe('resources a workflow copies along', () => {
    const brand: ISyncedEntity = {
      resourceType: ResourceTypeEnum.LAYOUT,
      resourceId: 'brand',
      resourceName: 'Brand',
      action: SyncActionEnum.UPDATED,
    };
    const supportBot: ISyncedEntity = {
      resourceType: ResourceTypeEnum.AGENT,
      resourceId: 'support-bot',
      resourceName: 'Support bot',
      action: SyncActionEnum.CREATED,
    };

    /** A tracker whose strategies answer with `pending`, noting each question it asks them. */
    function trackerAnswering(pending: Partial<Record<ResourceTypeEnum, IPendingChange[]>>) {
      const questions: string[] = [];
      const tracker = copiedAlongTracker(async (type, identifiersOrIds) => {
        questions.push(`${type}: ${identifiersOrIds.join(', ')}`);

        return pending[type] ?? [];
      });

      return { tracker, questions };
    }

    it('asks about each layout and agent once per publish, before a workflow copies it', async () => {
      const { tracker, questions } = trackerAnswering({
        [ResourceTypeEnum.LAYOUT]: [{ ...brand, sourceId: 'layout-dev-1' }],
      });

      await tracker.listener.beforeCopying({ layouts: ['brand'], agent: 'support-bot' });
      await tracker.listener.beforeCopying({ layouts: ['brand'] });

      expect(questions).to.deep.equal(['layout: brand', 'agent: support-bot']);
    });

    it('keeps what changed once it reached the target, each once, and nothing else', async () => {
      const draft = { ...brand, resourceId: 'draft', resourceName: 'Draft' };
      const { tracker } = trackerAnswering({
        [ResourceTypeEnum.LAYOUT]: [
          { ...brand, sourceId: 'layout-dev-1' },
          { ...draft, sourceId: 'layout-dev-2' },
        ],
        [ResourceTypeEnum.AGENT]: [{ ...supportBot, sourceId: 'agent-dev-1' }],
      });

      await tracker.listener.beforeCopying({ layouts: ['brand', 'draft', 'footer'], agent: 'support-bot' });
      // The draft never reached the target, and the footer had nothing to publish.
      tracker.listener.copied({ layouts: ['brand', 'footer'] });
      tracker.listener.copied({ layouts: [], agent: 'support-bot' });
      // A second workflow copies the brand layout again.
      tracker.listener.copied({ layouts: ['brand'] });

      expect(tracker.copiedParts()).to.deep.equal([brand, supportBot]);
    });

    it('finds a layout a workflow names by its id in the source', async () => {
      const { tracker, questions } = trackerAnswering({
        [ResourceTypeEnum.LAYOUT]: [{ ...brand, sourceId: 'layout-dev-1' }],
      });

      await tracker.listener.beforeCopying({ layouts: ['layout-dev-1'] });
      tracker.listener.copied({ layouts: ['layout-dev-1'] });
      await tracker.listener.beforeCopying({ layouts: ['brand'] });

      expect(tracker.copiedParts()).to.deep.equal([brand]);
      expect(questions).to.deep.equal(['layout: layout-dev-1']);
    });

    it("lists what a workflow copied along after its type's own items, by its id in the target, counted and found", () => {
      const report = environmentPublishReport({
        source,
        target,
        results: [
          resultOf(ResourceTypeEnum.WORKFLOW, [
            { resourceId: 'welcome', resourceName: 'Welcome', action: SyncActionEnum.CREATED },
          ]),
          resultOf(ResourceTypeEnum.LAYOUT, []),
          resultOf(ResourceTypeEnum.AGENT, [
            { resourceId: 'helper', resourceName: 'Helper', action: SyncActionEnum.UPDATED },
          ]),
        ],
        publishedIds: new Map([
          ...publishedIds,
          [publishedIdKey(ResourceTypeEnum.AGENT, 'support-bot'), 'agent-prod-1'],
        ]),
        copiedAlong: [supportBot, brand],
      });

      expect(report?.details?.published).to.deep.equal([
        { type: 'workflow', id: 'wf-prod-2', identifier: 'welcome', name: 'Welcome', action: 'created' },
        { type: 'layout', id: 'layout-prod-1', identifier: 'brand', name: 'Brand', action: 'updated' },
        { type: 'agent', identifier: 'helper', name: 'Helper', action: 'updated' },
        { type: 'agent', id: 'agent-prod-1', identifier: 'support-bot', name: 'Support bot', action: 'created' },
      ]);
      expect(report?.details).to.deep.include({ publishedCount: 4 });
      expect(report?.relatedResourceIds).to.include.members(['layout-prod-1', 'agent-prod-1']);
    });

    it('lists a resource once when its own strategy published it as well', () => {
      const report = environmentPublishReport({
        source,
        target,
        results: [
          resultOf(ResourceTypeEnum.LAYOUT, [
            { resourceId: 'brand', resourceName: 'Brand', action: SyncActionEnum.UPDATED },
          ]),
        ],
        publishedIds,
        copiedAlong: [brand],
      });

      expect(report?.details?.published).to.have.length(1);
      expect(report?.details).to.deep.include({ publishedCount: 1 });
    });
  });
});
