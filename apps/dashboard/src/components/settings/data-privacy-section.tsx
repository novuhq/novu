import type { DataPrivacyHideOption, DataPrivacyPayloadMode, DataPrivacySettings } from '@novu/shared';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useRef, useState } from 'react';
import { RiArrowRightUpLine, RiExpandUpDownLine, RiTerminalFill } from 'react-icons/ri';
import { useBlocker } from 'react-router-dom';
import { COPILOT_RAISED_SURFACE_SHADOW } from '@/components/copilot-web-chat/copilot-web-chat-utils';
import { Badge, BadgeIcon } from '@/components/primitives/badge';
import { Button } from '@/components/primitives/button';
import { Root as LinkButtonRoot } from '@/components/primitives/button-link';
import { Checkbox } from '@/components/primitives/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { Switch } from '@/components/primitives/switch';
import { Tooltip, TooltipTrigger } from '@/components/primitives/tooltip';
import { UnsavedChangesAlertDialog } from '@/components/unsaved-changes-alert-dialog';
import { useAuth } from '@/context/auth/hooks';
import { useBeforeUnload } from '@/hooks/use-before-unload';
import { useCanChangeDataPrivacy, useDataPrivacyGate } from '@/hooks/use-data-privacy-gate';
import { useUpdateDataPrivacySettings } from '@/hooks/use-data-privacy-settings';
import { cn } from '@/utils/ui';
import { DataPrivacyConfirmDialog } from './data-privacy-confirm-dialog';
import { Code, DataPrivacyInfo, DataPrivacyTooltipContent } from './data-privacy-info';
import { DataPrivacySensitiveFields } from './data-privacy-sensitive-fields';
import {
  DATA_PRIVACY_DOCS_URL,
  DATA_PRIVACY_LABEL_13,
  DATA_PRIVACY_SETTINGS_ANCHOR,
  getDataPrivacyForm,
  isDataPrivacyFormDirty,
} from './data-privacy-settings-utils';
import { DataPrivacyUpsell } from './data-privacy-upsell';
import { useScrollToSettingsSection } from './use-scroll-to-settings-section';

const HIDE_SWITCH_ID = 'data-privacy-hide';
const FILTER_SWITCH_ID = 'data-privacy-filter';

type PayloadFields = Exclude<DataPrivacyPayloadMode, 'off'>;

const PAYLOAD_FIELDS_OPTIONS: Record<PayloadFields, { label: string; description: string }> = {
  all: { label: 'All fields', description: 'Every payload field.' },
  sensitive: {
    label: 'Sensitive fields only',
    description: 'Fields whose name matches the list, and values quoted in delay and HTTP body errors.',
  },
};

const HIDE_OPTIONS_TRANSITION = { duration: 0.2, ease: 'easeInOut' } as const;

function WhatStaysVisible() {
  return (
    <DataPrivacyInfo title="What stays visible">
      <InfoItem title="IDs">Subscriber, transaction, topic and context IDs.</InfoItem>
      <InfoItem title="Workflow templates">Subjects, bodies and URLs as your team wrote them.</InfoItem>
      <InfoItem title="Run details">Status, timing and step names.</InfoItem>
    </DataPrivacyInfo>
  );
}

function WhereValuesAreFiltered() {
  return (
    <DataPrivacyInfo title="Where values are filtered">
      <ul className="flex flex-col gap-0.5">
        <li>Trigger payload and API request bodies</li>
        <li>Step results and overrides</li>
        <li>HTTP responses and digests</li>
        <li>Agent tool data</li>
      </ul>
      <div className="border-base flex flex-col gap-0.5 border-t pt-2">
        <span className="text-fg-base leading-4">Not covered</span>
        <ul className="flex flex-col gap-0.5">
          <li>Subscriber details. Use Hide.</li>
          <li>Delivered messages</li>
          <li>Your providers’ own logs</li>
          <li>Workflow runs that started before the field was added</li>
        </ul>
      </div>
    </DataPrivacyInfo>
  );
}

function InfoItem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span className="flex flex-col">
      <span className="text-fg-base leading-4">{title}</span>
      {children}
    </span>
  );
}

/**
 * Says why a control is disabled for members who can't change Data privacy. A disabled control may swallow pointer
 * events, so the control lets them through to a wrapper that takes the hover.
 */
