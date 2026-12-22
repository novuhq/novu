import { StepTypeEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  buildTriggerCommand,
  formatAppHost,
  formatDeliveredAgo,
  maskApiKey,
  pickWorkflowToSend,
} from './first-notification';

describe('the workflow to send', () => {
  const workflow = (workflowId: string, stepTypes: StepTypeEnum[]) => ({ workflowId, stepTypes });

  it('is the first workflow the agent created when it has an In-App step', () => {
    const workflows = [
      workflow('payment-failed', [StepTypeEnum.IN_APP, StepTypeEnum.EMAIL]),
      workflow('comment-mentioned', [StepTypeEnum.IN_APP]),
    ];

    expect(pickWorkflowToSend(workflows)?.workflowId).toBe('comment-mentioned');
  });

  it('is the oldest workflow with an In-App step when the first one has none, so it reaches the Inbox', () => {
    const workflows = [
      workflow('payment-failed', [StepTypeEnum.IN_APP]),
      workflow('invite-accepted', [StepTypeEnum.IN_APP, StepTypeEnum.EMAIL]),
      workflow('weekly-digest', [StepTypeEnum.EMAIL]),
    ];

    expect(pickWorkflowToSend(workflows)?.workflowId).toBe('invite-accepted');
  });

  it('is the first workflow when none has an In-App step, and nothing without workflows', () => {
    expect(pickWorkflowToSend([workflow('b', [StepTypeEnum.EMAIL]), workflow('a', [])])?.workflowId).toBe('a');
    expect(pickWorkflowToSend([])).toBeUndefined();
  });
});

describe('the trigger command', () => {
  const input = {
    apiHost: 'https://api.novu.co/',
    apiKey: 'secret-key-3f2a',
    workflowId: 'comment-mentioned',
    subscriberId: 'user-42',
    payload: { userName: 'Dana' },
  };

  it('sends the workflow to the subscriber of the app, with the key and the payload', () => {
    expect(buildTriggerCommand(input)).toBe(
      [
        `curl -X POST 'https://api.novu.co/v1/events/trigger' \\`,
        `-H 'Authorization: ApiKey secret-key-3f2a' \\`,
        `-H 'Content-Type: application/json' \\`,
        `-d '{`,
        `  "name": "comment-mentioned",`,
        `  "to": {`,
        `    "subscriberId": "user-42"`,
        `  },`,
        `  "payload": {`,
        `    "userName": "Dana"`,
        `  }`,
        `}'`,
      ].join('\n')
    );
  });

  it('shows the key masked on the screen, with only its last four characters', () => {
    const shown = buildTriggerCommand({ ...input, apiKey: maskApiKey(input.apiKey) });

    expect(shown).toContain('ApiKey ••••••••3f2a');
    expect(shown).not.toContain('secret-key');
  });

  it('keeps a single quote in the payload inside the shell string', () => {
    const command = buildTriggerCommand({ ...input, payload: { text: "it's here" } });

    expect(command).toContain(`"text": "it'\\''s here"`);
  });

  it('has a placeholder where the subscriber is not known, and an empty payload without one', () => {
    const command = buildTriggerCommand({ ...input, subscriberId: undefined, payload: undefined });

    expect(command).toContain('"subscriberId": "<subscriber-id>"');
    expect(command).toContain('"payload": {}');
  });
});

describe('helpers', () => {
  it('shows the origin of the app without its protocol', () => {
    expect(formatAppHost('http://localhost:3000')).toBe('localhost:3000');
    expect(formatAppHost('https://app.acme.com')).toBe('app.acme.com');
    expect(formatAppHost(undefined)).toBeUndefined();
    expect(formatAppHost('not a url')).toBeUndefined();
  });

  it('says how long ago the notification was delivered', () => {
    const deliveredAt = '2026-12-21T10:00:00.000Z';
    const after = (seconds: number) => Date.parse(deliveredAt) + seconds * 1000;

    expect(formatDeliveredAgo(deliveredAt, after(20))).toBe('just now');
    expect(formatDeliveredAgo(deliveredAt, after(-5))).toBe('just now');
    expect(formatDeliveredAgo(deliveredAt, after(60))).toBe('1 minute ago');
    expect(formatDeliveredAgo(deliveredAt, after(5 * 60))).toBe('5 minutes ago');
    expect(formatDeliveredAgo(deliveredAt, after(3 * 3600))).toBe('3 hours ago');
    expect(formatDeliveredAgo(deliveredAt, after(2 * 86400))).toBe('2 days ago');
  });
});
