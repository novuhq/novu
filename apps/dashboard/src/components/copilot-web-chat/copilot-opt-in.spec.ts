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
  isOptInViewShown,
  markSending,
  releaseHeldQuestion,
} from './copilot-opt-in';

const CREATED_AT = '2026-12-06T00:00:00.000Z';

function message(id: string, role: 'user' | 'assistant', text: string): AgentMessage {
  return { id, role, parts: [{ type: 'text', text, state: 'done' }], createdAt: CREATED_AT, status: 'sent' };
}

const QUESTION = 'Why did order-shipped fail for jane@acme.com?';
const asking = askWhileOff(EMPTY_OPT_IN_THREAD, QUESTION);
const settled = { isReady: false, isConnectFailed: false };

describe('getCopilotOffState', () => {
  const cloud = { isCloudOnly: false };
  const off = { data: { dashboardEnabled: false }, isLoading: false };
  const on = { data: { dashboardEnabled: true }, isLoading: false };
  const loading = { data: undefined, isLoading: true };

  it('blocks nothing in the workflow editor while an admin has Copilot turned off', () => {
    expect(getCopilotOffState({ ...cloud, isWorkflowEditor: true, settings: off })).toBe('none');
  });

  it('does not wait for the organization settings in the workflow editor', () => {
    expect(getCopilotOffState({ ...cloud, isWorkflowEditor: true, settings: loading })).toBe('none');
  });

  it('asks to turn Copilot on from a dashboard page while it is turned off', () => {
    expect(getCopilotOffState({ ...cloud, isWorkflowEditor: false, settings: off })).toBe('opt-in');
  });

  it('reads Copilot as off on a dashboard page while it was never turned on', () => {
    expect(getCopilotOffState({ ...cloud, isWorkflowEditor: false, settings: { data: {}, isLoading: false } })).toBe(
      'opt-in'
    );
  });

  it('waits for the organization settings on a dashboard page', () => {
    expect(getCopilotOffState({ ...cloud, isWorkflowEditor: false, settings: loading })).toBe('pending');
  });

  it('runs on a dashboard page once Copilot is on', () => {
    expect(getCopilotOffState({ ...cloud, isWorkflowEditor: false, settings: on })).toBe('none');
  });

  it.each([true, false])(
    'keeps the cloud-only state everywhere on self-hosted Novu (workflow editor: %s)',
    (isWorkflowEditor) => {
      expect(getCopilotOffState({ isCloudOnly: true, isWorkflowEditor, settings: on })).toBe('cloud-only');
      expect(getCopilotOffState({ isCloudOnly: true, isWorkflowEditor, settings: loading })).toBe('cloud-only');
    }
  );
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

  it('is not sent before Copilot is turned on from its card, even once the chat could be', () => {
    // Copilot turned on some other way, or the save still in flight, connects the chat but releases nothing.
    expect(getHeldQuestionAction({ thread: asking, isReady: true, isConnectFailed: false })).toBe('wait');
  });

  it('is released once Copilot is on, and sent once the chat has connected', () => {
    const released = releaseHeldQuestion(asking);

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
    expect(markSending(dismissHeldQuestion(asking)).held).toBeUndefined();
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
    const dismissed = dismissHeldQuestion(asking);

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

  it('takes no new question once Copilot was turned on for it', () => {
    const released = releaseHeldQuestion(asking);

    expect(askWhileOff(released, 'Another question')).toBe(released);
  });

  it('cannot be dropped once released', () => {
    const released = releaseHeldQuestion(asking);

    expect(dismissHeldQuestion(released)).toBe(released);
  });

  it('is cleared with the unanswered questions when the chat is closed, unless already on its way', () => {
    const released = releaseHeldQuestion(asking);
    const sending = markSending(released);

    expect(clearOptInThread(asking)).toBe(EMPTY_OPT_IN_THREAD);
    expect(clearOptInThread(dismissHeldQuestion(asking))).toBe(EMPTY_OPT_IN_THREAD);
    expect(clearOptInThread(released)).toBe(released);
    expect(clearOptInThread(sending)).toBe(sending);
  });

  it('cannot be dropped or followed by another question while it is being sent', () => {
    const sending = markSending(releaseHeldQuestion(asking));

    expect(dismissHeldQuestion(sending)).toBe(sending);
    expect(askWhileOff(sending, 'Another question')).toBe(sending);
  });
});

describe('isOptInViewShown', () => {
  const released = releaseHeldQuestion(asking);
  const idle = { isSavingSettings: false };

  it('shows on a page while Copilot is turned off', () => {
    expect(isOptInViewShown({ offState: 'opt-in', thread: EMPTY_OPT_IN_THREAD, ...idle })).toBe(true);
  });

  it('keeps the card while the save that turns Copilot on is in flight', () => {
    // The save turns the switch on in the cache before it lands, and a cancelled or failed one leaves it off.
    expect(isOptInViewShown({ offState: 'none', thread: asking, isSavingSettings: true })).toBe(true);
  });

  it('stays once Copilot is on for the held question, until the chat has it', () => {
    // The question is released after the settings were read again, and the chat shows it once its session answers.
    expect(isOptInViewShown({ offState: 'none', thread: released, ...idle })).toBe(true);
    expect(isOptInViewShown({ offState: 'none', thread: markSending(released), ...idle })).toBe(true);
  });

  it('gives way to the conversation once Copilot is on and nothing is on its way', () => {
    expect(isOptInViewShown({ offState: 'none', thread: EMPTY_OPT_IN_THREAD, ...idle })).toBe(false);
    // Turned on some other way: the card is moot.
    expect(isOptInViewShown({ offState: 'none', thread: asking, ...idle })).toBe(false);
    expect(isOptInViewShown({ offState: 'none', thread: EMPTY_OPT_IN_THREAD, isSavingSettings: true })).toBe(false);
  });

  it('never shows in place of the cloud-only state or while the settings load', () => {
    expect(isOptInViewShown({ offState: 'cloud-only', thread: EMPTY_OPT_IN_THREAD, ...idle })).toBe(false);
    expect(isOptInViewShown({ offState: 'pending', thread: EMPTY_OPT_IN_THREAD, ...idle })).toBe(false);
  });
});

describe('getOptInComposerLock', () => {
  it('locks the composer for an admin until they answer the card', () => {
    expect(getOptInComposerLock({ thread: asking, canChange: true })).toEqual({
      isLocked: true,
      placeholder: 'Choose an option above to continue',
    });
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
