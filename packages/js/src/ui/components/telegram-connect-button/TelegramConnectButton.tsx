import { createSignal, onCleanup, Show } from 'solid-js';
import type { Context } from '../../../types';
import { useTelegramConnection } from '../../api/hooks/useTelegramConnection';
import { useNovu } from '../../context';
import { createIdentitySwitchEffect } from '../../core/stores/events';
import { ConnectBlockHint } from '../../helpers/ConnectBlockHint';
import { useConnectContext } from '../../helpers/useConnectContext';
import { useStyle } from '../../helpers/useStyle';
import { CheckCircleFill } from '../../icons/CheckCircleFill';
import { Loader } from '../../icons/Loader';
import { TelegramColored } from '../../icons/TelegramColored';
import type { ChannelConnectButtonAppearanceCallback } from '../../types';
import { Button, Motion } from '../primitives';
import { BlockedButton } from '../shared/BlockedButton';
import { IconRendererWrapper } from '../shared/IconRendererWrapper';

export type TelegramConnectButtonProps = {
  integrationIdentifier: string;
  subscriberId?: string;
  /**
   * Context bound to the Telegram endpoint at link time. Falls back to the
   * `context` configured on `NovuProvider`. Ignored with a token source (`tokenEndpoint`/`getToken`), with a
   * console warning: the token decides the context.
   * @deprecated Sign in with subscriber tokens and set `context` on `NovuProvider` instead; the connection then uses
   * the session's context. See https://docs.novu.co/platform/subscriber-tokens/migrate-from-hmac
   */
  context?: Context;
  /**
   * HMAC-SHA256 of the canonicalized `context`, signed with the tenant environment
   * secret key (the same "Inbox with context" signing). Required when connecting
   * with HMAC validation enabled and the current session did not already verify
   * the context. Must be minted by an authenticated backend — never computed in
   * the browser.
   * Ignored with a token source (`tokenEndpoint`/`getToken`), with a console warning: the token's context is
   * already verified.
   * @deprecated Sign in with subscriber tokens (`tokenEndpoint` or `getToken` on `NovuProvider`) instead; the token
   * signs the context. See https://docs.novu.co/platform/subscriber-tokens/migrate-from-hmac
   */
  contextHash?: string;
  onConnectSuccess?: (endpointIdentifier: string) => void;
  onConnectError?: (error: unknown) => void;
  onDisconnectSuccess?: () => void;
  onDisconnectError?: (error: unknown) => void;
  connectLabel?: string;
  connectedLabel?: string;
};

const TELEGRAM_PROVIDER_ID = 'telegram';
const POLL_INTERVAL_MS = 2500;
const POLL_TIMEOUT_MS = 120_000;

