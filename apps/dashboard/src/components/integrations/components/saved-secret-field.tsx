import { MASKED_SECRET_FILL } from '@novu/shared';
import { RiKey2Line } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { cn } from '@/utils/ui';

/**
 * Matched to the inputs the field sits next to, so a saved secret lines up with the rest of the form.
 * Replace is the same height as the field.
 */
const SIZES = {
  md: {
    field: 'h-10 gap-2 rounded-10 px-3',
    value: 'text-label-medium-plus',
    button: 'h-10 rounded-10 px-3 text-label-medium-plus',
  },
  '2xs': {
    field: 'h-7 gap-1.5 rounded-lg px-2',
    value: 'text-label-xsmall-plus',
    button: 'h-7 rounded-lg px-2 text-label-xsmall-plus',
  },
} as const;

/**
 * A secret that is already saved. The API only returns a mask of it, so it can be replaced but not read;
 * the stored value stays in use until a new one is saved.
 */
export function SavedSecretField({
  id,
  label,
  maskedValue,
  onReplace,
  isReadOnly,
  size = 'md',
}: {
  id?: string;
  label: string;
  maskedValue: string;
  onReplace: () => void;
  isReadOnly?: boolean;
  size?: keyof typeof SIZES;
}) {
  const sizes = SIZES[size];

  return (
    <div className="flex items-center gap-1.5">
      <div
        id={id}
        className={cn(
          'border-base bg-subtle shadow-xs flex min-w-0 flex-1 items-center overflow-hidden border',
          sizes.field
        )}
      >
        <RiKey2Line className="text-fg-subtle size-4 shrink-0" aria-hidden />
        <span className={cn('text-fg-subtle truncate', sizes.value)}>{maskedValue}</span>
      </div>
      {!isReadOnly && (
        <Button
          type="button"
          variant="secondary"
          mode="outline"
          size="2xs"
          className={sizes.button}
          aria-label={`Replace ${label.toLowerCase()}`}
          onClick={onReplace}
        >
          Replace
        </Button>
      )}
    </div>
  );
}

/**
 * A saved secret in a group of credentials that is replaced as one: shown read-only, and made editable by the
 * group's "Replace credentials" rather than a Replace of its own.
 */
export function MaskedSecretField({ id, maskedValue }: { id?: string; maskedValue: string }) {
  // `maskSecret` keeps the last 4 characters of an 8+ character secret, and the first 3 too from 12 characters.
  const hasVisibleSuffix = !maskedValue.endsWith(MASKED_SECRET_FILL);
  const hasVisiblePrefix = !maskedValue.startsWith(MASKED_SECRET_FILL);
  const visibleNote = hasVisiblePrefix
    ? ' Only the first 3 and last 4 characters are shown.'
    : hasVisibleSuffix
      ? ' Only the last 4 characters are shown.'
      : '';

  return (
    <div className="flex flex-col gap-1.5">
      <div
        id={id}
        className={cn('border-base bg-subtle flex min-w-0 items-center overflow-hidden border', SIZES.md.field)}
      >
        <span className={cn('text-fg-subtle truncate', SIZES.md.value)}>{maskedValue}</span>
      </div>
      <p className="text-paragraph-xsmall text-fg-muted">Stored encrypted.{visibleNote}</p>
    </div>
  );
}

/** A new secret while it is checked with the provider: locked, its value hidden, with what is going on below it. */
export function VerifyingSecretField({ id, hint }: { id?: string; hint: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div
        id={id}
        className={cn('border-base bg-subtle flex min-w-0 items-center overflow-hidden border', SIZES.md.field)}
      >
        <span className={cn('text-fg-disabled truncate', SIZES.md.value)}>{MASKED_SECRET_FILL}</span>
      </div>
      <p className="text-paragraph-xsmall text-fg-muted" aria-live="polite">
        {hint}
      </p>
    </div>
  );
}
