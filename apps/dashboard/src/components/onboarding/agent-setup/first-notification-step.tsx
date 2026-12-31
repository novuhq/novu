import type { AgentSetupFirstNotification } from '@novu/shared';
import { useEffect, useState } from 'react';
import { RiCheckLine } from 'react-icons/ri';
import { ConnectMcpDialog } from '@/components/connect-mcp/connect-mcp-dialog';
import { cn } from '@/utils/ui';
import { formatDeliveredAgo } from './first-notification';
import type { FirstNotificationState } from './use-first-notification';

const ASSETS = '/images/onboarding/agent-setup';
const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181b]';
// The highlight inside the edge is an inset shadow: under a border the gradient would repeat.
const DARK_BUTTON =
  'flex items-center justify-center gap-0.5 overflow-hidden rounded-md py-1.5 shadow-[inset_0_0_0_1px_#ffffff1f,0_1px_2px_0_#1b1c1d7a,0_0_0_1px_#242628] hover:brightness-125';
// The neutral button of the prompt card.
const NEUTRAL_BUTTON_STYLE = {
  backgroundImage:
    'linear-gradient(180deg, #ffffff29 0%, #ffffff00 100%), linear-gradient(90deg, #18181b 0%, #18181b 100%)',
} as const;

function TerminalCommand({
  command,
  canCopy,
  hasApiKey,
  onCopy,
}: {
  command: string;
  canCopy: boolean;
  hasApiKey: boolean;
  onCopy: () => Promise<boolean>;
}) {
  const [isCopied, setIsCopied] = useState(false);

  const handleCopy = async () => {
    if (!(await onCopy())) return;

    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  return (
    <div className="flex h-[120px] w-full max-w-[400px] flex-col overflow-hidden rounded-lg bg-[#0a0a0ae6] shadow-[inset_0_0_0_1px_#18181b,inset_0_0_0_1.5px_#ffffff0d]">
      <div className="flex shrink-0 items-center justify-between py-2 pl-4 pr-2">
        <span className="text-label-xsmall-plus leading-4 text-fg-muted">Terminal</span>
        <button
          type="button"
          onClick={handleCopy}
          disabled={!canCopy}
          aria-label={
            isCopied
              ? 'Command copied'
              : hasApiKey
                ? 'Copy the command with your Development key'
                : 'Copy the command. Put your secret key in it before you run it.'
          }
          className="flex size-5 items-center justify-center rounded hover:bg-[#ffffff14] disabled:opacity-40 disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
        >
          {isCopied ? (
            <RiCheckLine className="size-3.5 text-fg-muted" />
          ) : (
            <img src={`${ASSETS}/terminal-copy.svg`} alt="" className="size-[13px]" />
          )}
        </button>
      </div>
      <div className="relative mx-1 mb-1 min-h-0 flex-1 overflow-hidden rounded-lg border border-[#2e2e2ee6] bg-[#171717e6]">
        {/* The command is longer than the block. It scrolls, and the copy button takes all of it. */}
        <div className="font-code flex size-full gap-2 overflow-auto p-2 text-xs leading-4 tracking-[-0.02em] [scrollbar-width:none]">
          <span aria-hidden className="shrink-0 text-fg-subtle">
            ❯
          </span>
          <pre className="font-code h-max pb-3 pr-6 text-white">{command}</pre>
        </div>
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[#171717] to-transparent"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-[#171717] to-transparent"
        />
      </div>
    </div>
  );
}

function sendStatus(state: FirstNotificationState): { text: string; isError?: boolean } | undefined {
  if (!state.hasSubscriber) return { text: 'Run the command with the subscriber id your app gives the Inbox.' };
  if (state.isSending) return { text: 'Sending…' };
  if (state.sendError) return { text: state.sendError, isError: true };
  if (state.hasSent) return { text: 'Sent. Waiting for it to reach your Inbox…' };

  return undefined;
}

/** The send state of the third step: the button, and the same request as a command. */
export function SendFirstNotification({ state }: { state: FirstNotificationState }) {
  const status = sendStatus(state);

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-6 pt-2">
        <button
          type="button"
          onClick={state.onSend}
          disabled={!state.canSend || state.isSending}
          className={cn(DARK_BUTTON, 'pl-2 pr-1.5 disabled:opacity-60 disabled:hover:brightness-100', FOCUS_RING)}
          style={NEUTRAL_BUTTON_STYLE}
        >
          <img src={`${ASSETS}/notification-fill.svg`} alt="" className="size-4 shrink-0" />
          <span className="whitespace-nowrap px-1 text-label-xsmall-plus leading-4 text-white">
            {state.hasSent ? 'Send again' : 'Send notification'}
          </span>
        </button>
        <span
          aria-live="polite"
          className={cn('text-label-xsmall-plus leading-4', status?.isError ? 'text-[#fb3748]' : 'text-fg-muted')}
        >
          {status?.text}
        </span>
      </div>
      <TerminalCommand
        command={state.command}
        canCopy={state.canCopyCommand}
        hasApiKey={state.hasApiKey}
        onCopy={state.onCopyCommand}
      />
    </div>
  );
}

// The time now, read again every half minute: enough for a text that changes each minute.
function useNow(): number {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30 * 1000);

    return () => clearInterval(timer);
  }, []);

  return now;
}

