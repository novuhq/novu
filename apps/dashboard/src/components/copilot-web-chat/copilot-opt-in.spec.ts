import type { AgentMessage } from '@novu/js';
import { describe, expect, it } from 'vitest';
import {
  askWhileOff,
  type CopilotOptInThread,
  clearOptInThread,
  dismissHeldQuestion,
  EMPTY_OPT_IN_THREAD,
  findOptInTurnPromptId,
  formatCopilotAdminCount,
  getCopilotEnabledStep,
  getCopilotOffState,
  getCopilotRequestLink,
  getHeldQuestion,
  getHeldQuestionAction,
  getOptInComposerLock,
  isGuidedCreateAvailable,
  isOptInViewShown,
  markSending,
  releaseHeldQuestion,
  startEnabling,
} from './copilot-opt-in';

const CREATED_AT = '2026-12-06T00:00:00.000Z';

function message(id: string, role: 'user' | 'assistant', text: string): AgentMessage {
  return { id, role, parts: [{ type: 'text', text, state: 'done' }], createdAt: CREATED_AT, status: 'sent' };
}

const QUESTION = 'Why did order-shipped fail for jane@acme.com?';
const asking = askWhileOff(EMPTY_OPT_IN_THREAD, QUESTION);
const settled = { isReady: false, isConnectFailed: false };

describe('getCopilotOffState', () => {
  it('blocks nothing in the workflow editor while an admin has Copilot turned off', () => {
    expect(getCopilotOffState({ blockedReason: 'turned-off', isLoading: false, isWorkflowEditor: true })).toBe('none');
  });

  it('does not wait for the organization settings in the workflow editor', () => {
    expect(getCopilotOffState({ blockedReason: undefined, isLoading: true, isWorkflowEditor: true })).toBe('none');
  });

  it('asks to turn Copilot on from a dashboard page while it is turned off', () => {
    expect(getCopilotOffState({ blockedReason: 'turned-off', isLoading: false, isWorkflowEditor: false })).toBe(
      'opt-in'
    );
  });

  it('waits for the organization settings on a dashboard page', () => {
    expect(getCopilotOffState({ blockedReason: undefined, isLoading: true, isWorkflowEditor: false })).toBe('pending');
  });

  it('runs on a dashboard page once Copilot is on', () => {
    expect(getCopilotOffState({ blockedReason: undefined, isLoading: false, isWorkflowEditor: false })).toBe('none');
  });

  it.each([true, false])('keeps the cloud-only state everywhere (workflow editor: %s)', (isWorkflowEditor) => {
    expect(getCopilotOffState({ blockedReason: 'cloud-only', isLoading: false, isWorkflowEditor })).toBe('cloud-only');
  });
});

describe('isGuidedCreateAvailable', () => {
  it('keeps Guided in the create-workflow modal while Copilot is on, loading or turned off', () => {
    expect(isGuidedCreateAvailable(undefined)).toBe(true);
    expect(isGuidedCreateAvailable('turned-off')).toBe(true);
  });

  it('hides Guided only when Copilot runs on Novu Cloud alone', () => {
    expect(isGuidedCreateAvailable('cloud-only')).toBe(false);
  });
});

