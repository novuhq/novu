import { type JSX, Show } from 'solid-js';
import { useNovu } from '../../context';
import { useLocalization } from '../../context/LocalizationContext';
import { createSignInState, isRefusedInDevelopment } from '../../core/stores/events';
import { useStyle } from '../../helpers/useStyle';
import { Key } from '../../icons/Key';
import { Button } from '../primitives/Button';
import { SubscriberTokenRequiredHint } from './SubscriberTokenRequiredHint';

/**
 * In Development, replaces a view's skeleton and empty state when the environment refused a sign-in without a
 * subscriber token. Production keeps `SignInFailedNotice`, so end users only see that it failed.
 */
export const SubscriberTokenRequiredNotice = (props: { children: JSX.Element }) => {
  const novu = useNovu();
  const signIn = createSignInState(novu);
  const style = useStyle();
  const { t } = useLocalization();

  return (
    <Show when={isRefusedInDevelopment(signIn())} fallback={props.children}>
      <div
        class={style({
          key: 'subscriberTokenRequiredNotice',
          className:
            'nt-flex nt-flex-1 nt-flex-col nt-items-center nt-justify-center nt-gap-2 nt-w-full nt-h-full nt-min-h-64 nt-px-8 nt-py-12 nt-text-center nt-text-xs nt-text-foreground-alpha-600 [&>p:first-of-type]:nt-text-sm [&>p:first-of-type]:nt-text-foreground',
        })}
      >
        <span class="nt-mb-1 nt-inline-flex nt-size-9 nt-items-center nt-justify-center nt-rounded-lg nt-text-stripes nt-bg-[oklch(from_var(--nv-color-stripes)_l_c_h_/_0.12)]">
          <Key class="nt-size-4 [&_path]:nt-stroke-current" />
        </span>
        <SubscriberTokenRequiredHint />
        <div class="nt-mt-1 nt-flex nt-items-center nt-gap-3">
          <SubscriberTokenRequiredLink />
          <Button
            appearanceKey="signInFailedRetry__button"
            variant="secondary"
            onClick={() => void novu().signIn()}
            data-localization="signInFailed.retry"
          >
            {t('signInFailed.retry')}
          </Button>
        </div>
      </div>
    </Show>
  );
};

const SubscriberTokenRequiredLink = () => {
  const style = useStyle();
  const { t } = useLocalization();

  return (
    <a
      class={style({ key: 'subscriberTokenRequiredNoticeLink', className: 'nt-underline nt-text-foreground' })}
      href="https://docs.novu.co/platform/inbox/prepare-for-production"
      target="_blank"
      rel="noopener noreferrer"
      data-localization="subscriberTokenRequired.link"
    >
      {t('subscriberTokenRequired.link')}
    </a>
  );
};
