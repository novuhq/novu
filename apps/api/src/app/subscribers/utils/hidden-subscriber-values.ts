import { type RedactionRequest, restoreHiddenValuesFrom } from '@novu/application-generic';

/** A channel as a write names it. Only the provider is matched: telling integrations apart would cost another read. */
type ChannelWrite = { providerId: string };

/** The stored subscriber as the route's GET use case returns it, read only when there's a `••••••` to restore. */
type LoadStoredSubscriber = () => Promise<{ channels?: ChannelWrite[] }>;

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
  return restoreHiddenValuesFrom(request, body, {
    loadStored: async () => {
      const stored = await loadStored();
      // Only the v1 writes carry channels; v2 writes leave them out.
      const { channels } = body as { channels?: ChannelWrite[] };

      return { ...stored, channels: channels?.map((channel) => findStoredChannel(stored, channel)) };
    },
  });
}

/** The same for a credentials write: each `••••••` comes back from the stored channel of that provider. */
export async function restoreHiddenChannelCredentials<T extends ChannelWrite>(
  request: RedactionRequest,
  body: T,
  loadStored: LoadStoredSubscriber
): Promise<T> {
  return restoreHiddenValuesFrom(request, body, {
    loadStored: async () => findStoredChannel(await loadStored(), body),
  });
}

/**
 * The stored channel a write's `••••••` stands for: the only one of that provider. With several, which one the write
 * meant is unclear, so nothing is restored.
 */
function findStoredChannel(stored: { channels?: ChannelWrite[] }, channel: ChannelWrite): ChannelWrite | undefined {
  const candidates = stored.channels?.filter((storedChannel) => storedChannel.providerId === channel.providerId) ?? [];

  return candidates.length === 1 ? candidates[0] : undefined;
}
