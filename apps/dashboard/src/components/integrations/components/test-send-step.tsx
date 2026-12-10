import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { type Control, useFormState, useWatch } from 'react-hook-form';
import { RiCheckboxCircleFill, RiErrorWarningFill } from 'react-icons/ri';
import { type IntegrationTestMessageResult, sendUnsavedIntegrationTestMessage } from '@/api/integrations';
import { SetupButton } from '@/components/agents/setup-guide-primitives';
import { InputPure, InputRoot, InputWrapper } from '@/components/primitives/input';
import { useEnvironment } from '@/context/environment/hooks';
import type { IntegrationFormData } from '../types';
import { cleanCredentials, getTestSendKind, isTypedPhoneTestSend, type TestSendKind } from './utils/helpers';

const SEND_LABELS: Record<TestSendKind, string> = {
  'self-email': 'Send test email',
  'own-endpoint': 'Send test request',
  'linked-chat': 'Send test message',
  'typed-sms': 'Send test SMS',
  'typed-whatsapp': 'Send test message',
};

/** E.164: a plus, the country code and the number, digits only. */
const PHONE_PATTERN = /^\+[1-9]\d{6,14}$/;

/** What sending to a typed number costs or needs, said before the user sends. */
const PHONE_NOTES: Partial<Record<TestSendKind, string>> = {
  'typed-sms':
    'The provider bills this like any SMS. Trial and sandbox accounts only reach numbers verified with the provider.',
  'typed-whatsapp':
    'Novu sends a template, so you don’t have to message the number first. While your Meta app is in development mode, the number has to be on its test recipient list.',
};

/** Where the test goes, said next to the button. */
const DESCRIPTIONS: Partial<Record<TestSendKind, (providerName: string) => string>> = {
  'self-email': (providerName) => `Novu sends one email through ${providerName} to the address you’re signed in with.`,
  'own-endpoint': () => 'Novu sends your endpoint one sample request, signed like a real one.',
  'typed-sms': (providerName) => `Novu sends one SMS through ${providerName} to the number you enter.`,
  'typed-whatsapp': () => 'Novu sends one WhatsApp template message from your business number.',
};

function describeSent(kind: TestSendKind, result: IntegrationTestMessageResult): string {
  if (kind === 'own-endpoint') return 'Your endpoint accepted the request.';
  if (kind === 'typed-sms') return `The provider accepted the SMS to ${result.to}. Delivery can take a minute.`;
  if (kind === 'typed-whatsapp') return `Sent to ${result.to}. Check WhatsApp on that phone.`;

  return result.to
    ? `Sent to ${result.to}. It can take a minute, and may land in spam.`
    : 'Sent. Check your inbox; it can take a minute.';
}

/** A credential as the form holds it; switches can hold a boolean despite the form's type. */
type CredentialValue = IntegrationFormData['credentials'][string] | boolean | undefined;

function hasValue(value: CredentialValue) {
  return value !== undefined && value !== null && (typeof value !== 'string' || value.trim() !== '');
}

type CredentialsTestSendProps = {
  providerId: string;
  providerName: string;
  control: Control<IntegrationFormData>;
  /** The credentials the provider needs to send: the button waits until each one is filled in. */
  requiredKeys: string[];
};

/**
 * "Send test" under the credentials in the connect form: one fixed message through what the form holds, before
 * anything is saved, so a wrong key or sender shows up before "Connect provider". Nothing for a provider without a
 * test send, nor for one whose recipient needs the integration to exist first (a Telegram bot to start).
 */
export function CredentialsTestSend(props: CredentialsTestSendProps) {
  const kind = getTestSendKind(props.providerId);
  if (!kind || !DESCRIPTIONS[kind]) return null;

  return <CredentialsTestSendRow {...props} kind={kind} />;
}

function CredentialsTestSendRow({
  providerId,
  providerName,
  control,
  requiredKeys,
  kind,
}: CredentialsTestSendProps & { kind: TestSendKind }) {
  const { environments } = useEnvironment();
  const credentials = useWatch({ control, name: 'credentials' });
  const environmentId = useWatch({ control, name: 'environmentId' });
  const { errors } = useFormState({ control, name: 'credentials' });
  const [result, setResult] = useState<IntegrationTestMessageResult>();
  const [failure, setFailure] = useState<string>();
  const [phone, setPhone] = useState('');
  const phoneInputId = useId();
  const needsPhone = isTypedPhoneTestSend(kind);
  const environment = environments?.find((env) => env._id === environmentId);

  const { mutate: sendTest, isPending: isSending } = useMutation({
    mutationFn: () => {
      if (!environment) throw new Error('Pick an environment first.');

      return sendUnsavedIntegrationTestMessage(environment, {
        providerId,
        credentials: cleanCredentials(credentials ?? {}),
        to: needsPhone ? phone.trim() : undefined,
      });
    },
    onMutate: () => {
      setFailure(undefined);
      setResult(undefined);
    },
    onSuccess: setResult,
    onError: (error: unknown) =>
      setFailure(error instanceof Error ? error.message : 'Couldn’t send the test. Try again.'),
    meta: { showError: false },
  });

  const isFilled = requiredKeys.every((key) => hasValue(credentials?.[key])) && !errors.credentials;
  const isPhoneValid = PHONE_PATTERN.test(phone.trim());
  const canSend = isFilled && (!needsPhone || isPhoneValid) && !!environment;

  return (
    <div className="border-stroke-soft flex flex-col gap-2 border-t pt-3">
      <p className="text-label-xs text-text-soft">{DESCRIPTIONS[kind]?.(providerName)} Nothing is saved.</p>
      {needsPhone && (
        <div className="flex flex-col gap-1">
          <label htmlFor={phoneInputId} className="text-label-xs text-text-sub">
            Your phone number
          </label>
          <InputRoot size="xs" hasError={phone.trim() !== '' && !isPhoneValid} className="max-w-60">
            <InputWrapper>
              <InputPure
                id={phoneInputId}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                // The row sits inside the connect form: Enter sends the test instead of connecting.
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  if (canSend && !isSending) sendTest();
                }}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+14155550123"
              />
            </InputWrapper>
          </InputRoot>
          <p className="text-paragraph-xs text-text-soft">
            With the country code, like +14155550123. {PHONE_NOTES[kind]}
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <SetupButton onClick={() => sendTest()} disabled={!canSend || isSending}>
          {isSending ? 'Sending…' : result ? 'Send again' : SEND_LABELS[kind]}
        </SetupButton>
        {!isFilled && <span className="text-paragraph-xs text-text-soft">Fill in the credentials to try them.</span>}
      </div>
      {result && (
        <p className="text-paragraph-xs text-text-sub flex items-start gap-1" aria-live="polite">
          <RiCheckboxCircleFill className="text-success mt-0.5 size-3.5 shrink-0" />
          {describeSent(kind, result)}
        </p>
      )}
      {failure && (
        <p className="text-paragraph-xs text-error-base flex items-start gap-1 break-words" role="alert">
          <RiErrorWarningFill className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0">{failure}</span>
        </p>
      )}
    </div>
  );
}
