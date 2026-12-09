import type { UseWebChatResult } from '@novu/react';
import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  askWhileOff,
  type CopilotOffState,
  type CopilotOptInThread,
  type CopilotOptInTurn,
  clearOptInThread,
  dismissHeldQuestion,
  EMPTY_OPT_IN_THREAD,
  getHeldQuestion,
  getHeldQuestionAction,
  getRestoredDraft,
  holdAgain,
  isOptInViewShown,
  markSending,
  releaseHeldQuestion,
} from './copilot-opt-in';
import type { CopilotOptInValue } from './copilot-web-chat-context';
import type { CopilotPageContext } from './copilot-web-chat-utils';

/**
 * Holds what a member asks on a page while Copilot is off, kept by the provider so minimizing the popover or a
 * re-render of the panel loses nothing. A question released by an admin's approval on its card is sent once, as soon
 * as the chat has connected; the thread it is sent into is remembered for its "Copilot enabled" step. Both reset with
 * the conversation scope. A held question nobody released goes back to the composer once Copilot is on.
 */
export function useCopilotOptInThread({
  offState,
  scope,
  pageContext,
  chat,
  isBusy,
  isConnectFailed,
  sendMessage,
  setDraft,
}: {
  offState: CopilotOffState;
  scope?: string;
  /** The open page, kept with each question so a released one is sent about the page it was asked on. */
  pageContext?: CopilotPageContext;
  /** The connected chat, or undefined while it isn't. */
  chat?: UseWebChatResult;
  isBusy: boolean;
  /** The chat was set up but couldn't connect. */
  isConnectFailed: boolean;
  /** The connected chat's send. */
  sendMessage?: (text: string, context?: CopilotPageContext) => Promise<boolean>;
  setDraft: Dispatch<SetStateAction<string>>;
}) {
  const [thread, setThread] = useState<CopilotOptInThread>(EMPTY_OPT_IN_THREAD);
  const [optInTurn, setOptInTurn] = useState<CopilotOptInTurn>();
  const [threadScope, setThreadScope] = useState(scope);
  const threadRef = useRef(thread);
  threadRef.current = thread;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const pageContextRef = useRef(pageContext);
  pageContextRef.current = pageContext;

  if (threadScope !== scope) {
    setThreadScope(scope);
    setThread(EMPTY_OPT_IN_THREAD);
    setOptInTurn(undefined);
  }

  const ask = useCallback(async (text: string) => {
    const next = askWhileOff(threadRef.current, text, pageContextRef.current);
    if (next === threadRef.current) return false;

    threadRef.current = next;
    setThread(next);

    return true;
  }, []);
  const dismiss = useCallback(() => setThread(dismissHeldQuestion), []);
  const release = useCallback(() => setThread(releaseHeldQuestion), []);
  const cancelRelease = useCallback(() => setThread(holdAgain), []);
  const clear = useCallback(() => {
    setThread(clearOptInThread);
    setOptInTurn(undefined);
  }, []);

  const isReady = !!chat && !!sendMessage && !chat.isLoading && !isBusy;
  const chatRef = useRef(chat);
  chatRef.current = chat;

  useEffect(() => {
    const action = getHeldQuestionAction({ thread, offState, isReady, isConnectFailed });
    const text = getHeldQuestion(thread);
    if (action === 'wait' || !text) return;

    if (action === 'restore' || !sendMessage) {
      setThread(EMPTY_OPT_IN_THREAD);
      setDraft((draft) => getRestoredDraft(draft, text));

      return;
    }

    // Kept on screen until the chat has the question, which it shows once its session answers.
    const sending = markSending(thread);
    const sentScope = scopeRef.current;
    const settle = (isSent: boolean) => {
      // Another account or environment since: its thread and composer are not this question's.
      if (scopeRef.current !== sentScope) return;

      setThread((current) => (current === sending ? EMPTY_OPT_IN_THREAD : current));
      if (isSent) return;

      setOptInTurn(undefined);
      setDraft((draft) => getRestoredDraft(draft, text));
    };
    setThread(sending);
    setOptInTurn({ text, afterMessageId: chatRef.current?.messages.at(-1)?.id });
    void sendMessage(text, thread.context).then(settle, () => settle(false));
  }, [thread, offState, isReady, isConnectFailed, sendMessage, setDraft]);

  const isShown = isOptInViewShown({ offState, thread });
  const optIn = useMemo<CopilotOptInValue | undefined>(
    () => (isShown ? { thread, release, cancelRelease, dismiss } : undefined),
    [isShown, thread, release, cancelRelease, dismiss]
  );

  return { optIn, optInTurn, ask, clear };
}
