import { type Accessor, createEffect, createMemo, createResource, createSignal, onCleanup, onMount } from 'solid-js';
import type {
  ChannelConnectionResponse,
  ConnectionMode,
  DeleteChannelConnectionArgs,
  GenerateConnectOAuthUrlArgs,
  GetChannelConnectionArgs,
} from '../../../channel-connections/types';
import type { Novu } from '../../../novu';
import { useNovu } from '../../context';

/** Whether a connection belongs to this integration. Older Novu APIs don't return the integration, so they count as yes. */
export const isConnectionOnIntegration = (
  connection: ChannelConnectionResponse | null | undefined,
  integrationIdentifier: string
): connection is ChannelConnectionResponse =>
  !!connection && (!connection.integrationIdentifier || connection.integrationIdentifier === integrationIdentifier);

/** The connection a connect component shows: one on its integration, looked up by these names first. */
export type ChannelConnectionLookup = {
  integrationIdentifier: string;
  connectionMode: ConnectionMode;
  /** The name the component was given, or its default names. Empty to go straight to the integration's connection. */
  identifiers: string[];
};

/**
 * The connection that connecting would reuse, so a component shows "connected" exactly when there is one: a connection
 * named in the lookup that is on its integration, else the caller's own connection on that integration (in shared mode,
 * their context's). A named connection on another integration doesn't count.
 */
export async function resolveChannelConnection(
  novu: Novu,
  { integrationIdentifier, connectionMode, identifiers }: ChannelConnectionLookup
): Promise<ChannelConnectionResponse | null> {
  for (const identifier of identifiers) {
    const { data } = await novu.channelConnections.get({ identifier });
    if (isConnectionOnIntegration(data, integrationIdentifier)) {
      return data;
    }
  }

  const { data } = await novu.channelConnections.list({ integrationIdentifier, connectionMode, limit: 1 });

  return data?.[0] ?? null;
}

const isSameLookup = (previous: ChannelConnectionLookup | undefined, next: ChannelConnectionLookup | undefined) =>
  previous === next ||
  (!!previous &&
    !!next &&
    previous.integrationIdentifier === next.integrationIdentifier &&
    previous.connectionMode === next.connectionMode &&
    previous.identifiers.join('\n') === next.identifiers.join('\n'));

/** `lookup` stays undefined until the component knows who is signed in. */
export const useChannelConnection = (lookup: Accessor<ChannelConnectionLookup | undefined>) => {
  const novuAccessor = useNovu();
  const [loading, setLoading] = createSignal(true);
  // Rebuilt whenever anything it reads changes; only a different lookup looks again.
  const currentLookup = createMemo(lookup, undefined, { equals: isSameLookup });

  const [connection, { mutate }] = createResource(currentLookup, async (current) => {
    try {
      return await resolveChannelConnection(novuAccessor(), current);
    } catch {
      return null;
    }
  });

  /** Loads a connection by name, as while an OAuth flow finishes, and shows it once it is on this integration. */
  const findConnection = async (identifier: string): Promise<ChannelConnectionResponse | null> => {
    const integrationIdentifier = currentLookup()?.integrationIdentifier;
    if (!integrationIdentifier) {
      return null;
    }

    const { data } = await novuAccessor().channelConnections.get({ identifier });
    if (!isConnectionOnIntegration(data, integrationIdentifier)) {
      return null;
    }

    mutate(data);

    return data;
  };

  const generateConnectOAuthUrl = async (args: GenerateConnectOAuthUrlArgs) => {
    return novuAccessor().channelConnections.generateConnectOAuthUrl(args);
  };

  const disconnect = async (identifier: string) => {
    setLoading(true);
    const response = await novuAccessor().channelConnections.delete({ identifier });
    if (!response.error) {
      mutate(null);
    }
    setLoading(false);

    return response;
  };

  onMount(() => {
    const currentNovu = novuAccessor();
    // Calls made elsewhere for the connection this component shows keep it in sync.
    const isShown = (identifier: string | undefined) => !!identifier && identifier === connection()?.identifier;

    const cleanupGetPending = currentNovu.on(
      'channel-connection.get.pending',
      ({ args }: { args: GetChannelConnectionArgs }) => {
        if (isShown(args?.identifier)) {
          setLoading(true);
        }
      }
    );

    const cleanupGetResolved = currentNovu.on(
      'channel-connection.get.resolved',
      ({ args, data }: { args: GetChannelConnectionArgs; data?: ChannelConnectionResponse | null }) => {
        const current = currentLookup();
        if (!current || !args) {
          return;
        }

        // Another component finding a connection under one of this component's names, as when it finishes connecting,
        // shows it here too; a lookup that misses only clears the connection this component shows.
        const isLookedFor = isShown(args.identifier) || current.identifiers.includes(args.identifier);
        if (isLookedFor && isConnectionOnIntegration(data, current.integrationIdentifier)) {
          mutate(data);
          setLoading(false);
        } else if (isShown(args.identifier)) {
          mutate(null);
          setLoading(false);
        }
      }
    );

    const cleanupDeletePending = currentNovu.on(
      'channel-connection.delete.pending',
      ({ args }: { args: DeleteChannelConnectionArgs }) => {
        if (isShown(args?.identifier)) {
          setLoading(true);
        }
      }
    );

    const cleanupDeleteResolved = currentNovu.on(
      'channel-connection.delete.resolved',
      ({ args }: { args: DeleteChannelConnectionArgs }) => {
        if (!isShown(args?.identifier)) {
          return;
        }
        mutate(null);
        setLoading(false);
      }
    );

    onCleanup(() => {
      cleanupGetPending();
      cleanupGetResolved();
      cleanupDeletePending();
      cleanupDeleteResolved();
    });
  });

  createEffect(() => {
    setLoading(connection.loading);
  });

  return { connection, loading, findConnection, generateConnectOAuthUrl, disconnect };
};