describe('the question asked while Copilot is off', () => {
  it('is held under the card, trimmed, when a member asks on a page', () => {
    const thread = askWhileOff(EMPTY_OPT_IN_THREAD, `  ${QUESTION}\n`);

    expect(thread).toEqual({ questions: [QUESTION], held: 'asking' });
    expect(getHeldQuestion(thread)).toBe(QUESTION);
  });

  it('ignores an empty question', () => {
    expect(askWhileOff(EMPTY_OPT_IN_THREAD, '   ')).toBe(EMPTY_OPT_IN_THREAD);
  });

  it('is not sent before Copilot is turned on, even once the chat could be', () => {
    expect(getHeldQuestionAction({ thread: asking, isReady: true, isConnectFailed: false })).toBe('wait');
    expect(getHeldQuestionAction({ thread: startEnabling(asking), isReady: true, isConnectFailed: false })).toBe(
      'wait'
    );
  });

  it('is released once Copilot is on, and sent once the chat has connected', () => {
    const released = releaseHeldQuestion(startEnabling(asking));

    expect(released.held).toBe('released');
    expect(getHeldQuestionAction({ thread: released, ...settled })).toBe('wait');
    expect(getHeldQuestionAction({ thread: released, isReady: true, isConnectFailed: false })).toBe('send');
    expect(getHeldQuestion(released)).toBe(QUESTION);
  });

  it('is sent only once: handed to the chat, it waits for that send and is never sent again', () => {
    const sending = markSending(releaseHeldQuestion(asking));

    expect(sending.held).toBe('sending');
    expect(getHeldQuestionAction({ thread: sending, isReady: true, isConnectFailed: false })).toBe('wait');
    expect(getHeldQuestionAction({ thread: sending, isReady: false, isConnectFailed: true })).toBe('wait');
    expect(releaseHeldQuestion(sending)).toBe(sending);
  });

  it('only sends a released question', () => {
    expect(markSending(asking)).toBe(asking);
    expect(markSending(startEnabling(asking)).held).toBe('enabling');
  });

  it('goes back to the composer when the chat fails to connect after Copilot was turned on', () => {
    expect(getHeldQuestionAction({ thread: releaseHeldQuestion(asking), isReady: false, isConnectFailed: true })).toBe(
      'restore'
    );
  });

  it('is dropped by "Not now", and stays unanswered in the thread', () => {
    const dismissed = dismissHeldQuestion(asking);

    expect(dismissed).toEqual({ questions: [QUESTION], held: undefined });
    expect(getHeldQuestion(dismissed)).toBeUndefined();
  });

  it('is never sent after "Not now", even if Copilot is turned on afterwards', () => {
    const dismissed = dismissHeldQuestion(startEnabling(asking));

    expect(releaseHeldQuestion(dismissed)).toBe(dismissed);
    expect(
      getHeldQuestionAction({ thread: releaseHeldQuestion(dismissed), isReady: true, isConnectFailed: false })
    ).toBe('wait');
  });

  it('is held again, with the card, on the next question after "Not now"', () => {
    const next = askWhileOff(dismissHeldQuestion(asking), 'Which subscribers did not get it?');

    expect(next).toEqual({ questions: [QUESTION, 'Which subscribers did not get it?'], held: 'asking' });
    expect(getHeldQuestion(next)).toBe('Which subscribers did not get it?');
  });

  it('moves to the newest question when a member asks again under the card', () => {
    const next = askWhileOff(asking, 'Which subscribers did not get it?');

    expect(next.held).toBe('asking');
    expect(getHeldQuestion(next)).toBe('Which subscribers did not get it?');
  });

  it('takes no new question while Copilot is being turned on for it', () => {
    const enabling = startEnabling(asking);
    const released = releaseHeldQuestion(enabling);

    expect(askWhileOff(enabling, 'Another question')).toBe(enabling);
    expect(askWhileOff(released, 'Another question')).toBe(released);
  });

  it('cannot be dropped once released', () => {
    const released = releaseHeldQuestion(asking);

    expect(dismissHeldQuestion(released)).toBe(released);
  });

  it('is cleared with the unanswered questions when the chat is closed, unless already on its way', () => {
    const released = releaseHeldQuestion(asking);
    const sending = markSending(released);

    expect(clearOptInThread(startEnabling(asking))).toBe(EMPTY_OPT_IN_THREAD);
    expect(clearOptInThread(dismissHeldQuestion(asking))).toBe(EMPTY_OPT_IN_THREAD);
    expect(clearOptInThread(released)).toBe(released);
    expect(clearOptInThread(sending)).toBe(sending);
  });

  it('cannot be dropped or followed by another question while it is being sent', () => {
    const sending = markSending(releaseHeldQuestion(asking));

    expect(dismissHeldQuestion(sending)).toBe(sending);
    expect(askWhileOff(sending, 'Another question')).toBe(sending);
  });

  it('only starts enabling a held question', () => {
    expect(startEnabling(EMPTY_OPT_IN_THREAD)).toBe(EMPTY_OPT_IN_THREAD);
    expect(startEnabling(asking).held).toBe('enabling');
  });
});

describe('isOptInViewShown', () => {
  const enabling = startEnabling(asking);
  const released = releaseHeldQuestion(enabling);

  it('shows on a page while Copilot is turned off', () => {
    expect(isOptInViewShown({ offState: 'opt-in', thread: EMPTY_OPT_IN_THREAD })).toBe(true);
  });

  it('stays while Copilot is being turned on for the held question, until the chat has it', () => {
    // The save turns the switch on before it lands, and the read after it before the question is released. The chat
    // shows the question only once its session answers.
    expect(isOptInViewShown({ offState: 'none', thread: enabling })).toBe(true);
    expect(isOptInViewShown({ offState: 'none', thread: released })).toBe(true);
    expect(isOptInViewShown({ offState: 'none', thread: markSending(released) })).toBe(true);
  });

  it('gives way to the conversation once Copilot is on and nothing is being turned on', () => {
    expect(isOptInViewShown({ offState: 'none', thread: EMPTY_OPT_IN_THREAD })).toBe(false);
    expect(isOptInViewShown({ offState: 'none', thread: asking })).toBe(false);
  });

  it('never shows in place of the cloud-only state or while the settings load', () => {
    expect(isOptInViewShown({ offState: 'cloud-only', thread: EMPTY_OPT_IN_THREAD })).toBe(false);
    expect(isOptInViewShown({ offState: 'pending', thread: EMPTY_OPT_IN_THREAD })).toBe(false);
  });
});

