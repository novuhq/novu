import { Injectable } from '@nestjs/common';
import { PinoLogger } from '@novu/application-generic';

import { IUserInfo, ResourceTypeEnum } from '../../../types/sync.types';
import { AgentComparatorAdapter } from '../adapters/agent-comparator.adapter';
import { AgentRepositoryAdapter, SyncableAgent } from '../adapters/agent-repository.adapter';
import { BaseDiffOperation } from '../base/operations/base-diff.operation';

@Injectable()
export class AgentDiffOperation extends BaseDiffOperation<SyncableAgent> {
  constructor(
    protected logger: PinoLogger,
    protected repositoryAdapter: AgentRepositoryAdapter,
    protected comparatorAdapter: AgentComparatorAdapter
  ) {
    super(logger, repositoryAdapter, comparatorAdapter);
  }

  protected getResourceType(): ResourceTypeEnum {
    return ResourceTypeEnum.AGENT;
  }

  protected getResourceName(resource: SyncableAgent): string {
    return resource.name || resource.identifier;
  }

  protected extractUpdatedByInfo(_resource: SyncableAgent): IUserInfo | null {
    return null;
  }

  protected extractUpdatedAtInfo(resource: SyncableAgent): string | null {
    return resource.updatedAt ?? null;
  }
}
