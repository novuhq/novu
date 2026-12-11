import { useLocalization } from '../../context/LocalizationContext';

export const SubscriberTokenRequiredHint = () => {
  const { t } = useLocalization();

  return (
    <>
      <p class="nt-font-medium" data-localization="subscriberTokenRequired.title">
        {t('subscriberTokenRequired.title')}
      </p>
      <p data-localization="subscriberTokenRequired.description">{t('subscriberTokenRequired.description')}</p>
    </>
  );
};

export const SubscriberTokenRequiredTooltip = () => (
  <div class="nt-flex nt-flex-col nt-gap-1">
    <SubscriberTokenRequiredHint />
  </div>
);
