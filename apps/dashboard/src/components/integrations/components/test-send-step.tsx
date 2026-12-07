import { TelegramConnectButton } from '@novu/react';
import type { IIntegration } from '@novu/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { RiCheckboxCircleFill, RiErrorWarningFill } from 'react-icons/ri';
import { useLocation, useNavigate } from 'react-router-dom';
import { type IntegrationTestMessageResult, sendIntegrationTestMessage } from '@/api/integrations';
import { SetupButton } from '@/components/agents/setup-guide-primitives';
import { ConnectSubscriberProvider, useConnectSubscriber } from '@/components/connect/connect-subscriber-provider';
import { InlineToast } from '@/components/primitives/inline-toast';
import { InputPure, InputRoot, InputWrapper } from '@/components/primitives/input';
import { useEnvironment } from '@/context/environment/hooks';
import { cn } from '@/utils/ui';
import type { JustConnectedState } from '../types';
import { SettingsSection } from './provider-setup-layout';
import { getTestSendKind, isTypedPhoneTestSend, type TestSendKind } from './utils/helpers';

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

const SECTION_TITLES: Record<TestSendKind, string> = {
  'self-email': 'Send a test email',
  'own-endpoint': 'Send a test request',
  'linked-chat': 'Send a test message',
  'typed-sms': 'Send a test SMS',
  'typed-whatsapp': 'Send a test message',
};

const DESCRIPTIONS: Record<TestSendKind, (providerName: string) => string> = {
  'self-email': (providerName) =>
    `Novu sends one email through ${providerName} to the address you’re signed in with. Nobody else gets it.`,
  'own-endpoint': () =>
    'Novu sends your endpoint one sample request, signed like a real one. No notification goes to anyone.',
  'linked-chat': () =>
    'Telegram bots can only message people who started them. Open the bot and press Start; Novu then messages you from it.',
  'typed-sms': (providerName) => `Novu sends one SMS through ${providerName} to the number you enter.`,
  'typed-whatsapp': () => 'Novu sends one WhatsApp template message from your business number to the number you enter.',
};

function describeSent(kind: TestSendKind, result: IntegrationTestMessageResult): string {
  if (kind === 'own-endpoint') return 'Your endpoint accepted the request.';
  if (kind === 'linked-chat') return 'Sent. Check your chat with the bot in Telegram.';
  if (kind === 'typed-sms') return `The provider accepted the SMS to ${result.to}. Delivery can take a minute.`;
  if (kind === 'typed-whatsapp') return `Sent to ${result.to}. Check WhatsApp on that phone.`;

  return result.to
    ? `Sent to ${result.to}. It can take a minute, and may land in spam.`
    : 'Sent. Check your inbox; it can take a minute.';
}

/** How long the section stays highlighted when the drawer opens right after connecting. */
const HIGHLIGHT_MS = 2400;

type IntegrationTestSendSectionProps = {
  integration: IIntegration;
  providerName: string;
  /** The test goes through the saved integration, so edits are saved before they can be tried. */
  hasUnsavedChanges: boolean;
  /** Sending through the integration needs write access, like the API that sends it. */
  isReadOnly: boolean;
};

/**
 * "Send a test" in the integration's drawer: one message through the saved integration to the signed-in user, their
 * linked chat, the integration's own endpoint or a number they type. Nothing for a provider without a test send.
 */
export function IntegrationTestSendSection({ isReadOnly, ...props }: IntegrationTestSendSectionProps) {
  const isJustConnected = useJustConnected();
  const kind = getTestSendKind(props.integration.providerId);
  if (!kind || isReadOnly) return null;

  return <TestSendSection {...props} kind={kind} isJustConnected={isJustConnected} />;
}

/**
 * Whether the connect sheet opened the drawer right after connecting, so the test is opened, brought into view and
 * pointed out. Read once: the flag is then dropped from the history entry, so a reload or coming back doesn't repeat it.
 */
function useJustConnected() {
  const location = useLocation();
  const navigate = useNavigate();
  const [isJustConnected] = useState(() => !!(location.state as JustConnectedState | null)?.justConnected);

  // biome-ignore lint/correctness/useExhaustiveDependencies: drop the flag once, on mount.
  useEffect(() => {
    if (!isJustConnected) return;

    // Keeps the rest of the state, such as a generated webhook secret the drawer shows.
    const { justConnected: _, ...rest } = location.state as JustConnectedState & Record<string, unknown>;
    void navigate(`${location.pathname}${location.search}`, { replace: true, state: rest });
  }, []);

  return isJustConnected;
}

