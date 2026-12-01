import { CredentialsKeyEnum, type IConfigCredential } from '@novu/shared';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { type GetPostmarkServerResult, getPostmarkServer } from '@/api/integrations';
import type { IntegrationFormData } from '../types';
import { type KeyLookup, useKeyLookup } from './hooks/use-key-lookup';
import { Note, SenderPickerFields } from './sender-picker-fields';

/** Postmark server tokens are UUIDs; anything shorter is still being typed. */
const MIN_TOKEN_LENGTH = 36;
/** Where the verified senders live in Postmark: the account's Sender Signatures and Domains. */
const POSTMARK_SENDERS_URL = 'https://account.postmarkapp.com/signature_domains';
const UNREACHABLE: GetPostmarkServerResult = { status: 'unreachable', senders: [] };

type Lookup = KeyLookup<GetPostmarkServerResult>;

type PostmarkServerFieldsProps = {
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  fromCredential: IConfigCredential;
  isReadOnly?: boolean;
};

/**
 * Postmark's From address, with what the server token tells about itself: the server it belongs to, whether it
 * delivers mail, and the addresses it already sends from.
 */
export function PostmarkServerFields({ control, setValue, fromCredential, isReadOnly }: PostmarkServerFieldsProps) {
  const apiKey = useWatch({ control, name: `credentials.${CredentialsKeyEnum.ApiKey}` });
  const lookup = useKeyLookup(apiKey, {
    minLength: MIN_TOKEN_LENGTH,
    isEnabled: !isReadOnly,
    fetch: getPostmarkServer,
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
      status={<ServerStatus lookup={lookup} />}
      listHint="Addresses this server sent from recently."
      pickLabel="Pick from recent senders"
      sendersLink={{ url: POSTMARK_SENDERS_URL, label: 'See verified senders in Postmark' }}
    />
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