function OwnersAndAdminsOnly({ children }: { children: ReactNode }) {
  const canChange = useCanChangeDataPrivacy();

  if (canChange) {
    return children;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0 [&>*]:pointer-events-none">{children}</span>
      </TooltipTrigger>
      <DataPrivacyTooltipContent side="left">Only Owners and Admins can change this.</DataPrivacyTooltipContent>
    </Tooltip>
  );
}

function SettingRow({
  switchId,
  title,
  info,
  description,
  checked,
  disabled,
  onCheckedChange,
  className,
}: {
  switchId: string;
  title: string;
  info: ReactNode;
  description: ReactNode;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex items-start gap-4 px-4 py-3.5', className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-1">
          <label htmlFor={switchId} className="text-label-medium-plus text-fg-base">
            {title}
          </label>
          {info}
        </span>
        <span className="text-paragraph-xsmall text-fg-subtle leading-[1.4]">{description}</span>
      </div>
      <div className="flex h-5 shrink-0 items-center">
        <OwnersAndAdminsOnly>
          {/* Read only, an on switch keeps its colour, faded, so it still reads as on. */}
          <Switch
            id={switchId}
            checked={checked}
            disabled={disabled}
            onCheckedChange={onCheckedChange}
            className={cn(disabled && 'data-[state=checked]:bg-primary-base! data-[state=checked]:opacity-50')}
          />
        </OwnersAndAdminsOnly>
      </div>
    </div>
  );
}

function HideOptionRow({
  option,
  title,
  description,
  checked,
  disabled,
  onCheckedChange,
  children,
}: {
  option: DataPrivacyHideOption;
  title: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  const checkboxId = `data-privacy-hide-${option}`;

  return (
    <div className="flex items-start gap-2.5 py-2.5">
      <OwnersAndAdminsOnly>
        <Checkbox
          id={checkboxId}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(value) => onCheckedChange(value === true)}
        />
      </OwnersAndAdminsOnly>
      <label htmlFor={checkboxId} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn(DATA_PRIVACY_LABEL_13, 'text-fg-base')}>{title}</span>
        <span className="text-paragraph-xsmall text-fg-subtle leading-[1.6]">{description}</span>
      </label>
      {children}
    </div>
  );
}

