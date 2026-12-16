import { useSecretReplacement } from '@/components/integrations/components/hooks/use-secret-replacement';
import { SavedSecretField } from '@/components/integrations/components/saved-secret-field';
import { Input } from '@/components/primitives/input';
import { cn } from '@/utils/ui';

type CredentialValueInputProps = {
  id?: string;
  label: string;
  value: string;
  /** The mask the API returned for the stored secret, when it did. */
  savedValue?: string;
  onChange: (value: string) => void;
  /** Classes for the `<input>` element. */
  className?: string;
  /** Classes for the `div` around the saved secret, e.g. to leave room for the row's save and cancel actions. */
  savedClassName?: string;
  hasError?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  placeholder?: string;
};

/**
 * A credential value in edit mode. A secret the API returned masked stays locked, as in the integration drawer,
 * until Replace: saving it untouched sends the mask back, which keeps the stored secret, and so does an empty
 * replacement. A plain value is an ordinary input.
 */
export function CredentialValueInput({
  id,
  label,
  value,
  savedValue,
  onChange,
  className,
  savedClassName,
  hasError,
  autoFocus,
  disabled,
  placeholder,
}: CredentialValueInputProps) {
  const secret = useSecretReplacement({ value, savedValue, onChange });

  if (secret.isSaved) {
    return (
      <div className={savedClassName}>
        <SavedSecretField
          id={id}
          label={label}
          size="2xs"
          maskedValue={value}
          isReadOnly={disabled}
          onReplace={secret.startReplacing}
        />
      </div>
    );
  }

  return (
    <Input
      id={id}
      size="2xs"
      className={cn('font-mono', className)}
      value={secret.inputValue}
      hasError={hasError}
      // Replace swaps the saved secret for this input, so typing can start right away.
      autoFocus={autoFocus || secret.isReplacing}
      disabled={disabled}
      placeholder={savedValue ? 'Enter a new value' : placeholder}
      onChange={(event) => secret.onInputChange(event.target.value)}
    />
  );
}
