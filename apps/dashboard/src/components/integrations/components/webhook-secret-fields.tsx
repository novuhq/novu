import { useEffect, useId } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { CopyButton } from '@/components/primitives/copy-button';
import { Input } from '@/components/primitives/input';
import type { IntegrationFormData } from '../types';

/** The header Novu's Postmark webhook sends its secret in; the provider checks the same name. */
const WEBHOOK_SECRET_HEADER = 'X-Novu-Webhook-Secret';
const SIGNING_KEY_FIELD = 'configurations.inboundWebhookSigningKey' as const;

function generateWebhookSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));

  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * For a webhook added by hand: a secret Novu generates in the browser and saves as the signing key, for the user to
 * add as a custom header on the webhook. Postmark doesn't sign its webhooks, so the header is how Novu knows an event
 * came from the user's server.
 */
export function GeneratedWebhookSecret({
  providerName,
  control,
  setValue,
  isReadOnly,
}: {
  providerName: string;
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
      description={`On the webhook in ${providerName}, add a custom header with this name and value. Novu turns away events without it. It’s shown again with the webhook URL after you connect.`}
    />
  );
}

/** The header Novu's webhook must carry, by name and value, with copy buttons. */
export function WebhookSecretHeader({ value, description }: { value: string; description: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-paragraph-xsmall text-fg-subtle">{description}</p>
      <ReadOnlyValue label="Header name" value={WEBHOOK_SECRET_HEADER} />
      <ReadOnlyValue label="Header value" value={value} />
    </div>
  );
}

function ReadOnlyValue({ label, value }: { label: string; value: string }) {
  const id = useId();

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label-xsmall-plus text-fg-subtle">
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
