import { useState } from 'react';
import { RiAddLine, RiCheckLine, RiCloseLine, RiDeleteBin2Line } from 'react-icons/ri';
import type { ChannelEndpointPayload } from '@/api/channel-endpoints';
import { Button } from '@/components/primitives/button';
import { DeleteButton } from '@/components/primitives/delete-button';
import { EditButton } from '@/components/primitives/edit-button';
import { Input } from '@/components/primitives/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { useIsRestrictedInProduction } from '@/hooks/use-is-restricted-in-production';
import { cn } from '@/utils/ui';
import { generateUUID } from '@/utils/uuid';
import { CREDENTIAL_CARD_CLASS, CREDENTIAL_FIELD_LABEL_CLASS } from './credential-fields';
import { getCredentialDisplayValue, getSavedSecret } from './credential-masking';
import { CredentialValueInput } from './credential-value-input';

type ToolWebhookPayload = {
  url: string;
  headers?: Record<string, string>;
  method?: 'POST' | 'PUT' | 'PATCH';
};

type HeaderRow = {
  /** Stable React key, so a row keeps its own Replace state when another row is removed. */
  id: string;
  key: string;
  value: string;
  /** The mask the API returned for the stored header value, when it did. */
  savedValue?: string;
};

type ToolWebhookDraft = {
  url: string;
  /** The mask the API returned for the stored URL, when it did. */
  savedUrl?: string;
  /** Empty string inherits the integration default method. */
  method: string;
  headerRows: HeaderRow[];
};

const HTTP_METHODS = ['POST', 'PUT', 'PATCH'] as const;
const NO_METHOD_OVERRIDE = '__default__';

function payloadToDraft(payload: Partial<ToolWebhookPayload>): ToolWebhookDraft {
  return {
    url: payload.url ?? '',
    savedUrl: getSavedSecret(payload.url),
    method: payload.method ?? '',
    headerRows: Object.entries(payload.headers ?? {}).map(([key, value]) => ({
      id: generateUUID(),
      key,
      value,
      savedValue: getSavedSecret(value),
    })),
  };
}

function draftToPayload(draft: ToolWebhookDraft): ToolWebhookPayload {
  const headerEntries = draft.headerRows.filter((row) => row.key.trim().length > 0);
  const headers = headerEntries.reduce<Record<string, string>>((acc, row) => {
    acc[row.key.trim()] = row.value;

    return acc;
  }, {});

  return {
    url: draft.url.trim(),
    ...(draft.method ? { method: draft.method as ToolWebhookPayload['method'] } : {}),
    ...(headerEntries.length > 0 ? { headers } : {}),
  };
}

type ToolWebhookFieldsetProps = {
  draft: ToolWebhookDraft;
  onChange: (next: ToolWebhookDraft) => void;
  showError: boolean;
  disabled?: boolean;
};

