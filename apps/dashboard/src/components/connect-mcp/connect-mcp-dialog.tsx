import { type ReactNode, useState } from 'react';
import { RiArrowDownSLine, RiArrowRightUpLine, RiBookMarkedLine, RiPlugLine } from 'react-icons/ri';
import { openInAgent } from '@/components/onboarding/agent-setup/agent-prompt-card';
import { CODING_AGENTS } from '@/components/onboarding/agent-setup/coding-agents';
import { Button } from '@/components/primitives/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/primitives/collapsible';
import { CopyableTerminalBlock } from '@/components/primitives/copyable-terminal-block';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/primitives/dialog';
import {
  SegmentedControl,
  SegmentedControlList,
  SegmentedControlTrigger,
} from '@/components/primitives/segmented-control';
import { TabsContent } from '@/components/primitives/tabs';
import { CopyPromptLink } from '@/components/welcome/home/copy-prompt-link';
import { buildConnectMcpPrompt, getMcpServerUrl, MCP_DOCS_URL } from '@/components/welcome/home/get-started-prompts';
import { StepIndicator } from '@/components/welcome/home/setup-steps-card';
import { useTelemetry } from '@/hooks/use-telemetry';
import { apiHostnameManager } from '@/utils/api-hostname-manager';
import { TelemetryEvent } from '@/utils/telemetry';
import { cn } from '@/utils/ui';
import {
  getDefaultMcpClientId,
  getMcpClient,
  MCP_CLIENTS,
  type McpClient,
  type McpClientId,
  type McpClientStep,
  type McpStepContent,
} from './mcp-clients';

const CHECK_PROMPT = 'List my Novu workflows.';

const CARD_SHADOW =
  'shadow-[0px_0px_0px_1px_rgba(25,28,33,0.04),0px_1px_2px_0px_rgba(25,28,33,0.06),0px_0px_2px_0px_rgba(0,0,0,0.08)]';

type ConnectMcpAction =
  | 'select-client'
  | 'install-skills'
  | 'install-server'
  | 'open-in-agent'
  | 'open-docs'
  | 'copy-prompt'
  | 'copy-check-prompt';

/** The grey tray with a label and a white card in it, as on the Get started screen. */
function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="bg-bg-weak flex flex-col rounded-[10px] p-1">
      <h3 className="text-text-soft text-code-xs font-code px-2 py-1.5 font-medium uppercase leading-4 tracking-wider">
        {label}
      </h3>
      <div className={cn('bg-bg-white rounded-md', CARD_SHADOW)}>{children}</div>
    </section>
  );
}

function ExternalLinkButton({ label, href, onClick }: { label: string; href: string; onClick: () => void }) {
  return (
    <Button asChild variant="secondary" mode="outline" size="2xs" className="shrink-0">
      <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        {label}
        <RiArrowRightUpLine className="size-3.5" aria-hidden />
      </a>
    </Button>
  );
}

function StepContent({ content: { command, configFile, serverUrl } }: { content: McpStepContent }) {
  return (
    <>
      {command ? (
        <CopyableTerminalBlock
          displayCommand={command}
          copyCommand={command}
          commandClassName="min-w-0 whitespace-pre-wrap break-words"
        />
      ) : null}
      {configFile ? (
        <CopyableTerminalBlock title={configFile.path} displayCommand={configFile.code} copyCommand={configFile.code} />
      ) : null}
      {serverUrl ? (
        <CopyableTerminalBlock title="Server URL" displayCommand={serverUrl} copyCommand={serverUrl} />
      ) : null}
    </>
  );
}

