import { CredentialsKeyEnum, EmailProviderIdEnum, type IConfigCredential } from '@novu/shared';
import { type ClipboardEvent, type FocusEvent, useEffect, useId, useRef, useState } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { RiAddLine, RiInformationFill } from 'react-icons/ri';
import { SetupButton, SetupStep, SetupStepperRail } from '@/components/agents/setup-guide-primitives';
import { cn } from '@/utils/ui';
import type { IntegrationFormData } from '../types';
import { CredentialSection } from './credential-section';
import { parseSmtpCredentials } from './parse-smtp-credentials';
import { SetupSegmentedControl } from './provider-setup-layout';
import { CredentialsTestSend } from './test-send-step';
import { SMTP_ENCRYPTION_FLAGS, SMTP_ENCRYPTION_PORTS, type SmtpEncryption } from './utils/smtp-encryption';

const ENCRYPTION_OPTIONS: { value: SmtpEncryption; label: string }[] = [
  { value: 'starttls', label: 'STARTTLS' },
  { value: 'ssl', label: 'SSL/TLS' },
  { value: 'auto', label: 'Auto' },
  { value: 'none', label: 'None' },
];

const ENCRYPTION_DESCRIPTIONS: Record<SmtpEncryption, string> = {
  starttls: 'Upgrades the connection to TLS before logging in. Usually port 587.',
  ssl: 'Uses TLS from the start of the connection. Usually port 465.',
  auto: 'Upgrades to TLS only if the server offers it, and sends unencrypted if it doesn’t.',
  none: 'Sends without encryption, the password included. Only for servers without TLS.',
};

const STANDARD_PORTS = [...new Set(Object.values(SMTP_ENCRYPTION_PORTS))];

