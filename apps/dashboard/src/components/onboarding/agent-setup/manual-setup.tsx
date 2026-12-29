import { SUBSCRIBER_TOKENS_DOCS_URL } from '@novu/shared';
import { type ReactNode, useEffect, useState } from 'react';
import { RiCheckLine } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { useAuth } from '@/context/auth/hooks';
import { useAgentSetupProgress } from '@/hooks/use-agent-setup-progress';
import { useInboxAuth, useSavedInboxHmac } from '@/hooks/use-inbox-auth';
import { useSaveAgentSetupPath } from '@/hooks/use-save-agent-setup-path';
import { useTelemetry } from '@/hooks/use-telemetry';
import { apiHostnameManager } from '@/utils/api-hostname-manager';
import { buildRoute, ROUTES } from '@/utils/routes';
import { type GuideIdentity, tokenRouteSnippet } from '@/utils/subscriber-token-setup';
import { TelemetryEvent } from '@/utils/telemetry';
import { cn } from '@/utils/ui';
import { AgentSetupFigure, type AgentSetupFigureInbox, type AgentSetupFigureWorkflow } from './agent-setup-figure';
import { formatAppHost } from './first-notification';
import { type LiveInbox, liveInboxOf } from './live-inbox';
import {
  buildInboxSnippet,
  buildInstallCommand,
  describeInboxSnippet,
  describeTokenRoute,
  type InboxSnippetInput,
  MANUAL_SETUP_FRAMEWORKS,
  type ManualSetupFramework,
  type ManualSetupFrameworkId,
  manualSetupIdentity,
  PACKAGE_MANAGERS,
  type PackageManager,
  splitAtFilledValues,
} from './manual-setup-frameworks';
import {
  FirstNotificationSteps,
  FOCUS_RING,
  MethodSwitch,
  SetupPage,
  type SetupStatus,
  SkipSetup,
  Step,
  setupSubtitle,
  useIsInboxConnected,
} from './setup-parts';
import { type FirstNotificationState, useFirstNotification } from './use-first-notification';
import { useManualSetupWorkflow } from './use-manual-setup-workflow';

const ASSETS = '/images/onboarding/agent-setup';
const FRAMEWORK_ASSETS = `${ASSETS}/frameworks`;
const DEFAULT_API_HOSTNAME = 'https://api.novu.co';
const DEFAULT_WEBSOCKET_HOSTNAME = 'https://ws.novu.co';
const LIGHT_FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white';

const NEXTJS_MASK_STYLE = {
  maskImage: `url("${FRAMEWORK_ASSETS}/nextjs-mask.svg")`,
  maskSize: '32px 32px',
  maskRepeat: 'no-repeat',
} as const;

function FrameworkIcon({ id }: { id: ManualSetupFrameworkId }) {
  switch (id) {
    case 'nextjs':
      return (
        <span className="block size-8" style={NEXTJS_MASK_STYLE}>
          <img src={`${FRAMEWORK_ASSETS}/nextjs.svg`} alt="" className="block size-8 max-w-none" />
        </span>
      );
    case 'svelte':
      return <img src={`${FRAMEWORK_ASSETS}/svelte.png`} alt="" className="h-8 w-[26.584px] max-w-none object-cover" />;
    case 'angular':
      return <img src={`${FRAMEWORK_ASSETS}/angular.png`} alt="" className="size-8 max-w-none object-cover" />;
    default:
      return <img src={`${FRAMEWORK_ASSETS}/${id}.svg`} alt="" className="block size-8 max-w-none" />;
  }
}

