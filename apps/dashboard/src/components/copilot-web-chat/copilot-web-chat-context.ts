import type { ListConversationsArgs, ListConversationsResult, UseWebChatResult } from '@novu/react';
import type { CopilotWorkflowChangeEnum } from '@novu/shared';
import { createContext, useContext, useEffect, useRef } from 'react';
import type { CopilotOptInThread, CopilotOptInTurn } from './copilot-opt-in';
import type { CopilotCardAction, CopilotPageContext } from './copilot-web-chat-utils';

export type CopilotOpenOptions = { prefill?: string };

/** Where the workflow editor shows the conversation: inside its sidebar, or in the floating popover. */
export type CopilotSurface = 'sidebar' | 'popover';

/** The user's answer to a change the Copilot wants to make outside the workflow editor. */
export type CopilotApprovalDecision = 'approved' | 'denied';

/** The questions asked on a page while Copilot is off, and the card's answers for the newest one. */
export type CopilotOptInValue = {
  thread: CopilotOptInThread;
  /** An admin approved turning Copilot on: the held question is sent once the chat has connected. */
  release: () => void;
  /** The save that turns Copilot on failed: the released question goes back under the card. */
  cancelRelease: () => void;
  /** "Not now": the card closes and the question stays unanswered. */
  dismiss: () => void;
};

export type CopilotWebChatContextValue = {
  /** False on self-hosted or while the tenant context is unavailable. */
  isAvailable: boolean;
  /** Self-hosted Novu, where the Copilot never runs: the panel says it runs on Novu Cloud instead of connecting. */
  isCloudOnly: boolean;
  /** The composer takes a question: the chat is connected, or it is held while Copilot is off (`optIn`). */
  canAsk: boolean;
  /**
   * Set while a dashboard page or the workflow editor shows the questions asked with Copilot turned off, in place of the
   * conversation: while it is off (the chat does not connect, and `sendMessage` holds the question under a card that
   * asks to turn Copilot on), and while it is being turned on for the held question, until the chat has it.
   */
  optIn?: CopilotOptInValue;
  /** The question sent once Copilot was turned on from its card; its turn shows the "Copilot enabled" step. */
  optInTurn?: CopilotOptInTurn;
  /** True until the tenant context has been minted or failed to mint; false once it is known whether the Copilot is available. */
  isConnecting: boolean;
  /** `null` while the workflow editor does not run the Copilot on web chat. */
  surface: CopilotSurface | null;
  isOpen: boolean;
  /** Opens the popover or reveals the sidebar; `prefill` replaces the composer text without sending it. */
  open: (options?: CopilotOpenOptions) => void;
  close: () => void;
  toggle: () => void;
  chat?: UseWebChatResult;
  pageContext?: CopilotPageContext;
  /**
   * Resolves false when the send was refused before reaching the conversation (empty, loading or mid-run). While
   * `optIn` is set, it holds the question instead and resolves true once held. `context` sends it about another page
   * than the open one: a question held while Copilot was off goes out about the page it was asked on.
   */
  sendMessage: (text: string, context?: CopilotPageContext) => Promise<boolean>;
  /** Resends the last message with the workflow/step it was originally sent for. */
  retry: () => Promise<void>;
  /** Stops the running reply. The partial answer stays in the thread, marked as stopped. */
  stop: () => Promise<void>;
  /** Clicks a card button. Keep / Revert / Try again also lock their card until the agent answers. */
  sendCardAction: (action: CopilotCardAction) => Promise<void>;
  /** The `sourceMessageId` of the review card whose click the agent has not answered yet. */
  pendingReviewMessageId?: string;
  /** Answers a change waiting for approval. Either answer starts a run, so the composer waits for it. */
  respondToApproval: (approvalId: string, decision: CopilotApprovalDecision) => Promise<void>;
  /** The `approvalId` of the change whose answer the agent has not finished acting on yet. */
  pendingApprovalId?: string;
  /** Also leaves the chat history. */
  startNewConversation: () => void;
  /** Switches to an earlier chat from the history and leaves the history. */
  resumeConversation: (conversationId: string) => void;
  /** One page of the subscriber's web-chat conversations, of every agent; rejects when the list fails to load. */
  listConversations: (args: ListConversationsArgs) => Promise<ListConversationsResult>;
  /** True while the chat history shows in place of the conversation. */
  isHistoryOpen: boolean;
  openHistory: () => void;
  closeHistory: () => void;
  /** Unsent composer text, kept here so minimizing the popover does not discard it. */
  draft: string;
  setDraft: (value: string) => void;
  /** True from an `open()`, including while already open, until the composer has taken the focus. */
  isRevealPending: boolean;
  completeReveal: () => void;
  /** True when an answer finished while the popover was closed and has not been seen yet. */
  hasUnseenAnswer: boolean;
  hasRunError: boolean;
  /** True from a send until the reply settles, including the gap before the server reports `run-start`. */
  isBusy: boolean;
};

