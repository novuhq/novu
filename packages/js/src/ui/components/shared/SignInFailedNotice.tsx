import { type JSX, Match, Switch } from 'solid-js';
import { useNovu } from '../../context';
import { useLocalization } from '../../context/LocalizationContext';
import { createSignInState } from '../../core/stores/events';
import { useStyle } from '../../helpers/useStyle';
import { Button } from '../primitives/Button';

/**
 * Shown in place of an empty state: after a failed sign-in a view is empty because nothing could load, not because the
 * subscriber has nothing. "Try again" signs in at once, without waiting for the cooldown. While that sign-in
 * runs, neither notice shows, so the empty one doesn't flash before the list loads.
 */
export const SignInFailedNotice = (props: { children: JSX.Element }) => {
  const novu = useNovu();
  const signIn = createSignInState(novu);
  const style = useStyle();
  const { t } = useLocalization();

  return (
    <Switch fallback={props.children}>
      <Match when={signIn().kind === 'unavailable' || signIn().kind === 'refused'}>
        <div class={style({ key: 'signInFailedNotice', className: 'nt-flex nt-flex-col nt-items-center nt-gap-2' })}>
          <p data-localization="signInFailed.notice">{t('signInFailed.notice')}</p>
          <Button
            appearanceKey="signInFailedRetry__button"
            variant="secondary"
            onClick={() => void novu().signIn()}
            data-localization="signInFailed.retry"
          >
            {t('signInFailed.retry')}
          </Button>
        </div>
      </Match>
      <Match when={signIn().kind === 'signingIn'}>{null}</Match>
    </Switch>
  );
};
