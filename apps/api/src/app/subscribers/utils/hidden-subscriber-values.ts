import { BadRequestException } from '@nestjs/common';
import {
  assertNoHiddenValues,
  containsHiddenValue,
  type RedactionRequest,
  restoreHiddenValuesFrom,
} from '@novu/application-generic';
import { DataClassEnum, HIDDEN_VALUE } from '@novu/shared';
import { isEmail } from 'class-validator';

/** A channel as a write names it. Only the provider is matched: telling integrations apart would cost another read. */
type ChannelWrite = { providerId: string; credentials?: object };

/** The stored subscriber as the route's GET use case returns it, read only when there's a `••••••` to restore. */
type LoadStoredSubscriber = () => Promise<{ channels?: ChannelWrite[] }>;

/** The credentials that send a message somewhere: a stored one kept next to a new one could go somewhere new. */
const WEBHOOK_CREDENTIALS = ['webhookUrl', 'channel'] as const;

export const WEBHOOK_CREDENTIALS_REPLACED_WHOLE_MESSAGE =
  "Hidden values in credentials can't be kept next to new ones. Send webhookUrl and channel together.";

/**
 * The subscriber fields a restricted caller sent, with each `••••••` replaced by the stored value, so saving a profile
 * they only saw masked keeps the real values. A channel's credentials are restored from the stored channel of the
 * same provider.
 */
export async function restoreHiddenSubscriberFields<T extends object>(
  request: RedactionRequest,
  body: T,
  loadStored: LoadStoredSubscriber
): Promise<T> {
  const load = once(loadStored);
  // Only the v1 writes carry channels; v2 writes leave them out.
  const { channels } = body as { channels?: ChannelWrite[] };

  for (const channel of channels ?? []) {
    await assertWebhookCredentialsReplacedWhole(request, channel, load);
  }

  return restoreHiddenValuesFrom(request, body, {
    loadStored: async () => {
      const stored = await load();

      return { ...stored, channels: channels?.map((channel) => findStoredChannel(stored, channel)) };
    },
  });
}

/**
 * The restored fields of a PATCH, with the email check its DTO leaves out when the email holds a `••••••`. An email
 * Hide masked is left out of the update: the stored one stays, and one saved before emails were checked can't reach
 * the caller in an error. One that still holds a `••••••` is the caller's own, refused as the DTO refuses any other
 * that isn't an email.
 */
export function withCheckedEmail<T extends { email?: string | null }>(body: T, restored: T): T {
  if (!containsHiddenValue(body.email)) {
    return restored;
  }

  if (!containsHiddenValue(restored.email)) {
    return { ...restored, email: undefined };
  }

  if (!isEmail(restored.email)) {
    throw new BadRequestException(['email must be an email']);
  }

  return restored;
}

/** The same for a credentials write: each `••••••` comes back from the stored channel of that provider. */
export async function restoreHiddenChannelCredentials<T extends ChannelWrite>(
  request: RedactionRequest,
  body: T,
  loadStored: LoadStoredSubscriber
): Promise<T> {
  const load = once(loadStored);

  await assertWebhookCredentialsReplacedWhole(request, body, load);

  return restoreHiddenValuesFrom(request, body, {
    loadStored: async () => findStoredChannel(await load(), body),
  });
}

/**
 * A create that may update an existing subscriber: a restricted caller's `••••••` in it is a 400. Custom data is named
 * whole (`data`, not `data.plan`), because an update replaces it whole: a caller who left out only the masked keys
 * would lose their stored values.
 */
export function assertNoHiddenSubscriberValues(request: RedactionRequest, body: { data?: object | null }): void {
  assertNoHiddenValues(request, { ...body, data: containsHiddenValue(body.data) ? HIDDEN_VALUE : body.data });
}

/**
 * A caller Hide shows credentials masked replaces a webhook's credentials whole: a new `webhookUrl` or `channel` can't
 * keep the other stored one beside it, sent back as `••••••` or left out (the write keeps what it leaves out), or a
 * stored channel name could go to the caller's own URL. Device tokens are restored one by one: a stored token kept
 * next to a new one goes nowhere new.
 */
async function assertWebhookCredentialsReplacedWhole(
  request: RedactionRequest,
  channel: ChannelWrite,
  loadStored: LoadStoredSubscriber
): Promise<void> {
  const policy = request.redactionPolicy;
  if (!policy?.restricted || policy.modes[DataClassEnum.SUBSCRIBER_CREDENTIALS] === 'visible') {
    return;
  }

  const sent: Record<string, unknown> = { ...channel.credentials };
  // The use case keeps the stored value of a credential sent as `null` or left out.
  const keeps = (key: string) => sent[key] === undefined || sent[key] === null || containsHiddenValue(sent[key]);
  const keptKeys = WEBHOOK_CREDENTIALS.filter(keeps);
  if (keptKeys.length === 0 || keptKeys.length === WEBHOOK_CREDENTIALS.length) {
    return;
  }

  // With several stored channels of the provider, any of them may be the one the write keeps.
  const storedCredentials = findStoredChannels(await loadStored(), channel).map(
    (stored): Record<string, unknown> => ({ ...stored.credentials })
  );
  const keptValue = (key: string) => storedCredentials.some((credentials) => hasValue(credentials[key]));
  if (keptKeys.some(keptValue)) {
    throw new BadRequestException(WEBHOOK_CREDENTIALS_REPLACED_WHOLE_MESSAGE);
  }
}

/**
 * The stored channel a write's `••••••` stands for: the only one of that provider. With several, which one the write
 * meant is unclear, so nothing is restored.
 */
function findStoredChannel(stored: { channels?: ChannelWrite[] }, channel: ChannelWrite): ChannelWrite | undefined {
  const candidates = findStoredChannels(stored, channel);

  return candidates.length === 1 ? candidates[0] : undefined;
}

function findStoredChannels(stored: { channels?: ChannelWrite[] }, channel: ChannelWrite): ChannelWrite[] {
  return stored.channels?.filter((storedChannel) => storedChannel.providerId === channel.providerId) ?? [];
}

/** A stored credential that holds something. */
function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

/** The stored subscriber, read at most once whichever guard needs it first. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loaded: Promise<T> | undefined;

  return () => {
    loaded ??= load();

    return loaded;
  };
}