/** The delivered state of the third step: the proof, and where to go next. */
export function DeliveredFirstNotification({
  delivered,
  onGoToDashboard,
  onNextStep,
}: {
  delivered: AgentSetupFirstNotification;
  onGoToDashboard: () => void;
  onNextStep?: () => void;
}) {
  const now = useNow();
  const [isConnectMcpOpen, setIsConnectMcpOpen] = useState(false);

  const handleConnectMcp = () => {
    onNextStep?.();
    setIsConnectMcpOpen(true);
  };

  return (
    <div className="flex flex-col pt-3">
      <div className="flex flex-wrap items-center gap-1 px-0.5 py-1 text-label-xsmall-plus leading-4">
        <span className="flex items-center gap-1 rounded-md bg-[#1fc1671a] px-1 py-0.5 text-[#1fc16b]">
          <span aria-hidden className="flex size-4 items-center justify-center rounded-full bg-[#1fc16b1a]">
            <span className="flex size-2 items-center justify-center rounded-full bg-[#1fc16b29]">
              <span className="size-1.5 shrink-0 rounded-[3px] bg-[#1fc16b99]" />
            </span>
          </span>
          Success
        </span>
        <span aria-hidden className="text-fg-muted">
          ·
        </span>
        <span className="text-fg-muted">
          Last event received <span className="text-fg-subtle">{formatDeliveredAgo(delivered.deliveredAt, now)}</span>
        </span>
      </div>
      <div className="flex flex-col items-start gap-3 py-4">
        <button
          type="button"
          onClick={onGoToDashboard}
          className={cn(DARK_BUTTON, 'pl-2 pr-1.5', FOCUS_RING)}
          style={NEUTRAL_BUTTON_STYLE}
        >
          <span className="whitespace-nowrap px-1 text-label-xsmall-plus leading-4 text-white">Go to dashboard</span>
          <img src={`${ASSETS}/arrow-right-white.svg`} alt="" className="size-4 shrink-0" />
        </button>
        <div className="flex items-center gap-2 text-label-xsmall-plus leading-4">
          <span className="text-fg-subtle">Next step:</span>
          <button
            type="button"
            onClick={handleConnectMcp}
            className={cn('flex items-center gap-1 rounded text-fg-base hover:underline', FOCUS_RING)}
          >
            Connect the Novu MCP
            <img src={`${ASSETS}/arrow-right.svg`} alt="" className="size-5 shrink-0" />
          </button>
        </div>
      </div>
      <ConnectMcpDialog open={isConnectMcpOpen} onOpenChange={setIsConnectMcpOpen} source="agent-setup" />
    </div>
  );
}
