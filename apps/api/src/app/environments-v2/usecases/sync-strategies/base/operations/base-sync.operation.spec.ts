import { PinoLogger } from '@novu/application-generic';
import { expect } from 'chai';
import sinon from 'sinon';
import { ISyncContext, ResourceTypeEnum, SyncActionEnum } from '../../../../types/sync.types';
import { IBaseComparator } from '../interfaces/base-comparator.interface';
import { IBaseRepositoryService } from '../interfaces/base-repository.interface';
import { BaseSyncOperation } from './base-sync.operation';

type Resource = { _id: string; identifier: string; name: string };

const DEVELOPMENT_ID = 'development-id';
const PRODUCTION_ID = 'production-id';

class LayoutLikeSyncOperation extends BaseSyncOperation<Resource> {
  protected getResourceType(): ResourceTypeEnum {
    return ResourceTypeEnum.LAYOUT;
  }

  protected getResourceName(resource: Resource): string {
    return resource.name;
  }
}

describe('BaseSyncOperation.pendingChangesFor', () => {
  const development: Resource[] = [
    { _id: 'dev-new', identifier: 'new-layout', name: 'New' },
    { _id: 'dev-changed', identifier: 'changed-layout', name: 'Changed, renamed' },
    { _id: 'dev-same', identifier: 'same-layout', name: 'Same' },
  ];
  const production: Resource[] = [
    { _id: 'prod-changed', identifier: 'changed-layout', name: 'Changed' },
    { _id: 'prod-same', identifier: 'same-layout', name: 'Same' },
  ];

  let fetchSyncableResources: sinon.SinonStub;
  let operation: LayoutLikeSyncOperation;

  function context(overrides: Partial<ISyncContext> = {}): ISyncContext {
    return {
      sourceEnvironmentId: DEVELOPMENT_ID,
      targetEnvironmentId: PRODUCTION_ID,
      user: { _id: 'user-id', organizationId: 'org-id', environmentId: DEVELOPMENT_ID },
      options: { dryRun: false, batchSize: 100 },
      ...overrides,
    } as unknown as ISyncContext;
  }

  beforeEach(() => {
    fetchSyncableResources = sinon
      .stub()
      .callsFake(async (environmentId: string) => (environmentId === DEVELOPMENT_ID ? development : production));
    const repositoryService: IBaseRepositoryService<Resource> = {
      fetchSyncableResources,
      createResourceMap: (resources) => new Map(resources.map((resource) => [resource.identifier, resource])),
      getResourceIdentifier: (resource) => resource.identifier,
    };
    const comparator: IBaseComparator<Resource> = {
      compareResources: async (source, target) => ({
        resourceChanges:
          source.name === target.name ? null : { previous: { name: target.name }, new: { name: source.name } },
      }),
    };
    operation = new LayoutLikeSyncOperation(
      sinon.createStubInstance(PinoLogger) as unknown as PinoLogger,
      repositoryService,
      {} as never,
      {} as never,
      comparator
    );
  });

  afterEach(() => sinon.restore());

  it('answers what publishing would create or update, named by identifier or by id in the source, and leaves out the unchanged', async () => {
    const changes = await operation.pendingChangesFor(context(), ['new-layout', 'dev-changed', 'same-layout']);

    expect(changes).to.deep.equal([
      {
        resourceType: ResourceTypeEnum.LAYOUT,
        resourceId: 'new-layout',
        resourceName: 'New',
        action: SyncActionEnum.CREATED,
        sourceId: 'dev-new',
      },
      {
        resourceType: ResourceTypeEnum.LAYOUT,
        resourceId: 'changed-layout',
        resourceName: 'Changed, renamed',
        action: SyncActionEnum.UPDATED,
        sourceId: 'dev-changed',
      },
    ]);
  });

  it('answers about the asked parts whatever a selective publish took in', async () => {
    const selective = context({
      options: {
        dryRun: false,
        batchSize: 100,
        resources: [{ resourceType: ResourceTypeEnum.WORKFLOW, resourceId: 'welcome' }],
      },
    } as Partial<ISyncContext>);

    const changes = await operation.pendingChangesFor(selective, ['new-layout']);

    expect(changes.map((change) => change.resourceId)).to.deep.equal(['new-layout']);
  });

  it('fetches both environments once per publish, however many parts it checks', async () => {
    const publish = context();

    await operation.pendingChangesFor(publish, ['new-layout']);
    await operation.pendingChangesFor(publish, ['changed-layout']);
    expect(fetchSyncableResources.callCount).to.equal(2);

    await operation.pendingChangesFor(context(), ['new-layout']);
    expect(fetchSyncableResources.callCount).to.equal(4);
  });

  it('fetches again for the next check when a fetch failed', async () => {
    const publish = context();
    fetchSyncableResources.onFirstCall().rejects(new Error('Mongo timed out'));

    const error = await operation.pendingChangesFor(publish, ['new-layout']).catch((caught: unknown) => caught);
    const changes = await operation.pendingChangesFor(publish, ['new-layout']);

    expect(error).to.be.instanceOf(Error);
    expect(changes.map((change) => change.resourceId)).to.deep.equal(['new-layout']);
  });
});
