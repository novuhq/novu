import { type JSX, Match, Switch } from 'solid-js';
import type { SessionState } from '../../../session';
import { useNovu } from '../../context';
import { useLocalization } from '../../context/LocalizationContext';
import { createSignInState } from '../../core/stores/events';
import { cn } from '../../helpers';
import { stripes, stripesBackground } from '../../helpers/stripes';
import { useStyle } from '../../helpers/useStyle';
import { Button } from '../primitives/Button';
import { SubscriberTokenRequiredHint } from './SubscriberTokenRequiredHint';

type Notice = 'none' | 'hidden' | 'failed' | 'subscriberTokenRequired';

const noticeFor = (state: SessionState): Notice => {
  switch (state.kind) {
    case 'active':
    case 'signedOut':
      return 'none';
    case 'signingIn':
      return 'hidden';
    case 'unavailable':
      return 'failed';
    case 'refused':
      return state.error.isDevelopmentMode ? 'subscriberTokenRequired' : 'failed';
    default: {
      const unhandled: never = state;

      return unhandled;
    }
  }
};

/**
 * Shown in place of an empty state: after a failed sign-in a view is empty because nothing could load, not because the
 * subscriber has nothing. "Try again" signs in at once, without waiting for the cooldown. While that sign-in
 * runs, neither notice shows, so the empty one doesn't flash before the list loads. In Development, a refusal for want
 * of a subscriber token tells the developer what to change; end users in Production only see that it failed.
 */
export const SignInFailedNotice = (props: { children: JSX.Element }) => {
  const novu = useNovu();
  const signIn = createSignInState(novu);
  const notice = () => noticeFor(signIn());
  const style = useStyle();
  const { t } = useLocalization();

  const retry = () => (
    <Button
      appearanceKey="signInFailedRetry__button"
      variant="secondary"
      class="nt-relative nt-z-10"
      onClick={() => void novu().signIn()}
      data-localization="signInFailed.retry"
    >
      {t('signInFailed.retry')}
    </Button>
  );

  return (
    <Switch fallback={props.children}>
      <Match when={notice() === 'subscriberTokenRequired'}>
        <div
          class={style({
            key: 'subscriberTokenRequiredNotice',
            className: cn(
              stripes,
              stripesBackground,
              'nt-relative nt-overflow-hidden nt-mx-4 nt--mt-[50px] nt-flex nt-flex-col nt-items-center nt-gap-1.5 nt-rounded-lg nt-p-3 nt-text-xs [&>*]:nt-relative [&>*]:nt-z-10 [&>p:first-child]:nt-text-stripes'
            ),
          })}
          style={{ '--stripes-size': '15px' }}
        >
          <SubscriberTokenRequiredHint withLink />
          {retry()}
        </div>
      </Match>
      <Match when={notice() === 'failed'}>
        <div class={style({ key: 'signInFailedNotice', className: 'nt-flex nt-flex-col nt-items-center nt-gap-2' })}>
          <p data-localization="signInFailed.notice">{t('signInFailed.notice')}</p>
          {retry()}
        </div>
      </Match>
      <Match when={notice() === 'hidden'}>{null}</Match>
    </Switch>
  );
};
