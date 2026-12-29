import { AuditResourceTypeEnum, type IAuditEvent } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { changedFieldGroupsOf } from './audit-changed-fields';

/** What the drawer calls each of these fields: its name, then its path in backticks. */
function labelsOf(fields: string[], event: Pick<IAuditEvent, 'resource' | 'details'>): string[] {
  const groups = changedFieldGroupsOf(
    fields.map((field) => ({ field, after: 'new' })),
    event
  );

  return groups.flatMap((group) =>
    group.rows.map(({ name, path }) => [name, path && `\`${path}\``].filter(Boolean).join(' '))
  );
}

function eventAbout(type: AuditResourceTypeEnum, details?: IAuditEvent['details']) {
  return { resource: { type, id: 'resource-1', name: 'Order shipped' }, details };
}

const workflow = eventAbout(AuditResourceTypeEnum.WORKFLOW);

describe("a workflow's own fields", () => {
  it('reads each one as the workflow editor names it', () => {
    const fields = [
      'agent.identifier',
      'agent.providers.novu-email-agent.replyTo',
      'description',
      'isTranslationEnabled',
      'name',
      'severity',
      'tags',
      'validatePayload',
    ];

    expect(labelsOf(fields, workflow)).toEqual([
      'Agent',
      'Email Reply-to',
      'Description',
      'Enable Translations',
      'Name',
      'Notification severity',
      'Tags',
      'Enforce schema validation',
    ]);
  });

  it('spells out one the editor has no name for, and keeps a key people chose as it is', () => {
    expect(labelsOf(['active', 'data.costCenter', 'notificationGroupId', 'stepOrder'], workflow)).toEqual([
      'Active',
      'Data `costCenter`',
      'Notification group ID',
      'Step order',
    ]);
  });
});

describe("a step's fields", () => {
  function stepLabelsOf(fields: string[], stepType?: string): string[] {
    const details = stepType ? { stepTypes: { 'step-1': stepType } } : undefined;

    return labelsOf(
      fields.map((field) => `steps.step-1.${field}`),
      eventAbout(AuditResourceTypeEnum.WORKFLOW, details)
    );
  }

  const controlLabelsOf = (controls: string[], stepType?: string) =>
    stepLabelsOf(
      controls.map((control) => `controlValues.${control}`),
      stepType
    );

  it('reads the content of a message as the step editor names it', () => {
    expect(
      controlLabelsOf(
        ['body', 'editorType', 'from.email', 'from.name', 'layoutId', 'preheader', 'replyTo', 'skip.and', 'subject'],
        'email'
      )
    ).toEqual([
      'Body',
      'Editor type',
      'Sender email',
      'Sender name',
      'Layout',
      'Preheader text',
      'Reply-to',
      'Step conditions (AND)',
      'Subject',
    ]);
    expect(
      controlLabelsOf(
        ['avatar', 'data.orderId', 'primaryAction.label', 'primaryAction.redirect.url', 'redirect.target'],
        'in_app'
      )
    ).toEqual(['Avatar', 'Data object `orderId`', 'Primary action label', 'Primary action URL', 'Redirect target']);
  });

  it.each([
    [
      'delay',
      ['amount', 'cron', 'dynamicKey', 'type', 'unit'],
      ['Delay amount', 'Delay schedule', 'Dynamic delay key', 'Delay type', 'Delay unit'],
    ],
    [
      'digest',
      ['amount', 'cron', 'digestKey', 'lookBackWindow.amount', 'type', 'unit'],
      [
        'Digest window amount',
        'Digest schedule',
        'Group events by',
        'Look-back window amount',
        'Digest type',
        'Digest window unit',
      ],
    ],
    [
      'throttle',
      ['amount', 'dynamicKey', 'threshold', 'throttleKey', 'type', 'unit'],
      [
        'Throttle window amount',
        'Dynamic window key',
        'Execution threshold',
        'Group throttling by',
        'Throttle type',
        'Throttle window unit',
      ],
    ],
    [
      'http_request',
      ['body', 'continueOnFailure', 'headers.Authorization.value', 'method', 'url'],
      ['Request body', 'Continue on failure', 'Request headers `Authorization.value`', 'Request method', 'Request URL'],
    ],
  ])('names the settings of a %s step by what they mean there', (stepType, controls, labels) => {
    expect(controlLabelsOf(controls, stepType)).toEqual(labels);
  });

  it("keeps the path of a control the step editor doesn't have, as a code workflow declares its own", () => {
    expect(controlLabelsOf(['constructor', 'customer.address.city', 'url'], 'email')).toEqual([
      '`constructor`',
      '`customer.address.city`',
      '`url`',
    ]);
  });

  it('tells a control whose own key has a dot from the setting with the same path', () => {
    expect(stepLabelsOf(['controlValues.from.name', 'controlValues["from.name"]'], 'email')).toEqual([
      'Sender name',
      '`["from.name"]`',
    ]);
  });

  it('keeps the path of a setting whose meaning depends on a step type the event does not give', () => {
    expect(controlLabelsOf(['amount', 'subject'])).toEqual(['`amount`', 'Subject']);
  });

  it('reads what a step has beside its controls, and what the older API keeps in its message', () => {
    expect(
      stepLabelsOf([
        'filters',
        'message.content',
        'message.cta.data.url',
        'message.senderName',
        'metadata.amount',
        'name',
        'providerOverrides.slack.text',
        'shouldStopOnFail',
      ])
    ).toEqual([
      'Filters',
      'Content',
      'Call to action `data.url`',
      'Sender name',
      'Metadata `amount`',
      'Name',
      'Provider overrides `slack.text`',
      'Should stop on fail',
    ]);
  });
});

