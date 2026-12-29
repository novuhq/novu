import { ChannelTypeEnum, type IIntegration } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  buildGetStartedSteps,
  countCompletedSteps,
  type GetStartedState,
  hasConnectedInbox,
  hasOwnEmailProvider,
} from './get-started-steps';

const EMPTY: GetStartedState = {
  hasEmailProvider: false,
  hasInbox: false,
  hasTriggeredWithSecretKey: false,
  hasProductionWorkflow: false,
  setupPrompt: 'the setup prompt',
};

function integration(partial: Partial<IIntegration>): IIntegration {
  return { providerId: 'sendgrid', channel: ChannelTypeEnum.EMAIL, ...partial } as IIntegration;
}

describe('buildGetStartedSteps', () => {
  it('lists the five steps in order', () => {
    expect(buildGetStartedSteps(EMPTY).map((step) => step.id)).toEqual([
      'create-workflow',
      'connect-email',
      'add-inbox',
      'trigger-from-app',
      'publish',
    ]);
  });

  it('has nothing done for a new organization', () => {
    expect(countCompletedSteps(buildGetStartedSteps(EMPTY))).toBe(0);
  });

  it('marks the steps the dashboard can see as done', () => {
    const steps = buildGetStartedSteps({
      ...EMPTY,
      workflowId: 'comment-mention',
      hasEmailProvider: true,
      hasInbox: true,
      hasTriggeredWithSecretKey: true,
      hasProductionWorkflow: true,
    });
    const done = steps.filter((step) => step.status === 'completed').map((step) => step.id);

    expect(done).toEqual(['create-workflow', 'connect-email', 'add-inbox', 'trigger-from-app', 'publish']);
  });

  it('can have every step done', () => {
    const steps = buildGetStartedSteps({
      ...EMPTY,
      workflowId: 'comment-mention',
      hasEmailProvider: true,
      hasInbox: true,
      hasTriggeredWithSecretKey: true,
      hasProductionWorkflow: true,
    });

    expect(countCompletedSteps(steps)).toBe(steps.length);
  });

  it('marks the trigger step as done after a trigger with the secret key', () => {
    const steps = buildGetStartedSteps({ ...EMPTY, hasTriggeredWithSecretKey: true });

    expect(steps.find((step) => step.id === 'trigger-from-app')?.status).toBe('completed');
  });

  it('names the workflow in the trigger and publish steps', () => {
    const steps = buildGetStartedSteps({ ...EMPTY, workflowId: 'comment-mention' });

    expect(steps.find((step) => step.id === 'trigger-from-app')?.description).toContain('Call comment-mention from');
    expect(steps.find((step) => step.id === 'publish')?.description).toContain('Publish comment-mention with');
  });

  it('says "your workflow" when the organization has none', () => {
    const steps = buildGetStartedSteps(EMPTY);

    expect(steps.find((step) => step.id === 'trigger-from-app')?.description).toContain('Call your workflow from');
  });

  it('gives the setup prompt on the Inbox step only', () => {
    const steps = buildGetStartedSteps(EMPTY);

    expect(steps.filter((step) => step.prompt).map((step) => step.id)).toEqual(['add-inbox']);
    expect(steps.find((step) => step.id === 'add-inbox')?.prompt).toBe('the setup prompt');
  });
});

describe('hasOwnEmailProvider', () => {
  it('is false without integrations', () => {
    expect(hasOwnEmailProvider(undefined)).toBe(false);
    expect(hasOwnEmailProvider([])).toBe(false);
  });

  it('does not count the Novu demo provider', () => {
    expect(hasOwnEmailProvider([integration({ providerId: 'novu-email' })])).toBe(false);
  });

  it('does not count a provider of another channel', () => {
    expect(hasOwnEmailProvider([integration({ providerId: 'twilio', channel: ChannelTypeEnum.SMS })])).toBe(false);
  });

  it('counts a provider the user connected', () => {
    expect(hasOwnEmailProvider([integration({ providerId: 'novu-email' }), integration({})])).toBe(true);
  });
});

describe('hasConnectedInbox', () => {
  it('needs the Inbox to have loaded in the app', () => {
    const inbox = { providerId: 'novu', channel: ChannelTypeEnum.IN_APP };

    expect(hasConnectedInbox([integration({ ...inbox, connected: false })])).toBe(false);
    expect(hasConnectedInbox([integration({ ...inbox, connected: true })])).toBe(true);
  });
});
