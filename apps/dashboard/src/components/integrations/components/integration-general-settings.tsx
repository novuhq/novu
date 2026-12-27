import {
  ConfigConfigurationGroup,
  FeatureFlagsKeysEnum,
  IIntegration,
  IProviderConfig,
  PermissionsEnum,
} from '@novu/shared';
import { type ReactNode, useState } from 'react';
import { Control, UseFormSetValue, useWatch } from 'react-hook-form';
import { ConfirmationModal } from '@/components/confirmation-modal';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/primitives/form/form';
import { Input } from '@/components/primitives/input';
import { Separator } from '@/components/primitives/separator';
import { Switch } from '@/components/primitives/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { Protect } from '@/utils/protect';
import { cn } from '@/utils/ui';
import { IntegrationFormData } from '../types';
import { ConfigurationGroup } from './configuration-group';
import { channelNoun } from './utils/helpers';

const PRIMARY_TOOLTIP =
  'Primary integration will be used for all notifications by default, there can be only one primary integration per channel';

type GeneralSettingsProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  mode: 'create' | 'update';
  isReadOnly?: boolean;
  hidePrimarySelector?: boolean;
  /** Why Primary can't be changed; when set, the switch is locked and explains this on hover. */
  disabledPrimaryReason?: string;
  configurations?: ConfigConfigurationGroup[];
  integrationId?: string;
  isDemo?: boolean;
  provider?: IProviderConfig;
  formData?: IntegrationFormData;
  onAutoConfigureSuccess?: (integration: IIntegration) => void;
  /** When set, turning Primary on asks for confirmation and applies it right away instead of on save. */
  onRequestPrimary?: () => void;
  /**
   * `manage` is the integration drawer: toggle rows with descriptions, the conditions row right under them, and the
   * name and identifier side by side. The drawer's section card supplies the border.
   */
  layout?: 'default' | 'manage';
  /** Rendered under the toggles in the `manage` layout, e.g. the integration conditions row. */
  conditions?: ReactNode;
};

function ToggleRow({
  htmlFor,
  title,
  description,
  control,
}: {
  htmlFor: string;
  title: string;
  description: string;
  control: ReactNode;
}) {
  return (
    <FormItem className="flex items-center gap-2 space-y-0 py-1">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <FormLabel htmlFor={htmlFor} className="text-label-sm text-text-strong">
          {title}
        </FormLabel>
        <p className="text-paragraph-xs text-text-sub">{description}</p>
      </div>
      {control}
    </FormItem>
  );
}

