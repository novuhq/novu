import { StepTypeEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  buildExamplePayload,
  buildTriggerCommand,
  describeTriggerStatus,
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

  it('is nothing when no workflow has an In-App step: such a workflow cannot reach the Inbox', () => {
    expect(pickWorkflowToSend([workflow('b', [StepTypeEnum.EMAIL]), workflow('a', [])])).toBeUndefined();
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

  it("has the context of the app's Inbox, and no context field without one", () => {
    const withContext = buildTriggerCommand({ ...input, context: { tenant: 'acme' } });

    expect(withContext).toContain(`  "context": {\n    "tenant": "acme"\n  }`);
    expect(buildTriggerCommand(input)).not.toContain('"context"');
    expect(buildTriggerCommand({ ...input, context: {} })).not.toContain('"context"');
  });

  it('has a placeholder where the subscriber is not known, and an empty payload without one', () => {
    const command = buildTriggerCommand({ ...input, subscriberId: undefined, payload: undefined });

    expect(command).toContain('"subscriberId": "<subscriber-id>"');
    expect(command).toContain('"payload": {}');
  });
});

describe('the example payload', () => {
  it('gives each field a value of the type its schema asks for', () => {
    const payload = buildExamplePayload({
      type: 'object',
      properties: {
        userName: { type: 'string' },
        age: { type: 'integer', minimum: 18 },
        score: { type: 'number', maximum: 0.5 },
        isAdmin: { type: 'boolean' },
        plan: { type: 'string', enum: ['pro', 'free'] },
        email: { type: 'string', format: 'email' },
        actionUrl: { type: 'string', format: 'uri' },
        nickname: { type: ['null', 'string'] },
        code: { type: 'string', minLength: 8, maxLength: 8 },
        greeting: { type: 'string', default: 'Hello' },
        order: {
          type: 'object',
          properties: { number: { type: 'integer' }, items: { type: 'array', items: { type: 'string' } } },
        },
        tags: { type: 'array', minItems: 2, items: { type: 'object', properties: { label: { type: 'string' } } } },
        untyped: {},
      },
    });

    expect(payload).toEqual({
      userName: 'User name',
      age: 18,
      score: 0.5,
      isAdmin: true,
      plan: 'pro',
      email: 'user@example.com',
      actionUrl: 'https://example.com',
      nickname: 'Nickname',
      code: 'Code....',
      greeting: 'Hello',
      order: { number: 1, items: ['Items'] },
      tags: [{ label: 'Label' }, { label: 'Label' }],
      untyped: 'Untyped',
    });
  });

  it('has no template text in it, and is empty without a schema', () => {
    const payload = buildExamplePayload({ type: 'object', properties: { age: { type: 'number' }, name: {} } });

    expect(JSON.stringify(payload)).not.toContain('{{');
    expect(buildExamplePayload(undefined)).toEqual({});
    expect(buildExamplePayload({ type: 'object' })).toEqual({});
  });
});

describe('the trigger status', () => {
  it('is fine when Novu started the workflow, or gave no status', () => {
    expect(describeTriggerStatus('processed')).toBeUndefined();
    expect(describeTriggerStatus(undefined)).toBeUndefined();
  });

  it('says why nothing was sent when Novu did not start the workflow', () => {
    expect(describeTriggerStatus('trigger_not_active')).toContain('not active');
    expect(describeTriggerStatus('no_workflow_steps_defined')).toContain('no active steps');
    expect(describeTriggerStatus('no_workflow_active_steps_defined')).toContain('no active steps');
    expect(describeTriggerStatus('invalid_recipients')).toContain('subscriber');
    expect(describeTriggerStatus('error')).toContain('did not start');
  });
});

describe('example payload from the test data of a workflow', () => {
  it('does not use the placeholder defaults the test data adds', () => {
    const payload = buildExamplePayload({
      type: 'object',
      properties: {
        age: { type: 'number', default: '{{payload.age}}' },
        isActive: { type: 'boolean', default: '{{payload.isActive}}' },
        plan: { type: 'string', enum: ['free', 'pro'], default: '{{payload.plan}}' },
        tags: { type: 'array', items: { type: 'string' }, default: '{{payload.tags}}' },
        userName: { type: 'string', default: '{{payload.userName}}' },
        order: {
          type: 'object',
          properties: { total: { type: 'integer', default: '{{payload.order.total}}' } },
        },
        locale: { type: 'string', default: 'en' },
      },
    });

    expect(payload).toEqual({
      age: 1,
      isActive: true,
      plan: 'free',
      tags: ['Tags'],
      userName: 'User name',
      order: { total: 1 },
      locale: 'en',
    });
  });
});

describe('example payload from a schema with references and choices', () => {
  it('follows a $ref, an anyOf, a oneOf and an allOf', () => {
    const schema = {
      type: 'object',
      $defs: { money: { type: 'object', properties: { cents: { type: 'integer' } } } },
      properties: {
        amount: { anyOf: [{ type: 'null' }, { type: 'number' }] },
        isPaid: { oneOf: [{ type: 'boolean' }, { type: 'string' }] },
        price: { $ref: '#/$defs/money' },
        buyer: {
          allOf: [
            { type: 'object', properties: { age: { type: 'integer' } } },
            { properties: { email: { type: 'string', format: 'email' } } },
          ],
        },
        prices: { type: 'array', items: { $ref: '#/$defs/money' } },
      },
    } as Parameters<typeof buildExamplePayload>[0];

    expect(buildExamplePayload(schema)).toEqual({
      amount: 1,
      isPaid: true,
      price: { cents: 1 },
      buyer: { age: 1, email: 'user@example.com' },
      prices: [{ cents: 1 }],
    });
  });

  it('does not loop on a schema that refers to itself', () => {
    const schema = {
      type: 'object',
      $defs: { node: { type: 'object', properties: { next: { $ref: '#/$defs/node' } } } },
      properties: { first: { $ref: '#/$defs/node' } },
    } as Parameters<typeof buildExamplePayload>[0];

    expect(() => buildExamplePayload(schema)).not.toThrow();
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
