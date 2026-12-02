import { type Accessor, createEffect, createResource, createSignal, onCleanup, onMount } from 'solid-js';
import type {
  ChannelConnectionResponse,
  DeleteChannelConnectionArgs,
  GenerateConnectOAuthUrlArgs,
  GetChannelConnectionArgs,
} from '../../../channel-connections/types';
import { useNovu } from '../../context';

/** Whether a connection belongs to this integration. Older Novu APIs don't return the integration, so they count as yes. */
export const isConnectionOnIntegration = (
  connection: ChannelConnectionResponse | null | undefined,
  integrationIdentifier: string
): connection is ChannelConnectionResponse =>
  !!connection && (!connection.integrationIdentifier || connection.integrationIdentifier === integrationIdentifier);

/**
 * `integrationIdentifier` scopes the connection to that integration, for providers whose OAuth callback can move a
 * connection between integrations. Without it, a connection found by its identifier counts wherever it belongs.
 */
export const useChannelConnection = (
  connectionIdentifier: Accessor<string | undefined>,
  integrationIdentifier?: Accessor<string>
) => {
  const novuAccessor = useNovu();
  const [loading, setLoading] = createSignal(true);

  const [fetchedConnection, { mutate, refetch }] = createResource(connectionIdentifier, async (identifier) => {
    try {
      const response = await novuAccessor().channelConnections.get({
        identifier,
      });

      return response.data ?? null;
    } catch {
      return null;
    }
  });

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

    const cleanupGetPending = currentNovu.on(
      'channel-connection.get.pending',
      ({ args }: { args: GetChannelConnectionArgs }) => {
        if (!args || args.identifier !== connectionIdentifier()) {
          return;
        }
        setLoading(true);
      }
    );

    const cleanupGetResolved = currentNovu.on(
      'channel-connection.get.resolved',
      ({ args, data }: { args: GetChannelConnectionArgs; data?: ChannelConnectionResponse | null }) => {
        if (!args || args.identifier !== connectionIdentifier()) {
          return;
        }
        mutate(data ?? null);
        setLoading(false);
      }
    );

    const cleanupDeletePending = currentNovu.on(
      'channel-connection.delete.pending',
      ({ args }: { args: DeleteChannelConnectionArgs }) => {
        if (!args || args.identifier !== connectionIdentifier()) {
          return;
        }
        setLoading(true);
      }
    );

    const cleanupDeleteResolved = currentNovu.on(
      'channel-connection.delete.resolved',
      ({ args }: { args: DeleteChannelConnectionArgs }) => {
        if (!args || args.identifier !== connectionIdentifier()) {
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
    setLoading(fetchedConnection.loading);
  });

  // A connection with this identifier on another integration is not this component's to show as connected or to disconnect.
  const connection = () => {
    const current = fetchedConnection();

    return integrationIdentifier && !isConnectionOnIntegration(current, integrationIdentifier()) ? null : current;
  };

  return { connection, loading, mutate, refetch, generateConnectOAuthUrl, disconnect };
};
