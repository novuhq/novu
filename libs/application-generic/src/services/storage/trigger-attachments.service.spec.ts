import { PinoLogger } from '../../logging';
import { CacheService } from '../cache/cache.service';
import { StorageService } from './storage.service';
import { TriggerAttachmentsService } from './trigger-attachments.service';

const STORAGE_PATH = 'organization-id/environment-id/random-id/logo.png';

/** In-memory stand-in for the Redis counter script and the release markers. */
function buildCache() {
  const counters = new Map<string, number>();
  const markers = new Set<string>();

  return {
    counters,
    eval: vi.fn(async (_script: string, [key]: string[], [delta]: number[]) => {
      const count = (counters.get(key) ?? 0) + delta;
      if (count === 0) {
        counters.delete(key);
      } else {
        counters.set(key, count);
      }

      return count;
    }),
    setIfNotExist: vi.fn(async (key: string) => {
      if (markers.has(key)) {
        return null;
      }
      markers.add(key);

      return 'OK';
    }),
  };
}

describe('TriggerAttachmentsService', () => {
  const ref = {
    organizationId: 'organization-id',
    environmentId: 'environment-id',
    transactionId: 'transaction-id',
    attachments: [{ name: 'logo.png', mime: 'image/png', storagePath: STORAGE_PATH }],
  };

  let cache: ReturnType<typeof buildCache>;
  let deleteFile: ReturnType<typeof vi.fn>;
  let logger: { setContext: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };
  let service: TriggerAttachmentsService;

  beforeEach(() => {
    cache = buildCache();
    deleteFile = vi.fn().mockResolvedValue(undefined);
    logger = { setContext: vi.fn(), warn: vi.fn() };
    service = new TriggerAttachmentsService(
      cache as unknown as CacheService,
      { deleteFile } as unknown as StorageService,
      logger as unknown as PinoLogger
    );
  });

  it('deletes the files only after the last subscriber is done', async () => {
    await service.addReaders(ref, 2);

    await service.releaseReader(ref, 'notification:a');
    expect(deleteFile).not.toHaveBeenCalled();

    await service.releaseReader(ref, 'notification:b');
    expect(deleteFile).toHaveBeenCalledTimes(1);
    expect(deleteFile).toHaveBeenCalledWith(STORAGE_PATH);
    expect(cache.counters.size).toBe(0);
  });

  it('keeps the files while the fan-out is still enqueuing subscribers', async () => {
    // The first subscriber finishes before the fan-out has reported its total.
    await service.releaseReader(ref, 'notification:a');
    expect(deleteFile).not.toHaveBeenCalled();

    await service.addReaders(ref, 2);
    expect(deleteFile).not.toHaveBeenCalled();

    await service.releaseReader(ref, 'notification:b');
    expect(deleteFile).toHaveBeenCalledTimes(1);
  });

  it('deletes the files from the fan-out when every subscriber finished before it', async () => {
    await service.releaseReader(ref, 'notification:a');
    await service.addReaders(ref, 1);

    expect(deleteFile).toHaveBeenCalledWith(STORAGE_PATH);
  });

  it('deletes the files when the fan-out enqueued no subscribers', async () => {
    await service.addReaders(ref, 0);

    expect(deleteFile).toHaveBeenCalledWith(STORAGE_PATH);
  });

  it('counts a redelivered subscriber only once', async () => {
    await service.addReaders(ref, 2);

    await service.releaseReader(ref, 'notification:a');
    await service.releaseReader(ref, 'notification:a');

    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('keeps the files when the fan-out never reported its total', async () => {
    await service.releaseReader(ref, 'notification:a');
    await service.releaseReader(ref, 'notification:b');

    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('keeps the files and does not throw when the cache fails', async () => {
    cache.eval.mockRejectedValueOnce(new Error('connection lost'));
    await service.addReaders(ref, 1);

    await expect(service.releaseReader(ref, 'notification:a')).resolves.toBeUndefined();
    expect(deleteFile).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('keeps the files when the cache client is unavailable', async () => {
    cache.eval.mockResolvedValue(undefined as never);
    cache.setIfNotExist.mockResolvedValue(undefined as never);

    await service.addReaders(ref, 1);
    await service.releaseReader(ref, 'notification:a');

    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('does not throw when deleting a file fails', async () => {
    deleteFile.mockRejectedValue(new Error('storage is unavailable'));

    await expect(service.addReaders(ref, 0)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('never deletes a path outside the trigger tenant prefix', async () => {
    const foreign = { ...ref, attachments: [{ storagePath: 'other-organization/other-environment/random-id/a.pdf' }] };

    await service.addReaders(foreign, 0);

    expect(cache.eval).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('does nothing for a trigger without stored attachments', async () => {
    const withoutAttachments = { ...ref, attachments: undefined };

    await service.addReaders(withoutAttachments, 3);
    await service.releaseReader(withoutAttachments, 'notification:a');

    expect(cache.eval).not.toHaveBeenCalled();
    expect(cache.setIfNotExist).not.toHaveBeenCalled();
  });
});
