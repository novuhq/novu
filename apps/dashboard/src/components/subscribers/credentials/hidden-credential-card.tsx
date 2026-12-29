import type { ReactNode } from 'react';
import { HiddenBlock } from '@/components/data-privacy/hidden-block';
import { HiddenValue } from '@/components/data-privacy/hidden-value';
import { ProviderIcon } from '@/components/integrations/components/provider-icon';
import { Badge } from '@/components/primitives/badge';
import type { CredentialRow } from './build-credential-groups';
import {
  CREDENTIAL_CARD_CLASS,
  CREDENTIAL_FIELD_BOX_CLASS,
  CREDENTIAL_FIELD_LABEL_CLASS,
  getFieldLabel,
  getOverviewFieldLabel,
} from './credential-fields';
import { isSingleWebhookCard } from './hidden-credentials';

/**
 * A credential row whose values Hide hid (`hasHiddenCredentials`), in place of its card. Only the provider and how many
 * credentials it holds stay; there is no eye toggle, copy, add, edit or delete. The Email, Phone and webhook URL rows
 * show one value, push one value under its token count, and a chat or tool list a Hidden block under its count.
 */
export function HiddenCredentialRow({ row }: { row: CredentialRow }) {
  const provider = { id: row.providerId, displayName: row.displayName };

  if (row.kind === 'readonly') {
    return (
      <HiddenCredentialCard provider={row.hideProviderHeader ? undefined : provider}>
        <HiddenCredentialField label={getOverviewFieldLabel(row.overviewField)} />
      </HiddenCredentialCard>
    );
  }

  if (row.kind === 'editable') {
    return (
      <HiddenCredentialCard provider={provider} count={row.values.length}>
        <div className={CREDENTIAL_CARD_CLASS}>
          <HiddenValue className="self-start" />
        </div>
      </HiddenCredentialCard>
    );
  }

  if (isSingleWebhookCard(row)) {
    return (
      <HiddenCredentialCard provider={provider}>
        <HiddenCredentialField label={getFieldLabel('url')} />
      </HiddenCredentialCard>
    );
  }

  return (
    <HiddenCredentialCard provider={provider} count={row.items.length}>
      <HiddenBlock className="bg-bg-white shadow-xs" />
    </HiddenCredentialCard>
  );
}

type HiddenCredentialCardProps = {
  /** The provider in the header; none for the single Email and Phone rows. */
  provider?: { id: string; displayName: string };
  /** How many credentials the card holds, for a list such as push tokens or Slack connections. */
  count?: number;
  children: ReactNode;
};

function HiddenCredentialCard({ provider, count, children }: HiddenCredentialCardProps) {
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

/** A single hidden value under its label, right-aligned. */
function HiddenCredentialField({ label }: { label: string }) {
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