export function GeneralSettings({
  control,
  setValue,
  mode,
  isReadOnly,
  hidePrimarySelector,
  disabledPrimaryReason,
  configurations,
  integrationId,
  isDemo,
  provider,
  formData,
  onAutoConfigureSuccess,
  onRequestPrimary,
  layout = 'default',
  conditions,
}: GeneralSettingsProps) {
  const isManage = layout === 'manage';
  const channel = channelNoun(provider?.channel);
  const isInboundWebhooksEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_INBOUND_WEBHOOKS_ENABLED, true);
  const isInboundWebhooksConfigurationEnabled = useFeatureFlag(
    FeatureFlagsKeysEnum.IS_INBOUND_WEBHOOKS_CONFIGURATION_ENABLED,
    false
  );
  const rules = useWatch({ control, name: 'rules' });
  const [showPrimaryConfirm, setShowPrimaryConfirm] = useState(false);

  const activeField = (
    <FormField
      control={control}
      name="active"
      render={({ field }) => {
        const activeSwitch = (
          <FormControl>
            <Switch id={field.name} checked={field.value} onCheckedChange={field.onChange} disabled={isReadOnly} />
          </FormControl>
        );

        return isManage ? (
          <ToggleRow
            htmlFor="active"
            title="Active"
            description="Turn off to stop sending through this integration without removing credentials."
            control={activeSwitch}
          />
        ) : (
          <FormItem className="flex items-center justify-between gap-2">
            <FormLabel
              className="text-xs"
              htmlFor="active"
              tooltip="Disabling an integration will stop sending notifications through it."
            >
              Active Integration
            </FormLabel>
            {activeSwitch}
          </FormItem>
        );
      }}
    />
  );

  const primaryField = !hidePrimarySelector && (
    <FormField
      control={control}
      name="primary"
      render={({ field }) => {
        const primarySwitch = (
          <FormControl>
            <Switch
              id={field.name}
              checked={field.value}
              onCheckedChange={(checked) => {
                if (checked && onRequestPrimary) {
                  onRequestPrimary();

                  return;
                }

                if (checked && rules) {
                  setShowPrimaryConfirm(true);

                  return;
                }

                field.onChange(checked);
              }}
              disabled={!!disabledPrimaryReason || isReadOnly}
            />
          </FormControl>
        );
        const lockablePrimarySwitch = disabledPrimaryReason ? (
          <Tooltip>
            <TooltipTrigger asChild>
              {/* A disabled switch gets no pointer events, so the span carries the hover. */}
              <span className="flex">{primarySwitch}</span>
            </TooltipTrigger>
            <TooltipContent className="max-w-56">{disabledPrimaryReason}</TooltipContent>
          </Tooltip>
        ) : (
          primarySwitch
        );

        return isManage ? (
          <ToggleRow
            htmlFor="primary"
            title="Primary"
            description={`Used for ${channel ? `${channel} ` : ''}steps by default. Only one integration per channel can be primary.`}
            control={lockablePrimarySwitch}
          />
        ) : (
          <FormItem className="flex items-center justify-between gap-2">
            <FormLabel className="text-xs" htmlFor="primary" tooltip={disabledPrimaryReason ?? PRIMARY_TOOLTIP}>
              Primary Integration
            </FormLabel>
            {lockablePrimarySwitch}
          </FormItem>
        );
      }}
    />
  );

  const labelClassName = isManage ? 'text-label-xs text-text-strong' : 'text-xs';

  const nameField = (
    <FormField
      control={control}
      name="name"
      rules={{ required: 'Name is required' }}
      render={({ field }) => (
        <FormItem className={cn(isManage && 'min-w-0 flex-1')}>
          <FormLabel className={labelClassName} htmlFor="name" required={!isManage}>
            {isManage ? 'Provider name' : 'Name'}
          </FormLabel>
          <FormControl>
            <Input id={field.name} {...field} disabled={isReadOnly} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  const identifierField = (
    <FormField
      control={control}
      name="identifier"
      rules={{
        required: 'Identifier is required',
        pattern: {
          value: /^[^\s]+$/,
          message: 'Identifier cannot contain spaces',
        },
      }}
      render={({ field, fieldState }) => (
        <FormItem className={cn(isManage && 'min-w-0 flex-1')}>
          <FormLabel className={labelClassName} htmlFor="identifier" required={!isManage}>
            Identifier
          </FormLabel>
          <FormControl>
            <Input
              id={field.name}
              {...field}
              readOnly={mode === 'update' || isReadOnly}
              hasError={!!fieldState.error}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  return (
    <div
      className={cn(
        'flex flex-col',
        isManage
          ? 'gap-3.5'
          : 'border-neutral-alpha-200 bg-background text-foreground-600 mx-0 mt-0 gap-2 rounded-lg border p-3'
      )}
    >
      {activeField}
      {primaryField}
      {isManage && conditions}

      <Separator />

      {isManage ? (
        <div className="flex items-start gap-3">
          {nameField}
          {identifierField}
        </div>
      ) : (
        <>
          {nameField}
          {identifierField}
        </>
      )}

      {!isDemo &&
        isInboundWebhooksEnabled &&
        isInboundWebhooksConfigurationEnabled &&
        configurations &&
        configurations.length > 0 && (
          <>
            <Separator className={cn(!isManage && 'mt-2')} />

            <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
              {configurations.map((group) => (
                <ConfigurationGroup
                  integrationId={integrationId}
                  key={group.groupType}
                  group={group}
                  control={control}
                  isReadOnly={isReadOnly}
                  provider={provider}
                  formData={formData}
                  onAutoConfigureSuccess={onAutoConfigureSuccess}
                />
              ))}
            </Protect>
          </>
        )}

      <ConfirmationModal
        open={showPrimaryConfirm}
        onOpenChange={setShowPrimaryConfirm}
        onConfirm={() => {
          setValue('rules', null, { shouldDirty: true });
          setValue('primary', true, { shouldDirty: true });
          setShowPrimaryConfirm(false);
        }}
        title="Remove conditions?"
        description="A primary integration cannot have conditions. Making this integration primary will remove its conditions."
        confirmButtonText="Continue"
      />
    </div>
  );
}