const noop = () => {};

export const CopilotWebChatContext = createContext<CopilotWebChatContextValue>({
  isAvailable: false,
  isCloudOnly: false,
  canAsk: false,
  isConnecting: false,
  surface: null,
  isOpen: false,
  open: noop,
  close: noop,
  toggle: noop,
  sendMessage: async () => false,
  retry: async () => {},
  stop: async () => {},
  sendCardAction: async () => {},
  respondToApproval: async () => {},
  startNewConversation: noop,
  resumeConversation: noop,
  listConversations: async () => ({ conversations: [], next: null, previous: null }),
  isHistoryOpen: false,
  openHistory: noop,
  closeHistory: noop,
  draft: '',
  setDraft: noop,
  isRevealPending: false,
  completeReveal: noop,
  hasUnseenAnswer: false,
  hasRunError: false,
  isBusy: false,
});

type RegisterPageContext = (context: CopilotPageContext, onRefetch?: () => void) => () => void;

/**
 * Stable on purpose and kept apart from the chat context: pages that only register their
 * workflow/step (canvas, step editor) must not re-render on every streamed message.
 */
export const CopilotRegisterContext = createContext<RegisterPageContext>(() => noop);

type CopilotSidebarControlValue = {
  isGenerating: boolean;
  isRevealPending: boolean;
  /** Called while a page renders the web-chat sidebar; only then can ⌘J and ⌘K "Ask Copilot" reveal it. */
  registerSidebar: () => () => void;
};

/** Kept apart from the chat context: the page that renders the sidebar reads it and must not re-render on every streamed message. */
export const CopilotSidebarControlContext = createContext<CopilotSidebarControlValue>({
  isGenerating: false,
  isRevealPending: false,
  registerSidebar: () => noop,
});

export function useCopilotWebChat(): CopilotWebChatContextValue {
  return useContext(CopilotWebChatContext);
}

/**
 * The open issues of the thread's newest workflow review, counted by step. Kept apart from the chat context so the
 * canvas nodes that show them only re-render when the counts change.
 */
export const CopilotStepIssuesContext = createContext<ReadonlyMap<string, number>>(new Map());

export function useCopilotStepIssueCount(stepId: string | undefined): number {
  const counts = useContext(CopilotStepIssuesContext);

  return stepId ? (counts.get(stepId) ?? 0) : 0;
}

/**
 * What the Copilot did to each step the canvas marks, by step id (`getCanvasChanges`). Kept apart from the chat
 * context and only replaced when the marks change, so canvas nodes do not re-render on every streamed message.
 */
export const CopilotCanvasChangesContext = createContext<ReadonlyMap<string, CopilotWorkflowChangeEnum>>(new Map());

export function useCopilotStepChange(stepId: string | undefined): CopilotWorkflowChangeEnum | undefined {
  const changes = useContext(CopilotCanvasChangesContext);

  return stepId ? changes.get(stepId) : undefined;
}

/**
 * Registers the current page's workflow/step and its new-chat suggestions with the Copilot, and the callback that
 * refreshes the page after the agent edits the workflow. No-ops outside a `CopilotWebChatProvider`.
 */
export function useRegisterCopilotContext({
  workflowId,
  stepId,
  workflowLabel,
  stepLabel,
  suggestions,
  readOnly,
  onRefetch,
  enabled = true,
}: CopilotPageContext & { onRefetch?: () => void; enabled?: boolean }) {
  const registerPageContext = useContext(CopilotRegisterContext);
  const onRefetchRef = useRef(onRefetch);
  onRefetchRef.current = onRefetch;

  useEffect(() => {
    if (!enabled) return;

    return registerPageContext({ workflowId, stepId, workflowLabel, stepLabel, suggestions, readOnly }, () =>
      onRefetchRef.current?.()
    );
  }, [enabled, registerPageContext, workflowId, stepId, workflowLabel, stepLabel, suggestions, readOnly]);
}
