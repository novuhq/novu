import * as TabsPrimitive from '@radix-ui/react-tabs';
import { useState } from 'react';
import { RiArrowRightUpLine, RiBookMarkedLine, RiPlugLine } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { CodeBlock } from '@/components/primitives/code-block';
import { CopyButton } from '@/components/primitives/copy-button';
import { CopyableTerminalBlock } from '@/components/primitives/copyable-terminal-block';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/primitives/dialog';
import { CopyPromptLink } from '@/components/welcome/home/copy-prompt-link';
import { buildConnectMcpPrompt, getMcpServerUrl, MCP_DOCS_URL } from '@/components/welcome/home/get-started-prompts';
import { useTelemetry } from '@/hooks/use-telemetry';
import { apiHostnameManager } from '@/utils/api-hostname-manager';
import { TelemetryEvent } from '@/utils/telemetry';
import {
  getDefaultMcpClientId,
  getMcpClient,
  MCP_CLIENTS,
  type McpClient,
  type McpClientId,
  type McpClientListing,
  type McpClientStep,
  type McpStepContent,
} from './mcp-clients';

const CHECK_PROMPT = 'List my Novu workflows.';

type ConnectMcpAction = 'select-client' | 'install' | 'open-listing' | 'open-docs' | 'copy-prompt';

function ExternalLinkButton({ label, href, onClick }: { label: string; href: string; onClick: () => void }) {
  return (
    <Button asChild variant="secondary" mode="outline" size="xs" className="w-fit">
      <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        {label}
        <RiArrowRightUpLine className="size-4" aria-hidden />
      </a>
    </Button>
  );
}

function StepContent({ content: { command, configFile, serverUrl } }: { content: McpStepContent }) {
  return (
    <>
      {command ? <CopyableTerminalBlock displayCommand={command} copyCommand={command} /> : null}
      {configFile ? <CodeBlock title={configFile.path} code={configFile.code} language="json" theme="light" /> : null}
      {serverUrl ? (
        <div className="border-stroke-soft flex items-center justify-between gap-2 rounded-lg border py-1.5 pl-3 pr-1.5">
          <code className="text-text-strong text-code-xs font-code min-w-0 truncate">{serverUrl}</code>
          <CopyButton valueToCopy={serverUrl} size="xs" ariaLabel="Copy the server URL" />
        </div>
      ) : null}
    </>
  );
}

function ClientStep({ number, step, onInstall }: { number: number; step: McpClientStep; onInstall: () => void }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className="bg-bg-weak text-text-sub text-label-xs flex size-5 shrink-0 items-center justify-center rounded-full"
      >
        {number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-text-strong text-label-sm">{step.title}</h3>
          {step.description ? <p className="text-text-sub text-paragraph-xs">{step.description}</p> : null}
        </div>
        {step.install ? (
          <ExternalLinkButton label={step.install.label} href={step.install.href} onClick={onInstall} />
        ) : null}
        <StepContent content={step} />
        {step.alternative ? (
          <>
            <p className="text-text-sub text-paragraph-xs">{step.alternative.label}</p>
            <StepContent content={step.alternative} />
          </>
        ) : null}
      </div>
    </li>
  );
}

function ClientListing({ listing, onOpen }: { listing: McpClientListing; onOpen: () => void }) {
  return (
    <div className="border-stroke-soft bg-bg-weak flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-text-strong text-label-sm">{listing.title}</h3>
        <p className="text-text-sub text-paragraph-xs">{listing.description}</p>
      </div>
      <ExternalLinkButton label={listing.label} href={listing.href} onClick={onOpen} />
    </div>
  );
}

function ClientIcon({ client }: { client: McpClient }) {
  if (!client.icon) return <RiPlugLine className="text-text-sub size-5" aria-hidden />;

  return <img src={client.icon} alt="" className="size-5" />;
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
      <DialogContent className="flex max-h-[85vh] w-[640px] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="p-4 pr-12">
          <DialogTitle>Connect Novu MCP</DialogTitle>
          <DialogDescription className="text-text-sub text-paragraph-xs">
            Let your coding agent create and edit your workflows for you. Choose your agent to see its steps.
          </DialogDescription>
        </DialogHeader>

        <TabsPrimitive.Root value={clientId} onValueChange={handleSelect} className="flex min-h-0 flex-1 flex-col">
          <TabsPrimitive.List aria-label="Your agent" className="grid grid-cols-3 gap-2 px-4 pb-4 sm:grid-cols-6">
            {MCP_CLIENTS.map((client) => (
              <TabsPrimitive.Trigger
                key={client.id}
                value={client.id}
                className="border-stroke-soft text-text-sub text-label-xs hover:bg-bg-weak data-[state=active]:border-stroke-strong data-[state=active]:text-text-strong focus-visible:ring-ring flex cursor-pointer flex-col items-center gap-1.5 whitespace-nowrap rounded-lg border px-1 py-2.5 transition-colors focus-visible:outline-hidden focus-visible:ring-2"
              >
                <ClientIcon client={client} />
                {client.label}
              </TabsPrimitive.Trigger>
            ))}
          </TabsPrimitive.List>

          {MCP_CLIENTS.map((client) => {
            const steps = client.buildSteps(serverUrl);

            return (
              <TabsPrimitive.Content
                key={client.id}
                value={client.id}
                className="border-stroke-soft min-h-0 flex-1 overflow-y-auto border-t p-4 focus-visible:outline-hidden"
              >
                <ol className="flex flex-col gap-5">
                  {steps.map((step, index) => (
                    <ClientStep key={step.title} number={index + 1} step={step} onInstall={() => track('install')} />
                  ))}
                  <ClientStep
                    number={steps.length + 1}
                    step={{ title: 'Check that it works', description: `Ask your agent: “${CHECK_PROMPT}”` }}
                    onInstall={() => track('install')}
                  />
                </ol>
                {client.listing ? (
                  <div className="mt-5">
                    <ClientListing listing={client.listing} onOpen={() => track('open-listing')} />
                  </div>
                ) : null}
              </TabsPrimitive.Content>
            );
          })}
        </TabsPrimitive.Root>

        <div className="border-stroke-soft bg-bg-weak flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
          <a
            href={MCP_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => track('open-docs')}
            className="text-text-sub hover:text-text-strong text-label-xs flex items-center gap-1 transition-colors"
          >
            <RiBookMarkedLine className="size-3.5" aria-hidden />
            Learn more in docs
          </a>
          <div className="text-text-soft text-paragraph-xs flex items-center gap-1.5">
            Or let your agent do it:
            <CopyPromptLink prompt={buildConnectMcpPrompt(apiUrl)} onCopied={() => track('copy-prompt')} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