function FrameworkPicker({
  selected,
  onSelect,
}: {
  selected: ManualSetupFrameworkId;
  onSelect: (id: ManualSetupFrameworkId) => void;
}) {
  return (
    <fieldset className="flex flex-wrap items-start gap-2 py-1 pl-6">
      <legend className="sr-only">Your framework</legend>
      {MANUAL_SETUP_FRAMEWORKS.map((framework) => {
        const isSelected = framework.id === selected;

        return (
          <button
            key={framework.id}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onSelect(framework.id)}
            className={cn(
              'flex size-[100px] shrink-0 flex-col items-center justify-center gap-3 rounded-lg transition-colors',
              isSelected ? 'bg-[#f4f5f6]' : 'hover:bg-[#f4f5f680]',
              FOCUS_RING
            )}
          >
            <span className="flex size-8 items-center justify-center">
              <FrameworkIcon id={framework.id} />
            </span>
            <span className="whitespace-nowrap text-sm font-medium leading-5 tracking-[-0.006em] text-[#525866]">
              {framework.label}
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [isCopied, setIsCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      showErrorToast('Could not copy. Select the text and copy it.');

      return;
    }

    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={isCopied ? 'Copied' : label}
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded p-1 hover:bg-[#ffffff14]',
        LIGHT_FOCUS_RING
      )}
    >
      {isCopied ? (
        <RiCheckLine className="size-4 text-[#99a0ae]" />
      ) : (
        <img src={`${ASSETS}/square-two-stack.svg`} alt="" className="block size-4 max-w-none" />
      )}
    </button>
  );
}

function CodeBlock({ header, copy, children }: { header: ReactNode; copy: ReactNode; children: ReactNode }) {
  return (
    <div className="flex w-full flex-col overflow-hidden rounded-xl bg-[#0e121be6] shadow-[inset_0_0_0_1px_#18181b,inset_0_0_0_1.5px_#ffffff1a]">
      <div className="flex w-full items-center gap-3 px-4 py-2">
        <div className="min-w-0 flex-1 text-xs font-medium leading-4">{header}</div>
        {copy}
      </div>
      <div className="w-full px-[5px] pb-[5px]">
        <div className="font-code flex items-start gap-4 overflow-x-auto rounded-lg border border-[#0e121be6] bg-[#0e121be6] p-3 text-xs leading-[1.5]">
          {children}
        </div>
      </div>
    </div>
  );
}

function InstallCommand({ framework, identity }: { framework: ManualSetupFramework; identity: GuideIdentity['kind'] }) {
  const [packageManager, setPackageManager] = useState<PackageManager>('npm');
  const command = buildInstallCommand(framework, packageManager, identity);

  return (
    <CodeBlock
      header={
        <div className="flex items-center gap-3.5">
          {PACKAGE_MANAGERS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === packageManager}
              onClick={() => setPackageManager(option)}
              className={cn(
                'rounded-sm transition-colors',
                option === packageManager ? 'text-white' : 'text-[#99a0ae] hover:text-white',
                LIGHT_FOCUS_RING
              )}
            >
              {option}
            </button>
          ))}
        </div>
      }
      copy={<CopyButton text={command} label="Copy the install command" />}
    >
      <span aria-hidden className="shrink-0 text-[#525866]">
        ❯
      </span>
      <pre className="font-code min-w-0 flex-1 whitespace-pre text-white">{command}</pre>
    </CodeBlock>
  );
}

function SourceCode({
  fileName,
  code,
  filledValues = [],
}: {
  fileName: string;
  code: string;
  filledValues?: string[];
}) {
  const lineCount = code.split('\n').length;

  return (
    <CodeBlock
      header={<span className="text-[#99a0ae]">{fileName}</span>}
      copy={<CopyButton text={code} label={`Copy the code of ${fileName}`} />}
    >
      <span aria-hidden className="shrink-0 whitespace-pre text-right text-[#ffffff4d]">
        {Array.from({ length: lineCount }, (_, index) => index + 1).join('\n')}
      </span>
      <pre className="font-code min-w-0 flex-1 whitespace-pre text-[#ffffffb8]">
        {splitAtFilledValues(code, filledValues).map((segment, index) =>
          segment.isFilled ? (
            // The same value can be in the code twice, and the segments are never reordered.
            <span key={`${segment.text}-${index}`} className="font-medium text-white">
              {segment.text}
            </span>
          ) : (
            segment.text
          )
        )}
      </pre>
    </CodeBlock>
  );
}

