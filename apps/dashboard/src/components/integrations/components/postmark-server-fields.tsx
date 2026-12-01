import { CredentialsKeyEnum, type IConfigCredential } from '@novu/shared';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { RiCheckboxCircleFill, RiErrorWarningFill, RiInformationFill } from 'react-icons/ri';
import { type GetPostmarkServerResult, getPostmarkServer, type PostmarkSender } from '@/api/integrations';
import { CopyButton } from '@/components/primitives/copy-button';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/primitives/form/form';
import { Input } from '@/components/primitives/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { useEnvironment } from '@/context/environment/hooks';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/utils/ui';
import type { IntegrationFormData } from '../types';
import { CredentialSection } from './credential-section';

const FROM_FIELD = `credentials.${CredentialsKeyEnum.From}` as const;
const SENDER_NAME_FIELD = `credentials.${CredentialsKeyEnum.SenderName}` as const;
/** Postmark server tokens are UUIDs; anything shorter is still being typed. */
const MIN_TOKEN_LENGTH = 36;
const LOOKUP_DELAY_MS = 500;
/** The option that switches from the list to typing the address. */
const TYPE_ADDRESS_VALUE = '__type_address__';
/** Where the verified senders live in Postmark: the account's Sender Signatures and Domains. */
const POSTMARK_SENDERS_URL = 'https://account.postmarkapp.com/signature_domains';

type Lookup = { state: 'idle' } | { state: 'loading' } | ({ state: 'done' } & GetPostmarkServerResult);

type Answer = { key: string } & GetPostmarkServerResult;

/**
 * Reads the server of the token in the form, once it stops changing. An answer counts only for the token it was
 * asked with: as soon as the token in the form differs, the lookup reads as loading again.
 */
function usePostmarkServer(apiKey: string | undefined, isEnabled: boolean): Lookup {
  const { currentEnvironment } = useEnvironment();
  const [answer, setAnswer] = useState<Answer>();
  const liveKey = apiKey?.trim() ?? '';
  const settledKey = useDebouncedValue(liveKey, LOOKUP_DELAY_MS);

  useEffect(() => {
    if (!isEnabled || !currentEnvironment || settledKey.length < MIN_TOKEN_LENGTH) return;

    const controller = new AbortController();
    getPostmarkServer(settledKey, currentEnvironment, controller.signal)
      .then((result) => setAnswer({ key: settledKey, ...result }))
      .catch(() => {
        // A newer token replaced this one; its own lookup reports.
        if (!controller.signal.aborted) setAnswer({ key: settledKey, status: 'unreachable', senders: [] });
      });

    return () => controller.abort();
  }, [settledKey, isEnabled, currentEnvironment]);

  return useMemo<Lookup>(() => {
    if (!isEnabled || liveKey.length < MIN_TOKEN_LENGTH) return { state: 'idle' };
    if (answer?.key !== liveKey) return { state: 'loading' };

    return { state: 'done', status: answer.status, server: answer.server, senders: answer.senders };
  }, [answer, liveKey, isEnabled]);
}

function describeSender(sender: PostmarkSender) {
  return sender.name ? `${sender.name} <${sender.email}>` : sender.email;
}

type PostmarkServerFieldsProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  fromCredential: IConfigCredential;
  isReadOnly?: boolean;
};

/**
 * Postmark's From address, with what the server token tells about itself: the server it belongs to, whether it
 * delivers mail, and the addresses it already sends from. Picking one of those fills the From address and, when
 * Postmark knows it, the sender name. Without any, the address is typed, with a link to the verified senders.
 */
export function PostmarkServerFields({ control, setValue, fromCredential, isReadOnly }: PostmarkServerFieldsProps) {
  const apiKey = useWatch({ control, name: `credentials.${CredentialsKeyEnum.ApiKey}` });
  const from = useWatch({ control, name: FROM_FIELD });
  const senderName = useWatch({ control, name: SENDER_NAME_FIELD });
  const [typesAddress, setTypesAddress] = useState(false);
  const lookup = usePostmarkServer(apiKey, !isReadOnly);
  /** The sender Novu picked, or the name it filled, which belong to the token they were picked for. */
  const autoFilledRef = useRef<{ from?: string; senderName?: string }>({});

  const senders = lookup.state === 'done' ? lookup.senders : [];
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
    if (lookup.state !== 'done') return;

    let current = from?.trim().toLowerCase() ?? '';
    // Read before the reset below, which forgets which name Novu filled.
    const replacesName = isNameOurs();
    const isListed = (email: string) => senders.some((sender) => sender.email === email);
    // A sender Novu picked for an earlier token isn't this server's to send from.
    if (current && current === autoFilledRef.current.from && !isListed(current)) {
      setValue(FROM_FIELD, '', { shouldDirty: true, shouldValidate: true });
      if (senderName && senderName === autoFilledRef.current.senderName) {
        setValue(SENDER_NAME_FIELD, '', { shouldDirty: true, shouldValidate: true });
      }
      autoFilledRef.current = {};
      current = '';
    }
    if (current || typesAddress) return;

    // A server that sends from one address has nothing to choose, so its sender replaces the earlier token's.
    if (senders.length === 1) {
      autoFilledRef.current.from = senders[0].email;
      selectSender(senders[0].email, replacesName);
    }
  }, [lookup]);

  return (
    <>
      <ServerStatus lookup={lookup} />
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
              <p className="text-paragraph-xs text-text-soft">Addresses this server sent from recently.</p>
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
              // The list holds only the server's senders, so a typed address makes way for a pick.
              if (!selected) setValue(FROM_FIELD, '', { shouldDirty: true, shouldValidate: true });
            }}
          >
            Pick from recent senders
          </button>
        )}
        {!showsList && (
          <a
            href={POSTMARK_SENDERS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-text-strong underline"
          >
            See verified senders in Postmark
          </a>
        )}
      </div>
    </>
  );
}

