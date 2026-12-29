import { useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/primitives/dropdown-menu';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import type { SetupPromptUse } from '@/hooks/use-save-agent-setup-path';
import { cn } from '@/utils/ui';
import {
  AGENT_SETUP_PROMPT,
  AGENT_SETUP_URL,
  CODING_AGENTS,
  type CodingAgent,
  loadLastCodingAgent,
  saveLastCodingAgent,
} from './coding-agents';

const ASSETS = '/images/onboarding/agent-setup';
const DOCS_URL = 'https://docs.novu.co/platform/quickstart';

const STROKE_BUTTON_STYLE = {
  backgroundImage: 'linear-gradient(180deg, #00000000 30%, #00000005 100%), linear-gradient(90deg, #fff 0%, #fff 100%)',
} as const;

// The highlight inside the edge is an inset shadow. As a border it would make the button taller than the one
// beside it, and the gradient would repeat under it.
const NEUTRAL_BUTTON_STYLE = {
  backgroundImage:
    'linear-gradient(180deg, #ffffff29 0%, #ffffff00 100%), linear-gradient(90deg, #0e121b 0%, #0e121b 100%)',
} as const;

const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181b]';

async function copyPrompt(prompt: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(prompt);

    return true;
  } catch {
    showErrorToast('Could not copy the prompt. Select the text and copy it.');

    return false;
  }
}

// How long the browser gets to hand an app link to the agent's app before Open in says it did not open.
const APP_OPEN_WAIT_MS = 2000;

/**
 * Opens an app link (`zed://...`). The page loses focus when the browser hands the link to an app or asks to open
 * it; when the agent is not installed nothing happens, and that is the only sign a page gets.
 */
function openAppLink(link: string): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (isOpened: boolean) => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onHidden);
      clearTimeout(timer);
      resolve(isOpened);
    };
    const onBlur = () => finish(true);
    const onHidden = () => {
      if (document.hidden) finish(true);
    };
    const timer = setTimeout(() => finish(false), APP_OPEN_WAIT_MS);

    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onHidden);

    try {
      window.location.href = link;
    } catch {
      finish(false);
    }
  });
}

// Every path also leaves the prompt on the clipboard, so the user can paste it when the agent does not take it.
// The copy and the link both start inside the click, before anything is awaited: browsers allow them only there.
// The result says what the user now has: the agent with the prompt, the prompt on the clipboard, or neither.
export async function openInAgent(
  agent: CodingAgent,
  prompt: string
): Promise<{ isOpened: boolean; isCopied: boolean }> {
  const copying = copyPrompt(prompt);
  const link = agent.buildPromptLink(prompt);

  if (link.startsWith('https://')) {
    // With `noopener` the browser does not say if the tab opened, so a web agent counts as opened.
    window.open(link, '_blank', 'noopener,noreferrer');

    return { isOpened: true, isCopied: await copying };
  }

  const fallbackLink = agent.buildFallbackLink?.(prompt);
  const isOpened = (await openAppLink(link)) || (fallbackLink ? await openAppLink(fallbackLink) : false);
  const isCopied = await copying;

  if (!isOpened) {
    showErrorToast(
      isCopied
        ? `${agent.label} did not open. The prompt is copied: paste it into ${agent.label}.`
        : `${agent.label} did not open. Copy the prompt and paste it into ${agent.label}.`
    );
  }

  return { isOpened, isCopied };
}

// The prompt as the design shows it: the link to the instructions stands out from the rest.
function PromptText() {
  const [before, after] = AGENT_SETUP_PROMPT.split(AGENT_SETUP_URL);

  return (
    <p className="font-code min-w-0 flex-1 whitespace-pre-wrap text-xs leading-5 tracking-[-0.02em] text-[#52525b]">
      {before}
      <span className="font-medium text-[#18181b]">{AGENT_SETUP_URL}</span>
      {after}
    </p>
  );
}

/**
 * Opens a prompt in the user's coding agent, with a menu to choose another agent. The prompt is the setup prompt
 * unless another one is given, for example the prompt that connects a conversational agent.
 */
