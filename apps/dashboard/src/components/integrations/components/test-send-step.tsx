import { TelegramConnectButton } from '@novu/react';
import { type IEnvironment, IntegrationConnectionStatusEnum } from '@novu/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { RiCheckboxCircleFill, RiErrorWarningFill, RiLoader4Line } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import {
  type IntegrationTestMessageResult,
  sendIntegrationTestMessage,
  testIntegrationConnection,
} from '@/api/integrations';
import { SetupButton, SetupStep, SetupStepperRail } from '@/components/agents/setup-guide-primitives';
import { ConnectSubscriberProvider, useConnectSubscriber } from '@/components/connect/connect-subscriber-provider';
import { Button } from '@/components/primitives/button';
import { InlineToast } from '@/components/primitives/inline-toast';
import { InputPure, InputRoot, InputWrapper } from '@/components/primitives/input';
import { useEnvironment } from '@/context/environment/hooks';
import { buildRoute, ROUTES } from '@/utils/routes';
import { getIntegrationVerificationQueryKey } from './hooks/use-integration-verification';
import { getTestSendKind, isTypedPhoneTestSend, TEST_SEND_STEP_COPY, type TestSendKind } from './utils/helpers';

/** The integration the connect sheet just created, which the test goes through. */
export type CreatedIntegration = {
  integrationId: string;
  integrationIdentifier: string;
  environmentId: string;
};

type ConnectedTestSendProps = {
  kind: TestSendKind;
  providerName: string;
  integration: CreatedIntegration;
  /** The environment the integration was created in. */
  environment?: IEnvironment;
  /** The dashboard's Novu session runs in the current environment, so it can only link a chat app there. */
  isInCurrentEnvironment: boolean;
  /**
   * Leaves the test step for the integration's settings. The sheet decides how, so what Done would have handed over
   * (a generated webhook secret, how tracking went) goes along.
   */
  onOpenSettings: () => void;
};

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

