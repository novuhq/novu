import type { CacheService } from '@novu/application-generic';

/**
 * How long the first of the two events Svix sends for turning an endpoint on or off waits for the other: they arrive
 * within milliseconds of each other, or seconds apart when Svix delivers one again.
 */
export const TOGGLE_PAIR_TTL_SECONDS = 10;

type ToggleMark = 'toggle' | 'update';

/**
 * Matches each toggle of an endpoint with the one update Svix sends with it, whichever of the two comes first, so the
 * toggle records one row and an update made right after it is still recorded. The first of the two leaves a mark and
 * the second takes it. Marks are only left and taken with atomic cache operations, as the two messages are often
 * handled side by side.
 */
export class EndpointTogglePairs {
  constructor(private readonly cache: Pick<CacheService, 'get' | 'setIfNotExist' | 'del'>) {}

  /** The toggle's own event: takes the mark its update left, or leaves one for it. */
  async toggle(endpointId: string): Promise<void> {
    if (!(await this.leave(endpointId, 'toggle'))) {
      await this.take(endpointId, 'update');
    }
  }

  /**
   * Whether an update is a toggle's. One that changes nothing the endpoint shows takes the mark a toggle left. One that
   * shows the endpoint turned on or off came before the toggle's event: it leaves a mark for that event, or takes the
   * one the event left meanwhile. Any other update, such as a rotation, isn't a toggle's and leaves the marks as they
   * are, for the update that is.
   */
  async isToggleUpdate(
    endpointId: string,
    { changesNothing, showsToggle }: { changesNothing: boolean; showsToggle: boolean }
  ): Promise<boolean> {
    if (changesNothing && (await this.take(endpointId, 'toggle'))) {
      return true;
    }

    if (!showsToggle) {
      return false;
    }

    if (!(await this.leave(endpointId, 'update'))) {
      await this.take(endpointId, 'toggle');
    }

    return true;
  }

  private async leave(endpointId: string, mark: ToggleMark): Promise<boolean> {
    return Boolean(await this.cache.setIfNotExist(markKey(endpointId), mark, { ttl: TOGGLE_PAIR_TTL_SECONDS }));
  }

  /** Takes the mark when it is this one. Of two messages taking it at once, only the one that deletes it has it. */
  private async take(endpointId: string, mark: ToggleMark): Promise<boolean> {
    return (await this.cache.get(markKey(endpointId))) === mark && (await this.cache.del(markKey(endpointId))) === 1;
  }
}

function markKey(endpointId: string): string {
  return `audit_webhooks:toggle_mark:${endpointId}`;
}