describe('getOptInComposerLock', () => {
  it('locks the composer for an admin until they answer the card', () => {
    const lock = { isLocked: true, placeholder: 'Choose an option above to continue' };

    expect(getOptInComposerLock({ thread: asking, canChange: true })).toEqual(lock);
    expect(getOptInComposerLock({ thread: startEnabling(asking), canChange: true })).toEqual(lock);
  });

  it('leaves the composer to members, who can only ask', () => {
    expect(getOptInComposerLock({ thread: asking, canChange: false })).toEqual({ isLocked: false });
  });

  it('unlocks the composer after "Not now"', () => {
    expect(getOptInComposerLock({ thread: dismissHeldQuestion(asking), canChange: true })).toEqual({
      isLocked: false,
    });
  });

  it('locks the composer while the released question waits for the chat and while it is sent', () => {
    const released: CopilotOptInThread = releaseHeldQuestion(asking);

    for (const thread of [released, markSending(released)]) {
      expect(getOptInComposerLock({ thread, canChange: true })).toEqual({ isLocked: true });
      expect(getOptInComposerLock({ thread, canChange: false })).toEqual({ isLocked: true });
    }
  });
});

describe('formatCopilotAdminCount', () => {
  it('says how many members can turn Copilot on', () => {
    expect(formatCopilotAdminCount(3)).toBe('3 admins can enable it');
    expect(formatCopilotAdminCount(1)).toBe('1 admin can enable it');
  });

  it('drops the number while it loads, when it failed, or when it is not one to trust', () => {
    const withoutCount = 'Admins and Owners can enable it';

    expect(formatCopilotAdminCount(undefined)).toBe(withoutCount);
    expect(formatCopilotAdminCount(0)).toBe(withoutCount);
    expect(formatCopilotAdminCount(-1)).toBe(withoutCount);
    expect(formatCopilotAdminCount(2.5)).toBe(withoutCount);
    expect(formatCopilotAdminCount(Number.NaN)).toBe(withoutCount);
  });
});

describe('getCopilotEnabledStep', () => {
  it('names the organization Copilot was turned on for, as a done step', () => {
    expect(getCopilotEnabledStep('Acme')).toEqual({
      id: 'copilot-enabled',
      label: 'Copilot enabled for Acme',
      elapsedMs: 0,
    });
  });
});

describe('getCopilotRequestLink', () => {
  it('links to the Copilot section of Organization settings', () => {
    expect(getCopilotRequestLink('https://dashboard.novu.co')).toBe(
      'https://dashboard.novu.co/settings/organization#copilot-settings'
    );
  });
});

describe('findOptInTurnPromptId', () => {
  const history = [message('m1', 'user', 'How do retries work?'), message('m2', 'assistant', 'They back off.')];

  it('finds the released question among the messages sent after the thread’s last one at the time', () => {
    const messages = [...history, message('m3', 'user', QUESTION), message('m4', 'assistant', 'It bounced.')];

    expect(findOptInTurnPromptId(messages, { text: QUESTION, afterMessageId: 'm2' })).toBe('m3');
  });

  it('searches the whole thread when it was empty', () => {
    const messages = [message('m1', 'user', QUESTION)];

    expect(findOptInTurnPromptId(messages, { text: QUESTION })).toBe('m1');
  });

  it('keeps the first one when the same question is asked again later', () => {
    const messages = [...history, message('m3', 'user', QUESTION), message('m4', 'user', QUESTION)];

    expect(findOptInTurnPromptId(messages, { text: QUESTION, afterMessageId: 'm2' })).toBe('m3');
  });

  it('ignores the same question in older history loaded later', () => {
    const messages = [message('m0', 'user', QUESTION), ...history, message('m3', 'user', QUESTION)];

    expect(findOptInTurnPromptId(messages, { text: QUESTION, afterMessageId: 'm2' })).toBe('m3');
  });

  it('finds nothing in another conversation', () => {
    const messages = [message('other', 'user', QUESTION)];

    expect(findOptInTurnPromptId(messages, { text: QUESTION, afterMessageId: 'm2' })).toBeUndefined();
  });

  it('finds nothing until the question shows in the thread', () => {
    expect(findOptInTurnPromptId(history, { text: QUESTION, afterMessageId: 'm2' })).toBeUndefined();
  });
});