export const TelegramConnectButton = (props: TelegramConnectButtonProps) => {
  const style = useStyle();
  const novuAccessor = useNovu();
  const integrationIdentifier = () => props.integrationIdentifier;
  const { identity, subscriberId, context, contextHash, blockedBy, isSigningIn, ensureSignedIn } = useConnectContext(
    'TelegramConnectButton',
    props,
    { onError: (error) => props.onConnectError?.(error) }
  );

  const { endpoint, loading, disconnect, mutate, link } = useTelegramConnection(() => {
    const id = subscriberId();

    return integrationIdentifier() && id !== undefined
      ? { integrationIdentifier: integrationIdentifier(), subscriberId: id || undefined }
      : undefined;
  });

  const [actionLoading, setActionLoading] = createSignal(false);

  const isConnected = () => !!endpoint();
  const isLoading = () => loading() || actionLoading();

  const intervalIdRef: { current: ReturnType<typeof setInterval> | null } = { current: null };

  const stopPolling = () => {
    if (intervalIdRef.current !== null) {
      clearInterval(intervalIdRef.current);
      intervalIdRef.current = null;
    }
  };

  onCleanup(stopPolling);

  // A connect started by the user before a sign-out or a switch must not finish as the next one.
  const begin = createIdentitySwitchEffect(novuAccessor, {
    reset: () => {
      stopPolling();
      setActionLoading(false);
    },
    refetch: () => {},
  });

  const startPolling = (isCurrent: () => boolean) => {
    stopPolling();

    const startedAt = Date.now();
    // `setInterval` does not serialize async callbacks: if a `list()` call outlives POLL_INTERVAL_MS,
    // a second tick fires while the first is still awaiting. This one-shot guard ensures only the
    // first callback to find the endpoint (or hit the timeout) runs the success/error side-effects.
    let committed = false;

    intervalIdRef.current = setInterval(async () => {
      if (committed) {
        return;
      }

      try {
        const response = await novuAccessor().channelEndpoints.list({
          integrationIdentifier: integrationIdentifier(),
          providerId: TELEGRAM_PROVIDER_ID,
          subscriberId: subscriberId(),
          limit: 1,
        });

        if (committed || !isCurrent()) {
          return;
        }

        const found = response.data?.[0];
        if (found) {
          committed = true;
          stopPolling();
          setActionLoading(false);
          mutate(found);
          props.onConnectSuccess?.(found.identifier);

          return;
        }
      } catch {
        // ignore transient errors during polling
      }

      if (committed) {
        return;
      }

      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        committed = true;
        stopPolling();
        setActionLoading(false);
        props.onConnectError?.(new Error('Telegram connection timed out. Please try again.'));
      }
    }, POLL_INTERVAL_MS);
  };

  const handleDisconnect = async () => {
    const identifier = endpoint()?.identifier;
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
    setActionLoading(true);
    const isCurrent = begin();

    const result = await link({
      integrationIdentifier: integrationIdentifier(),
      context: context(),
      contextHash: contextHash(),
    });
    if (!isCurrent()) {
      return;
    }

    if (result.error) {
      setActionLoading(false);
      props.onConnectError?.(result.error);

      return;
    }

    if (result.data?.url) {
      window.open(result.data.url, '_blank', 'noopener,noreferrer');
      startPolling(isCurrent);
    } else {
      setActionLoading(false);
      props.onConnectError?.(new Error('Telegram link URL was not returned. Please try again.'));
    }
  };

  const handleClick = () => (isConnected() ? handleDisconnect() : handleConnect());

  const buttonContent = () => (
    <span
      class={style({
        key: 'channelConnectButtonInner',
        className: 'nt-relative nt-overflow-hidden nt-inline-flex nt-items-center nt-justify-center nt-gap-1',
        context: { connected: isConnected() } satisfies Parameters<
          ChannelConnectButtonAppearanceCallback['channelConnectButtonInner']
        >[0],
      })}
    >
      <Motion.span
        initial={{ opacity: 1 }}
        animate={{ opacity: actionLoading() ? 0 : 1 }}
        transition={{ easing: 'ease-in-out', duration: 0.2 }}
        class="nt-inline-flex nt-items-center nt-gap-1"
      >
        {isConnected() ? (
          <IconRendererWrapper
            iconKey="channelConnected"
            class={style({
              key: 'channelConnectButtonIcon',
              className:
                'nt-inline-flex nt-items-center nt-justify-center nt-size-4 nt-shrink-0 nt-rounded-full nt-bg-white nt-shadow-[0_1px_2px_0_rgba(10,13,20,0.03)]',
              iconKey: 'channelConnected',
              context: { connected: true } satisfies Parameters<
                ChannelConnectButtonAppearanceCallback['channelConnectButtonIcon']
              >[0],
            })}
            fallback={
              <span
                class={style({
                  key: 'channelConnectButtonIcon',
                  className:
                    'nt-inline-flex nt-items-center nt-justify-center nt-size-4 nt-shrink-0 nt-rounded-full nt-bg-white nt-shadow-[0_1px_2px_0_rgba(10,13,20,0.03)]',
                  iconKey: 'channelConnected',
                  context: { connected: true } satisfies Parameters<
                    ChannelConnectButtonAppearanceCallback['channelConnectButtonIcon']
                  >[0],
                })}
              >
                <CheckCircleFill class="nt-size-full" />
              </span>
            }
          />
        ) : (
          <IconRendererWrapper
            iconKey="channelConnect"
            class={style({
              key: 'channelConnectButtonIcon',
              className: 'nt-size-4 nt-shrink-0',
              iconKey: 'channelConnect',
              context: { connected: false } satisfies Parameters<
                ChannelConnectButtonAppearanceCallback['channelConnectButtonIcon']
              >[0],
            })}
            fallback={
              <TelegramColored
                class={style({
                  key: 'channelConnectButtonIcon',
                  className: 'nt-size-4 nt-shrink-0',
                  iconKey: 'channelConnect',
                  context: { connected: false } satisfies Parameters<
                    ChannelConnectButtonAppearanceCallback['channelConnectButtonIcon']
                  >[0],
                })}
              />
            }
          />
        )}
        <span
          class={style({
            key: 'channelConnectButtonLabel',
            className: '[line-height:16px]',
            context: { connected: isConnected() } satisfies Parameters<
              ChannelConnectButtonAppearanceCallback['channelConnectButtonLabel']
            >[0],
          })}
        >
          {isConnected()
            ? (props.connectedLabel ?? 'Connected to Telegram')
            : (props.connectLabel ?? 'Connect Telegram')}
        </span>
      </Motion.span>
      <Motion.span
        initial={{ opacity: 0 }}
        animate={{ opacity: actionLoading() ? 1 : 0 }}
        transition={{ easing: 'ease-in-out', duration: 0.2 }}
        class="nt-absolute nt-left-0 nt-inline-flex nt-items-center"
      >
        <Loader class="nt-text-foreground-alpha-600 nt-size-3.5 nt-animate-spin" />
      </Motion.span>
    </span>
  );

  return (
    <Show
      when={!loading() && !isSigningIn()}
      fallback={<Loader class="nt-text-foreground-alpha-600 nt-size-4 nt-animate-spin" />}
    >
      <div
        class={style({
          key: 'channelConnectButtonContainer',
          className: 'nt-flex nt-items-center nt-gap-2',
          context: { connected: isConnected() } satisfies Parameters<
            ChannelConnectButtonAppearanceCallback['channelConnectButtonContainer']
          >[0],
        })}
      >
        <Show
          when={blockedBy()}
          fallback={
            <Button
              class={style({
                key: 'channelConnectButton',
                className: 'nt-transition-[width] nt-duration-800 nt-will-change-[width]',
                context: { connected: isConnected() } satisfies Parameters<
                  ChannelConnectButtonAppearanceCallback['channelConnectButton']
                >[0],
              })}
              variant="secondary"
              onClick={handleClick}
              disabled={isLoading()}
            >
              {buttonContent()}
            </Button>
          }
        >
          {(block) => (
            <BlockedButton
              hint={<ConnectBlockHint block={block()} component="TelegramConnectButton" kind={identity().kind} />}
              button={(triggerProps) => (
                <Button
                  class={style({
                    key: 'channelConnectButton',
                    className: 'nt-transition-[width] nt-duration-800 nt-will-change-[width] !nt-pointer-events-auto',
                    context: { connected: false } satisfies Parameters<
                      ChannelConnectButtonAppearanceCallback['channelConnectButton']
                    >[0],
                  })}
                  variant="secondary"
                  aria-disabled={true}
                  {...triggerProps}
                >
                  {buttonContent()}
                </Button>
              )}
              appearanceKey="channelConnectButtonMisconfiguredTooltip"
            />
          )}
        </Show>
      </div>
    </Show>
  );
};
