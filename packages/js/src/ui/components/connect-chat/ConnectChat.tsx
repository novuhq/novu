import { Show } from 'solid-js';
import type { ConnectionMode } from '../../../channel-connections/types';
import type { Context } from '../../../types';
import { useChannelConnection } from '../../api/hooks/useChannelConnection';
import { useConnectContext } from '../../helpers/useConnectContext';
import { useStyle } from '../../helpers/useStyle';
import { Loader } from '../../icons/Loader';
import { Button, Motion } from '../primitives';
import { Tooltip } from '../primitives/Tooltip';
import { MissingSharedContextHint } from '../shared/MissingSharedContextHint';

export type ConnectChatProps = {
  integrationIdentifier: string;
  connectionIdentifier?: string;
  subscriberId?: string;
  /**
   * Ignored with a token source (`tokenEndpoint`/`getToken`), with a console warning: the token decides the
   * context.
   * @deprecated Sign in with subscriber tokens and set `context` on `NovuProvider` instead; the connection then uses
   * the session's context. See https://docs.novu.co/platform/subscriber-tokens/migrate-from-hmac
   */
  context?: Context;
  scope?: string[];
  connectionMode?: ConnectionMode;
  onConnectSuccess?: (connectionIdentifier: string) => void;
  onConnectError?: (error: unknown) => void;
  onDisconnectSuccess?: () => void;
  onDisconnectError?: (error: unknown) => void;
};

export const ConnectChat = (props: ConnectChatProps) => {
  const style = useStyle();
  const { identity, connectionMode, subscriberId, context, isMisconfigured, isSigningIn, ensureSignedIn } =
    useConnectContext('ConnectChat', props, {
      onError: (error) => props.onConnectError?.(error),
    });
  const {
    connection,
    loading: connectionLoading,
    generateConnectOAuthUrl: connect,
    disconnect,
  } = useChannelConnection(() => props.connectionIdentifier);

  const loading = () => isSigningIn() || connectionLoading();
  const isConnected = () => !!connection();

  const handleDisconnect = async () => {
    const identifier = connection()?.identifier;
    if (!identifier) return;

    const result = await disconnect(identifier);
    if (result.error) {
      props.onDisconnectError?.(result.error);
    } else {
      props.onDisconnectSuccess?.();
    }
  };

  const handleConnect = async () => {
    if (!ensureSignedIn()) return;
    const mode = connectionMode();
    const resolvedSubscriberId = mode === 'subscriber' ? subscriberId() : undefined;

    const result = await connect({
      integrationIdentifier: props.integrationIdentifier,
      connectionIdentifier: props.connectionIdentifier,
      subscriberId: resolvedSubscriberId,
      context: context(),
      scope: props.scope,
      connectionMode: mode,
    });

    if (result.error) {
      props.onConnectError?.(result.error);
    } else if (result.data?.url) {
      window.open(result.data.url, '_blank', 'noopener,noreferrer');
      if (props.connectionIdentifier) {
        props.onConnectSuccess?.(props.connectionIdentifier);
      }
    }
  };

  const handleClick = () => (isConnected() ? handleDisconnect() : handleConnect());

  const buttonContent = () => (
    <span
      class={style({
        key: 'connectChatButtonContainer',
        className: 'nt-relative nt-overflow-hidden nt-inline-flex nt-items-center nt-justify-center nt-gap-1',
      })}
    >
      <Motion.span
        initial={{ opacity: 1 }}
        animate={{ opacity: loading() ? 0 : 1 }}
        transition={{ easing: 'ease-in-out', duration: 0.2 }}
        class="nt-inline-flex nt-items-center"
      >
        <span
          class={style({
            key: 'connectChatButtonLabel',
            className: '[line-height:16px]',
          })}
        >
          {isConnected() ? 'Disconnect' : 'Connect'}
        </span>
      </Motion.span>
      <Motion.span
        initial={{ opacity: 1 }}
        animate={{ opacity: loading() ? 1 : 0 }}
        transition={{ easing: 'ease-in-out', duration: 0.2 }}
        class="nt-absolute nt-left-0 nt-inline-flex nt-items-center"
      >
        <Loader class="nt-text-foreground-alpha-600 nt-size-3.5 nt-animate-spin" />
      </Motion.span>
    </span>
  );

  return (
    <div
      class={style({
        key: 'connectChatContainer',
        className: 'nt-flex nt-items-center nt-gap-2',
      })}
    >
      <Show
        when={!isMisconfigured()}
        fallback={
          <Tooltip.Root>
            <Tooltip.Trigger
              asChild={(triggerProps) => (
                <Button
                  class={style({
                    key: 'connectChatButton',
                    className: 'nt-transition-[width] nt-duration-800 nt-will-change-[width] !nt-pointer-events-auto',
                  })}
                  variant="secondary"
                  disabled={true}
                  {...triggerProps}
                >
                  {buttonContent()}
                </Button>
              )}
            />
            <Tooltip.Content
              class={style({
                key: 'connectChatMisconfiguredTooltip',
                className:
                  'nt-bg-foreground nt-p-2 nt-shadow-tooltip nt-rounded-lg nt-text-background nt-text-xs nt-max-w-[220px]',
              })}
            >
              <MissingSharedContextHint component="ConnectChat" kind={identity().kind} />
            </Tooltip.Content>
          </Tooltip.Root>
        }
      >
        <Button
          class={style({
            key: 'connectChatButton',
            className: 'nt-transition-[width] nt-duration-800 nt-will-change-[width]',
          })}
          variant="secondary"
          onClick={handleClick}
          disabled={loading()}
        >
          {buttonContent()}
        </Button>
      </Show>
    </div>
  );
};
