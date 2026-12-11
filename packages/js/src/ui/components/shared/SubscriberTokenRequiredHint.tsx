import { Show } from 'solid-js';
import { useLocalization } from '../../context/LocalizationContext';
import { useStyle } from '../../helpers/useStyle';

const SUBSCRIBER_TOKENS_DOCS_URL = 'https://docs.novu.co/platform/inbox/prepare-for-production';

export const SubscriberTokenRequiredHint = (props: { withLink: boolean }) => {
  const style = useStyle();
  const { t } = useLocalization();

  return (
    <>
      <p class="nt-font-medium" data-localization="subscriberTokenRequired.title">
        {t('subscriberTokenRequired.title')}
      </p>
      <p data-localization="subscriberTokenRequired.description">{t('subscriberTokenRequired.description')}</p>
      <Show when={props.withLink}>
        <a
          class={style({ key: 'subscriberTokenRequiredNoticeLink', className: 'nt-underline' })}
          href={SUBSCRIBER_TOKENS_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-localization="subscriberTokenRequired.link"
        >
          {t('subscriberTokenRequired.link')}
        </a>
      </Show>
    </>
  );
};

export const SubscriberTokenRequiredTooltip = () => (
  <div class="nt-flex nt-flex-col nt-gap-1">
    <SubscriberTokenRequiredHint withLink={false} />
  </div>
);