function ToolWebhookFieldset({ draft, onChange, showError, disabled }: ToolWebhookFieldsetProps) {
  const handleAddHeader = () =>
    onChange({ ...draft, headerRows: [...draft.headerRows, { id: generateUUID(), key: '', value: '' }] });

  const handleRemoveHeader = (index: number) =>
    onChange({ ...draft, headerRows: draft.headerRows.filter((_, rowIndex) => rowIndex !== index) });

  const handleHeaderChange = (index: number, field: 'key' | 'value', value: string) =>
    onChange({
      ...draft,
      headerRows: draft.headerRows.map((row, rowIndex) => (rowIndex === index ? { ...row, [field]: value } : row)),
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <span className={CREDENTIAL_FIELD_LABEL_CLASS}>URL</span>
        <CredentialValueInput
          label="URL"
          placeholder="https://example.com/webhook"
          value={draft.url}
          savedValue={draft.savedUrl}
          hasError={showError}
          autoFocus
          disabled={disabled}
          onChange={(url) => onChange({ ...draft, url })}
        />
        {showError && <span className="text-error-base text-2xs">URL is required</span>}
      </div>

      <div className="flex flex-col gap-1">
        <span className={CREDENTIAL_FIELD_LABEL_CLASS}>Method (optional)</span>
        <Select
          value={draft.method || NO_METHOD_OVERRIDE}
          onValueChange={(value) => onChange({ ...draft, method: value === NO_METHOD_OVERRIDE ? '' : value })}
          disabled={disabled}
        >
          <SelectTrigger className="h-7 text-paragraph-xsmall">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_METHOD_OVERRIDE}>Use integration default</SelectItem>
            {HTTP_METHODS.map((method) => (
              <SelectItem key={method} value={method}>
                {method}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <span className={CREDENTIAL_FIELD_LABEL_CLASS}>Headers</span>
        {draft.headerRows.map((row, index) => (
          <div key={row.id} className="flex items-center gap-1">
            <Input
              size="2xs"
              className="w-[120px] shrink-0 font-mono"
              placeholder="Key"
              value={row.key}
              // The API keeps a saved value under its header name, so that name stays; to rename, delete and re-add.
              disabled={disabled || !!row.savedValue}
              onChange={(event) => handleHeaderChange(index, 'key', event.target.value)}
            />
            <CredentialValueInput
              label={row.key ? `${row.key} header value` : 'Header value'}
              placeholder="Value"
              className="min-w-0 flex-1"
              savedClassName="w-full min-w-0"
              value={row.value}
              savedValue={row.savedValue}
              disabled={disabled}
              optional
              onChange={(value) => handleHeaderChange(index, 'value', value)}
            />
            {!disabled && (
              <Button
                type="button"
                variant="error"
                mode="ghost"
                size="2xs"
                className="border ml-0! h-7 w-7 shrink-0 border-neutral-200"
                leadingIcon={RiDeleteBin2Line}
                onClick={() => handleRemoveHeader(index)}
                aria-label="Delete header"
              />
            )}
          </div>
        ))}
        {!disabled && (
          <Button
            type="button"
            variant="secondary"
            mode="ghost"
            size="2xs"
            className="w-fit gap-1 px-1 text-xs text-fg-subtle"
            onClick={handleAddHeader}
          >
            <RiAddLine className="size-3.5" />
            Add header
          </Button>
        )}
      </div>
    </div>
  );
}

type ToolWebhookFormActionsProps = {
  isSaving: boolean;
  onSave: () => void;
  onCancel: () => void;
};

function ToolWebhookFormActions({ isSaving, onSave, onCancel }: ToolWebhookFormActionsProps) {
  return (
    <div className="flex items-center justify-end gap-1">
      <button
        type="button"
        aria-label="Cancel"
        disabled={isSaving}
        onClick={onCancel}
        className="text-error-base hover:bg-error-base/10 inline-flex size-6 shrink-0 cursor-pointer select-none items-center justify-center rounded-full outline-hidden transition duration-200 ease-out disabled:pointer-events-none disabled:opacity-50"
      >
        <RiCloseLine className="size-4" />
      </button>
      <button
        type="button"
        aria-label="Save"
        disabled={isSaving}
        onClick={onSave}
        className="text-success hover:bg-success/10 inline-flex size-6 shrink-0 cursor-pointer select-none items-center justify-center rounded-full outline-hidden transition duration-200 ease-out disabled:pointer-events-none disabled:opacity-50"
      >
        <RiCheckLine className="size-4" />
      </button>
    </div>
  );
}

type ToolWebhookCredentialFormEditorProps = {
  onSave: (payload: ChannelEndpointPayload) => Promise<boolean>;
  onCancel: () => void;
  /** Called after a successful save. Defaults to `onCancel` when omitted. */
  onSaved?: () => void;
};

export function ToolWebhookCredentialFormEditor({ onSave, onCancel, onSaved }: ToolWebhookCredentialFormEditorProps) {
  const [draft, setDraft] = useState<ToolWebhookDraft>({ url: '', method: '', headerRows: [] });
  const [showError, setShowError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    if (draft.url.trim().length === 0) {
      setShowError(true);

      return;
    }

    setIsSaving(true);
    const succeeded = await onSave(draftToPayload(draft) as ChannelEndpointPayload);
    setIsSaving(false);

    if (succeeded) {
      (onSaved ?? onCancel)();
    }
  };

  return (
    <div className={CREDENTIAL_CARD_CLASS}>
      <ToolWebhookFieldset draft={draft} onChange={setDraft} showError={showError} disabled={isSaving} />
      <ToolWebhookFormActions isSaving={isSaving} onSave={handleSave} onCancel={onCancel} />
    </div>
  );
}

type ToolWebhookCredentialFormRowProps = {
  payload: ChannelEndpointPayload;
  ariaEntity: string;
  readOnly: boolean;
  valuesVisible?: boolean;
  onSave: (payload: ChannelEndpointPayload) => Promise<boolean>;
  onDelete: () => void;
};

export function ToolWebhookCredentialFormRow({
  payload,
  ariaEntity,
  readOnly,
  valuesVisible = false,
  onSave,
  onDelete,
}: ToolWebhookCredentialFormRowProps) {
  // The webhook also receives the headers saved on the integration, so the API refuses this member's change.
  const isEditRestricted = useIsRestrictedInProduction();
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<ToolWebhookDraft>({ url: '', method: '', headerRows: [] });
  const [showError, setShowError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const webhookPayload = payload as Partial<ToolWebhookPayload>;
  const headerEntries = Object.entries(webhookPayload.headers ?? {});

  const handleEdit = () => {
    setDraft(payloadToDraft(webhookPayload));
    setIsEditing(true);
  };

  const handleCancel = () => {
    setShowError(false);
    setIsEditing(false);
  };

  const handleSave = async () => {
    if (draft.url.trim().length === 0) {
      setShowError(true);

      return;
    }

    setIsSaving(true);
    const succeeded = await onSave(draftToPayload(draft) as ChannelEndpointPayload);
    setIsSaving(false);

    if (succeeded) {
      setIsEditing(false);
    }
  };

  if (isEditing) {
    return (
      <div className={CREDENTIAL_CARD_CLASS}>
        <ToolWebhookFieldset draft={draft} onChange={setDraft} showError={showError} disabled={isSaving} />
        <ToolWebhookFormActions isSaving={isSaving} onSave={handleSave} onCancel={handleCancel} />
      </div>
    );
  }

  return (
    <div className={CREDENTIAL_CARD_CLASS}>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={CREDENTIAL_FIELD_LABEL_CLASS}>URL</span>
          <span className="text-paragraph-xsmall font-mono text-fg-subtle truncate px-0.5">
            {webhookPayload.url || '-'}
          </span>
        </div>
        {!readOnly && (
          <div className="flex shrink-0 items-center gap-1">
            <EditButton
              size="2xs"
              className={cn('p-0.5 hover:bg-transparent', isEditRestricted && 'cursor-not-allowed opacity-50')}
              aria-label={`Edit ${ariaEntity}`}
              // Not `disabled`, which would keep the tooltip from showing.
              aria-disabled={isEditRestricted}
              tooltip={
                isEditRestricted ? 'Only Owners and Admins can add or change tool webhooks in Production.' : 'Edit'
              }
              onClick={isEditRestricted ? undefined : handleEdit}
            />
            <DeleteButton
              size="2xs"
              className="p-0.5 hover:bg-transparent"
              aria-label={`Delete ${ariaEntity}`}
              onClick={onDelete}
            />
          </div>
        )}
      </div>
      {webhookPayload.method && (
        <div className="flex flex-col gap-1">
          <span className={CREDENTIAL_FIELD_LABEL_CLASS}>Method</span>
          <span className="text-paragraph-xsmall font-mono text-fg-subtle px-0.5">{webhookPayload.method}</span>
        </div>
      )}
      {headerEntries.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className={CREDENTIAL_FIELD_LABEL_CLASS}>Headers</span>
          {headerEntries.map(([key, value]) => (
            <div key={key} className="flex items-center gap-1 px-0.5 text-paragraph-xsmall font-mono text-fg-subtle">
              <span className="w-[120px] shrink-0 truncate">{key}</span>
              <span className="min-w-0 flex-1 truncate">{getCredentialDisplayValue(value, valuesVisible)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
