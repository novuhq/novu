import { Injectable } from '@nestjs/common';
import { PinoLogger } from '../../logging';
import { CacheService } from '../cache/cache.service';
import { buildTriggerAttachmentsKey } from '../cache/key-builders';
import { StorageService } from './storage.service';

/*
 * Longer than the longest a step can defer for (SYSTEM_LIMITS.DEFER_DURATION_MS,
 * 180 days). Every count change renews it.
 */
const COUNTER_TTL_SECONDS = 190 * 24 * 60 * 60;

// Only has to outlive redeliveries of one queue message.
const RELEASE_MARKER_TTL_SECONDS = 24 * 60 * 60;

const ADD_SCRIPT = `
  local count = redis.call('incrby', KEYS[1], ARGV[1])
  if count == 0 then
    redis.call('del', KEYS[1])
  else
    redis.call('expire', KEYS[1], ARGV[2])
  end
  return count
`;

export type TriggerAttachmentsRef = {
  organizationId: string;
  environmentId: string;
  transactionId: string;
  // `payload.attachments` of the trigger: customer JSON, so not trusted to have a shape.
  attachments?: unknown;
};

/**
 * A trigger uploads each attachment once and every subscriber it fans out to
 * reads that same stored file, so the files can only be deleted after the last
 * subscriber is done with them.
 *
 * One Redis counter per trigger tracks that. Each subscriber that is done
 * subtracts one, and the fan-out adds the number of subscribers it enqueued
 * once it knows it. The count is therefore negative while the fan-out is still
 * running and reaches exactly zero only when every enqueued subscriber is done.
 * Whoever brings it to zero deletes the files.
 *
 * Every failure (Redis down, a lost update, an expired counter, a subscriber
 * that never reports back) leaves the count off zero, which keeps the files
 * instead of deleting them from under a subscriber that still needs them.
 */
@Injectable()
export class TriggerAttachmentsService {
  constructor(
    private cacheService: CacheService,
    private storageService: StorageService,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /** Called once by the trigger fan-out, with the number of subscribers it enqueued. */
  async addReaders(ref: TriggerAttachmentsRef, count: number): Promise<void> {
    await this.add(ref, count);
  }

  /**
   * Called when an enqueued subscriber is done with the files. Counts once per
   * `readerId`, because the queue may deliver the same message again.
   */
  async releaseReader(ref: TriggerAttachmentsRef, readerId: string): Promise<void> {
    await this.add(ref, -1, readerId);
  }

  private async add(ref: TriggerAttachmentsRef, delta: number, readerId?: string): Promise<void> {
    const storagePaths = getStoragePaths(ref);
    if (storagePaths.length === 0) {
      return;
    }

    try {
      const key = buildTriggerAttachmentsKey({ _environmentId: ref.environmentId, transactionId: ref.transactionId });

      if (readerId) {
        const marker = await this.cacheService.setIfNotExist(`${key}:released:${readerId}`, '1', {
          ttl: RELEASE_MARKER_TTL_SECONDS,
        });
        if (marker !== 'OK') {
          return;
        }
      }

      const remaining = await this.cacheService.eval<number | null>(ADD_SCRIPT, [key], [delta, COUNTER_TTL_SECONDS]);
      if (remaining !== 0) {
        return;
      }

      await Promise.all(storagePaths.map((storagePath) => this.storageService.deleteFile(storagePath)));
    } catch (error: unknown) {
      this.logger.warn(
        { err: error, nv: { transactionId: ref.transactionId } },
        'Failed to update the trigger attachment count, the attachments are kept in storage'
      );
    }
  }
}

/** Only paths under the trigger's own tenant prefix, which is where the API uploads them. */
function getStoragePaths(ref: TriggerAttachmentsRef): string[] {
  if (!Array.isArray(ref.attachments)) {
    return [];
  }

  const tenantPrefix = `${ref.organizationId}/${ref.environmentId}/`;

  return ref.attachments
    .map((attachment) => attachment?.storagePath)
    .filter(
      (storagePath): storagePath is string => typeof storagePath === 'string' && storagePath.startsWith(tenantPrefix)
    );
}
