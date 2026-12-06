import type { AgentMessage } from '@novu/js';
import type { CopilotFollowUp } from '@novu/shared';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { RiArrowRightSLine, RiCloseLine, RiCornerDownLeftLine, RiErrorWarningFill, RiStopFill } from 'react-icons/ri';
import { CopilotSlackConnectBanner } from '@/components/agents/copilot-slack-connect-banner';
import { getCopilotOrganizationName } from '@/components/settings/copilot-settings-utils';
import { useCopilotOptIn } from '@/components/settings/use-copilot-opt-in';
import { useAuth } from '@/context/auth/hooks';
import { useTelemetry } from '@/hooks/use-telemetry';
import { TelemetryEvent } from '@/utils/telemetry';
import { cn } from '@/utils/ui';
import { CopilotTurnView } from './copilot-answer';
import { type CopilotTurn, getSettledCopilotFollowUps, groupCopilotTurns } from './copilot-answers';
import { CopilotBlockedComposer, CopilotBlockedState } from './copilot-blocked-state';
import { CopilotEmptyHero } from './copilot-empty-hero';
import { CopilotHistoryPanel } from './copilot-history-panel';
import { findOptInTurnPromptId, getCopilotEnabledStep, getOptInComposerLock } from './copilot-opt-in';
import { CopilotOptInThreadView } from './copilot-opt-in-card';
import { type CopilotPanelCopy, getCopilotPanelCopy } from './copilot-pages';
import { CopilotErrorNotice, CopilotThinkingIndicator } from './copilot-thread-parts';
import { type CopilotOptInValue, useCopilotWebChat } from './copilot-web-chat-context';
import {
  buildResumePrompt,
  COPILOT_RAISED_SURFACE_SHADOW,
  getCopilotTypingLabel,
  getFailedSend,
  getUserMessageText,
  hasPendingReplyGap,
  loadStoppedPrompt,
  orderStoppedTurns,
} from './copilot-web-chat-utils';
import { useCopilotFollowUp } from './use-copilot-follow-up';

