import {
  type DataPrivacyHideOption,
  type DataPrivacyPayloadMode,
  type DataPrivacySettings,
  PermissionsEnum,
} from '@novu/shared';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { RiArrowRightUpLine, RiTerminalFill } from 'react-icons/ri';
import { useLocation } from 'react-router-dom';
import type { DataPrivacySettingsResponse } from '@/api/organization';
import { ConfirmationModal } from '@/components/confirmation-modal';
import { Badge, BadgeIcon } from '@/components/primitives/badge';
import { Button } from '@/components/primitives/button';
import { Root as LinkButtonRoot } from '@/components/primitives/button-link';
import { Checkbox } from '@/components/primitives/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { Switch } from '@/components/primitives/switch';
import { useDataPrivacyGate } from '@/hooks/use-data-privacy-gate';
import { useUpdateDataPrivacySettings } from '@/hooks/use-data-privacy-settings';
import { useHasPermission } from '@/hooks/use-has-permission';
import { Code, DataPrivacyInfo } from './data-privacy-info';
import { DataPrivacySensitiveFields } from './data-privacy-sensitive-fields';
import {
  DATA_PRIVACY_DOCS_URL,
  DATA_PRIVACY_SETTINGS_ANCHOR,
  type DataPrivacyDraft,
  getDataPrivacyForm,
  getSensitiveFieldListBadge,
  isDataPrivacyFormDirty,
} from './data-privacy-settings-utils';
import { DataPrivacyUpsell } from './data-privacy-upsell';

const HIDE_SWITCH_ID = 'data-privacy-hide';
const FILTER_SWITCH_ID = 'data-privacy-filter';

type PayloadFields = Exclude<DataPrivacyPayloadMode, 'off'>;

/**
 * Scrolls the section into view when the URL names it, once it shows: on a fresh visit the flags and the settings that
 * show it may load after the page.
 */
function useScrollToDataPrivacySettings(sectionRef: RefObject<HTMLElement | null>, isShown: boolean) {
  const { hash, key } = useLocation();
  const isNamed = hash === `#${DATA_PRIVACY_SETTINGS_ANCHOR}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` scrolls again when the same link is opened again.
  useEffect(() => {
    if (!isNamed || !isShown) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    return () => cancelAnimationFrame(frame);
  }, [isNamed, isShown, key, sectionRef]);
}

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
          <li>Subscriber data. Hide controls who sees it.</li>
          <li>Messages in your subscribers’ Inbox</li>
          <li>Your providers’ own logs</li>
          <li>Data stored before its word was added</li>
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
      <Switch id={switchId} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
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
      <Checkbox
        id={checkboxId}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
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
          <SelectTrigger size="2xs" className="w-44 shrink-0" aria-label="Payload fields to hide">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" description="Every payload field.">
              All fields
            </SelectItem>
            <SelectItem value="sensitive" description="Only fields that match Sensitive fields.">
              Sensitive fields only
            </SelectItem>
          </SelectContent>
        </Select>
      </HideOptionRow>
      <HideOptionRow
        option="messageContent"
        title="Message content and agent conversations"
        description="Hides rendered messages, agent messages, tool inputs and tool results."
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
 * Hide, Filter and the word list, saved together in one request. Hide and the words wait in a draft for Save changes;
 * turning Filter on or off asks first and saves the whole form, since filtered values can't be recovered. The settings
 * stay read only without the org settings write permission, which every member who can read them holds today.
 */
function DataPrivacySettingsForm({ saved }: { saved: DataPrivacySettingsResponse }) {
  const has = useHasPermission();
  const updateSettings = useUpdateDataPrivacySettings();
  const [draft, setDraft] = useState<DataPrivacyDraft | null>(null);
  // Filter's new value while its confirmation is open; the switch shows it until the save lands or is cancelled.
  const [pendingFilter, setPendingFilter] = useState<boolean | null>(null);
  const canChange = has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE });
  const form = getDataPrivacyForm({ saved, draft, pendingFilter });
  const isDirty = isDataPrivacyFormDirty(draft, saved);
  const disabled = !canChange || updateSettings.isPending;

  const edit = (changes: Partial<DataPrivacyDraft>) =>
    setDraft({ hide: form.hide, sensitiveFields: form.sensitiveFields, ...changes });

  // A failed save keeps the form, and an open confirmation, as they are; the hook shows the error.
  const save = () => {
    updateSettings.mutate(form, {
      onSuccess: () => {
        setDraft(null);
        setPendingFilter(null);
      },
    });
  };

  // Closing the confirmation mid-save would flip the switch back, then the save would flip it again.
  const cancelFilter = (open: boolean) => {
    if (!open && !updateSettings.isPending) {
      setPendingFilter(null);
    }
  };

  return (
    <>
      <div className="bg-bg-white shadow-box-xs flex flex-col rounded-md">
        <SettingRow
          switchId={HIDE_SWITCH_ID}
          title="Hide customer data"
          info={<WhatStaysVisible />}
          description="In Production, Authors and Viewers see ••••••. Owners and Admins see everything. Nothing is deleted."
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
                In Production, sensitive values show as <Code>[filtered]</Code> in the dashboard and API. Inbox messages
                don’t change.
              </>
            }
            checked={form.filter.enabled}
            disabled={disabled}
            onCheckedChange={setPendingFilter}
          />
        </div>
      </div>
      <DataPrivacySensitiveFields
        words={form.sensitiveFields}
        badge={getSensitiveFieldListBadge(form)}
        disabled={disabled}
        onChange={(sensitiveFields) => edit({ sensitiveFields })}
      />
      {canChange && isDirty && (
        <div className="flex justify-end gap-2 px-1 pt-1.5">
          <Button
            variant="secondary"
            mode="outline"
            size="2xs"
            disabled={updateSettings.isPending}
            onClick={() => setDraft(null)}
          >
            Reset
          </Button>
          <Button variant="primary" size="2xs" isLoading={updateSettings.isPending} onClick={save}>
            Save changes
          </Button>
        </div>
      )}
      <ConfirmationModal
        open={pendingFilter === true}
        onOpenChange={cancelFilter}
        onConfirm={save}
        title="Turn on Filter sensitive fields?"
        description={
          <>
            From now on, sensitive values in Production show as <Code>[filtered]</Code> in the dashboard and API after
            delivery. Values filtered while this is on can’t be recovered, even if you turn it off later.
          </>
        }
        confirmButtonText="Turn on and save"
        isLoading={updateSettings.isPending}
      />
      <ConfirmationModal
        open={pendingFilter === false}
        onOpenChange={cancelFilter}
        onConfirm={save}
        title="Turn off Filter sensitive fields?"
        description="New sensitive values will show in the dashboard and API again. Values filtered while this was on stay filtered."
        confirmButtonText="Turn off and save"
        isLoading={updateSettings.isPending}
      />
    </>
  );
}

/**
 * Organization settings for what Authors and Viewers see in Production (Hide) and what Novu keeps (Filter), with the
 * word list both read. Owners and admins of Enterprise organizations with RBAC on get the settings; Cloud plans below
 * Enterprise get what Data privacy offers.
 */
export function DataPrivacySection() {
  const gate = useDataPrivacyGate();
  const sectionRef = useRef<HTMLDivElement>(null);
  const isShown = gate.state !== 'hidden';

  useScrollToDataPrivacySettings(sectionRef, isShown);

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
