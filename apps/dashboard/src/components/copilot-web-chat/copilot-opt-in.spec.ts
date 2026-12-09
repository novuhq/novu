import type { AgentMessage } from '@novu/js';
import { CopilotPageEnum, CopilotViewingResourceEnum } from '@novu/shared';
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
  getCopilotOptInCardCopy,
  getCopilotRequestLink,
  getHeldQuestion,
  getHeldQuestionAction,
  getOptInComposerLock,
  getRestoredDraft,
  holdAgain,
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
// Copilot is still off (or the save that turns it on is in flight), so the chat doesn't connect.
const whileOff = { offState: 'opt-in', isReady: false, isConnectFailed: false } as const;
const connecting = { offState: 'none', isReady: false, isConnectFailed: false } as const;
const connected = { offState: 'none', isReady: true, isConnectFailed: false } as const;
const connectFailed = { offState: 'none', isReady: false, isConnectFailed: true } as const;

describe('getCopilotOffState', () => {
  const cloud = { isCloudOnly: false };
  const off = { data: { dashboardEnabled: false }, isLoading: false, isError: false };
  const on = { data: { dashboardEnabled: true }, isLoading: false, isError: false };
  const loading = { data: undefined, isLoading: true, isError: false };

  it('asks to turn Copilot on while it is turned off, in the workflow editor too', () => {
    expect(getCopilotOffState({ ...cloud, settings: off })).toBe('opt-in');
  });

  it('reads Copilot as off while it was never turned on', () => {
    expect(getCopilotOffState({ ...cloud, settings: { data: {}, isLoading: false, isError: false } })).toBe('opt-in');
  });

  it('waits for the organization settings', () => {
    expect(getCopilotOffState({ ...cloud, settings: loading })).toBe('pending');
  });

  it('runs once Copilot is on', () => {
    expect(getCopilotOffState({ ...cloud, settings: on })).toBe('none');
  });

  it('runs when the settings fail to load, since the agent checks the switch on every turn', () => {
    // Read as off, an organization that has Copilot on would show its members the card and ask its admins again.
    const failed = { data: undefined, isLoading: false, isError: true };

    expect(getCopilotOffState({ ...cloud, settings: failed })).toBe('none');
  });

  it('keeps the last read when reading the settings again fails', () => {
    expect(getCopilotOffState({ ...cloud, settings: { ...off, isError: true } })).toBe('opt-in');
  });

  it('keeps the cloud-only state on self-hosted Novu', () => {
    expect(getCopilotOffState({ isCloudOnly: true, settings: on })).toBe('cloud-only');
    expect(getCopilotOffState({ isCloudOnly: true, settings: loading })).toBe('cloud-only');
  });
});

describe('getCopilotOptInCardCopy', () => {
  const organizationName = 'Acme';

  it('tells a member who used the previous Copilot that it has a new experience', () => {
    expect(getCopilotOptInCardCopy({ organizationName, canChange: false, hasUsedPreviousCopilot: true })).toEqual({
      title: 'Novu Copilot has a new experience',
      body: 'Copilot is off for Acme. An Admin or Owner can enable it for everyone.',
    });
  });

  it('only says why the question waits to a member who never used the previous one', () => {
    expect(getCopilotOptInCardCopy({ organizationName, canChange: false, hasUsedPreviousCopilot: false })).toEqual({
      body: 'Copilot is off for Acme. An Admin or Owner can enable it for everyone.',
    });
  });

  it('asks an admin to enable it for everyone to answer this', () => {
    expect(getCopilotOptInCardCopy({ organizationName, canChange: true, hasUsedPreviousCopilot: false })).toEqual({
      body: 'Copilot needs to read Acme’s data to answer this. Enable it once for everyone in Acme.',
    });
    expect(getCopilotOptInCardCopy({ organizationName, canChange: true, hasUsedPreviousCopilot: true }).title).toBe(
      'Novu Copilot has a new experience'
    );
  });
});

