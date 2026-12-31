import { type CredentialsKeyEnum, type IConfigCredential, isMaskedSecret } from '@novu/shared';
import { useEffect, useRef } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { RiKey2Line } from 'react-icons/ri';
import { SetupButton } from '@/components/agents/setup-guide-primitives';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/primitives/form/form';
import { SecretInput } from '@/components/primitives/secret-input';
import type { IntegrationFormData } from '../types';
import { CredentialSection } from './credential-section';
import { generateSecret, getSecretEncodingError, toSecretEncoding } from './utils/generate-secret';

type SigningSecretFieldProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  credential: IConfigCredential;
  /** The field that says how Novu decodes the secret (Email Webhook); without one, the secret is text. */
  encodingKey?: CredentialsKeyEnum;
  isReadOnly?: boolean;
};

/**
 * A secret Novu signs its calls with, for an endpoint the user runs: pasted, or generated in the browser for the user
 * to copy to their server, written in the encoding Novu decodes it with. A pasted secret that doesn't fit the encoding
 * is an error, and changing the encoding clears the secret. A saved secret shows masked, with Replace, as others do.
 */
export function SigningSecretField({
  control,
  setValue,
  credential,
  encodingKey,
  isReadOnly,
}: SigningSecretFieldProps) {
  const name = `credentials.${credential.key}` as const;
  const value = useWatch({ control, name });
  const encodingValue = useWatch({ control, name: `credentials.${encodingKey ?? ''}`, disabled: !encodingKey });
  const encoding = toSecretEncoding(encodingKey ? encodingValue : undefined);
  const previousEncodingRef = useRef(encoding);

  /*
   * A secret written for one encoding reads as a different key in another, so changing it clears a secret being
   * entered, for one in the new encoding. A saved secret stays; Replace is the user's call.
   */
  useEffect(() => {
    if (previousEncodingRef.current === encoding) return;

    previousEncodingRef.current = encoding;
    if (value && !isMaskedSecret(value)) setValue(name, '', { shouldDirty: true });
  }, [encoding, value, name, setValue]);

  if (isMaskedSecret(value)) {
    return <CredentialSection credential={credential} control={control} isReadOnly={isReadOnly} />;
  }

  return (
    <FormField
      control={control}
      name={name}
      rules={{
        required: `${credential.displayName} is required`,
        validate: (secret) =>
          typeof secret !== 'string' || isMaskedSecret(secret)
            ? true
            : (getSecretEncodingError(secret, encoding) ?? true),
      }}
      render={({ field, fieldState }) => (
        <FormItem className="flex flex-col gap-1">
          <FormLabel htmlFor={credential.key} required>
            {credential.displayName}
          </FormLabel>
          <FormControl>
            <SecretInput
              id={credential.key}
              className="font-code"
              value={typeof field.value === 'string' ? field.value : ''}
              onChange={field.onChange}
              disabled={isReadOnly}
              placeholder="Paste a secret or generate one"
              hasError={!!fieldState.error}
              copyButton
            />
          </FormControl>
          {fieldState.error?.message && <FormMessage>{fieldState.error.message}</FormMessage>}
          {!isReadOnly && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
              <SetupButton
                leadingIcon={<RiKey2Line className="size-3 shrink-0" />}
                onClick={() => setValue(name, generateSecret(encoding), { shouldDirty: true, shouldValidate: true })}
              >
                {value ? 'Generate a new one' : 'Generate a secret'}
              </SetupButton>
              {value && (
                <span className="text-paragraph-xsmall text-fg-muted">
                  Copy it to your server to check Novu’s signature.
                </span>
              )}
            </div>
          )}
        </FormItem>
      )}
    />
  );
}