describe("a workflow's preferences", () => {
  const preferenceLabelsOf = (preferences: string[]) =>
    labelsOf(
      preferences.map((preference) => `preferences.${preference}`),
      workflow
    );

  it('reads each one as the workflow editor names it', () => {
    const labels = preferenceLabelsOf([
      'user.all.enabled',
      'user.all.readOnly',
      'user.channels.chat.enabled',
      'user.channels.email.enabled',
      'user.channels.in_app.enabled',
      'user.channels.push.enabled',
      'user.channels.sms.enabled',
      'user.channels.tool.enabled',
    ]);

    expect(labels).toEqual(['All channels', 'Critical workflow', 'Chat', 'Email', 'In-App', 'Push', 'SMS', 'Tool']);
  });

  it("tells a workflow's own defaults from what people set, as one save can change both", () => {
    expect(
      preferenceLabelsOf(['default.all.readOnly', 'default.channels.email.enabled', 'user.channels.email.enabled'])
    ).toEqual(['Critical workflow (default)', 'Email (default)', 'Email']);
  });

  it('reads the ones set through the older API the same way', () => {
    expect(preferenceLabelsOf(['all.enabled', 'channels.in_app.enabled'])).toEqual(['All channels', 'In-App']);
  });

  it('keeps the path of one the editor has no name for', () => {
    expect(preferenceLabelsOf(['user.all.condition', 'user.all.enabled'])).toEqual([
      '`user.all.condition`',
      'All channels',
    ]);
  });
});

describe("a workflow's payload schema", () => {
  const schemaLabelsOf = (fields: string[]) =>
    labelsOf(
      fields.map((field) => `payloadSchema.${field}`),
      workflow
    );

  it('says what changed about which property', () => {
    expect(
      schemaLabelsOf([
        'additionalProperties',
        'properties.order.properties.id.type',
        'properties.order.required',
        'properties.plan.default',
        'properties.plan.enum',
        'properties.tags.items.type',
        'required',
      ])
    ).toEqual([
      'Additional properties',
      'Type of `order.id`',
      'Required properties of `order`',
      'Default value of `plan`',
      'Choices of `plan`',
      'Type of `tags.items`',
      'Required properties',
    ]);
  });

  it('reads a property called as a schema keyword is', () => {
    expect(schemaLabelsOf(['properties.properties.type', 'properties.type.type'])).toEqual([
      'Type of `properties`',
      'Type of `type`',
    ]);
  });

  it('keeps the path of anything else, such as a definition or a choice of schemas', () => {
    expect(schemaLabelsOf(['definitions.address.type', 'properties.plan', 'properties.plan.anyOf'])).toEqual([
      '`definitions.address.type`',
      'Property `plan`',
      '`properties.plan.anyOf`',
    ]);
  });
});

describe('the fields of any other resource', () => {
  it.each([
    [
      AuditResourceTypeEnum.LAYOUT,
      ['controls.email.body', 'controls.email.editorType', 'isTranslationEnabled'],
      ['Body', 'Editor type', 'Enable Translations'],
    ],
    [AuditResourceTypeEnum.TRANSLATION, ['content.welcome.title', 'locales'], ['Content `welcome.title`', 'Locales']],
    [
      AuditResourceTypeEnum.ENVIRONMENT,
      ['bridgeUrl', 'color', 'inboundParseDomain', 'subscriberTokensRequired'],
      ['Bridge URL', 'Color', 'Inbound parse domain', 'Require signed subscriber tokens'],
    ],
    [
      AuditResourceTypeEnum.INTEGRATION,
      ['active', 'configurations.inboundWebhookEnabled', 'credentials.apiKey', 'credentials.tlsOptions', 'rules.and'],
      ['Active', 'Activity tracking', 'API key', 'TLS options', 'Conditions (AND)'],
    ],
    [AuditResourceTypeEnum.WEBHOOK_ENDPOINT, ['filterTypes', 'url'], ['Event types', 'URL']],
    [AuditResourceTypeEnum.DOMAIN_ROUTE, ['data.team', 'destination'], ['Data `team`', 'Destination']],
    [
      AuditResourceTypeEnum.AGENT,
      ['behavior.accessRule.and', 'behavior.replyPolicy', 'behavior.subscriberAccess', 'providerId', 'systemPrompt'],
      ['Access rule (AND)', 'Reply policy', 'Who can message the agent', 'Provider', 'System prompt'],
    ],
    [
      AuditResourceTypeEnum.ORGANIZATION,
      [
        'branding.fontColor',
        'copilot.slackEnabled',
        'dataPrivacy.hide.subscriber',
        'targetLocales',
        'usageLimits.pauseAtLimit',
      ],
      ['Font color', 'Copilot in Slack', 'Hide subscriber details', 'Target languages', 'Pause at limit'],
    ],
    [AuditResourceTypeEnum.MEMBER, ['role'], ['Role']],
  ])('reads those of a %s as the dashboard names them, else spelled out', (type, fields, labels) => {
    expect(labelsOf(fields, eventAbout(type))).toEqual(labels);
  });

  it("names a variable's value by its environment, as the event names it", () => {
    const fields = ['isSecret', 'values.env-prod'];
    const details = { environments: { 'env-prod': 'Production' } };

    expect(labelsOf(fields, eventAbout(AuditResourceTypeEnum.ENVIRONMENT_VARIABLE, details))).toEqual([
      'Secret',
      'Production value',
    ]);
    // An older event names no environment: the id stays.
    expect(labelsOf(fields, eventAbout(AuditResourceTypeEnum.ENVIRONMENT_VARIABLE))).toEqual([
      'Secret',
      'Values `env-prod`',
    ]);
  });
});