/** The characters the API refuses in a host: a URL, a port or a path isn't a host name. */
const INVALID_HOST_PATTERN = /[\s/\\#?@&=:;%]/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What trips people up on the servers they connect most. */
const HOST_HINTS: { pattern: RegExp; text: string; link?: { label: string; url: string } }[] = [
  {
    pattern: /(^|\.)(gmail|googlemail)\.com$/i,
    text: 'Gmail takes an app password, not your Google account password.',
    link: { label: 'Create one', url: 'https://myaccount.google.com/apppasswords' },
  },
  {
    pattern: /^email-smtp\.[a-z0-9-]+\.amazonaws\.com$/i,
    text: 'Amazon SES takes the SMTP credentials you create in the SES console, not an IAM access key.',
  },
  {
    pattern: /(^|\.)sendgrid\.net$/i,
    text: 'For SendGrid the username is the word “apikey” and the password is your API key.',
  },
];

const FIELD_OVERRIDES: Partial<Record<CredentialsKeyEnum, Partial<IConfigCredential>>> = {
  [CredentialsKeyEnum.Host]: {
    placeholder: 'smtp.acme.com',
    validation: {
      validate: (value: string) =>
        !value || !INVALID_HOST_PATTERN.test(String(value).trim()) || 'Enter the host name only, like smtp.acme.com',
    },
  },
  [CredentialsKeyEnum.Port]: {
    placeholder: SMTP_ENCRYPTION_PORTS.starttls,
    validation: {
      validate: (value: string) => {
        const port = Number(value);

        return !value || (Number.isInteger(port) && port >= 1 && port <= 65535) || 'Enter a port from 1 to 65535';
      },
    },
  },
  [CredentialsKeyEnum.User]: { displayName: 'Username', placeholder: 'you@acme.com' },
  [CredentialsKeyEnum.TlsOptions]: {
    description: 'One JSON object of Node.js TLS settings, such as a minimum version. Used only with SSL/TLS.',
  },
  [CredentialsKeyEnum.From]: { placeholder: 'hello@acme.com', description: undefined },
  [CredentialsKeyEnum.SenderName]: { placeholder: 'Acme', description: undefined },
  [CredentialsKeyEnum.Domain]: { displayName: 'Domain name', placeholder: 'acme.com' },
  [CredentialsKeyEnum.AccountSid]: {
    displayName: 'Key selector',
    placeholder: 'novu',
    description: 'The part before ._domainkey in the DNS record that holds the public key.',
  },
  [CredentialsKeyEnum.SecretKey]: {
    displayName: 'Private key',
    // A PEM key is several lines, which a one-line field joins into one.
    type: 'textarea',
    placeholder: '-----BEGIN PRIVATE KEY-----',
  },
};

/** The fields a pasted block can fill, in the order they are named back to the user. */
const PASTED_FIELDS = [
  { from: 'host', key: CredentialsKeyEnum.Host, label: 'Host' },
  { from: 'port', key: CredentialsKeyEnum.Port, label: 'Port' },
  { from: 'user', key: CredentialsKeyEnum.User, label: 'Username' },
  { from: 'password', key: CredentialsKeyEnum.Password, label: 'Password' },
  { from: 'from', key: CredentialsKeyEnum.From, label: 'From email address' },
  { from: 'senderName', key: CredentialsKeyEnum.SenderName, label: 'Sender name' },
] as const;

/** A switch reads as a boolean once saved and as a string while the form holds it. */
function isOn(value: string | undefined) {
  return String(value) === 'true';
}

function hasValue(value: string | undefined) {
  return typeof value === 'string' && value.trim().length > 0;
}

function formatList(items: string[]): string {
  if (items.length <= 1) return items.join('');

  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

type CustomSmtpSetupProps = {
  credentials: IConfigCredential[];
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  isReadOnly?: boolean;
};

/**
 * Setup for a custom SMTP server: where it is and how to log in, who the emails are from, and DKIM signing for
 * those who need it. The three TLS switches are one Encryption choice that follows the port, and a pasted
 * connection URL or block of environment variables fills the fields in.
 */
export function CustomSmtpSetup({ credentials, control, setValue, isReadOnly }: CustomSmtpSetupProps) {
  const encryptionLabelId = useId();
  const [foundFields, setFoundFields] = useState<string[]>([]);
  const [showsTlsOptions, setShowsTlsOptions] = useState(false);
  const [showsDkim, setShowsDkim] = useState(false);
  /** Once the user picks the encryption, typing a port no longer changes it. */
  const hasPickedEncryptionRef = useRef(false);

  const host = useWatch({ control, name: `credentials.${CredentialsKeyEnum.Host}` });
  const port = useWatch({ control, name: `credentials.${CredentialsKeyEnum.Port}` });
  const from = useWatch({ control, name: `credentials.${CredentialsKeyEnum.From}` });
  const secure = useWatch({ control, name: `credentials.${CredentialsKeyEnum.Secure}` });
  const requireTls = useWatch({ control, name: `credentials.${CredentialsKeyEnum.RequireTls}` });
  const ignoreTls = useWatch({ control, name: `credentials.${CredentialsKeyEnum.IgnoreTls}` });
  const tlsOptions = useWatch({ control, name: `credentials.${CredentialsKeyEnum.TlsOptions}` });

  // In the order the SMTP client reads the switches: Secure first, then Ignore TLS, then Require TLS.
  let encryption: SmtpEncryption = 'auto';
  if (isOn(secure)) encryption = 'ssl';
  else if (isOn(ignoreTls)) encryption = 'none';
  else if (isOn(requireTls)) encryption = 'starttls';

  const setCredential = (key: string, value: string) =>
    setValue(`credentials.${key}`, value, { shouldDirty: true, shouldTouch: true, shouldValidate: true });

  const applyEncryption = (next: SmtpEncryption) => {
    for (const [key, value] of Object.entries(SMTP_ENCRYPTION_FLAGS[next])) setCredential(key, value);
  };

  /** The port follows the encryption, unless the server listens on one of its own. */
  const followEncryptionWithPort = (next: SmtpEncryption) => {
    const typedPort = typeof port === 'string' ? port.trim() : '';
    if (!typedPort || STANDARD_PORTS.includes(typedPort))
      setCredential(CredentialsKeyEnum.Port, SMTP_ENCRYPTION_PORTS[next]);
  };

  const pickEncryption = (next: SmtpEncryption) => {
    hasPickedEncryptionRef.current = true;
    applyEncryption(next);
    followEncryptionWithPort(next);
  };

  // Until the user picks the encryption it follows the port: 465 is the one that takes TLS from the start, the
  // rest upgrade with STARTTLS.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only when the port changes
  useEffect(() => {
    if (hasPickedEncryptionRef.current || isReadOnly) return;

    const next = port?.trim() === SMTP_ENCRYPTION_PORTS.ssl ? 'ssl' : 'starttls';
    if (next !== encryption) applyEncryption(next);
  }, [port]);

  const handleUsernameBlur = (event: FocusEvent<HTMLDivElement>) => {
    const username = (event.target as HTMLInputElement).value?.trim();
    // Most mailboxes log in with the address they send from.
    if (username && EMAIL_PATTERN.test(username) && !hasValue(from)) setCredential(CredentialsKeyEnum.From, username);
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (isReadOnly) return;
    // A password or a block of TLS settings is taken as pasted, whatever it looks like.
    const targetId = (event.target as HTMLElement).id;
    if (targetId === CredentialsKeyEnum.Password || targetId === CredentialsKeyEnum.TlsOptions) return;

    const parsed = parseSmtpCredentials(event.clipboardData.getData('text/plain'));
    if (!parsed) return;

    // Keeps the whole block out of the field that happened to have focus.
    event.preventDefault();
    event.stopPropagation();

    const found: string[] = [];
    for (const field of PASTED_FIELDS) {
      const value = parsed[field.from];
      if (value === undefined) continue;
      setCredential(field.key, value);
      found.push(field.label);
    }
    if (parsed.encryption) {
      hasPickedEncryptionRef.current = true;
      applyEncryption(parsed.encryption);
      // smtps://host names no port: it is the mode's own, not the 587 the form started with.
      if (parsed.port === undefined) followEncryptionWithPort(parsed.encryption);
      found.push('Encryption');
    }
    setFoundFields(found);
  };

  const credentialByKey = new Map(credentials.map((credential) => [credential.key, credential]));
  const renderField = (key: CredentialsKeyEnum) => {
    const credential = credentialByKey.get(key);
    if (!credential) return null;

    return (
      <CredentialSection
        key={key}
        credential={{ ...credential, ...FIELD_OVERRIDES[key] }}
        control={control}
        isReadOnly={isReadOnly}
      />
    );
  };

  const typedHost = typeof host === 'string' ? host.trim() : '';
  const hostHint = HOST_HINTS.find((hint) => hint.pattern.test(typedHost));
  // A port that usually goes with the other mode is the most common reason an SMTP connection hangs.
  let portMismatch: string | undefined;
  if (port === SMTP_ENCRYPTION_PORTS.ssl && encryption !== 'ssl') portMismatch = 'Port 465 usually needs SSL/TLS.';
  else if (port === SMTP_ENCRYPTION_PORTS.starttls && encryption === 'ssl')
    portMismatch = 'Port 587 usually needs STARTTLS.';
  // Shown once asked for, and for as long as it holds a value, so a mistake in it is never out of sight.
  const showsTlsOptionsField = showsTlsOptions || hasValue(tlsOptions);

  return (
    <SetupStepperRail className="-ml-3 pb-4">
      <SetupStep
        index={1}
        status="current"
        title="Connect your SMTP server"
        description="Copy these from your email service’s SMTP settings. Paste a connection URL or a .env block and Novu fills in the rest."
        extraContent={
          <div className="flex flex-col gap-3" onPasteCapture={handlePaste}>
            <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
              {renderField(CredentialsKeyEnum.Host)}
              {renderField(CredentialsKeyEnum.Port)}
            </div>
            <div className="mb-2 flex flex-col gap-1">
              <span id={encryptionLabelId} className="text-label-xsmall-plus text-fg-subtle">
                Encryption
              </span>
              <SetupSegmentedControl
                aria-labelledby={encryptionLabelId}
                className="w-full max-w-[340px]"
                value={encryption}
                onValueChange={pickEncryption}
                options={ENCRYPTION_OPTIONS}
                disabled={isReadOnly}
              />
              <p
                className={cn('text-paragraph-xsmall', portMismatch ? 'text-warning-base' : 'text-fg-muted')}
                aria-live="polite"
              >
                {portMismatch ?? ENCRYPTION_DESCRIPTIONS[encryption]}
              </p>
            </div>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: reads the field's blur as it bubbles; the div takes no input */}
            <div onBlur={handleUsernameBlur}>{renderField(CredentialsKeyEnum.User)}</div>
            {renderField(CredentialsKeyEnum.Password)}
            {hostHint && (
              <p className="text-paragraph-xsmall text-fg-subtle flex items-start gap-1">
                <RiInformationFill className="text-fg-muted size-4 shrink-0" />
                <span>
                  {hostHint.text}
                  {hostHint.link && (
                    <>
                      {' '}
                      <a href={hostHint.link.url} target="_blank" rel="noopener noreferrer" className="underline">
                        {hostHint.link.label}
                      </a>
                      .
                    </>
                  )}
                </span>
              </p>
            )}
            {showsTlsOptionsField
              ? renderField(CredentialsKeyEnum.TlsOptions)
              : !isReadOnly && (
                  <SetupButton
                    onClick={() => setShowsTlsOptions(true)}
                    leadingIcon={<RiAddLine className="size-3 shrink-0" />}
                    className="self-start"
                  >
                    Add TLS options
                  </SetupButton>
                )}
            {foundFields.length > 0 && (
              <p className="text-paragraph-xsmall text-fg-subtle flex items-center gap-1" aria-live="polite">
                <RiInformationFill className="text-fg-muted size-4 shrink-0" />
                Found {formatList(foundFields)}
              </p>
            )}
          </div>
        }
      />
      <SetupStep
        index={2}
        status="current"
        title="Set the sender"
        description="Who the emails are from. Use an address your SMTP server is allowed to send as."
        extraContent={
          <div className="flex flex-col gap-3" onPasteCapture={handlePaste}>
            {renderField(CredentialsKeyEnum.From)}
            {renderField(CredentialsKeyEnum.SenderName)}
            {/* After the sender: the test needs the server and the address it sends from. */}
            <CredentialsTestSend
              providerId={EmailProviderIdEnum.CustomSMTP}
              providerName="your SMTP server"
              control={control}
              requiredKeys={credentials.filter((credential) => credential.required).map((credential) => credential.key)}
            />
          </div>
        }
      />
      <SetupStep
        index={3}
        status="current"
        title="Sign with DKIM (optional)"
        description="Novu can sign each email with your domain’s DKIM key. Skip this if your SMTP server already signs them."
        extraContent={
          showsDkim ? (
            <div className="flex flex-col gap-3">
              {renderField(CredentialsKeyEnum.Domain)}
              {renderField(CredentialsKeyEnum.AccountSid)}
              {renderField(CredentialsKeyEnum.SecretKey)}
            </div>
          ) : (
            <SetupButton
              onClick={() => setShowsDkim(true)}
              leadingIcon={<RiAddLine className="size-3 shrink-0" />}
              disabled={isReadOnly}
            >
              Add a DKIM key
            </SetupButton>
          )
        }
      />
    </SetupStepperRail>
  );
}
