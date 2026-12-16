import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import { ISyncedEntity, ISyncResult, publishedIdKey, ResourceTypeEnum, SyncActionEnum } from '../../types/sync.types';
import { environmentPublishReport, MAX_AUDITED_RESOURCES } from './publish-environment-audit';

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
});