export function OpenInAgentButton({
  prompt = AGENT_SETUP_PROMPT,
  onUse,
}: {
  prompt?: string;
  /** Called when the prompt is opened in an agent. Only the setup screen gives it: its prompt starts the setup. */
  onUse?: (use: SetupPromptUse) => void;
}) {
  const [agent, setAgent] = useState<CodingAgent>(loadLastCodingAgent);
  const [isOpen, setIsOpen] = useState(false);

  // The result of an open can come seconds later. It is not reported when the user has opened again or left the
  // screen meanwhile, for example for the manual setup: it would replace the newer choice.
  const latestOpen = useRef(0);
  useEffect(
    () => () => {
      latestOpen.current = -1;
    },
    []
  );

  // The use is reported after the result is known: an agent that did not open leaves a copied prompt, or nothing.
  const open = async (target: CodingAgent) => {
    latestOpen.current += 1;
    const thisOpen = latestOpen.current;
    const { isOpened, isCopied } = await openInAgent(target, prompt);
    if (latestOpen.current !== thisOpen) return;

    if (isOpened) {
      onUse?.({ path: 'dashboard-prompt', codingAgent: target.id });
    } else if (isCopied) {
      onUse?.({ path: 'copied-prompt' });
    }
  };

  const handleChoose = (chosen: CodingAgent) => {
    setAgent(chosen);
    saveLastCodingAgent(chosen);
    void open(chosen);
  };

  return (
    <div
      className="flex items-stretch overflow-hidden rounded-md shadow-[0_1px_3px_0_#0e121b1f,0_0_0_1px_#e1e4ea]"
      style={STROKE_BUTTON_STYLE}
    >
      <button
        type="button"
        onClick={() => void open(agent)}
        className={cn('flex items-center gap-0.5 py-1 pl-2 pr-1 hover:bg-[#0000000a]', FOCUS_RING)}
      >
        <img src={agent.icon} alt="" className="size-4 shrink-0" />
        <span className="whitespace-nowrap px-1 text-[13px] font-medium leading-[1.6] text-[#0e121b]">
          Open in {agent.label}
        </span>
      </button>
      <span aria-hidden className="w-px bg-[#e1e4ea]" />
      <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Choose your agent"
            className={cn('flex w-7 items-center justify-center bg-white px-1.5 hover:bg-[#fafafa]', FOCUS_RING)}
          >
            <img
              src={`${ASSETS}/caret.svg`}
              alt=""
              className={cn('transition-transform duration-150', isOpen && 'rotate-180')}
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={8}
          className="w-[248px] rounded-lg border-0 bg-[#fafafa] p-1 shadow-[0_0_0_1px_#00000014,0_4px_8px_0_#00000014,0_8px_16px_0_#00000014]"
        >
          <p className="px-2 py-1 text-xs font-medium leading-[1.6] text-[#71717a]">Open prompt in</p>
          {CODING_AGENTS.map((option) => (
            <DropdownMenuItem
              key={option.id}
              onSelect={() => handleChoose(option)}
              className="h-7 cursor-pointer gap-2 rounded px-2 py-0 text-[13px] font-medium leading-[1.1] text-[#52525b] focus:bg-[#0000000a]"
            >
              <img src={option.icon} alt="" className="size-[15px] shrink-0" />
              <span className="min-w-0 flex-1">{option.label}</span>
              {option.id === agent.id ? (
                <img src={`${ASSETS}/check-mini.svg`} alt="Selected" className="size-4" />
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * Copies a prompt: the setup prompt unless another one is given. `stroke` is the quiet button the progress card uses,
 * where copying is no longer the main action.
 */
export function CopyPromptButton({
  variant = 'neutral',
  prompt = AGENT_SETUP_PROMPT,
  onUse,
}: {
  variant?: 'neutral' | 'stroke';
  prompt?: string;
  /** Called when the prompt is copied. Only the setup screen gives it: its prompt starts the setup. */
  onUse?: (use: SetupPromptUse) => void;
}) {
  const [isCopied, setIsCopied] = useState(false);
  const isStroke = variant === 'stroke';

  const handleCopy = async () => {
    if (!(await copyPrompt(prompt))) return;

    onUse?.({ path: 'copied-prompt' });
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={cn(
        'flex items-center justify-center gap-0.5 overflow-hidden rounded-md',
        isStroke
          ? 'px-1.5 py-1 shadow-[0_1px_3px_0_#0e121b1f,0_0_0_1px_#e1e4ea] hover:bg-[#fafafa]'
          : 'py-1 pl-1.5 pr-1 shadow-[inset_0_0_0_1px_#ffffff1f,0_1px_2px_0_#1b1c1d7a,0_0_0_1px_#242628] hover:brightness-125',
        FOCUS_RING
      )}
      style={isStroke ? STROKE_BUTTON_STYLE : NEUTRAL_BUTTON_STYLE}
    >
      {isStroke ? null : <img src={`${ASSETS}/copy.svg`} alt="" className="size-4 shrink-0" />}
      {/* Both labels are laid out, so the button keeps its width when the label changes. */}
      <span
        className={cn('grid px-1 text-[13px] font-medium leading-[1.6]', isStroke ? 'text-[#525866]' : 'text-white')}
      >
        <span className={cn('col-start-1 row-start-1 whitespace-nowrap', isCopied && 'invisible')}>Copy prompt</span>
        <span aria-hidden={!isCopied} className={cn('col-start-1 row-start-1', !isCopied && 'invisible')}>
          Copied
        </span>
      </span>
    </button>
  );
}

export function DocsLink() {
  return (
    <a
      href={DOCS_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={cn('flex items-center gap-0.5 rounded-lg px-1 py-1.5 text-[#525866] hover:text-[#0e121b]', FOCUS_RING)}
    >
      <img src={`${ASSETS}/book-mark-line.svg`} alt="" className="size-4 shrink-0" />
      <span className="px-1 text-xs font-medium leading-4 underline">Learn more in docs</span>
    </a>
  );
}

/** The setup prompt with its two actions: open it in a coding agent, or copy it. */
export function AgentPromptCard({ onPromptUse }: { onPromptUse?: (use: SetupPromptUse) => void }) {
  return (
    <div className="flex w-full flex-col rounded-xl border border-[#f2f5f8] bg-[#fbfbfb] px-1 pt-1">
      <div className="flex w-full items-start overflow-hidden rounded-lg border border-[#e1e4ea] bg-white p-3">
        <PromptText />
      </div>
      <div className="flex min-h-10 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 px-px py-1">
        <DocsLink />
        <div className="flex items-center gap-1.5">
          <OpenInAgentButton onUse={onPromptUse} />
          <CopyPromptButton onUse={onPromptUse} />
        </div>
      </div>
    </div>
  );
}
