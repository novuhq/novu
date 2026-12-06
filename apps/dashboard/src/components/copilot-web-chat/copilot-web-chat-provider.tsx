import type { AgentEventEnvelope } from '@novu/js';
import { type ListConversationsArgs, type UseWebChatResult, useNovu, useWebChat } from '@novu/react';
import {
  COPILOT_TRY_AGAIN_READY_EVENT,
  CopilotReviewActionEnum,
  type CopilotWorkflowChangeEnum,
  type CopilotWorkflowStepChange,
} from '@novu/shared';
import { useIsMutating } from '@tanstack/react-query';
import { type ComponentProps, memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useCopilotConnectContext } from '@/components/connect/copilot-connect-context';
import { CopilotConnectProvider } from '@/components/connect/copilot-connect-provider';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { NOVU_COPILOT_AGENT_ID } from '@/config';
import { useEnvironment } from '@/context/environment/hooks';
import { useTelemetry } from '@/hooks/use-telemetry';
import { QueryKeys } from '@/utils/query-keys';
import { buildRoute, ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import {
  type CopilotConversationOrigin,
  getConversationOrigin,
  writeStoredConversationOrigin,
} from './copilot-conversation-history';
import { registerCopilotEntry } from './copilot-entry-store';
import { type CopilotHandoff, clearCopilotHandoff, readCopilotHandoff } from './copilot-handoff';
import { getCopilotOffState } from './copilot-opt-in';
import { getCanvasChanges, openReviewReachesLoadedStart } from './copilot-steps';
import {
  CopilotCanvasChangesContext,
  CopilotRegisterContext,
  CopilotSidebarControlContext,
  CopilotStepIssuesContext,
  type CopilotSurface,
  CopilotWebChatContext,
  type CopilotWebChatContextValue,
} from './copilot-web-chat-context';
import {
  buildCopilotMetadata,
  type CopilotCardAction,
  type CopilotPageContext,
  countCopilotIssuesByStep,
  getFailedSend,
  getOpenCopilotIssues,
  getUserMessageText,
  hasPendingReplyGap,
  isCopilotReviewActionId,
  loadTryAgainPrompt,
  readStoredConversationId,
  writeStoredConversationId,
} from './copilot-web-chat-utils';
import { useCopilotBlockedReason } from './use-copilot-blocked-reason';
import { useCopilotHotkey } from './use-copilot-hotkey';
import { useCopilotOptInThread } from './use-copilot-opt-in-thread';
import { useCopilotRefetch } from './use-copilot-refetch';

type ShellState = {
  isOpen: boolean;
  open: CopilotWebChatContextValue['open'];
  close: () => void;
  toggle: () => void;
  draft: string;
  setDraft: (value: string) => void;
  isRevealPending: boolean;
  completeReveal: () => void;
  hasSidebar: boolean;
  registerSidebar: () => () => void;
  pageContext?: CopilotPageContext;
  registerPageContext: ComponentProps<typeof CopilotRegisterContext.Provider>['value'];
  onRefetchRef: React.MutableRefObject<(() => void) | undefined>;
  isHistoryOpen: boolean;
  openHistory: () => void;
  closeHistory: () => void;
};

function useShellState(surface: CopilotSurface | null): ShellState {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [isRevealPending, setIsRevealPending] = useState(false);
  const [sidebarCount, setSidebarCount] = useState(0);
  const [pageContext, setPageContext] = useState<CopilotPageContext>();
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const onRefetchRef = useRef<(() => void) | undefined>(undefined);

  const open = useCallback<ShellState['open']>(
    (options) => {
      if (options?.prefill) setDraft(options.prefill);
      // A reveal focuses the composer, which the history replaces; left open, it would steal the focus on the way back.
      setIsHistoryOpen(false);
      setIsRevealPending(true);
      if (surface === 'popover') setIsOpen(true);
    },
    [surface]
  );
  const close = useCallback(() => setIsOpen(false), []);
  const openHistory = useCallback(() => setIsHistoryOpen(true), []);
  const closeHistory = useCallback(() => setIsHistoryOpen(false), []);
  const toggle = useCallback(() => (isOpen ? close() : open()), [isOpen, open, close]);
  const completeReveal = useCallback(() => setIsRevealPending(false), []);
  const registerSidebar = useCallback(() => {
    setSidebarCount((count) => count + 1);

    return () => setSidebarCount((count) => count - 1);
  }, []);

  const registerPageContext = useCallback((context: CopilotPageContext, onRefetch?: () => void) => {
    setPageContext(context);
    onRefetchRef.current = onRefetch;

    return () => {
      setPageContext((current) => (current === context ? undefined : current));
      if (onRefetchRef.current === onRefetch) onRefetchRef.current = undefined;
    };
  }, []);

  return {
    isOpen,
    open,
    close,
    toggle,
    draft,
    setDraft,
    isRevealPending,
    completeReveal,
    hasSidebar: sidebarCount > 0,
    registerSidebar,
    pageContext,
    registerPageContext,
    onRefetchRef,
    isHistoryOpen,
    openHistory,
    closeHistory,
  };
}

type BridgeShell = Pick<
  ShellState,
  'isOpen' | 'open' | 'close' | 'toggle' | 'hasSidebar' | 'pageContext' | 'onRefetchRef'
>;

type ConnectedState = Pick<
  CopilotWebChatContextValue,
  | 'chat'
  | 'sendMessage'
  | 'retry'
  | 'stop'
  | 'sendCardAction'
  | 'pendingReviewMessageId'
  | 'respondToApproval'
  | 'pendingApprovalId'
  | 'startNewConversation'
  | 'resumeConversation'
  | 'listConversations'
  | 'hasUnseenAnswer'
  | 'hasRunError'
  | 'isBusy'
>;

/**
 * Hosts one Copilot conversation for the whole workflow editor so it survives canvas and step
 * editor navigation, or for the dashboard pages `COPILOT_PAGES` turns on (`CopilotPageMount`).
 * The web-chat connection lives in a sibling bridge (rendered once Novu's
 * tenant context is minted, never on self-hosted) so children are never remounted when it
 * becomes ready; until then the context reports `isAvailable: false` ("Copilot is off") and, until
 * the bridge mounts, `isConnecting: true`.
 */
export function CopilotWebChatProvider({
  children,
  surface,
  conversationScope,
  isWorkflowEditor = false,
}: {
  children: ReactNode;
  /** Where the conversation is shown, or `null` to not connect; picks the hotkeys and tags every Copilot telemetry event. */
  surface: CopilotSurface | null;
  /** Account, environment, and workflow (or the pages) the thread belongs to; it is resumed after a reload and reset when the scope changes. */
  conversationScope?: string;
  /**
   * The workflow editor's Copilot, whose turns name a workflow and no page: it keeps working while Copilot is turned
   * off. The pages' Copilot holds questions then and asks to turn it on.
   */
  isWorkflowEditor?: boolean;
}) {
  const shell = useShellState(surface);
  const [connected, setConnected] = useState<ConnectedState | null>(null);
  // The bridge mounts once the tenant context has been minted or failed to; failing leaves `connected` empty.
  const [isBridgeMounted, setIsBridgeMounted] = useState(false);
  // A page doesn't connect while Copilot is turned off, so it opens no web-chat session for an organization that has
  // it off, and a Copilot that only runs on Novu Cloud never connects anywhere. A save that turns Copilot on shows it on
  // before it lands, so the page starts connecting then and the held question goes out sooner; the agent still checks
  // the switch on every turn.
  const { blockedReason: organizationBlockedReason, isLoading: isBlockedReasonLoading } = useCopilotBlockedReason();
  // Any save of the Copilot settings: on a page, only the card's Enable Copilot makes one.
  const isSavingSettings = useIsMutating({ mutationKey: [QueryKeys.copilotSettings] }) > 0;
  const offState = getCopilotOffState({
    blockedReason: organizationBlockedReason,
    isLoading: isBlockedReasonLoading,
    isWorkflowEditor,
  });
  const blockedReason = offState === 'cloud-only' ? offState : undefined;
  const canConnect = !!surface && offState === 'none';
  // A link into another environment renders once with the old one before `EnvironmentProvider` catches up. A bridge
  // under that stale scope would take the chat handoff the link left for the new one, so none renders until then.
  const { environmentSlug } = useParams<{ environmentSlug?: string }>();
  const { currentEnvironment } = useEnvironment();
  const isEnvironmentSettling =
    !!environmentSlug && environmentSlug !== currentEnvironment?.slug && environmentSlug !== currentEnvironment?._id;
  const {
    isOpen,
    open,
    close,
    toggle,
    draft,
    setDraft,
    isRevealPending,
    completeReveal,
    hasSidebar,
    registerSidebar,
    pageContext,
    registerPageContext,
    onRefetchRef,
    isHistoryOpen,
    openHistory,
    closeHistory,
  } = shell;
  // Memoized so the bridge (wrapped in `memo`) is not re-rendered by the parent's own state updates;
  // `useWebChat` returns a new object every render, which would otherwise loop through `onConnected`.
  const bridgeShell = useMemo(
    () => ({ isOpen, open, close, toggle, hasSidebar, pageContext, onRefetchRef }),
    [isOpen, open, close, toggle, hasSidebar, pageContext, onRefetchRef]
  );
  // The bridge owns the hotkeys and the entry, and a Copilot that is off never mounts it, so the panel that says why or
  // asks to turn it on gets them here: Escape closes it like the connected one. Members can type on a page while
  // Copilot is off, so "Ask Copilot" opens it there too.
  const hasPageContext = !!pageContext?.workflowId || !!pageContext?.page;
  const canReveal = !!surface && hasPageContext && (surface === 'popover' || hasSidebar);
  useCopilotHotkey({
    surface: surface ?? 'popover',
    isEnabled: canReveal && (offState === 'cloud-only' || offState === 'opt-in'),
    isOpen,
    open,
    toggle,
    close,
  });
  const isOptInEntryEnabled = canReveal && offState === 'opt-in';
  useEffect(() => (isOptInEntryEnabled ? registerCopilotEntry(open) : undefined), [isOptInEntryEnabled, open]);

  const isBusy = !!connected?.isBusy;
  const {
    optIn,
    optInTurn,
    ask,
    clear: clearOptIn,
  } = useCopilotOptInThread({
    offState,
    isSavingSettings,
    scope: conversationScope,
    chat: connected?.chat,
    isBusy,
    isConnectFailed: isBridgeMounted && !connected,
    sendMessage: connected?.sendMessage,
    setDraft,
  });
  const startConnectedConversation = connected?.startNewConversation;
  const resumeConnectedConversation = connected?.resumeConversation;
  const startNewConversation = useCallback(() => {
    closeHistory();
    clearOptIn();
    startConnectedConversation?.();
  }, [closeHistory, clearOptIn, startConnectedConversation]);
  const resumeConversation = useCallback(
    (conversationId: string) => {
      closeHistory();
      clearOptIn();
      resumeConnectedConversation?.(conversationId);
    },
    [closeHistory, clearOptIn, resumeConnectedConversation]
  );
  const sidebarControl = useMemo(
    () => ({ isGenerating: isBusy, isRevealPending, registerSidebar }),
    [isBusy, isRevealPending, registerSidebar]
  );
  // Recomputed on every streamed message, but only a change in the counts hands the canvas a new map.
  const messages = connected?.chat?.messages;
  const workflowId = pageContext?.workflowId;
  const stepIssuesKey = useMemo(
    () => JSON.stringify(countCopilotIssuesByStep(getOpenCopilotIssues(messages ?? []), workflowId)),
    [messages, workflowId]
  );
  const stepIssues = useMemo(() => new Map<string, number>(JSON.parse(stepIssuesKey)), [stepIssuesKey]);
  const canvasChanges = useStableCanvasChanges(
    getCanvasChanges(messages ?? [], {
      isAnswering: isBusy && !connected?.pendingReviewMessageId,
      workflowId,
    })
  );

  const value = useMemo<CopilotWebChatContextValue>(
    () => ({
      isAvailable: !!connected,
      blockedReason,
      optIn,
      optInTurn,
      // Until the settings say whether Copilot is on, a page waits like one that is connecting.
      isConnecting: surface !== null && (offState === 'none' || offState === 'pending') && !isBridgeMounted,
      surface,
      isOpen,
      open,
      close,
      toggle,
      chat: connected?.chat,
      pageContext,
      sendMessage: offState === 'opt-in' ? ask : (connected?.sendMessage ?? (async () => false)),
      retry: connected?.retry ?? (async () => {}),
      stop: connected?.stop ?? (async () => {}),
      sendCardAction: connected?.sendCardAction ?? (async () => {}),
      pendingReviewMessageId: connected?.pendingReviewMessageId,
      respondToApproval: connected?.respondToApproval ?? (async () => {}),
      pendingApprovalId: connected?.pendingApprovalId,
      startNewConversation,
      resumeConversation,
      listConversations:
        connected?.listConversations ?? (async () => ({ conversations: [], next: null, previous: null })),
      isHistoryOpen,
      openHistory,
      closeHistory,
      draft,
      setDraft,
      isRevealPending,
      completeReveal,
      hasUnseenAnswer: !!connected?.hasUnseenAnswer && !isOpen,
      hasRunError: !!connected?.hasRunError,
      isBusy,
    }),
    [
      connected,
      blockedReason,
      optIn,
      optInTurn,
      offState,
      ask,
      isBridgeMounted,
      surface,
      isOpen,
      open,
      close,
      toggle,
      pageContext,
      startNewConversation,
      resumeConversation,
      isHistoryOpen,
      openHistory,
      closeHistory,
      draft,
      setDraft,
      isRevealPending,
      completeReveal,
      isBusy,
    ]
  );

  return (
    <CopilotRegisterContext.Provider value={registerPageContext}>
      <CopilotSidebarControlContext.Provider value={sidebarControl}>
        <CopilotStepIssuesContext.Provider value={stepIssues}>
          <CopilotCanvasChangesContext.Provider value={canvasChanges}>
            <CopilotWebChatContext.Provider value={value}>
              {children}
              {canConnect && (
                <CopilotConnectProvider>
                  {!isEnvironmentSettling && (
                    <CopilotWebChatBridge
                      key={conversationScope}
                      shell={bridgeShell}
                      surface={surface}
                      conversationScope={conversationScope}
                      onConnected={setConnected}
                      onMountedChange={setIsBridgeMounted}
                    />
                  )}
                </CopilotConnectProvider>
              )}
            </CopilotWebChatContext.Provider>
          </CopilotCanvasChangesContext.Provider>
        </CopilotStepIssuesContext.Provider>
      </CopilotSidebarControlContext.Provider>
    </CopilotRegisterContext.Provider>
  );
}

/** The canvas marks by step id, replaced only when one of them changes. */
function useStableCanvasChanges(changes: CopilotWorkflowStepChange[]): ReadonlyMap<string, CopilotWorkflowChangeEnum> {
  const key = changes.map((change) => `${change.stepId}:${change.kind}`).join('|');

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is what the map holds; `changes` is new every render
  return useMemo(() => new Map(changes.map((change) => [change.stepId, change.kind])), [key]);
}

const MAX_REVIEW_HISTORY_PAGES = 20;

/**
 * An open review covers every turn since the last answered one, and a resumed chat holds only the newest page of
 * history: older pages load until the review's first turn shows, or its card and the canvas would count only the
 * changes of the turns loaded. A page that failed stops it until Load earlier messages loads one.
 */
function useOpenReviewHistory({ conversationId, isLoading, messages, pagination }: UseWebChatResult) {
  const loadedRef = useRef<{ conversationId?: string; pages: number }>({ pages: 0 });

  useEffect(() => {
    if (loadedRef.current.conversationId !== conversationId) loadedRef.current = { conversationId, pages: 0 };
    if (isLoading || !pagination.hasMore || pagination.status !== 'idle') return;
    if (loadedRef.current.pages >= MAX_REVIEW_HISTORY_PAGES || !openReviewReachesLoadedStart(messages)) return;

    loadedRef.current.pages++;
    void pagination.fetchMore();
  }, [conversationId, isLoading, messages, pagination]);
}

const CopilotWebChatBridge = memo(function CopilotWebChatBridge({
  shell,
  surface,
  conversationScope,
  onConnected,
  onMountedChange,
}: {
  shell: BridgeShell;
  surface: CopilotSurface;
  conversationScope?: string;
  onConnected: (state: ConnectedState | null) => void;
  onMountedChange: (isMounted: boolean) => void;
}) {
  const track = useTelemetry();
  const connectContext = useCopilotConnectContext();
  const { isOpen, open, close, toggle, hasSidebar, pageContext, onRefetchRef } = shell;
  const [unseenAnswer, setUnseenAnswer] = useState(false);
  const [runError, setRunError] = useState(false);
  const [awaitingReply, setAwaitingReply] = useState(false);
  const [pendingReviewMessageId, setPendingReviewMessageId] = useState<string>();
  const [pendingApprovalId, setPendingApprovalId] = useState<string>();
  const [isStopPending, setIsStopPending] = useState(false);
  // The run a review click starts only answers with a note: the user already acted, so it is no answer to come back to.
  const isReviewAnswerRunRef = useRef(false);
  // A Try again click records its card; the agent's ready event names the prompt to resend in `readyPrompt`, which is sent once the run settles.
  const tryAgainCardRef = useRef<string | undefined>(undefined);
  const readyPromptLookupRef = useRef(0);
  const [readyPrompt, setReadyPrompt] = useState<string>();
  const navigate = useNavigate();
  const location = useLocation();
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const pageContextRef = useRef(pageContext);
  pageContextRef.current = pageContext;
  const { currentEnvironment } = useEnvironment();
  const environmentIdRef = useRef(currentEnvironment?._id);
  environmentIdRef.current = currentEnvironment?._id;
  const environmentSlugRef = useRef(currentEnvironment?.slug);
  environmentSlugRef.current = currentEnvironment?.slug;

  useEffect(() => {
    if (isOpen) setUnseenAnswer(false);
  }, [isOpen]);

  const handleRunEvent = useCallback(
    (envelope: AgentEventEnvelope) => {
      const { event } = envelope;

      if (event.type === 'run-start') {
        // From here `chat.isRunning` reports the run; the local flag only bridges send → run-start.
        setAwaitingReply(false);
        setRunError(false);
      } else if (event.type === 'run-finish') {
        setAwaitingReply(false);
        // A Try again run that finished without the ready event reverted nothing to retry from.
        tryAgainCardRef.current = undefined;
        // A failed revert answers in plain text, so the review card is still the latest card and can be clicked again.
        setPendingReviewMessageId(undefined);
        setPendingApprovalId(undefined);
        const isReviewAnswer = isReviewAnswerRunRef.current;
        isReviewAnswerRunRef.current = false;
        track(TelemetryEvent.COPILOT_GENERATION_COMPLETED, {
          outcome: event.outcome,
          agentId: NOVU_COPILOT_AGENT_ID,
          surface,
          page: pageContextRef.current?.page,
        });
        // A stopped run has no answer to come back to.
        if (event.outcome === 'completed' && !isOpenRef.current && !isReviewAnswer) setUnseenAnswer(true);
      } else if (event.type === 'run-error') {
        setAwaitingReply(false);
        isReviewAnswerRunRef.current = false;
        tryAgainCardRef.current = undefined;
        readyPromptLookupRef.current++;
        setReadyPrompt(undefined);
        setPendingReviewMessageId(undefined);
        setPendingApprovalId(undefined);
        track(TelemetryEvent.COPILOT_GENERATION_ERROR, {
          code: event.code,
          agentId: NOVU_COPILOT_AGENT_ID,
          surface,
          page: pageContextRef.current?.page,
        });
        setRunError(true);
      } else if (event.type === 'custom' && event.name === COPILOT_TRY_AGAIN_READY_EVENT) {
        const cardSourceMessageId = tryAgainCardRef.current;
        tryAgainCardRef.current = undefined;
        if (cardSourceMessageId) {
          const lookup = ++readyPromptLookupRef.current;
          const { messages, pagination } = chatRef.current;
          void loadTryAgainPrompt({
            messages,
            hasMore: pagination.hasMore,
            fetchMore: pagination.fetchMore,
            readyEventData: event.data,
            cardSourceMessageId,
          }).then((prompt) => {
            // A Stop or New chat while older history loaded owes no resend.
            if (lookup === readyPromptLookupRef.current) setReadyPrompt(prompt);
          });
        }
      }
    },
    [track, surface]
  );

  const handleWorkflowDeleted = useCallback(
    (workflowId: string) => {
      const environmentSlug = environmentSlugRef.current;
      if (!environmentSlug || pageContextRef.current?.workflowId !== workflowId) return false;

      void navigate(buildRoute(ROUTES.WORKFLOWS, { environmentSlug }));

      return true;
    },
    [navigate]
  );

  const onEvent = useCopilotRefetch(onRefetchRef, handleRunEvent, handleWorkflowDeleted);
  // A Copilot link or an "Ask Copilot" row action that navigated here hands over its chat and composer text.
  const arrivalRef = useRef<CopilotHandoff | undefined>(undefined);
  const [resumeConversationId, setResumeConversationId] = useState(() => {
    arrivalRef.current = readCopilotHandoff();

    return arrivalRef.current?.conversationId ?? readStoredConversationId(conversationScope);
  });
  const novu = useNovu();
  const chat = useWebChat({ agentId: NOVU_COPILOT_AGENT_ID, conversationId: resumeConversationId, onEvent });
  const chatRef = useRef(chat);
  chatRef.current = chat;
  useOpenReviewHistory(chat);
  const isBusyRef = useRef(false);
  const pendingActionRef = useRef<Promise<unknown> | undefined>(undefined);
  const resumeConversationIdRef = useRef(resumeConversationId);
  resumeConversationIdRef.current = resumeConversationId;

  useEffect(() => {
    if (chat.conversationId) writeStoredConversationId(conversationScope, chat.conversationId);
  }, [conversationScope, chat.conversationId]);

  useEffect(() => {
    const arrival = arrivalRef.current;
    if (!arrival) return;

    arrivalRef.current = undefined;
    clearCopilotHandoff(arrival);
    open({ prefill: arrival.prefill });
  }, [open]);

  // A link to another page of this thread keeps this Copilot mounted, so no other one takes the handoff it left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on every navigation, which `location.key` names
  useEffect(() => {
    const pending = readCopilotHandoff();
    if (pending?.conversationId && pending.conversationId === chatRef.current.conversationId) {
      clearCopilotHandoff(pending);
    }
  }, [location.key]);

  // Taken at a new chat's first send: the id only comes back with the response, and the user may have moved page by then.
  const newChatOriginRef = useRef<CopilotConversationOrigin | undefined>(undefined);

  useEffect(() => {
    const origin = newChatOriginRef.current;
    if (!chat.conversationId || resumeConversationIdRef.current || !origin) return;

    newChatOriginRef.current = undefined;
    writeStoredConversationOrigin(chat.conversationId, origin);
  }, [chat.conversationId]);

  const listConversations = useCallback(
    async (args: ListConversationsArgs) => {
      await novu.loadWebChat();
      const { data, error } = await novu.webChat.listConversations(args);
      if (error || !data) throw error ?? new Error('Failed to list conversations');

      return data;
    },
    [novu]
  );

  // A stored conversation that fails to load stays selected: the error notice offers Retry (reload history), and
  // New chat drops it. Abandoning it here would let a transient error replace the saved thread.
  const isResumeBroken = !!resumeConversationId && !!chat.error && !chat.isLoading && chat.messages.length === 0;
  const lastSentRef = useRef<{ text: string; metadata: ReturnType<typeof buildCopilotMetadata> } | null>(null);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      // The client rejects sends during a run, so refuse up front and let the composer keep the text.
      if (!trimmed || chatRef.current.isLoading || isBusyRef.current) return false;

      // A newer request replaces a Try again prompt still being looked up, so it is not resent after this one.
      readyPromptLookupRef.current++;
      setReadyPrompt(undefined);
      isReviewAnswerRunRef.current = false;

      const isNewChat = chatRef.current.messages.length === 0;
      const page = pageContextRef.current?.page;
      track(TelemetryEvent.COPILOT_MESSAGE_SENT, {
        agentId: NOVU_COPILOT_AGENT_ID,
        isNewChat,
        messageLength: trimmed.length,
        surface,
        page,
      });
      if (isNewChat) track(TelemetryEvent.COPILOT_CHAT_CREATED, { agentId: NOVU_COPILOT_AGENT_ID, surface, page });
      if (isNewChat && !chatRef.current.conversationId) {
        newChatOriginRef.current = getConversationOrigin(pageContextRef.current);
      }

      setRunError(false);
      const metadata = buildCopilotMetadata(pageContextRef.current, environmentIdRef.current);
      const userMessageIndex = chatRef.current.messages.filter((message) => message.role === 'user').length;
      lastSentRef.current = { text: trimmed, metadata };
      setAwaitingReply(true);
      const { error } = await chatRef.current.sendMessage({ text: trimmed, metadata });
      if (!error) return true;

      setAwaitingReply(false);
      // A send rejected before it reached the thread (e.g. the session failed to start) leaves no failed message to retry,
      // so surface the error and let the composer keep the prompt.
      const savedUserMessages = chatRef.current.messages.filter((message) => message.role === 'user').length;
      if (savedUserMessages > userMessageIndex) return true;

      setRunError(true);

      return false;
    },
    [track, surface]
  );

  const retry = useCallback(async () => {
    if (chatRef.current.isLoading) return;

    // Reconnect catch-up or the resumed history load failed: reload the thread instead of resending the edit.
    const isHistoryBroken =
      !!resumeConversationIdRef.current && !!chatRef.current.error && chatRef.current.messages.length === 0;
    if (chatRef.current.catchUpError || isHistoryBroken) {
      setRunError(false);
      await chatRef.current.refetch();

      return;
    }

    // A send that never got accepted is replayed with its original idempotency key, so a lost response can't apply the edit twice.
    // Checked first: the failed message is in the thread even when `lastSentRef` was lost to a reload.
    const lastUserMessage = chatRef.current.messages.filter((message) => message.role === 'user').at(-1);
    if (lastUserMessage?.status === 'failed') {
      setRunError(false);
      setAwaitingReply(true);
      const { error } = await chatRef.current.retryMessage(lastUserMessage.id);
      if (error) setAwaitingReply(false);

      return;
    }

    // After a reload `lastSentRef` is empty; the stored conversation is scoped to this workflow, so rebuild from the page.
    const lastSent =
      lastSentRef.current ??
      (lastUserMessage
        ? {
            text: getUserMessageText(lastUserMessage),
            metadata: buildCopilotMetadata(pageContextRef.current, environmentIdRef.current),
          }
        : null);
    if (!lastSent?.text) return;

    setRunError(false);
    setAwaitingReply(true);
    const { error } = await chatRef.current.sendMessage(lastSent);
    if (error) setAwaitingReply(false);
  }, []);

  const stop = useCallback(async () => {
    track(TelemetryEvent.COPILOT_GENERATION_STOPPED, {
      agentId: NOVU_COPILOT_AGENT_ID,
      surface,
      page: pageContextRef.current?.page,
    });
    // Nothing is owed after a stop: drop the send → run-start bridge, a queued Try again resend and the locked review or
    // approval card.
    setAwaitingReply(false);
    tryAgainCardRef.current = undefined;
    readyPromptLookupRef.current++;
    setReadyPrompt(undefined);
    setPendingReviewMessageId(undefined);
    setPendingApprovalId(undefined);

    // Cancel only finds the turn a review click starts once the click is accepted; an earlier Stop would answer idle.
    // Bound to this chat, so a New chat meanwhile can't redirect the cancel; the composer stays locked so no new send is hit.
    const stopTurn = chatRef.current.stop;
    setIsStopPending(true);
    try {
      await pendingActionRef.current;
      const { error } = await stopTurn();
      if (error) showErrorToast("Couldn't stop the Copilot. Try again.");
    } finally {
      setIsStopPending(false);
    }
  }, [track, surface]);

  const sendCardAction = useCallback(async (action: CopilotCardAction) => {
    if (isCopilotReviewActionId(action.actionId)) {
      // Acting on the review, from the chat or the canvas, is seeing the answer that asked for it.
      setUnseenAnswer(false);
      isReviewAnswerRunRef.current = true;
      setPendingReviewMessageId(action.sourceMessageId);
      tryAgainCardRef.current =
        action.actionId === CopilotReviewActionEnum.TRY_AGAIN ? action.sourceMessageId : undefined;
      // The run the click starts writes the workflow, so the composer waits for it like for a sent message.
      setAwaitingReply(true);
    }

    const request = chatRef.current.sendAction(action);
    pendingActionRef.current = request;
    const { error } = await request;
    if (pendingActionRef.current === request) pendingActionRef.current = undefined;
    if (!error) return;

    // The click never reached the agent, so the card stays the user's way to try it again.
    setAwaitingReply(false);
    setPendingReviewMessageId(undefined);
    isReviewAnswerRunRef.current = false;
    tryAgainCardRef.current = undefined;
    showErrorToast("Couldn't reach the Copilot. Try again.");
  }, []);

  const respondToApproval = useCallback<CopilotWebChatContextValue['respondToApproval']>(
    async (approvalId, decision) => {
      // Approve runs the change and Reject makes the agent answer, so the composer waits like for a sent message, and a
      // Stop waits for this request like for a review click.
      setPendingApprovalId(approvalId);
      setAwaitingReply(true);

      const request = chatRef.current.respondToAction({ approvalId, decision });
      pendingActionRef.current = request;
      const { error } = await request;
      if (pendingActionRef.current === request) pendingActionRef.current = undefined;
      if (!error) return;

      // The answer never reached the agent, so the card stays the user's way to give it again.
      setAwaitingReply(false);
      setPendingApprovalId(undefined);
      showErrorToast("Couldn't reach the Copilot. Try again.");
    },
    []
  );

  // Nothing is owed to the next chat: the last send and its origin, a queued Try again resend, the locked review or
  // approval card, or a run error.
  const resetConversationState = useCallback(() => {
    lastSentRef.current = null;
    newChatOriginRef.current = undefined;
    isReviewAnswerRunRef.current = false;
    tryAgainCardRef.current = undefined;
    readyPromptLookupRef.current++;
    setReadyPrompt(undefined);
    setPendingReviewMessageId(undefined);
    setPendingApprovalId(undefined);
    setRunError(false);
    setAwaitingReply(false);
  }, []);

  const startNewConversation = useCallback(() => {
    resetConversationState();
    writeStoredConversationId(conversationScope, undefined);

    // `startNewConversation` is a no-op on a resumed conversation; dropping the id switches the hook to a new chat.
    if (resumeConversationIdRef.current) setResumeConversationId(undefined);
    else chatRef.current.startNewConversation();
  }, [conversationScope, resetConversationState]);

  const resumeConversation = useCallback(
    (conversationId: string) => {
      if (conversationId === chatRef.current.conversationId) return;

      resetConversationState();
      // Stored for this scope, so a reload here comes back to the chat picked last.
      writeStoredConversationId(conversationScope, conversationId);
      setResumeConversationId(conversationId);
      track(TelemetryEvent.COPILOT_CHAT_RESUMED, {
        agentId: NOVU_COPILOT_AGENT_ID,
        surface,
        page: pageContextRef.current?.page,
      });
    },
    [conversationScope, resetConversationState, track, surface]
  );

  const isAvailable = !!connectContext;
  // A reveal nothing can show yet would wait for the next sidebar and steal the focus then (e.g. ⌘J on the Activity tab).
  const canReveal = surface === 'popover' || hasSidebar;
  const hasPageContext = !!pageContext?.workflowId || !!pageContext?.page;
  const isEntryEnabled = isAvailable && hasPageContext && canReveal;
  useCopilotHotkey({ surface, isEnabled: isEntryEnabled, isOpen, open, toggle, close });
  useEffect(() => (isEntryEnabled ? registerCopilotEntry(open) : undefined), [isEntryEnabled, open]);

  // `chat.error` stays set while a failed send is retried, so failures are read from the run and the message instead.
  const hasRunError = runError || isResumeBroken || !!chat.catchUpError || !!getFailedSend(chat.messages);
  const isBusy =
    !hasRunError &&
    (isStopPending ||
      chat.isRunning ||
      (awaitingReply && (!!pendingReviewMessageId || !!pendingApprovalId || hasPendingReplyGap(chat.messages))));
  isBusyRef.current = isBusy;

  // The ready event arrives while the run that reverted the turn is still open, and a send is refused until it settles.
  useEffect(() => {
    if (!readyPrompt || isBusy) return;

    setReadyPrompt(undefined);
    void sendMessage(readyPrompt);
  }, [readyPrompt, isBusy, sendMessage]);

  useEffect(() => {
    if (!isAvailable) {
      onConnected(null);

      return;
    }

    onConnected({
      chat,
      sendMessage,
      retry,
      stop,
      sendCardAction,
      pendingReviewMessageId,
      respondToApproval,
      pendingApprovalId,
      startNewConversation,
      resumeConversation,
      listConversations,
      hasUnseenAnswer: unseenAnswer,
      hasRunError,
      isBusy,
    });
  }, [
    isAvailable,
    chat,
    sendMessage,
    retry,
    stop,
    sendCardAction,
    pendingReviewMessageId,
    respondToApproval,
    pendingApprovalId,
    startNewConversation,
    resumeConversation,
    listConversations,
    unseenAnswer,
    hasRunError,
    isBusy,
    onConnected,
  ]);

  useEffect(() => () => onConnected(null), [onConnected]);

  useEffect(() => {
    onMountedChange(true);

    return () => onMountedChange(false);
  }, [onMountedChange]);

  return null;
});