const SEND_STEP: Record<TestSendKind, { title: string; description: (providerName: string) => string }> = {
  'self-email': {
    title: 'Send yourself a test email',
    description: (providerName) =>
      `Novu sends one email through ${providerName} to the address you’re signed in with. Nobody else gets it.`,
  },
  'own-endpoint': {
    title: 'Send a test request',
    description: () =>
      'Novu sends your endpoint one sample request, signed like a real one. No notification goes to anyone.',
  },
  'linked-chat': {
    title: 'Send yourself a test message',
    description: () => 'Novu messages you from the bot, in the chat you just started with it.',
  },
  'typed-sms': {
    title: 'Text yourself a test',
    description: (providerName) => `Novu sends one SMS through ${providerName} to the number you enter.`,
  },
  'typed-whatsapp': {
    title: 'Send yourself a test message',
    description: () => 'Novu sends one WhatsApp template message from your business number to the number you enter.',
  },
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

type CredentialsCheck = {
  /**
   * "checking" while the provider is asked; "verified" and "refused" are its answer; "unknown" when it has no check,
   * couldn't be reached or didn't say, which leaves the test send to find out.
   */
  state: 'checking' | 'verified' | 'refused' | 'unknown';
  /** What the provider said, when it refused or couldn't be reached. */
  message?: string;
  recheck: () => void;
};

/**
 * Checks the saved credentials with the provider as soon as the integration exists, with the read-only call "Verify
 * integration" makes, so a wrong key is caught before the test send. The result lands where the integration's card
 * and drawer read it.
 */
function useCredentialsCheck(integrationId: string, environment?: IEnvironment): CredentialsCheck {
  const { data, isFetching, refetch } = useQuery({
    queryKey: getIntegrationVerificationQueryKey(integrationId),
    queryFn: () => {
      if (!environment) throw new Error('The integration has no environment.');

      return testIntegrationConnection(integrationId, environment);
    },
    enabled: !!environment,
    retry: false,
    refetchOnWindowFocus: false,
    meta: { showError: false },
  });
  const recheck = () => void refetch();

  if (isFetching) return { state: 'checking', recheck };
  if (data?.status === IntegrationConnectionStatusEnum.VALID) return { state: 'verified', recheck };
  if (data?.status === IntegrationConnectionStatusEnum.INVALID) {
    return { state: 'refused', message: data.message, recheck };
  }

  return {
    state: 'unknown',
    message: data?.status === IntegrationConnectionStatusEnum.UNREACHABLE ? data.message : undefined,
    recheck,
  };
}

/** Says the integration is saved and how the provider took its credentials. */
function CredentialsCheckHeader({
  providerName,
  credentials,
  onOpenSettings,
}: {
  providerName: string;
  credentials: CredentialsCheck;
  onOpenSettings: () => void;
}) {
  if (credentials.state === 'checking') {
    return (
      <div className="flex items-center gap-2" aria-live="polite">
        <RiLoader4Line className="text-text-soft size-5 shrink-0 animate-spin" />
        <div className="flex flex-col">
          <p className="text-label-sm text-text-strong">Checking the credentials with {providerName}…</p>
          <p className="text-paragraph-xs text-text-sub">The integration is saved. This takes a few seconds.</p>
        </div>
      </div>
    );
  }

  if (credentials.state === 'refused') {
    return (
      <div className="flex items-start gap-2" role="alert">
        <RiErrorWarningFill className="text-error-base mt-0.5 size-5 shrink-0" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm text-text-strong">{providerName} refused the credentials</p>
          <p className="text-paragraph-xs text-text-sub break-words">
            {credentials.message} The integration is saved, but it can’t send until they are fixed.
          </p>
          <p className="text-paragraph-xs text-text-sub flex gap-3">
            <button type="button" className="hover:text-text-strong underline" onClick={onOpenSettings}>
              Open it to fix the credentials
            </button>
            <button type="button" className="hover:text-text-strong underline" onClick={credentials.recheck}>
              Check again
            </button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2" aria-live="polite">
      <RiCheckboxCircleFill className="text-success mt-0.5 size-5 shrink-0" />
      <div className="flex min-w-0 flex-col">
        <p className="text-label-sm text-text-strong">{providerName} is connected</p>
        <p className="text-paragraph-xs text-text-sub break-words">
          {credentials.state === 'verified'
            ? `${providerName} accepted the credentials. Try it before you leave.`
            : (credentials.message ?? 'The integration is saved. Try it before you leave.')}
        </p>
      </div>
    </div>
  );
}

/**
 * What the connect sheet shows once the integration exists: it is connected, and the user can get a message through
 * it right away. A chat app that only messages people who acted first has that action as its own step before the
 * send.
 */
function ConnectedTestSend({
  kind,
  providerName,
  integration,
  environment,
  isInCurrentEnvironment,
  onOpenSettings,
}: ConnectedTestSendProps) {
  const [isLinked, setIsLinked] = useState(false);
  const [result, setResult] = useState<IntegrationTestMessageResult>();
  const [failure, setFailure] = useState<string>();
  const [phone, setPhone] = useState('');
  const phoneInputId = useId();
  const needsPhone = isTypedPhoneTestSend(kind);

  const { mutate: sendTest, isPending: isSending } = useMutation({
    mutationFn: () => {
      if (!environment) throw new Error('The integration has no environment.');

      return sendIntegrationTestMessage(integration.integrationId, environment, needsPhone ? phone.trim() : undefined);
    },
    onMutate: () => {
      setFailure(undefined);
      setResult(undefined);
    },
    onSuccess: setResult,
    onError: (error: unknown) =>
      setFailure(error instanceof Error ? error.message : 'Couldn’t send the test. Try again.'),
  });

  const credentials = useCredentialsCheck(integration.integrationId, environment);
  const needsLink = kind === 'linked-chat';
  const isPhoneValid = PHONE_PATTERN.test(phone.trim());
  const hasRecipient = needsPhone ? isPhoneValid : !needsLink || isInCurrentEnvironment;
  // A test through credentials the provider just refused can only fail, with a less direct error.
  const canSend = hasRecipient && credentials.state !== 'checking' && credentials.state !== 'refused';
  const sendStep = SEND_STEP[kind];

  return (
    <div className="flex flex-col gap-4 px-5 py-4">
      <CredentialsCheckHeader providerName={providerName} credentials={credentials} onOpenSettings={onOpenSettings} />

      <SetupStepperRail className="-ml-3 pb-2">
        {needsLink && (
          <SetupStep
            index={1}
            status={isLinked ? 'completed' : 'current'}
            title="Start the bot in Telegram"
            description="Telegram bots can only message people who started them. Open the bot and press Start; that also links the chat to you."
            extraContent={
              <div className="flex flex-col gap-3">
                <InlineToast
                  variant="warning"
                  title="This points the bot at Novu."
                  description="Novu registers its webhook on the bot to see the Start, replacing a webhook the bot already has. Skip the test for a bot another app listens to."
                />
                <TelegramStartButton
                  integrationIdentifier={integration.integrationIdentifier}
                  isInCurrentEnvironment={isInCurrentEnvironment}
                  onLinked={() => setIsLinked(true)}
                  onError={setFailure}
                />
              </div>
            }
          />
        )}
        <SetupStep
          index={needsLink ? 2 : 1}
          status={result ? 'completed' : 'current'}
          title={sendStep.title}
          description={sendStep.description(providerName)}
          extraContent={
            <div className="flex flex-col gap-2">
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
              <div>
                <SetupButton onClick={() => sendTest()} disabled={!canSend || isSending}>
                  {isSending ? 'Sending…' : result ? 'Send again' : SEND_LABELS[kind]}
                </SetupButton>
              </div>
              {result && (
                <p className="text-paragraph-xs text-text-sub flex items-start gap-1" aria-live="polite">
                  <RiCheckboxCircleFill className="text-success mt-0.5 size-3.5 shrink-0" />
                  {describeSent(kind, result)}
                </p>
              )}
              {failure && (
                <div className="flex flex-col gap-1" role="alert">
                  <p className="text-paragraph-xs text-error-base flex items-start gap-1 break-words">
                    <RiErrorWarningFill className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0">{failure}</span>
                  </p>
                  <p className="text-paragraph-xs text-text-soft">
                    The integration is saved either way.{' '}
                    <button
                      type="button"
                      className="text-text-sub hover:text-text-strong underline"
                      onClick={onOpenSettings}
                    >
                      Open it to change its settings
                    </button>
                  </p>
                </div>
              )}
            </div>
          }
        />
      </SetupStepperRail>
    </div>
  );
}

/** The connect sheet's body and footer once the integration exists: the test send, and Done. */
export function ConnectedTestSendView({
  kind,
  providerName,
  integration,
  onDone,
  onOpenSettings,
}: Pick<ConnectedTestSendProps, 'kind' | 'providerName' | 'integration'> & {
  onDone: () => void;
  /** Left out, the integration's settings just open: there is nothing of Done's to take along. */
  onOpenSettings?: () => void;
}) {
  const { environments, currentEnvironment } = useEnvironment();
  const navigate = useNavigate();
  const openSettings =
    onOpenSettings ??
    (() => navigate(buildRoute(ROUTES.INTEGRATIONS_UPDATE, { integrationId: integration.integrationId })));

  return (
    <>
      <div className="scrollbar-custom flex-1 overflow-y-auto">
        <ConnectedTestSend
          kind={kind}
          providerName={providerName}
          integration={integration}
          environment={environments?.find((env) => env._id === integration.environmentId)}
          isInCurrentEnvironment={integration.environmentId === currentEnvironment?._id}
          onOpenSettings={openSettings}
        />
      </div>
      <div className="bg-bg-weak border-stroke-soft flex items-center justify-end gap-2 border-t px-5 py-3">
        <Button
          type="button"
          variant="primary"
          mode="gradient"
          size="2xs"
          className="h-7 rounded-md px-2 text-[13px] leading-[1.1]"
          onClick={onDone}
        >
          Done
        </Button>
      </div>
    </>
  );
}

/** The test step as the setup steps announce it before the integration exists; nothing for a provider without one. */
export function UpcomingTestSendStep({ providerId, index }: { providerId?: string; index: number }) {
  const kind = getTestSendKind(providerId);
  if (!kind) return null;

  return <SetupStep index={index} status="upcoming" {...TEST_SEND_STEP_COPY[kind]} />;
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