/** Hide's three options. Payloads also choose between every field and the fields that match the word list. */
function HideOptions({
  hide,
  disabled,
  onChange,
}: {
  hide: DataPrivacySettings['hide'];
  disabled: boolean;
  onChange: (hide: DataPrivacySettings['hide']) => void;
}) {
  const isPayloadHidden = hide.payload !== 'off';
  const payloadFields: PayloadFields = hide.payload === 'sensitive' ? 'sensitive' : 'all';

  return (
    <div className="flex flex-col px-4">
      <HideOptionRow
        option="payload"
        title="Payloads and step results"
        description="Hides values in trigger payloads, step results, overrides and API request bodies."
        checked={isPayloadHidden}
        disabled={disabled}
        onCheckedChange={(checked) => onChange({ ...hide, payload: checked ? 'all' : 'off' })}
      >
        <Select
          value={payloadFields}
          disabled={disabled || !isPayloadHidden}
          onValueChange={(value) => onChange({ ...hide, payload: value as PayloadFields })}
        >
          <OwnersAndAdminsOnly>
            <SelectTrigger
              size="2xs"
              aria-label="Payload fields to hide"
              className={cn(
                DATA_PRIVACY_LABEL_13,
                'rounded-6 bg-subtle text-fg-base group w-[180px] shrink-0 border-transparent shadow-[0_1px_2px_#0000001f,0_0_0_1px_#00000014]',
                'disabled:border-base disabled:text-fg-muted disabled:opacity-100 disabled:shadow-none'
              )}
              rightIcon={
                <RiExpandUpDownLine className="text-fg-subtle group-disabled:text-fg-disabled size-[15px] shrink-0" />
              }
            >
              <SelectValue>{PAYLOAD_FIELDS_OPTIONS[payloadFields].label}</SelectValue>
            </SelectTrigger>
          </OwnersAndAdminsOnly>
          <SelectContent
            align="end"
            className="rounded-10 border-base bg-base shadow-[0_1px_2px_#0d121a0a,0_12px_28px_#0d121a1a]"
          >
            {(Object.keys(PAYLOAD_FIELDS_OPTIONS) as PayloadFields[]).map((value) => (
              <SelectItem
                key={value}
                value={value}
                textValue={PAYLOAD_FIELDS_OPTIONS[value].label}
                className="rounded-6 hover:bg-subtle focus:bg-subtle data-[state=checked]:bg-subtle px-2.5 py-2 [&>span:first-child]:hidden"
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-label-xsmall-plus text-fg-base">{PAYLOAD_FIELDS_OPTIONS[value].label}</span>
                  <span className="text-paragraph-xsmall text-fg-subtle">
                    {PAYLOAD_FIELDS_OPTIONS[value].description}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </HideOptionRow>
      <HideOptionRow
        option="messageContent"
        title="Message content and agent conversations"
        description="Hides sent messages, agent messages, tool inputs and tool results."
        checked={hide.messageContent}
        disabled={disabled}
        onCheckedChange={(checked) => onChange({ ...hide, messageContent: checked })}
      />
      <HideOptionRow
        option="subscriber"
        title="Subscriber details"
        description="Hides name, email, phone, avatar, custom data and credentials. The subscriber ID stays visible."
        checked={hide.subscriber}
        disabled={disabled}
        onCheckedChange={(checked) => onChange({ ...hide, subscriber: checked })}
      />
    </div>
  );
}

/**
 * Hide, Filter and the word list, saved together with Save changes. Turning Filter away from its saved value asks
 * first, since filtered values can't be recovered; the answer waits in the draft like any other change. Turning it
 * back to its saved value doesn't ask. Leaving the page with unsaved changes asks first. Members without the org
 * settings write permission see the settings read only.
 */
function DataPrivacySettingsForm({ saved }: { saved: DataPrivacySettings }) {
  const isReadOnly = !useCanChangeDataPrivacy();
  const updateSettings = useUpdateDataPrivacySettings();
  const [draft, setDraft] = useState<DataPrivacySettings | null>(null);
  // Filter's new value while its confirmation is open; the switch shows it until it's confirmed or cancelled.
  const [pendingFilter, setPendingFilter] = useState<boolean | null>(null);
  const form = getDataPrivacyForm({ saved, draft, pendingFilter });
  const isDirty = isDataPrivacyFormDirty(draft, saved);
  const disabled = isReadOnly || updateSettings.isPending;
  const shouldReduceMotion = useReducedMotion();

  useBeforeUnload(isDirty);
  // Only leaving the page: the Organization tab's own hash routes keep the form mounted.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => isDirty && currentLocation.pathname !== nextLocation.pathname
  );

  const edit = (changes: Partial<DataPrivacySettings>) => setDraft({ ...form, ...changes });

  const changeFilter = (enabled: boolean) => {
    if (enabled === saved.filter.enabled) {
      edit({ filter: { enabled } });
    } else {
      setPendingFilter(enabled);
    }
  };

  // The form already shows the pending value, so confirming keeps it.
  const confirmFilter = () => {
    setDraft(form);
    setPendingFilter(null);
  };

  const cancelFilter = () => setPendingFilter(null);

  // A failed save keeps the draft; the hook shows the error.
  const save = () => {
    updateSettings.mutate(form, { onSuccess: () => setDraft(null) });
  };

  return (
    <>
      <div className={cn('bg-base flex flex-col rounded-md', COPILOT_RAISED_SURFACE_SHADOW)}>
        <div className="pb-1.5">
          <SettingRow
            switchId={HIDE_SWITCH_ID}
            title="Hide customer data"
            info={<WhatStaysVisible />}
            description="Authors and Viewers see ••••••. Owners and Admins see everything."
            checked={form.hide.enabled}
            disabled={disabled}
            onCheckedChange={(enabled) => edit({ hide: { ...form.hide, enabled } })}
            className="pb-2"
          />
          <AnimatePresence initial={false}>
            {form.hide.enabled && (
              <motion.div
                key="hide-options"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={shouldReduceMotion ? { duration: 0 } : HIDE_OPTIONS_TRANSITION}
                className="overflow-hidden"
              >
                <HideOptions hide={form.hide} disabled={disabled} onChange={(hide) => edit({ hide })} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="border-neutral-100 border-t">
          <SettingRow
            switchId={FILTER_SWITCH_ID}
            title="Filter sensitive fields"
            info={<WhereValuesAreFiltered />}
            description={
              <>
                Once a workflow run finishes, values in sensitive fields become <Code>[filtered]</Code> for everyone.
                Can’t be undone.
              </>
            }
            checked={form.filter.enabled}
            disabled={disabled}
            onCheckedChange={changeFilter}
          />
        </div>
      </div>
      <DataPrivacySensitiveFields
        settings={form}
        isReadOnly={isReadOnly}
        disabled={updateSettings.isPending}
        onChange={(sensitiveFields) => edit({ sensitiveFields })}
      />
      {!isReadOnly && (
        <div className="flex justify-end gap-2 px-1 py-1.5">
          <Button
            variant="secondary"
            mode="outline"
            size="2xs"
            className={cn(DATA_PRIVACY_LABEL_13, 'rounded-6 text-fg-base')}
            disabled={!isDirty || updateSettings.isPending}
            onClick={() => setDraft(null)}
          >
            Reset
          </Button>
          <Button
            variant="primary"
            mode="gradient"
            size="2xs"
            // The gradient variant's disabled look keeps its gradient image; clear it like the other disabled buttons.
            className={cn(DATA_PRIVACY_LABEL_13, 'rounded-6 after:rounded-6 [&:disabled:not(.loading)]:bg-none')}
            disabled={!isDirty}
            isLoading={updateSettings.isPending}
            onClick={save}
          >
            Save changes
          </Button>
        </div>
      )}
      <UnsavedChangesAlertDialog
        show={blocker.state === 'blocked'}
        description="You have unsaved changes to the Data privacy settings. They’ll be lost if you leave this page."
        onCancel={() => blocker.reset?.()}
        onProceed={() => blocker.proceed?.()}
      />
      <DataPrivacyConfirmDialog
        open={pendingFilter === true}
        onCancel={cancelFilter}
        onConfirm={confirmFilter}
        returnFocusId={FILTER_SWITCH_ID}
        title="Turn on Filter sensitive fields?"
        description={
          form.sensitiveFields.length === 0 ? (
            'Nothing is filtered until you add a sensitive field. Filtering can’t be undone.'
          ) : (
            <>
              Once a workflow run finishes, values in sensitive fields become <Code>[filtered]</Code> for everyone,
              Owners included. Those workflow runs can’t be resent. This can’t be undone.
            </>
          )
        }
        confirmButtonText="Turn on"
      />
      <DataPrivacyConfirmDialog
        open={pendingFilter === false}
        onCancel={cancelFilter}
        onConfirm={confirmFilter}
        returnFocusId={FILTER_SWITCH_ID}
        title="Turn off Filter sensitive fields?"
        description={
          <>
            Values already filtered stay <Code>[filtered]</Code>. New workflow runs keep their values.
          </>
        }
        confirmButtonText="Turn off"
      />
    </>
  );
}

/**
 * Organization settings for what Authors and Viewers see in Production (Hide) and what Novu keeps (Filter), with the
 * word list both read. Every member of an Enterprise organization with RBAC on sees the settings, which only Owners and
 * Admins change; Cloud plans below Enterprise get what Data privacy offers.
 */
export function DataPrivacySection() {
  const gate = useDataPrivacyGate();
  const { currentOrganization } = useAuth();
  const sectionRef = useRef<HTMLDivElement>(null);
  const isShown = gate.state !== 'hidden';

  useScrollToSettingsSection(DATA_PRIVACY_SETTINGS_ANCHOR, sectionRef, isShown);

  if (!isShown) {
    return null;
  }

  return (
    <div id={DATA_PRIVACY_SETTINGS_ANCHOR} ref={sectionRef} className="scroll-mt-4">
      <div className="border-neutral-0 bg-subtle flex flex-col gap-0.5 rounded-[10px] border p-1">
        <div className="flex items-center gap-2 px-1 py-1">
          <span className="font-code text-code-label-xsmall-plus text-fg-subtle uppercase">Data privacy</span>
          <Badge color="purple" variant="lighter" size="md" className="rounded-md pr-1.5">
            <BadgeIcon as={RiTerminalFill} />
            Production
          </Badge>
          {gate.state === 'open' && (
            <LinkButtonRoot asChild variant="black" size="sm" className="text-label-xsmall-plus ml-auto gap-0.5">
              <a href={DATA_PRIVACY_DOCS_URL} target="_blank" rel="noopener noreferrer">
                Learn more
                <RiArrowRightUpLine className="text-fg-subtle size-3 shrink-0 opacity-75" />
              </a>
            </LinkButtonRoot>
          )}
        </div>
        {/* Keyed by organization, so switching organizations drops the other one's unsaved changes. */}
        {gate.state === 'open' ? (
          <DataPrivacySettingsForm key={currentOrganization?._id} saved={gate.settings} />
        ) : (
          <DataPrivacyUpsell />
        )}
      </div>
    </div>
  );
}
