import { CredentialsKeyEnum, type IConfigCredential } from '@novu/shared';
import type { ReactNode } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { type GetBrevoAccountResult, getBrevoAccount } from '@/api/integrations';
import type { IntegrationFormData } from '../types';
import { type KeyLookup, useKeyLookup } from './hooks/use-key-lookup';
import { Note, SenderPickerFields } from './sender-picker-fields';

/** Brevo API keys are `xkeysib-` and some 80 characters; anything much shorter is still being typed. */
const MIN_KEY_LENGTH = 40;
/** SMTP keys work only for the SMTP relay, not for the API Novu sends with. */
const SMTP_KEY_PREFIX = 'xsmtpsib-';
const BREVO_SENDERS_URL = 'https://app.brevo.com/senders/list';
const BREVO_API_KEYS_URL = 'https://app.brevo.com/settings/keys/api';
const BREVO_AUTHORISED_IPS_URL = 'https://app.brevo.com/security/authorised_ips';
const UNREACHABLE: GetBrevoAccountResult = { status: 'unreachable', senders: [], areSendersListed: false };

type Lookup = KeyLookup<GetBrevoAccountResult>;

type BrevoAccountFieldsProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  fromCredential: IConfigCredential;
  isReadOnly?: boolean;
};

/**
 * Brevo's From address, with what the API key tells about itself: the account it belongs to and the senders it may
 * send from. An SMTP key is caught before it is sent anywhere.
 */
export function BrevoAccountFields({ control, setValue, fromCredential, isReadOnly }: BrevoAccountFieldsProps) {
  const apiKey = useWatch({ control, name: `credentials.${CredentialsKeyEnum.ApiKey}` });
  const isSmtpKey = !!apiKey?.trim().startsWith(SMTP_KEY_PREFIX);
  const lookup = useKeyLookup(apiKey, {
    minLength: MIN_KEY_LENGTH,
    isEnabled: !isReadOnly && !isSmtpKey,
    fetch: getBrevoAccount,
    onError: UNREACHABLE,
  });

  return (
    <SenderPickerFields
      control={control}
      setValue={setValue}
      fromCredential={fromCredential}
      isReadOnly={isReadOnly}
      isDone={lookup.state === 'done'}
      answerKey={lookup}
      senders={lookup.state === 'done' ? lookup.senders : []}
      status={isSmtpKey ? <SmtpKeyWarning /> : <AccountStatus lookup={lookup} />}
      listHint="Active senders of this Brevo account."
      pickLabel="Pick from your senders"
      sendersLink={{ url: BREVO_SENDERS_URL, label: 'See senders in Brevo' }}
    />
  );
}

function SmtpKeyWarning() {
  return (
    <Note tone="warning">
      This is an SMTP key, which only works for SMTP relay. Create an API key under{' '}
      <ExternalLink href={BREVO_API_KEYS_URL}>SMTP &amp; API → API keys</ExternalLink> instead.
    </Note>
  );
}

/** What Brevo said about the key: the account, a warning about it, or why it couldn't say. */
function AccountStatus({ lookup }: { lookup: Lookup }) {
  if (lookup.state === 'idle') {
    return <Note>Paste the key and Novu checks it with Brevo.</Note>;
  }
  if (lookup.state === 'loading') return <Note>Checking the key with Brevo…</Note>;
  if (lookup.status === 'unauthorized') {
    return <Note tone="warning">Brevo refused this key. Check that you copied the whole API key.</Note>;
  }
  if (lookup.status === 'ipBlocked') {
    return (
      <Note tone="warning">
        The key works, but this Brevo account only accepts API calls from authorised IPs, so it would refuse Novu’s
        emails too. In <ExternalLink href={BREVO_AUTHORISED_IPS_URL}>Authorised IPs</ExternalLink>, turn off blocking
        unknown IP addresses.
      </Note>
    );
  }
  if (lookup.status === 'unreachable' || !lookup.account) {
    return <Note>Couldn’t reach Brevo to check the key. You can still connect.</Note>;
  }

  const { account, senders, areSendersListed } = lookup;
  const accountName = account.companyName ?? account.email ?? 'Brevo account';

  return (
    <div className="mb-1 flex flex-col gap-1" aria-live="polite">
      <Note tone="success">
        Account {accountName}
        {account.planType === 'free' && ' (free plan)'}
      </Note>
      {!areSendersListed && <Note>Couldn’t list this account’s senders. Enter the From address.</Note>}
      {areSendersListed && senders.length === 0 && (
        <Note tone="warning">
          This account has no active sender yet. Add and verify one in{' '}
          <ExternalLink href={BREVO_SENDERS_URL}>Senders</ExternalLink>; Brevo refuses email from other addresses.
        </Note>
      )}
    </div>
  );
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="hover:text-text-strong underline">
      {children}
    </a>
  );
}
