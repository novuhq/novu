import {
  assertHiddenValuesRestored,
  containsHiddenValue,
  type RedactableValue,
  type RedactionRequest,
  restoreHiddenValues,
} from '@novu/application-generic';
import { SubscriberEntity, SubscriberRepository } from '@novu/dal';
import type { IChannelSettings } from '@novu/shared';

type SubscriberScope = { environmentId: string; organizationId: string; subscriberId: string };

/** The one repository read the guards make. */
type StoredSubscribers = Pick<SubscriberRepository, 'findOne'>;

/** A channel as a write names it: the provider, and the integration when the write says which one. */
type ChannelWrite = { providerId: string };

/**
 * Whether a caller Hide restricts sent back a `••••••` they got from a response. Callers who see every value never
 * get one, so their writes pass through untouched and without a read.
 */
function sentHiddenValues(request: RedactionRequest, body: unknown): boolean {
  return request.redactionPolicy?.restricted === true && containsHiddenValue(body);
}

/** A create holds nothing to restore a `••••••` from, so a restricted caller's create with one is refused. */
export function assertNoHiddenValues(request: RedactionRequest, body: RedactableValue): void {
  if (sentHiddenValues(request, body)) {
    assertHiddenValuesRestored(restoreHiddenValues(body, undefined));
  }
}

/**
 * The subscriber fields a restricted caller sent, with each `••••••` replaced by the stored value, so saving a profile
 * they only saw masked keeps the real values. A channel's credentials are restored from the stored channel of the
 * same provider. A `••••••` with nothing stored behind it is refused with a 400.
 */
export async function restoreHiddenSubscriberFields<T extends object>(
  request: RedactionRequest,
  body: T,
  subscriberRepository: StoredSubscribers,
  scope: SubscriberScope
): Promise<T> {
  if (!sentHiddenValues(request, body)) {
    return body;
  }

  const stored = await findStoredSubscriber(subscriberRepository, scope);
  // Only the v1 writes carry channels; v2 writes leave them out.
  const { channels } = body as { channels?: ChannelWrite[] };
  const storedFields = stored && {
    ...stored,
    channels: channels?.map((channel) => findStoredChannel(stored, channel)),
  };

  return assertHiddenValuesRestored(restoreHiddenValues(body as RedactableValue, storedFields)) as T;
}

/** The same for a credentials write: each `••••••` comes back from the stored channel of that provider. */
export async function restoreHiddenChannelCredentials<T extends ChannelWrite>(
  request: RedactionRequest,
  body: T,
  subscriberRepository: StoredSubscribers,
  scope: SubscriberScope
): Promise<T> {
  if (!sentHiddenValues(request, body)) {
    return body;
  }

  const stored = await findStoredSubscriber(subscriberRepository, scope);

  return assertHiddenValuesRestored(
    restoreHiddenValues(body as RedactableValue, stored && findStoredChannel(stored, body))
  ) as T;
}

async function findStoredSubscriber(
  subscriberRepository: StoredSubscribers,
  { environmentId, organizationId, subscriberId }: SubscriberScope
): Promise<SubscriberEntity | null> {
  return subscriberRepository.findOne({ _environmentId: environmentId, _organizationId: organizationId, subscriberId });
}

/**
 * The stored channel a write's `••••••` stands for: the only one of that provider. With several, which one the write
 * meant is unclear, so nothing is restored.
 */
function findStoredChannel(stored: SubscriberEntity, channel: ChannelWrite): IChannelSettings | undefined {
  const candidates = stored.channels?.filter((storedChannel) => storedChannel.providerId === channel.providerId) ?? [];

  return candidates.length === 1 ? candidates[0] : undefined;
}
