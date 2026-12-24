import { ISyncResult } from '../../../../types/sync.types';

/** Where a failed sync keeps what it finished before failing: a symbol, so logs and responses never show it. */
const PARTIAL_SYNC_RESULT = Symbol('partialSyncResult');

type FailedSync = Error & { [PARTIAL_SYNC_RESULT]?: ISyncResult };

/**
 * Keeps on a sync's error what the sync finished before it failed. That stays in the target environment, so a
 * publish still names it in its audit event.
 */
export function keepPartialSyncResult(error: Error, result: ISyncResult): Error {
  Object.defineProperty(error, PARTIAL_SYNC_RESULT, { value: result, enumerable: false, configurable: true });

  return error;
}

/** What a failed sync finished before it failed, when the sync kept it. */
export function partialSyncResultOf(error: Error): ISyncResult | undefined {
  return (error as FailedSync)[PARTIAL_SYNC_RESULT];
}