/** What Postmark said about the token: the server, a warning about it, or why it couldn't say. */
function ServerStatus({ lookup }: { lookup: Lookup }) {
  if (lookup.state === 'idle') {
    return <Note>Paste the token and Novu checks it with Postmark.</Note>;
  }
  if (lookup.state === 'loading') return <Note>Checking the token with Postmark…</Note>;
  if (lookup.status === 'unauthorized') {
    return (
      <Note tone="warning">
        Postmark refused this token. Use a Server API token from the server’s API Tokens tab; an Account API token can’t
        send email.
      </Note>
    );
  }
  if (lookup.status === 'unreachable' || !lookup.server) {
    return <Note>Couldn’t reach Postmark to check the token. You can still connect.</Note>;
  }

  const { server } = lookup;
  const serverName = server.serverLink ? (
    <a href={server.serverLink} target="_blank" rel="noopener noreferrer" className="hover:text-text-strong underline">
      {server.name}
    </a>
  ) : (
    server.name
  );

  return (
    <div className="mb-1 flex flex-col gap-1" aria-live="polite">
      <Note tone="success">Server {serverName}</Note>
      {server.deliveryType === 'Sandbox' && (
        <Note tone="warning">
          This is a sandbox server: Postmark accepts the email but never delivers it. Use a token from a live server to
          reach your subscribers.
        </Note>
      )}
      {!server.trackOpens && (
        <Note>
          Open tracking is off on this server, so opens won’t show in the Activity Feed. Turn it on in the server’s
          settings in Postmark.
        </Note>
      )}
    </div>
  );
}

function Note({ tone = 'info', children }: { tone?: 'info' | 'success' | 'warning'; children: ReactNode }) {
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

/** The header Novu's Postmark webhook sends its secret in; the provider checks the same name. */
const POSTMARK_WEBHOOK_SECRET_HEADER = 'X-Novu-Webhook-Secret';
const SIGNING_KEY_FIELD = 'configurations.inboundWebhookSigningKey' as const;

function generateWebhookSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));

  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * For a Postmark webhook added by hand: a secret Novu generates in the browser and saves as the signing key, for the
 * user to add as a custom header on the webhook. Postmark doesn't sign its webhooks, so the header is how Novu knows
 * an event came from the user's server.
 */
export function PostmarkWebhookSecret({
  control,
  setValue,
  isReadOnly,
}: {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  isReadOnly?: boolean;
}) {
  const secret = useWatch({ control, name: SIGNING_KEY_FIELD });

  useEffect(() => {
    if (isReadOnly || secret) return;

    setValue(SIGNING_KEY_FIELD, generateWebhookSecret(), { shouldDirty: true });
  }, [isReadOnly, secret, setValue]);

  return (
    <WebhookSecretHeader
      value={secret ?? ''}
      description="On the webhook in Postmark, add a custom header with this name and value. Novu turns away events without it. It’s shown again with the webhook URL after you connect."
    />
  );
}

/** The header Novu's webhook must carry, by name and value, with copy buttons. */
export function WebhookSecretHeader({ value, description }: { value: string; description: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-paragraph-xs text-text-sub">{description}</p>
      <ReadOnlyValue label="Header name" value={POSTMARK_WEBHOOK_SECRET_HEADER} />
      <ReadOnlyValue label="Header value" value={value} />
    </div>
  );
}

function ReadOnlyValue({ label, value }: { label: string; value: string }) {
  const id = useId();

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label-xs text-text-sub">
        {label}
      </label>
      <Input
        id={id}
        className="font-code cursor-default"
        value={value}
        readOnly
        trailingNode={value ? <CopyButton valueToCopy={value} ariaLabel={`Copy ${label.toLowerCase()}`} /> : undefined}
      />
    </div>
  );
}
