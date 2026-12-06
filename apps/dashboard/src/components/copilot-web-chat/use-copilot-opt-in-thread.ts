import type { UseWebChatResult } from '@novu/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  isOptInViewShown,
  markSending,
  releaseHeldQuestion,
  startEnabling,
} from './copilot-opt-in';
import type { CopilotOptInValue } from './copilot-web-chat-context';

/**
 * Holds what a member asks on a page while Copilot is off, kept by the provider so closing the popover or a re-render
 * of the panel loses nothing. A question released by turning Copilot on from its card is sent once, as soon as the
 * chat has connected; the thread it is sent into is remembered for its "Copilot enabled" step. Both reset with the
 * conversation scope.
 */
export function useCopilotOptInThread({
  offState,
  scope,
  chat,
  isBusy,
  isConnectFailed,
  sendMessage,
  setDraft,
}: {
  offState: CopilotOffState;
  scope?: string;
  /** The connected chat, or undefined while it isn't. */
  chat?: UseWebChatResult;
  isBusy: boolean;
  /** The chat was set up but couldn't connect. */
  isConnectFailed: boolean;
  /** The connected chat's send. */
  sendMessage?: (text: string) => Promise<boolean>;
  setDraft: (value: string) => void;
}) {
  const [thread, setThread] = useState<CopilotOptInThread>(EMPTY_OPT_IN_THREAD);
  const [optInTurn, setOptInTurn] = useState<CopilotOptInTurn>();
  const [threadScope, setThreadScope] = useState(scope);
  const threadRef = useRef(thread);
  threadRef.current = thread;

  if (threadScope !== scope) {
    setThreadScope(scope);
    setThread(EMPTY_OPT_IN_THREAD);
    setOptInTurn(undefined);
  }

  const ask = useCallback(async (text: string) => {
    const next = askWhileOff(threadRef.current, text);
    if (next === threadRef.current) return false;

    threadRef.current = next;
    setThread(next);

    return true;
  }, []);
  const dismiss = useCallback(() => setThread(dismissHeldQuestion), []);
  const startEnablingHeld = useCallback(() => setThread(startEnabling), []);
  const release = useCallback(() => setThread(releaseHeldQuestion), []);
  const clear = useCallback(() => {
    setThread(clearOptInThread);
    setOptInTurn(undefined);
  }, []);

  const isReady = !!chat && !!sendMessage && !chat.isLoading && !isBusy;
  const chatRef = useRef(chat);
  chatRef.current = chat;

  useEffect(() => {
    const action = getHeldQuestionAction({ thread, isReady, isConnectFailed });
    const text = getHeldQuestion(thread);
    if (action === 'wait' || !text) return;

    if (action === 'restore' || !sendMessage) {
      setThread(EMPTY_OPT_IN_THREAD);
      setDraft(text);

      return;
    }

    // Kept on screen until the chat has the question, which it shows once its session answers.
    const sending = markSending(thread);
    setThread(sending);
    setOptInTurn({ text, afterMessageId: chatRef.current?.messages.at(-1)?.id });
    void sendMessage(text).then((isSent) => {
      setThread((current) => (current === sending ? EMPTY_OPT_IN_THREAD : current));
      if (isSent) return;

      setOptInTurn(undefined);
      setDraft(text);
    });
  }, [thread, isReady, isConnectFailed, sendMessage, setDraft]);

  const isShown = isOptInViewShown({ offState, thread });
  const optIn = useMemo<CopilotOptInValue | undefined>(
    () => (isShown ? { thread, startEnabling: startEnablingHeld, release, dismiss } : undefined),
    [isShown, thread, startEnablingHeld, release, dismiss]
  );

  return { optIn, optInTurn, ask, clear };
}
