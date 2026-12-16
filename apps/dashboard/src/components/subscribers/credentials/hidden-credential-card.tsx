import type { ReactNode } from 'react';
import { HiddenValue } from '@/components/data-privacy/hidden-value';
import { ProviderIcon } from '@/components/integrations/components/provider-icon';
import { Badge } from '@/components/primitives/badge';
import { CREDENTIAL_CARD_CLASS, CREDENTIAL_FIELD_BOX_CLASS, CREDENTIAL_FIELD_LABEL_CLASS } from './credential-fields';

type HiddenCredentialCardProps = {
  /** The provider in the header; none for the single Email and Phone rows. */
  provider?: { id: string; displayName: string };
  /** How many credentials the card holds, for a list such as push tokens or Slack connections. */
  count?: number;
  children: ReactNode;
};

/**
 * A credential card whose values Hide hid. Only the provider and how many credentials it holds stay; there is no eye
 * toggle, copy, add, edit or delete.
 */
export function HiddenCredentialCard({ provider, count, children }: HiddenCredentialCardProps) {
  return (
    <div className="bg-bg-weak flex w-full flex-col gap-1.5 rounded-lg p-1.5">
      {provider && (
        <div className="flex min-h-7 items-center gap-1.5 px-0.5">
          <ProviderIcon
            providerId={provider.id}
            providerDisplayName={provider.displayName}
            className="size-5 shrink-0"
          />
          <span className="text-label-xs text-text-strong truncate font-medium">{provider.displayName}</span>
          {count !== undefined && (
            <Badge variant="lighter" color="gray" size="sm" className="ml-auto shrink-0">
              {count}
            </Badge>
          )}
        </div>
      )}
      {children}
    </div>
  );
}

/** A single hidden value under its label, right-aligned: the Email, Phone and webhook URL rows. */
export function HiddenCredentialField({ label }: { label: string }) {
  return (
    <div className={CREDENTIAL_CARD_CLASS}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className={CREDENTIAL_FIELD_LABEL_CLASS}>{label}</span>
        <div className={CREDENTIAL_FIELD_BOX_CLASS}>
          <HiddenValue className="ml-auto" />
        </div>
      </div>
    </div>
  );
}
