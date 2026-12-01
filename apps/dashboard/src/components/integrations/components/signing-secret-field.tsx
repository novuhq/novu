import { type IConfigCredential, isMaskedSecret } from '@novu/shared';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { RiKey2Line } from 'react-icons/ri';
import { SetupButton } from '@/components/agents/setup-guide-primitives';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/primitives/form/form';
import { SecretInput } from '@/components/primitives/secret-input';
import type { IntegrationFormData } from '../types';
import { CredentialSection } from './credential-section';
import { generateSecret } from './utils/generate-secret';

type SigningSecretFieldProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  credential: IConfigCredential;
  isReadOnly?: boolean;
};

/**
 * A secret Novu signs its calls with, for an endpoint the user runs: pasted, or generated in the browser for the user
 * to copy to their server. A saved secret shows masked, with Replace, as other secrets do.
 */
export function SigningSecretField({ control, setValue, credential, isReadOnly }: SigningSecretFieldProps) {
  const name = `credentials.${credential.key}` as const;
  const value = useWatch({ control, name });

  if (isMaskedSecret(value)) {
    return <CredentialSection credential={credential} control={control} isReadOnly={isReadOnly} />;
  }

  return (
    <FormField
      control={control}
      name={name}
      rules={{ required: `${credential.displayName} is required` }}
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
                onClick={() => setValue(name, generateSecret(), { shouldDirty: true, shouldValidate: true })}
              >
                {value ? 'Generate a new one' : 'Generate a secret'}
              </SetupButton>
              {value && (
                <span className="text-paragraph-xs text-text-soft">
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