/** The Inbox is connected, but Novu could not prepare the workflow that the send step sends. */
export type SendStepProblem = { isRetrying: boolean; onRetry: () => void };

const STROKE_BUTTON_STYLE = {
  backgroundImage: 'linear-gradient(180deg, #00000000 30%, #00000005 100%), linear-gradient(90deg, #fff 0%, #fff 100%)',
} as const;

function InstallSteps({
  framework,
  snippetInput,
  showProductionTokensNote,
  sendStepProblem,
}: {
  framework: ManualSetupFramework;
  snippetInput: InboxSnippetInput;
  showProductionTokensNote: boolean;
  sendStepProblem?: SendStepProblem;
}) {
  const identity = snippetInput.identity.kind;
  const snippet = buildInboxSnippet(framework.id, snippetInput);
  const tokenRoute = describeTokenRoute(framework.id);

  return (
    <ol className="flex w-full flex-col">
      <Step
        number={1}
        title="Install the package"
        description={`${framework.packageName} is the package that powers the Inbox.`}
        isActive
      >
        <InstallCommand framework={framework} identity={identity} />
      </Step>
      <Step
        number={2}
        title={`Add the Inbox code to your ${framework.label} app`}
        description={describeInboxSnippet(framework.id, identity)}
        isActive
      >
        <SourceCode fileName={framework.fileName} code={snippet.code} filledValues={snippet.filledValues} />
        {identity === 'token' ? (
          <>
            <p className="text-xs leading-4 text-[#525866]">{tokenRoute.note}</p>
            <SourceCode fileName={tokenRoute.fileName} code={tokenRouteSnippet()} />
          </>
        ) : null}
        {showProductionTokensNote ? (
          <p className="text-xs leading-4 text-[#525866]">
            This works in Development. Before you go live,{' '}
            <a
              href={SUBSCRIBER_TOKENS_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={cn('rounded-sm underline underline-offset-2 hover:text-[#0e121b]', FOCUS_RING)}
            >
              sign users in with subscriber tokens
            </a>
            .
          </p>
        ) : null}
      </Step>
      <Step
        number={3}
        title="Send your first notification"
        description={
          sendStepProblem
            ? 'Your Inbox is connected, but Novu could not prepare the demo workflow to send.'
            : 'Run your app to load the Inbox. Then send one from here, or with one API call.'
        }
        isActive={Boolean(sendStepProblem)}
        isLast
      >
        {sendStepProblem ? (
          <button
            type="button"
            onClick={sendStepProblem.onRetry}
            disabled={sendStepProblem.isRetrying}
            className={cn(
              'self-start rounded-md border border-[#e1e4ea] px-2.5 py-1.5 text-xs font-medium leading-4 text-[#525866] shadow-[0_1px_2px_0_#0a0d1408] hover:text-[#0e121b] disabled:opacity-60',
              FOCUS_RING
            )}
            style={STROKE_BUTTON_STYLE}
          >
            {sendStepProblem.isRetrying ? 'Trying again…' : 'Try again'}
          </button>
        ) : null}
      </Step>
    </ol>
  );
}

function setupStatus(isInboxConnected: boolean, firstNotification?: FirstNotificationState): SetupStatus {
  if (firstNotification?.delivered) return { tone: 'connected', text: 'First notification delivered' };
  if (firstNotification) return { tone: 'connected', text: 'Inbox connected' };
  if (isInboxConnected) return { tone: 'done', text: 'Your Inbox is connected' };

  return { tone: 'waiting', text: 'Waiting for your Inbox to load' };
}

function figureWorkflow(firstNotification?: FirstNotificationState): AgentSetupFigureWorkflow | undefined {
  return firstNotification?.workflow ? { ...firstNotification.workflow, caption: 'DEMO' } : undefined;
}

function figureInbox(firstNotification?: FirstNotificationState, live?: LiveInbox): AgentSetupFigureInbox {
  if (!firstNotification) return { status: 'not-connected' };

  const { delivered, workflow } = firstNotification;

  if (!delivered) return { status: 'connected', live };

  // An In-App message can have no subject. The name of the workflow that sent it is then its title. Another workflow
  // than the demo one can have sent it, and only its identifier is known then.
  const sentBy = workflow?.workflowId === delivered.workflowId ? workflow?.name : undefined;
  const title = delivered.subject ?? sentBy ?? delivered.workflowId ?? workflow?.name ?? 'Notification';

  return { status: 'delivered', notification: { title, body: delivered.body }, live };
}

type ManualSetupProps = {
  /** Goes back to the setup with a coding agent. */
  onAgentSetup: () => void;
};

type ManualSetupViewProps = ManualSetupProps & {
  /** The keys of the Development environment, as the Inbox code shows them. */
  snippetInput: InboxSnippetInput;
  /** Production needs subscriber tokens and the code on the screen does not use them. */
  showProductionTokensNote: boolean;
  isInboxConnected: boolean;
  /** Present once the Inbox is connected and the demo workflow is ready: the screen then shows the send step. */
  firstNotification?: FirstNotificationState;
  /** Present when the Inbox is connected and the demo workflow could not be prepared. */
  sendStepProblem?: SendStepProblem;
  /** `localhost:3000`: where the user's app loaded the Inbox, when Novu knows it. */
  appHost?: string;
  /** How to open the Inbox of the user's app in the preview. Without it the preview is the drawn Inbox. */
  liveInbox?: LiveInbox;
  onSkip: () => void;
  onGoToDashboard: () => void;
  onNextStep?: () => void;
};

/** The manual setup screen without its data: the container below gives it the keys and the actions. */
export function ManualSetupView({
  snippetInput,
  showProductionTokensNote,
  isInboxConnected,
  firstNotification,
  sendStepProblem,
  appHost,
  liveInbox,
  onAgentSetup,
  onSkip,
  onGoToDashboard,
  onNextStep,
}: ManualSetupViewProps) {
  const [frameworkId, setFrameworkId] = useState<ManualSetupFrameworkId>(MANUAL_SETUP_FRAMEWORKS[0].id);
  const framework =
    MANUAL_SETUP_FRAMEWORKS.find((candidate) => candidate.id === frameworkId) ?? MANUAL_SETUP_FRAMEWORKS[0];

  return (
    <SetupPage
      status={setupStatus(isInboxConnected, firstNotification)}
      subtitle={setupSubtitle(firstNotification)}
      figure={
        <AgentSetupFigure
          workflow={figureWorkflow(firstNotification)}
          inbox={figureInbox(firstNotification, liveInbox)}
        />
      }
    >
      {firstNotification ? (
        <div className="mt-7">
          <FirstNotificationSteps
            doneSteps={[
              { title: 'Install the package', description: `You installed ${framework.packageName} in your app.` },
              {
                title: 'Add the Inbox code to your app',
                description: appHost ? `Loaded on ${appHost}.` : 'Loaded in your app.',
              },
            ]}
            sendDescription="Send it from here, or run the command."
            firstNotification={firstNotification}
            onGoToDashboard={onGoToDashboard}
            onNextStep={onNextStep}
          />
        </div>
      ) : (
        <>
          <div className="mt-9 flex flex-col gap-6">
            <MethodSwitch method="manual" onChange={onAgentSetup} />
            <FrameworkPicker selected={frameworkId} onSelect={setFrameworkId} />
            <InstallSteps
              framework={framework}
              snippetInput={snippetInput}
              showProductionTokensNote={showProductionTokensNote}
              sendStepProblem={sendStepProblem}
            />
          </div>

          <SkipSetup onSkip={onSkip} />
        </>
      )}
    </SetupPage>
  );
}

// The Inbox needs the hosts only when they are not Novu's default ones, as in the EU region. Both are the hosts of
// the selected region: the application identifier works only there.
function nonDefaultHosts(): Pick<InboxSnippetInput, 'backendUrl' | 'socketUrl'> {
  const apiHostname = apiHostnameManager.getHostname();
  const socketHostname = apiHostnameManager.getWebSocketHostname();

  return {
    ...(apiHostname && apiHostname !== DEFAULT_API_HOSTNAME ? { backendUrl: apiHostname.replace(/\/$/, '') } : {}),
    ...(socketHostname && socketHostname !== DEFAULT_WEBSOCKET_HOSTNAME
      ? { socketUrl: socketHostname.replace(/^https:\/\//, 'wss://') }
      : {}),
  };
}

// How long the progress waits for the setup path to be saved. The path is analytics: the screen does not wait longer.
const PATH_SAVE_WAIT_MS = 3000;

/** The setup by hand: pick a framework, install the package, add the Inbox code, then send the first notification. */
export function ManualSetup({ onAgentSetup }: ManualSetupProps) {
  const navigate = useNavigate();
  const telemetry = useTelemetry();
  const { currentUser } = useAuth();
  const saveSetupPath = useSaveAgentSetupPath();
  const isInboxConnected = useIsInboxConnected() === true;

  const [isPathSaved, setIsPathSaved] = useState(false);

  // The user is on the manual steps: by the switch or by the link. The funnel events then carry this path. The
  // progress is read only after the path is saved: the API sends an event the first time a read shows its step, with
  // the path it has at that moment. A save that fails or takes too long does not hold the screen.
  useEffect(() => {
    const saving = saveSetupPath('manual');
    if (!saving) return;

    let isCurrent = true;
    const release = () => {
      if (isCurrent) setIsPathSaved(true);
    };
    const timer = setTimeout(release, PATH_SAVE_WAIT_MS);
    void saving.then(release);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [saveSetupPath]);
  // The keys are the Development ones, and that environment is watched, whichever one the user has selected.
  const { progress, environment } = useAgentSetupProgress({ enabled: isPathSaved });
  const auth = useInboxAuth(environment);
  const identity = manualSetupIdentity(auth, environment, useSavedInboxHmac(environment?._id));
  const demoWorkflow = useManualSetupWorkflow(environment, isInboxConnected);

  const firstNotification = useFirstNotification({
    environment,
    progress,
    workflows: demoWorkflow.workflow ? [demoWorkflow.workflow] : [],
    areWorkflowStepsLoaded: demoWorkflow.isLoaded,
    enabled: isInboxConnected,
    onSent: () => telemetry(TelemetryEvent.INBOX_NOTIFICATION_SENT, { source: 'manual-setup' }),
  });

  const handleSkip = () => {
    telemetry(TelemetryEvent.SKIP_ONBOARDING_CLICKED, { usecase: 'inbox', skippedFrom: 'manual-setup' });
    void navigate(ROUTES.WELCOME);
  };

  const handleGoToDashboard = () => {
    telemetry(TelemetryEvent.ONBOARDING_COMPLETED, { usecase: 'inbox', completedFrom: 'manual-setup' });
    // The setup ran on Development, so the dashboard opens there.
    void navigate(
      environment?.slug ? buildRoute(ROUTES.WELCOME, { environmentSlug: environment.slug }) : ROUTES.WELCOME
    );
  };

  return (
    <ManualSetupView
      snippetInput={{
        applicationIdentifier: environment?.identifier ?? '',
        subscriberId: currentUser?._id ?? '',
        identity,
        ...nonDefaultHosts(),
      }}
      showProductionTokensNote={auth === 'token' && identity.kind !== 'token'}
      isInboxConnected={isInboxConnected}
      firstNotification={firstNotification}
      sendStepProblem={
        isInboxConnected && demoWorkflow.hasFailed
          ? { isRetrying: demoWorkflow.isRetrying, onRetry: demoWorkflow.retry }
          : undefined
      }
      appHost={formatAppHost(progress?.inbox?.origin)}
      liveInbox={liveInboxOf(environment, progress)}
      onAgentSetup={onAgentSetup}
      onSkip={handleSkip}
      onGoToDashboard={handleGoToDashboard}
      onNextStep={() => telemetry(TelemetryEvent.INBOX_NEXT_STEP_CLICKED, { nextStep: 'mcp', from: 'manual-setup' })}
    />
  );
}
