import { type DataPrivacyHideOption, type DataPrivacyPayloadMode, type DataPrivacySettings } from '@novu/shared';
import { type ReactNode, useRef, useState } from 'react';
import { RiArrowRightUpLine, RiTerminalFill } from 'react-icons/ri';
import { useBlocker } from 'react-router-dom';
import { ConfirmationModal } from '@/components/confirmation-modal';
import { Badge, BadgeIcon } from '@/components/primitives/badge';
import { Button } from '@/components/primitives/button';
import { Root as LinkButtonRoot } from '@/components/primitives/button-link';
import { Checkbox } from '@/components/primitives/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { Switch } from '@/components/primitives/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { UnsavedChangesAlertDialog } from '@/components/unsaved-changes-alert-dialog';
import { useBeforeUnload } from '@/hooks/use-before-unload';
import { useCanChangeDataPrivacy, useDataPrivacyGate } from '@/hooks/use-data-privacy-gate';
import { useUpdateDataPrivacySettings } from '@/hooks/use-data-privacy-settings';
import { Code, DataPrivacyInfo } from './data-privacy-info';
import { DataPrivacySensitiveFields } from './data-privacy-sensitive-fields';
import {
  DATA_PRIVACY_DOCS_URL,
  DATA_PRIVACY_SETTINGS_ANCHOR,
  getDataPrivacyForm,
  isDataPrivacyFormDirty,
} from './data-privacy-settings-utils';
import { DataPrivacyUpsell } from './data-privacy-upsell';
import { useScrollToSettingsSection } from './use-scroll-to-settings-section';

const HIDE_SWITCH_ID = 'data-privacy-hide';
const FILTER_SWITCH_ID = 'data-privacy-filter';

type PayloadFields = Exclude<DataPrivacyPayloadMode, 'off'>;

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
      <div className="border-stroke-soft flex flex-col gap-0.5 border-t pt-2">
        <span className="text-label-xs text-text-strong">Not covered</span>
        <ul className="flex flex-col gap-0.5">
          <li>Subscriber details. Use Hide.</li>
          <li>Delivered messages</li>
          <li>Your providers’ own logs</li>
          <li>Workflow runs that finished before the field was added</li>
        </ul>
      </div>
    </DataPrivacyInfo>
  );
}

function InfoItem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span className="flex flex-col">
      <span className="text-text-strong">{title}</span>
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
      <TooltipContent variant="light" side="left" className="text-paragraph-xs text-text-strong">
        Only Owners and Admins can change this.
      </TooltipContent>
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
}: {
  switchId: string;
  title: string;
  info: ReactNode;
  description: ReactNode;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-4 px-4 py-3.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-1">
          <label htmlFor={switchId} className="text-label-sm text-text-strong">
            {title}
          </label>
          {info}
        </span>
        <span className="text-paragraph-xs text-text-soft">{description}</span>
      </div>
      <OwnersAndAdminsOnly>
        <Switch id={switchId} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
      </OwnersAndAdminsOnly>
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
        <span className="text-label-sm text-text-strong">{title}</span>
        <span className="text-paragraph-xs text-text-soft">{description}</span>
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
    <div className="flex flex-col px-4 pb-2">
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
            <SelectTrigger size="2xs" className="w-44 shrink-0" aria-label="Payload fields to hide">
              <SelectValue />
            </SelectTrigger>
          </OwnersAndAdminsOnly>
          <SelectContent>
            <SelectItem value="all" description="Every payload field.">
              All fields
            </SelectItem>
            <SelectItem value="sensitive" description="Only fields whose name matches the list.">
              Sensitive fields only
            </SelectItem>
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
      <div className="bg-bg-white shadow-box-xs flex flex-col rounded-md">
        <SettingRow
          switchId={HIDE_SWITCH_ID}
          title="Hide customer data"
          info={<WhatStaysVisible />}
          description="Authors and Viewers see ••••••. Owners and Admins see everything."
          checked={form.hide.enabled}
          disabled={disabled}
          onCheckedChange={(enabled) => edit({ hide: { ...form.hide, enabled } })}
        />
        {form.hide.enabled && <HideOptions hide={form.hide} disabled={disabled} onChange={(hide) => edit({ hide })} />}
        <div className="border-stroke-soft border-t">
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
        <div className="flex justify-end gap-2 px-1 pt-1.5">
          <Button
            variant="secondary"
            mode="outline"
            size="2xs"
            disabled={!isDirty || updateSettings.isPending}
            onClick={() => setDraft(null)}
          >
            Reset
          </Button>
          <Button variant="primary" size="2xs" disabled={!isDirty} isLoading={updateSettings.isPending} onClick={save}>
            Save changes
          </Button>
        </div>
      )}
      <UnsavedChangesAlertDialog
        show={blocker.state === 'blocked'}
        description="You have unsaved changes to the Data privacy settings. They'll be lost if you leave this page."
        onCancel={() => blocker.reset?.()}
        onProceed={() => blocker.proceed?.()}
      />
      <ConfirmationModal
        open={pendingFilter === true}
        onOpenChange={cancelFilter}
        onConfirm={confirmFilter}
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
      <ConfirmationModal
        open={pendingFilter === false}
        onOpenChange={cancelFilter}
        onConfirm={confirmFilter}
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
  const sectionRef = useRef<HTMLDivElement>(null);
  const isShown = gate.state !== 'hidden';

  useScrollToSettingsSection(DATA_PRIVACY_SETTINGS_ANCHOR, sectionRef, isShown);

  if (!isShown) {
    return null;
  }

  return (
    <div id={DATA_PRIVACY_SETTINGS_ANCHOR} ref={sectionRef} className="scroll-mt-4">
      <div className="border-stroke-white bg-bg-weak flex flex-col rounded-[10px] border p-1">
        <div className="flex items-center gap-2 px-1 py-1.5">
          <span className="font-code text-code-xs text-text-sub uppercase">Data privacy</span>
          <Badge color="purple" variant="lighter" size="md" className="rounded-md">
            <BadgeIcon as={RiTerminalFill} />
            Production
          </Badge>
          {gate.state === 'open' && (
            <LinkButtonRoot asChild variant="black" size="sm" className="text-label-xs ml-auto">
              <a href={DATA_PRIVACY_DOCS_URL} target="_blank" rel="noopener noreferrer">
                Learn more
                <RiArrowRightUpLine className="text-icon-sub size-3.5 shrink-0" />
              </a>
            </LinkButtonRoot>
          )}
        </div>
        {gate.state === 'open' ? <DataPrivacySettingsForm saved={gate.settings} /> : <DataPrivacyUpsell />}
      </div>
    </div>
  );
}
