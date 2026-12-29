import { ISyncContext } from '../../../../types/sync.types';

export interface IBaseSyncService<T> {
  /** Copies the resource into the target environment and returns its id there. */
  syncResourceToTarget(context: ISyncContext, resource: T): Promise<string>;
}