describe('the question asked while Copilot is off', () => {
  it('is held under the card, trimmed, when a member asks on a page', () => {
    const thread = askWhileOff(EMPTY_OPT_IN_THREAD, `  ${QUESTION}\n`);

    expect(thread).toEqual({ questions: [QUESTION], held: 'asking' });
    expect(getHeldQuestion(thread)).toBe(QUESTION);
  });

  it('keeps the page it was asked on until it is sent, wherever the admin goes before approving', () => {
    const runA = {
      page: CopilotPageEnum.ACTIVITY,
      viewing: { resource: { type: CopilotViewingResourceEnum.WORKFLOW_RUN, id: 'run-a' } },
    };
    const thread = askWhileOff(EMPTY_OPT_IN_THREAD, QUESTION, runA);

    expect(markSending(releaseHeldQuestion(thread)).context).toBe(runA);
    // A newer question takes its own page.
    expect(askWhileOff(dismissHeldQuestion(thread), 'And this one?').context).toBeUndefined();
  });

  it('ignores an empty question', () => {
    expect(askWhileOff(EMPTY_OPT_IN_THREAD, '   ')).toBe(EMPTY_OPT_IN_THREAD);
  });

  it('waits under the card while Copilot is off', () => {
    expect(getHeldQuestionAction({ thread: asking, ...whileOff })).toBe('wait');
  });

  it('goes back to the composer, unsent, when Copilot is turned on elsewhere while it waits under the card', () => {
    // Another admin or another tab: the card goes away, so the question must not go with it.
    expect(getHeldQuestionAction({ thread: asking, ...connecting })).toBe('restore');
    expect(getHeldQuestionAction({ thread: asking, ...connected })).toBe('restore');
  });

  it('is released when an admin approves, and sent once the save landed and the chat connected', () => {
    const released = releaseHeldQuestion(asking);

    expect(released.held).toBe('released');
    expect(getHeldQuestionAction({ thread: released, ...whileOff })).toBe('wait');
    expect(getHeldQuestionAction({ thread: released, ...connecting })).toBe('wait');
    expect(getHeldQuestionAction({ thread: released, ...connected })).toBe('send');
    expect(getHeldQuestion(released)).toBe(QUESTION);
  });

  it('goes back under the card when the save that turns Copilot on fails', () => {
    const released = releaseHeldQuestion(asking);

    expect(holdAgain(released)).toEqual(asking);
    expect(getHeldQuestionAction({ thread: holdAgain(released), ...whileOff })).toBe('wait');
  });

  it('stays on its way once handed to the chat, even if the save then fails', () => {
    const sending = markSending(releaseHeldQuestion(asking));

    expect(holdAgain(sending)).toBe(sending);
  });

  it('is sent only once: handed to the chat, it waits for that send and is never sent again', () => {
    const sending = markSending(releaseHeldQuestion(asking));

    expect(sending.held).toBe('sending');
    expect(getHeldQuestionAction({ thread: sending, ...connected })).toBe('wait');
    expect(getHeldQuestionAction({ thread: sending, ...connectFailed })).toBe('wait');
    expect(releaseHeldQuestion(sending)).toBe(sending);
  });

  it('only sends a released question', () => {
    expect(markSending(asking)).toBe(asking);
    expect(markSending(dismissHeldQuestion(asking)).held).toBeUndefined();
  });

  it('goes back to the composer when the chat fails to connect after Copilot was turned on', () => {
    expect(getHeldQuestionAction({ thread: releaseHeldQuestion(asking), ...connectFailed })).toBe('restore');
  });

  it('goes back to the composer ahead of anything typed meanwhile', () => {
    expect(getRestoredDraft('', QUESTION)).toBe(QUESTION);
    expect(getRestoredDraft(' \n', QUESTION)).toBe(QUESTION);
    expect(getRestoredDraft('Which subscribers did not get it?', QUESTION)).toBe(
      `${QUESTION}\n\nWhich subscribers did not get it?`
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
    expect(getHeldQuestionAction({ thread: releaseHeldQuestion(dismissed), ...connected })).toBe('wait');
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

  it('shows on a page while Copilot is turned off', () => {
    expect(isOptInViewShown({ offState: 'opt-in', thread: EMPTY_OPT_IN_THREAD })).toBe(true);
  });

  it('shows the released question while the save that turns Copilot on is in flight', () => {
    expect(isOptInViewShown({ offState: 'opt-in', thread: released })).toBe(true);
  });

  it('stays once Copilot is on for the held question, until the chat has it', () => {
    // The chat shows the question once its session answers.
    expect(isOptInViewShown({ offState: 'none', thread: released })).toBe(true);
    expect(isOptInViewShown({ offState: 'none', thread: markSending(released) })).toBe(true);
  });

  it('gives way to the conversation once Copilot is on and nothing is on its way', () => {
    expect(isOptInViewShown({ offState: 'none', thread: EMPTY_OPT_IN_THREAD })).toBe(false);
    // Turned on elsewhere: the card is moot, and the question goes back to the composer.
    expect(isOptInViewShown({ offState: 'none', thread: asking })).toBe(false);
  });

  it('never shows in place of the cloud-only state or while the settings load', () => {
    expect(isOptInViewShown({ offState: 'cloud-only', thread: EMPTY_OPT_IN_THREAD })).toBe(false);
    expect(isOptInViewShown({ offState: 'pending', thread: EMPTY_OPT_IN_THREAD })).toBe(false);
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
