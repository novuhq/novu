import { CredentialsKeyEnum, type IConfigCredential } from '@novu/shared';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { RiCheckboxCircleFill, RiErrorWarningFill, RiInformationFill } from 'react-icons/ri';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/primitives/form/form';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { cn } from '@/utils/ui';
import type { IntegrationFormData } from '../types';
import { CredentialSection } from './credential-section';

const FROM_FIELD = `credentials.${CredentialsKeyEnum.From}` as const;
const SENDER_NAME_FIELD = `credentials.${CredentialsKeyEnum.SenderName}` as const;
/** The option that switches from the list to typing the address. */
const TYPE_ADDRESS_VALUE = '__type_address__';

export type Sender = { email: string; name?: string };

function describeSender(sender: Sender) {
  return sender.name ? `${sender.name} <${sender.email}>` : sender.email;
}

type SenderPickerFieldsProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  fromCredential: IConfigCredential;
  isReadOnly?: boolean;
  /** Whether the lookup answered: the senders belong to that answer, and a new answer may replace a picked one. */
  isDone: boolean;
  /** Changes with every answer, which is when a sender may be picked. */
  answerKey: unknown;
  senders: Sender[];
  /** What the provider said about the key, above the field. */
  status: ReactNode;
  /** Under the list: where its addresses come from. */
  listHint: string;
  /** The link back from a typed address to the list. */
  pickLabel: string;
  /** Where the user finds the senders they may use in the provider. */
  sendersLink: { url: string; label: string };
};

/**
 * The From address, with the senders the provider says the key may send from. Picking one fills the From address
 * and, when the provider knows it, the sender name. Without any, the address is typed, with a link to the senders.
 */
export function SenderPickerFields({
  control,
  setValue,
  fromCredential,
  isReadOnly,
  isDone,
  answerKey,
  senders,
  status,
  listHint,
  pickLabel,
  sendersLink,
}: SenderPickerFieldsProps) {
  const from = useWatch({ control, name: FROM_FIELD });
  const senderName = useWatch({ control, name: SENDER_NAME_FIELD });
  const [typesAddress, setTypesAddress] = useState(false);
  /** The sender Novu picked, or the name it filled, which belong to the key they were picked for. */
  const autoFilledRef = useRef<{ from?: string; senderName?: string }>({});

  const hasList = senders.length > 0;
  const selected = senders.find((sender) => sender.email === from?.trim().toLowerCase());
  // An address that isn't in the list was typed, so it stays in the text field.
  const showsList = hasList && !typesAddress && (!from || !!selected);

  const isNameOurs = () => {
    const current = senderName?.trim() ?? '';

    return !current || current === autoFilledRef.current.senderName;
  };

  /** `replacesName` says whether the name field may take the sender's name: by default, unless the user typed one. */
  const selectSender = (email: string, replacesName = isNameOurs()) => {
    const picked = senders.find((sender) => sender.email === email);
    if (!picked) return;

    setValue(FROM_FIELD, picked.email, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
    if (picked.name && replacesName) {
      setValue(SENDER_NAME_FIELD, picked.name, { shouldDirty: true, shouldValidate: true });
      autoFilledRef.current.senderName = picked.name;
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a lookup answers, not when the address changes
  useEffect(() => {
    if (!isDone) return;

    let current = from?.trim().toLowerCase() ?? '';
    // Read before the reset below, which forgets which name Novu filled.
    const replacesName = isNameOurs();
    const isListed = (email: string) => senders.some((sender) => sender.email === email);
    // A sender Novu picked for an earlier key isn't this one's to send from.
    if (current && current === autoFilledRef.current.from && !isListed(current)) {
      setValue(FROM_FIELD, '', { shouldDirty: true, shouldValidate: true });
      if (senderName && senderName === autoFilledRef.current.senderName) {
        setValue(SENDER_NAME_FIELD, '', { shouldDirty: true, shouldValidate: true });
      }
      autoFilledRef.current = {};
      current = '';
    }
    if (current || typesAddress) return;

    // A key that sends from one address has nothing to choose, so its sender replaces the earlier key's.
    if (senders.length === 1) {
      autoFilledRef.current.from = senders[0].email;
      selectSender(senders[0].email, replacesName);
    }
  }, [answerKey]);

  return (
    <>
      {status}
      {showsList ? (
        <FormField
          control={control}
          name={FROM_FIELD}
          rules={{ required: `${fromCredential.displayName} is required` }}
          render={({ field, fieldState }) => (
            <FormItem className="mb-2">
              <FormLabel required>{fromCredential.displayName}</FormLabel>
              <Select
                value={selected?.email ?? ''}
                onValueChange={(value) => {
                  if (value === TYPE_ADDRESS_VALUE) {
                    setTypesAddress(true);
                    setValue(FROM_FIELD, '', { shouldDirty: true, shouldValidate: true });
                  } else selectSender(value);
                  field.onBlur();
                }}
                disabled={isReadOnly}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a sender" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {senders.map((sender) => (
                    <SelectItem key={sender.email} value={sender.email}>
                      {describeSender(sender)}
                    </SelectItem>
                  ))}
                  <SelectItem value={TYPE_ADDRESS_VALUE}>Enter another address…</SelectItem>
                </SelectContent>
              </Select>
              {fieldState.error?.message && <FormMessage>{fieldState.error.message}</FormMessage>}
              <p className="text-paragraph-xs text-text-soft">{listHint}</p>
            </FormItem>
          )}
        />
      ) : (
        <CredentialSection
          credential={{ ...fromCredential, placeholder: 'hello@acme.com', description: undefined }}
          control={control}
          isReadOnly={isReadOnly}
        />
      )}
      <div className={cn('text-paragraph-xs text-text-soft flex flex-wrap gap-x-3 gap-y-1', isReadOnly && 'hidden')}>
        {hasList && !showsList && (
          <button
            type="button"
            className="hover:text-text-strong underline"
            onClick={() => {
              setTypesAddress(false);
              // The list holds only the provider's senders, so a typed address makes way for a pick.
              if (!selected) setValue(FROM_FIELD, '', { shouldDirty: true, shouldValidate: true });
            }}
          >
            {pickLabel}
          </button>
        )}
        {!showsList && (
          <a
            href={sendersLink.url}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-text-strong underline"
          >
            {sendersLink.label}
          </a>
        )}
      </div>
    </>
  );
}

export function Note({ tone = 'info', children }: { tone?: 'info' | 'success' | 'warning'; children: ReactNode }) {
  const Icon = tone === 'success' ? RiCheckboxCircleFill : tone === 'warning' ? RiErrorWarningFill : RiInformationFill;

  return (
    <p
      className={cn(
        'text-paragraph-xs flex items-start gap-1',
        tone === 'warning' ? 'text-warning-base' : 'text-text-sub'
      )}
      aria-live="polite"
    >
      <Icon
        className={cn(
          'size-4 shrink-0',
          tone === 'success' ? 'text-success-base' : tone === 'warning' ? 'text-warning-base' : 'text-text-soft'
        )}
      />
      <span>{children}</span>
    </p>
  );
}