function TestSendSection({
  integration,
  providerName,
  hasUnsavedChanges,
  isJustConnected,
  kind,
}: Omit<IntegrationTestSendSectionProps, 'isReadOnly'> & { kind: TestSendKind; isJustConnected: boolean }) {
  const { environments, currentEnvironment } = useEnvironment();
  const environment = environments?.find((env) => env._id === integration._environmentId);
  const isInCurrentEnvironment = integration._environmentId === currentEnvironment?._id;
  const [result, setResult] = useState<IntegrationTestMessageResult>();
  const [failure, setFailure] = useState<string>();
  const [phone, setPhone] = useState('');
  const [isHighlighted, setIsHighlighted] = useState(!!isJustConnected);
  const phoneInputId = useId();
  const sectionRef = useRef<HTMLDivElement>(null);
  const needsPhone = isTypedPhoneTestSend(kind);
  const needsLink = kind === 'linked-chat';

  useEffect(() => {
    if (!isJustConnected) return;

    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const timeoutId = setTimeout(() => setIsHighlighted(false), HIGHLIGHT_MS);

    return () => clearTimeout(timeoutId);
  }, [isJustConnected]);

  const { mutate: sendTest, isPending: isSending } = useMutation({
    mutationFn: () => {
      if (!environment) throw new Error('The integration has no environment.');

      return sendIntegrationTestMessage(integration._id, environment, needsPhone ? phone.trim() : undefined);
    },
    onMutate: () => {
      setFailure(undefined);
      setResult(undefined);
    },
    onSuccess: setResult,
    onError: (error: unknown) =>
      setFailure(error instanceof Error ? error.message : 'Couldn’t send the test. Try again.'),
  });

  const isPhoneValid = PHONE_PATTERN.test(phone.trim());
  const hasRecipient = needsPhone ? isPhoneValid : !needsLink || isInCurrentEnvironment;
  const canSend = hasRecipient && !hasUnsavedChanges && integration.active;
  let hint: string | undefined;
  if (hasUnsavedChanges) hint = 'Save your changes to test them.';
  else if (!integration.active) hint = 'Turn the integration on to test it.';

  return (
    <div
      ref={sectionRef}
      className={cn(
        'scroll-my-4 rounded-[10px] transition-shadow duration-700',
        isHighlighted && 'shadow-[0_0_0_3px_rgba(221,36,99,0.18)]'
      )}
    >
      {/* Collapsed until asked for, except right after connecting, when trying it is the next step. */}
      <SettingsSection title={SECTION_TITLES[kind]} defaultOpen={isJustConnected}>
        <div className="flex flex-col gap-3">
          <p className="text-paragraph-xs text-text-sub">{DESCRIPTIONS[kind](providerName)}</p>
          {needsLink && (
            <div className="flex flex-col gap-3">
              <InlineToast
                variant="warning"
                title="This points the bot at Novu."
                description="Novu registers its webhook on the bot to see the Start, replacing a webhook the bot already has. Skip the test for a bot another app listens to."
              />
              <TelegramStartButton
                integrationIdentifier={integration.identifier}
                isInCurrentEnvironment={isInCurrentEnvironment}
                onLinked={() => setFailure(undefined)}
                onError={setFailure}
              />
            </div>
          )}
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
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && canSend && !isSending) sendTest();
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
            {hint && <span className="text-paragraph-xs text-text-soft">{hint}</span>}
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
      </SettingsSection>
    </div>
  );
}

type TelegramStartButtonProps = {
  integrationIdentifier: string;
  isInCurrentEnvironment: boolean;
  onLinked: () => void;
  onError: (message: string) => void;
};

const OPEN_TELEGRAM_LABEL = 'Open Telegram ↗';

/** Links the signed-in dashboard user's Telegram chat, with the same button their users will click. */
function TelegramStartButton(props: TelegramStartButtonProps) {
  if (!props.isInCurrentEnvironment) {
    return (
      <div className="flex flex-col gap-1.5">
        <div>
          <SetupButton disabled>{OPEN_TELEGRAM_LABEL}</SetupButton>
        </div>
        <p className="text-text-soft text-label-xs">
          Switch the dashboard to the integration’s environment to test it.
        </p>
      </div>
    );
  }

  return (
    <ConnectSubscriberProvider>
      <TelegramStartConnect {...props} />
    </ConnectSubscriberProvider>
  );
}

function TelegramStartConnect({ integrationIdentifier, onLinked, onError }: TelegramStartButtonProps) {
  const { subscriberId, isReady } = useConnectSubscriber();

  if (!isReady) {
    return (
      <div>
        <SetupButton disabled>{OPEN_TELEGRAM_LABEL}</SetupButton>
      </div>
    );
  }

  return (
    <div>
      <TelegramConnectButton
        integrationIdentifier={integrationIdentifier}
        subscriberId={subscriberId}
        connectLabel={OPEN_TELEGRAM_LABEL}
        connectedLabel="Bot started"
        onConnectSuccess={onLinked}
        onConnectError={() =>
          onError('Couldn’t link Telegram. The API needs a public HTTPS address for the bot to reach; then try again.')
        }
        appearance={{ elements: { channelConnectButton: 'nt-h-8 nt-px-3 nt-rounded-lg' } }}
      />
    </div>
  );
}