/** The other way to do a step. It stays closed, so the step shows one thing to do. */
function StepAlternative({ alternative }: { alternative: NonNullable<McpClientStep['alternative']> }) {
  return (
    <Collapsible className="flex flex-col gap-2">
      <CollapsibleTrigger className="text-text-sub hover:text-text-strong text-label-xs group flex w-fit cursor-pointer items-center gap-0.5 transition-colors">
        {alternative.label}
        <RiArrowDownSLine className="size-4 transition-transform group-data-[state=open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <StepContent content={alternative} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function ClientStep({
  index,
  step,
  isLast = false,
  action,
}: {
  index: number;
  step: McpClientStep;
  isLast?: boolean;
  action?: ReactNode;
}) {
  const hasContent = Boolean(step.command || step.configFile || step.serverUrl || step.alternative);

  return (
    <li className="flex items-stretch gap-4">
      <div className="flex w-5 shrink-0 flex-col items-center self-stretch">
        <div className={cn('h-2 w-px', index === 1 ? 'bg-transparent' : 'bg-stroke-soft')} />
        <StepIndicator status="pending" index={index} />
        <div className={cn('w-px flex-1', isLast ? 'bg-transparent' : 'bg-stroke-soft')} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 py-2.5">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-[200px] flex-1 flex-col">
            <h4 className="text-text-strong text-label-sm leading-5">{step.title}</h4>
            {step.description ? (
              <p className="text-text-soft text-paragraph-xs mt-1 leading-4">{step.description}</p>
            ) : null}
          </div>
          {action}
        </div>
        {hasContent ? (
          <div className="flex flex-col gap-2">
            <StepContent content={step} />
            {step.alternative ? <StepAlternative alternative={step.alternative} /> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function ClientIcon({ client }: { client: McpClient }) {
  if (!client.icon) return <RiPlugLine className="size-3.5 shrink-0" aria-hidden />;

  return <img src={client.icon} alt="" className="size-3.5 shrink-0" />;
}

/** One prompt that has the agent do every step. It opens the agent's own app, which an install link often cannot. */
function AgentSetup({
  client,
  prompt,
  onAction,
}: {
  client: McpClient;
  prompt: string;
  onAction: (action: ConnectMcpAction) => void;
}) {
  const agent = CODING_AGENTS.find(({ id }) => id === client.id);

  const handleOpen = () => {
    onAction('open-in-agent');
    if (agent) void openInAgent(agent, prompt);
  };

  return (
    <Section label="Quick setup">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3">
        <div className="flex min-w-[200px] flex-1 flex-col">
          <h4 className="text-text-strong text-label-sm leading-5">Let {agent?.label ?? 'your agent'} set it up</h4>
          <p className="text-text-soft text-paragraph-xs mt-1 leading-4">
            {agent
              ? 'Opens the app with the request typed in. Send it, then approve the sign-in to Novu.'
              : 'Paste the prompt into your agent, then approve the sign-in to Novu.'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <CopyPromptLink prompt={prompt} onCopied={() => onAction('copy-prompt')} />
          {agent ? (
            <Button variant="secondary" size="2xs" onClick={handleOpen}>
              Open in {agent.label}
            </Button>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

function ClientGuide({
  client,
  serverUrl,
  onAction,
}: {
  client: McpClient;
  serverUrl: string;
  onAction: (action: ConnectMcpAction) => void;
}) {
  const steps = client.buildSteps(serverUrl);

  return (
    <Section label="Or set it up yourself">
      <ol className="flex flex-col px-4 py-2">
        {steps.map((step, index) => {
          const { install } = step;

          return (
            <ClientStep
              key={step.title}
              index={index + 1}
              step={step}
              action={
                install ? (
                  <ExternalLinkButton
                    label={install.label}
                    href={install.href}
                    onClick={() => onAction(`install-${install.target}`)}
                  />
                ) : null
              }
            />
          );
        })}
        <ClientStep
          index={steps.length + 1}
          step={{ title: 'Check that it works', description: `Ask your agent: “${CHECK_PROMPT}”` }}
          isLast
          action={<CopyPromptLink prompt={CHECK_PROMPT} onCopied={() => onAction('copy-check-prompt')} />}
        />
      </ol>
    </Section>
  );
}

type ConnectMcpDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The screen that opened the dialog, for telemetry. */
  source: 'get-started' | 'agent-setup';
};

/** Connects the hosted Novu MCP server: the user picks a coding agent and gets the steps for that one only. */
export function ConnectMcpDialog({ open, onOpenChange, source }: ConnectMcpDialogProps) {
  const telemetry = useTelemetry();
  const [clientId, setClientId] = useState<McpClientId>(getDefaultMcpClientId);

  const apiUrl = apiHostnameManager.getHostname();
  const serverUrl = getMcpServerUrl(apiUrl);

  const track = (action: ConnectMcpAction, client: McpClientId = clientId) => {
    telemetry(TelemetryEvent.CONNECT_MCP_ACTION, { action, client, source });
  };

  const handleSelect = (value: string) => {
    const { id } = getMcpClient(value);
    setClientId(id);
    track('select-client', id);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Held at the top, not centered: the guides differ in height, and the picker must not move between them.
          `&&` outranks the `!important` centering of DialogContent. */}
      <DialogContent className="[&&]:top-[12vh]! [&&]:translate-y-0! flex max-h-[76vh] w-[680px] flex-col gap-0 overflow-hidden rounded-xl p-0">
        <div className="flex items-center gap-3 p-4 pb-3 pr-12">
          <div
            className={cn('bg-bg-white flex size-10 shrink-0 items-center justify-center rounded-xl', CARD_SHADOW)}
            aria-hidden
          >
            <img src="/images/novu.svg" alt="" className="size-6" />
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <DialogTitle className="text-text-strong text-label-sm tracking-normal">Connect Novu MCP</DialogTitle>
            <DialogDescription className="text-text-soft text-paragraph-xs">
              Let your coding agent create and edit your workflows for you.
            </DialogDescription>
          </div>
        </div>

        <SegmentedControl value={clientId} onValueChange={handleSelect} className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 overflow-x-auto px-4 pb-3 [scrollbar-width:none]">
            <SegmentedControlList aria-label="Your agent" className="min-w-max auto-cols-auto">
              {MCP_CLIENTS.map((client) => (
                <SegmentedControlTrigger
                  key={client.id}
                  value={client.id}
                  className="text-label-xs focus-visible:ring-stroke-strong cursor-pointer px-2 focus-visible:ring-1"
                >
                  <ClientIcon client={client} />
                  {client.label}
                </SegmentedControlTrigger>
              ))}
            </SegmentedControlList>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            {MCP_CLIENTS.map((client) => (
              <TabsContent key={client.id} value={client.id}>
                <div className="flex flex-col gap-2.5">
                  <AgentSetup client={client} prompt={buildConnectMcpPrompt(apiUrl)} onAction={track} />
                  <ClientGuide client={client} serverUrl={serverUrl} onAction={track} />
                </div>
              </TabsContent>
            ))}
          </div>
        </SegmentedControl>

        <div className="border-stroke-weak flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-[#fbfbfb] px-4 py-3">
          <a
            href={MCP_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => track('open-docs')}
            className="text-text-sub hover:text-text-strong text-paragraph-xs flex items-center gap-2 underline underline-offset-2 transition-colors"
          >
            <RiBookMarkedLine className="size-3.5 shrink-0" aria-hidden />
            Learn more in docs
          </a>
        </div>
      </DialogContent>
    </Dialog>
  );
}