function EmptyState({
  copy,
  suggestions,
  onSuggestion,
}: {
  copy: CopilotPanelCopy['emptyState'];
  suggestions: CopilotPanelCopy['suggestions'];
  onSuggestion: (text: string) => void;
}) {
  return (
    // `my-auto` rather than `justify-center`, which would push the top out of reach once a short panel scrolls.
    <div className="flex flex-1 flex-col overflow-y-auto px-4 pb-3 pt-4">
      <div className="my-auto flex flex-col gap-4">
        <CopilotEmptyHero title={copy.title} body={copy.body} />
        {suggestions.length > 0 && (
          <div className="relative flex flex-col rounded-[10px] border border-stroke-white bg-bg-weak p-1">
            <div className="px-2 py-1.5 font-code text-code-xs uppercase text-text-sub">Try asking</div>
            <div className={cn('flex flex-col overflow-hidden rounded-md bg-bg-white', COPILOT_RAISED_SURFACE_SHADOW)}>
              {suggestions.map(({ label, icon: Icon }) => (
                <button
                  key={label}
                  type="button"
                  title={label}
                  onClick={() => onSuggestion(label)}
                  className="flex items-center gap-2.5 border-t border-stroke-weak py-2 pl-3 pr-2.5 text-left outline-none first:border-t-0 hover:bg-bg-weak focus-visible:bg-bg-weak focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-stroke-strong"
                >
                  {Icon && <Icon className="size-5 shrink-0 text-text-sub" />}
                  <span className="min-w-0 flex-1 truncate text-label-xs text-text-strong">{label}</span>
                  <RiArrowRightSLine className="size-3.5 shrink-0 text-text-sub" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Sits above the input like the Slack connect strip. */
function SendFailureStrip({
  disabled,
  onRetry,
  onDismiss,
}: {
  disabled: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      className="mx-2 -mb-px flex items-center gap-1 rounded-t-lg border-l border-r border-t border-stroke-soft bg-bg-weak p-2 shadow-xs"
    >
      <RiErrorWarningFill className="size-3.5 shrink-0 text-error-base" aria-hidden />
      <span className="min-w-0 flex-1 text-label-xs font-medium leading-4 text-error-base">
        Couldn’t send. Your message is saved.
      </span>
      <button
        type="button"
        onClick={onRetry}
        disabled={disabled}
        className="cursor-pointer text-label-xs font-medium leading-4 text-text-strong transition-opacity hover:opacity-80 disabled:opacity-50"
      >
        Retry
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="flex size-4 shrink-0 items-center justify-center text-text-soft transition-colors hover:text-text-sub"
      >
        <RiCloseLine className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** What the next message is about: the open resource on a page, the workflow and step in the editor. */
function ComposerChip({ chip }: { chip: CopilotPanelCopy['chip'] }) {
  if (!chip) return <span />;

  const ChipIcon = chip.icon;

  return (
    <span className="flex min-w-0 max-w-[260px] items-center gap-1 rounded-md bg-bg-weak py-1 pl-1.5 pr-2 text-label-xs text-text-sub">
      {ChipIcon && <ChipIcon className="size-3 shrink-0" aria-hidden />}
      <span className="truncate">{chip.label}</span>
    </span>
  );
}

function Composer({
  hasMessages,
  placeholder,
  chip,
  ghostFollowUp,
  lock,
}: {
  hasMessages: boolean;
  placeholder: string;
  chip: CopilotPanelCopy['chip'];
  /** The newest answer's top follow-up, shown in the empty input and filled in with Tab. */
  ghostFollowUp?: { followUp: CopilotFollowUp; index: number };
  /** Takes no input, saying why in `placeholder` when there is something to say. */
  lock?: { isLocked: boolean; placeholder?: string };
}) {
  const {
    isAvailable,
    optIn,
    chat,
    sendMessage,
    retry,
    stop,
    draft: value,
    setDraft: setValue,
    isBusy,
    isRevealPending,
    completeReveal,
  } = useCopilotWebChat();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const applyFollowUp = useCopilotFollowUp();
  const failedSend = getFailedSend(chat?.messages ?? []);
  const [dismissedFailureId, setDismissedFailureId] = useState<string>();
  // The failure stays until retried, dismissed or a new chat starts: the strip is the only place it can be retried.
  const showFailureStrip = !!failedSend && failedSend.id !== dismissedFailureId;
  const isLocked = !!lock?.isLocked;
  // While Copilot is off on a page, a question is held instead of sent, so the composer takes it without a chat.
  const canSend = (isAvailable || !!optIn) && !isLocked && value.trim().length > 0 && !isBusy && !chat?.isLoading;
  const ghost = value ? undefined : ghostFollowUp;
  const idlePlaceholder = hasMessages ? 'Ask a follow-up…' : placeholder;

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!isRevealPending || !textarea) return;

    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    completeReveal();
  }, [isRevealPending, completeReveal]);

  const submit = () => {
    if (!canSend) return;

    const text = value;
    setValue('');
    void sendMessage(text).then((accepted) => {
      if (!accepted) setValue(text);
    });
  };

  const onStop = () => {
    // The Stop button locks until the run ends and then gives way to Send, so keep the focus in the composer.
    textareaRef.current?.focus();
    void stop();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    } else if (event.key === 'Tab' && !event.shiftKey && ghost) {
      event.preventDefault();
      applyFollowUp(ghost.followUp, ghost.index, 'tab');
    }
  };

  return (
    // No gap: the strip above the input sits flush on it, like in the legacy composer.
    <div className="flex flex-col p-3 pt-0">
      {showFailureStrip ? (
        <SendFailureStrip
          disabled={isBusy}
          onRetry={() => void retry()}
          onDismiss={() => setDismissedFailureId(failedSend?.id)}
        />
      ) : (
        // Slack follows the same switch, so there is nothing to connect while Copilot is off.
        !optIn && <CopilotSlackConnectBanner />
      )}
      <div
        className={cn(
          'relative flex flex-col rounded-md ring-1 ring-stroke-soft',
          isLocked ? 'bg-bg-weak' : 'bg-bg-white shadow-[0_1px_3px_rgba(14,18,27,0.12)]'
        )}
      >
        <textarea
          ref={textareaRef}
          value={value}
          rows={2}
          disabled={isLocked}
          aria-label="Message Copilot"
          aria-keyshortcuts={ghost ? 'Tab' : undefined}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={lock?.placeholder ?? ghost?.followUp.text ?? idlePlaceholder}
          className={cn(
            'w-full resize-none bg-transparent px-3 pt-3 text-label-xs text-text-strong outline-none placeholder:text-text-soft disabled:cursor-not-allowed',
            ghost && 'pr-12'
          )}
        />
        {ghost && (
          <kbd
            aria-hidden
            className="pointer-events-none absolute right-2.5 top-2.5 rounded border border-stroke-soft bg-bg-weak px-1 font-code text-[10px] leading-4 text-text-soft"
          >
            Tab
          </kbd>
        )}
        <div className="flex items-center justify-between gap-2 p-1.5">
          <ComposerChip chip={chip} />
          {isBusy ? (
            <button
              type="button"
              aria-label={chat?.isStopping ? 'Stopping' : 'Stop generating'}
              title={chat?.isStopping ? 'Stopping' : 'Stop generating'}
              // Stopping takes until the agent's current step ends, so a second click has nothing to add.
              disabled={chat?.isStopping}
              onClick={onStop}
              className="flex size-6 items-center justify-center rounded-md bg-bg-strong text-text-white hover:opacity-90 disabled:pointer-events-none disabled:opacity-60"
            >
              <RiStopFill className="size-3.5" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Send message"
              disabled={!canSend}
              onClick={submit}
              className={cn(
                'flex size-6 items-center justify-center rounded-md',
                canSend ? 'bg-bg-strong text-text-white hover:opacity-90' : 'bg-bg-weak text-text-disabled'
              )}
            >
              <RiCornerDownLeftLine className="size-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The "Copilot enabled" step and the prompt of the turn it heads: the question sent once Copilot was turned on for it. */
function useOptInTurnStep(messages: AgentMessage[]) {
  const { optInTurn } = useCopilotWebChat();
  const { currentOrganization } = useAuth();
  const promptId = optInTurn ? findOptInTurnPromptId(messages, optInTurn) : undefined;

  return promptId
    ? { promptId, step: getCopilotEnabledStep(getCopilotOrganizationName(currentOrganization?.name)) }
    : undefined;
}

function Thread({ turns, followUps }: { turns: CopilotTurn[]; followUps: CopilotFollowUp[] }) {
  const { chat, retry, hasRunError, isBusy, pendingReviewMessageId, sendMessage } = useCopilotWebChat();
  const scrollRef = useRef<HTMLDivElement>(null);
  const messages = chat?.messages ?? [];
  const optInTurnStep = useOptInTurnStep(messages);
  const lastPrompt = turns.at(-1)?.prompt;
  const isStopping = !!chat?.isStopping;
  const typingLabel = getCopilotTypingLabel(chat?.typing?.status);
  // The turn the Copilot is answering lists the step it is on in its checklist. A review click is answered by a note.
  const isAnswering =
    isBusy && !isStopping && !pendingReviewMessageId && !!lastPrompt && lastPrompt.status !== 'failed';
  const activeLabel =
    isAnswering && (typingLabel || hasPendingReplyGap(messages)) ? (typingLabel ?? 'Working…') : undefined;
  // A stop only lands once the agent's current step ends (seconds when it is saving changes), so say so meanwhile.
  const showThinking = (isBusy || !!chat?.typing) && (isStopping || (!activeLabel && hasPendingReplyGap(messages)));
  const thinkingLabel = isStopping ? 'Stopping…' : typingLabel;
  const lastMessage = messages[messages.length - 1];
  // Snapshots are deep-cloned on every update, so scroll on what the newest message shows, not its identity.
  const tailKey = lastMessage
    ? `${lastMessage.id}:${lastMessage.status}:${JSON.stringify(lastMessage.parts).length}`
    : '';
  const pagination = chat?.pagination;
  const resumeLookupRef = useRef(0);
  const conversationId = chat?.conversationId;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new conversation retires the Resume lookups of the last one
  useEffect(() => {
    resumeLookupRef.current++;
  }, [conversationId]);
  useEffect(
    () => () => {
      resumeLookupRef.current++;
    },
    []
  );

  // A turn without its prompt is the oldest one loaded, and its prompt is on an older page. A New chat while it loads
  // (another conversation, or this thread unmounted) owes no resend: `sendMessage` would send into the new chat.
  const resume = async (prompt: AgentMessage | undefined, stoppedMessageId: string) => {
    const lookup = resumeLookupRef.current;
    let stoppedPrompt = prompt && getUserMessageText(prompt);
    if (!prompt && pagination) {
      stoppedPrompt = await loadStoppedPrompt({
        messages,
        hasMore: pagination.hasMore,
        fetchMore: pagination.fetchMore,
        stoppedMessageId,
      });
    }
    if (lookup !== resumeLookupRef.current) return;

    await sendMessage(buildResumePrompt(stoppedPrompt));
  };

  // Keyed on the newest message's content, so loading older pages keeps the reader's place. The follow-ups appear once
  // the run ends, after the newest message settled.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever the newest message changes while streaming
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [tailKey, hasRunError, showThinking, activeLabel, followUps.length]);

  // The step editor keeps this tab mounted but hidden (0px tall, scroll reset), so it would reopen at the top.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;

    let wasHidden = element.clientHeight === 0;
    const observer = new ResizeObserver(() => {
      const isHidden = element.clientHeight === 0;
      if (wasHidden && !isHidden) element.scrollTop = element.scrollHeight;
      wasHidden = isHidden;
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} className="flex h-full flex-col gap-4 overflow-y-auto px-4 pb-4 pt-6">
        {pagination?.hasMore && (
          <button
            type="button"
            disabled={pagination.status === 'loading'}
            onClick={() => void pagination.fetchMore()}
            className="self-center text-xs leading-4 text-text-sub hover:text-text-strong hover:underline disabled:opacity-60"
          >
            {pagination.status === 'loading' ? 'Loading…' : 'Load earlier messages'}
          </button>
        )}
        {turns.map((turn, index) => {
          const isLatest = index === turns.length - 1;

          return (
            <CopilotTurnView
              key={turn.key}
              turn={turn}
              isLatest={isLatest}
              isWorking={isLatest && isAnswering}
              activeLabel={isLatest ? activeLabel : undefined}
              leadingStep={optInTurnStep && turn.prompt?.id === optInTurnStep.promptId ? optInTurnStep.step : undefined}
              followUps={isLatest ? followUps : undefined}
              onResume={
                isLatest && !isBusy ? (stoppedMessageId) => void resume(turn.prompt, stoppedMessageId) : undefined
              }
            />
          );
        })}
        {showThinking && <CopilotThinkingIndicator label={thinkingLabel} />}
        {/* A failed send is surfaced by the composer strip instead. */}
        {hasRunError && !chat?.isRunning && !getFailedSend(messages) && (
          <CopilotErrorNotice onRetry={() => void retry()} />
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-bg-white to-transparent" />
    </div>
  );
}

function CenteredStatus({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 items-center justify-center">{children}</div>;
}

function ThreadBody({
  hasMessages,
  emptyState,
  suggestions,
  turns,
  followUps,
}: {
  hasMessages: boolean;
  emptyState: CopilotPanelCopy['emptyState'];
  suggestions: CopilotPanelCopy['suggestions'];
  turns: CopilotTurn[];
  followUps: CopilotFollowUp[];
}) {
  const { isAvailable, isConnecting, chat, sendMessage, hasRunError, surface, pageContext } = useCopilotWebChat();
  const track = useTelemetry();

  if (hasMessages || hasRunError) return <Thread turns={turns} followUps={followUps} />;

  if (isConnecting) {
    return (
      <CenteredStatus>
        <CopilotThinkingIndicator label="Connecting…" />
      </CenteredStatus>
    );
  }

  if (!isAvailable) {
    return (
      <CenteredStatus>
        <span className="text-xs leading-4 text-text-soft">Copilot is off</span>
      </CenteredStatus>
    );
  }

  if (chat?.isLoading) {
    return (
      <CenteredStatus>
        <CopilotThinkingIndicator label="Loading…" />
      </CenteredStatus>
    );
  }

  return (
    <EmptyState
      copy={emptyState}
      suggestions={suggestions}
      onSuggestion={(text) => {
        track(TelemetryEvent.COPILOT_SUGGESTION_CLICKED, { suggestion: text, surface, page: pageContext?.page });
        void sendMessage(text);
      }}
    />
  );
}

/**
 * A page while Copilot is off: the page's empty state, then the questions asked, each held instead of sent, with the
 * card that asks to turn Copilot on under the newest one. Admins answer the card before asking more.
 */
function OptInPanel({ optIn, copy }: { optIn: CopilotOptInValue; copy: CopilotPanelCopy }) {
  const { sendMessage, surface, pageContext } = useCopilotWebChat();
  const { canChange, requestEnable, consentDialog } = useCopilotOptIn();
  const track = useTelemetry();
  const { thread, startEnabling, release, dismiss } = optIn;
  const hasQuestions = thread.questions.length > 0;

  const enable = () => {
    startEnabling();
    // Called once Copilot is on and the settings say so, even if this panel closed meanwhile.
    requestEnable({ onEnabled: release });
  };

  return (
    <>
      {hasQuestions ? (
        <CopilotOptInThreadView thread={thread} canChange={canChange} onEnable={enable} onDismiss={dismiss} />
      ) : (
        <EmptyState
          copy={copy.emptyState}
          suggestions={copy.suggestions}
          onSuggestion={(text) => {
            track(TelemetryEvent.COPILOT_SUGGESTION_CLICKED, { suggestion: text, surface, page: pageContext?.page });
            void sendMessage(text);
          }}
        />
      )}
      <Composer
        hasMessages={hasQuestions}
        placeholder={copy.placeholder}
        chip={copy.chip}
        lock={getOptInComposerLock({ thread, canChange })}
      />
      {consentDialog}
    </>
  );
}

/**
 * The conversation, its empty state and the composer, shared by the popover and the sidebar, or the chat history in
 * their place. On a Copilot page the page's copy and suggestions replace the workflow editor's.
 */
export function CopilotThreadPanel() {
  const { chat, pageContext, blockedReason, optIn, isBusy, hasRunError, isHistoryOpen } = useCopilotWebChat();
  const messages = chat?.messages;
  const hasMessages = (messages?.length ?? 0) > 0;
  const copy = getCopilotPanelCopy(pageContext);
  const turns = useMemo(() => groupCopilotTurns(orderStoppedTurns(messages ?? [])), [messages]);
  const followUps = getSettledCopilotFollowUps(turns, { isBusy, hasRunError });
  const ghostIndex = followUps.findIndex((followUp) => !followUp.url);

  if (blockedReason) {
    return (
      <>
        <CopilotBlockedState />
        <CopilotBlockedComposer />
      </>
    );
  }

  if (isHistoryOpen) return <CopilotHistoryPanel />;

  if (optIn) return <OptInPanel optIn={optIn} copy={copy} />;

  return (
    <>
      <ThreadBody
        hasMessages={hasMessages}
        emptyState={copy.emptyState}
        suggestions={copy.suggestions}
        turns={turns}
        followUps={followUps}
      />
      <Composer
        hasMessages={hasMessages}
        placeholder={copy.placeholder}
        chip={copy.chip}
        ghostFollowUp={ghostIndex >= 0 ? { followUp: followUps[ghostIndex], index: ghostIndex } : undefined}
      />
    </>
  );
}
