import { AuditResourceTypeEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  auditChangeValueText,
  CHANGE_PREVIEW_CHARACTERS,
  CHANGE_PREVIEW_LINES,
  changedFieldGroupsOf,
  changedFieldLinesOf,
  changeValuePreviewOf,
  fieldPathKeys,
  fieldPathOf,
  partsShownOf,
} from './audit-changed-fields';

const workflow = { resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1', name: 'Payment failed' } };

describe('changed field lines', () => {
  it('reads each change as its field, the value before and the value after, in the order given', () => {
    const lines = changedFieldLinesOf([
      { field: 'name', before: 'Payment', after: 'Paid' },
      { field: 'steps.s1.controlValues.amount', before: 2, after: 4 },
      { field: 'active', before: true, after: false },
    ]);

    expect(lines.map(({ field, before, after }) => [field, before.text, after.text])).toEqual([
      ['name', 'Payment', 'Paid'],
      ['steps.s1.controlValues.amount', '2', '4'],
      ['active', 'true', 'false'],
    ]);
  });

  it('shows a field added or removed with no value on the side it lacks', () => {
    const [added, removed] = changedFieldLinesOf([
      { field: 'tags', after: ['vip'] },
      { field: 'description', before: 'Old' },
    ]);

    expect(added.before).toEqual({});
    expect(added.after).toEqual({ text: '["vip"]' });
    expect(removed.before).toEqual({ text: 'Old' });
    expect(removed.after).toEqual({});
  });

  it('shows only that a secret changed, even if values reached the event', () => {
    const [secret] = changedFieldLinesOf([
      { field: 'credentials.apiKey', secret: true, before: 'sk_old', after: 'sk_new' },
    ]);

    expect(secret).toMatchObject({ isSecret: true, before: {}, after: {} });
    expect(JSON.stringify(secret)).not.toContain('sk_');
  });

  it('shows a field a large save kept only by name, with no values', () => {
    const [named] = changedFieldLinesOf([{ field: 'payloadSchema.properties.a', omitted: true }]);

    expect(named).toMatchObject({ isOmitted: true, isSecret: false, before: {}, after: {} });
  });

  it('marks a change whose long value the log cut', () => {
    const [cut, whole] = changedFieldLinesOf([
      { field: 'steps.s1.controlValues.body', before: 'a', after: 'b'.repeat(4000), truncated: true },
      { field: 'name', before: 'A', after: 'B' },
    ]);

    expect(cut.isCut).toBe(true);
    expect(whole.isCut).toBe(false);
  });

  it('writes objects and lists as JSON, and text as it is', () => {
    expect(auditChangeValueText({ subject: 'Hi' })).toBe('{"subject":"Hi"}');
    expect(auditChangeValueText([1, 2])).toBe('[1,2]');
    expect(auditChangeValueText('')).toBe('');
    expect(auditChangeValueText(0)).toBe('0');
    expect(auditChangeValueText(undefined)).toBe(undefined);
    expect(auditChangeValueText(null)).toBe(undefined);
  });

  it('keeps a short value whole, and gives a long one a preview of its start', () => {
    const long = 'x'.repeat(CHANGE_PREVIEW_CHARACTERS + 1);
    const manyLines = Array.from({ length: CHANGE_PREVIEW_LINES + 2 }, (_, index) => `line ${index}`).join('\n');

    expect(changeValuePreviewOf('Paid')).toBe(undefined);
    expect(changeValuePreviewOf('x'.repeat(CHANGE_PREVIEW_CHARACTERS))).toBe(undefined);
    expect(changeValuePreviewOf(long)).toBe('x'.repeat(CHANGE_PREVIEW_CHARACTERS));
    expect(changeValuePreviewOf(manyLines)).toBe('line 0\nline 1\nline 2');
  });

  it('never splits a character people see as one, such as an emoji', () => {
    const text = `${'a'.repeat(CHANGE_PREVIEW_CHARACTERS - 1)}🙂🙂`;

    expect(changeValuePreviewOf(text)).toBe(`${'a'.repeat(CHANGE_PREVIEW_CHARACTERS - 1)}🙂`);
  });
});

describe('changed field groups', () => {
  const changes = [
    { field: 'name', before: 'Order', after: 'Order updates' },
    { field: 'payloadSchema.required', after: ['orderId'] },
    { field: 'preferences.default.all.readOnly', before: false, after: true },
    { field: 'steps.welcome-email.controlValues.subject', before: 'Hi', after: 'Hello' },
    { field: 'steps.welcome-email.name', before: 'Email', after: 'Welcome email' },
    { field: 'steps.in-app.controlValues.primaryAction.label', before: 'View', after: 'Track' },
    { field: 'steps.wait-a-bit.controlValues.amount', before: 5, after: 30 },
    { field: 'tags', before: [], after: ['orders', 'priority'] },
  ];
  const event = { ...workflow, details: { stepTypes: { 'welcome-email': 'email' } } };
  const stepsOf = () => changedFieldGroupsOf(changes, event).filter((group) => group.kind === 'step');

  it("groups a workflow's changes by part: the workflow, each step as its changes come, preferences, the payload schema", () => {
    const groups = changedFieldGroupsOf(changes, event);

    expect(groups.map((group) => group.key)).toEqual([
      'workflow',
      'step:welcome-email',
      'step:in-app',
      'step:wait-a-bit',
      'preferences',
      'payloadSchema',
    ]);
    expect(groups[0].rows.map((row) => row.field)).toEqual(['name', 'tags']);
  });

  it('names each field in its part, and keeps the path of one it has no name for', () => {
    const rows = changedFieldGroupsOf(changes, event).flatMap((group) => group.rows);

    expect(rows.map(({ name, path }) => name ?? path)).toEqual([
      'Name',
      'Tags',
      'Subject',
      'Name',
      'Primary action label',
      // The event doesn't say what type of step this is, so what its amount is of isn't known.
      'amount',
      'Critical workflow (default)',
      'Required properties',
    ]);
  });

  it('names a step by the name the event gave it, else by its id', () => {
    expect(stepsOf().map((group) => group.title)).toEqual(['Welcome email', 'in-app', 'wait-a-bit']);
  });

  it("reads a step's type from the event, else from an id that is itself a type, and not at all otherwise", () => {
    expect(stepsOf().map((group) => group.stepType)).toEqual(['email', 'in_app', undefined]);
  });

  it('lists plain items one by one, such as tags, and keeps any other value whole', () => {
    const rows = changedFieldGroupsOf(changes, event).flatMap((group) => group.rows);

    expect(rows.find((row) => row.field === 'tags')).toMatchObject({
      beforeItems: [],
      afterItems: ['orders', 'priority'],
    });
    expect(rows.find((row) => row.field === 'payloadSchema.required')).toMatchObject({ afterItems: ['orderId'] });
    expect(rows.find((row) => row.field === 'name')).not.toHaveProperty('afterItems');
  });

  it("keeps any other event's changes as one list, even those under a key a workflow has a part for", () => {
    const integration = { resource: { type: AuditResourceTypeEnum.INTEGRATION, id: 'int-1', name: 'SendGrid' } };
    const groups = changedFieldGroupsOf(
      [
        { field: 'name', before: 'SendGrid', after: 'SendGrid EU' },
        { field: 'preferences.region', before: 'us', after: 'eu' },
      ],
      integration
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ kind: 'all', rows: [{ field: 'name' }, { field: 'preferences.region' }] });
  });

  it('reads a step whose id has a dot, written in brackets, as a part of its own', () => {
    const groups = changedFieldGroupsOf(
      [
        { field: 'steps["send.email"].controlValues.subject', before: 'Hi', after: 'Hello' },
        { field: 'steps["send.email"].name', before: 'Email', after: 'Welcome email' },
      ],
      { ...workflow, details: { stepTypes: { 'send.email': 'email' } } }
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ key: 'step:send.email', title: 'Welcome email', stepType: 'email' });
    expect(groups[0].rows.map((row) => row.name)).toEqual(['Subject', 'Name']);
  });

  it('names a bracketed key inside a step as the log writes it', () => {
    const [group] = changedFieldGroupsOf(
      [{ field: 'steps.in-app.controlValues.data["user.email"]', before: 'a', after: 'b' }],
      workflow
    );

    expect(group.rows[0]).toMatchObject({ name: 'Data object', path: '["user.email"]' });
  });

  it('reads a path the way the log writes it, writes it back the same way, and keeps one it cannot read whole', () => {
    expect(fieldPathKeys('steps["send.email"].controlValues.data["a\\"b"]')).toEqual([
      'steps',
      'send.email',
      'controlValues',
      'data',
      'a"b',
    ]);
    expect(fieldPathOf(['steps', 'send.email', 'name'])).toBe('steps["send.email"].name');
    expect(fieldPathKeys('not..a path')).toEqual(['not..a path']);
  });

  it('marks a step the save removed, names it as it was, and drops the rows its header already names', () => {
    const [group] = changedFieldGroupsOf(
      [
        { field: 'steps.sms.controlValues.body', before: 'Order confirmed.' },
        { field: 'steps.sms.name', before: 'Text message' },
        { field: 'steps.sms.stepId', before: 'sms' },
        { field: 'steps.sms.type', before: 'sms' },
      ],
      workflow
    );

    expect(group).toMatchObject({ status: 'removed', title: 'Text message', stepType: 'sms' });
    expect(group.rows.map((row) => row.name)).toEqual(['Body', 'Name']);
  });

  it('marks a step the save added', () => {
    const [group] = changedFieldGroupsOf(
      [
        { field: 'steps.push.name', after: 'Mobile push' },
        { field: 'steps.push.stepId', after: 'push' },
        { field: 'steps.push.type', after: 'push' },
      ],
      workflow
    );

    expect(group).toMatchObject({ status: 'added', title: 'Mobile push' });
    expect(group.rows.map((row) => row.name)).toEqual(['Name']);
  });

  it('keeps a setting of an added step that is called as one its header names, such as the type of a delay', () => {
    const [group] = changedFieldGroupsOf(
      [
        { field: 'steps.wait.controlValues.type', after: 'regular' },
        { field: 'steps.wait.name', after: 'Wait a day' },
        { field: 'steps.wait.stepId', after: 'wait' },
        { field: 'steps.wait.type', after: 'delay' },
      ],
      { ...workflow, details: { stepTypes: { wait: 'delay' } } }
    );

    expect(group).toMatchObject({ status: 'added', title: 'Wait a day', stepType: 'delay' });
    expect(group.rows.map((row) => row.name)).toEqual(['Delay type', 'Name']);
  });

  it('does not take a cleared field for a removed step', () => {
    const [group] = changedFieldGroupsOf(
      [{ field: 'steps.in-app.controlValues.avatar', before: 'logo.png' }],
      workflow
    );

    expect(group.status).toBeUndefined();
    expect(group.rows.map((row) => row.name)).toEqual(['Avatar']);
  });

  it('keeps the values of a field a large save kept only by name out of its items too', () => {
    const [group] = changedFieldGroupsOf([{ field: 'tags', omitted: true }], workflow);

    expect(group.rows[0]).not.toHaveProperty('afterItems');
    expect(group.rows[0]).toMatchObject({ isOmitted: true, before: {}, after: {} });
  });

  it("keeps a secret's values out of its items too", () => {
    const [group] = changedFieldGroupsOf([{ field: 'tags', before: ['a'], after: ['b'], secret: true }], workflow);

    expect(group.rows[0]).not.toHaveProperty('afterItems');
    expect(group.rows[0]).toMatchObject({ isSecret: true, before: {}, after: {} });
  });
});

describe('the parts the drawer shows at once', () => {
  const parts = changedFieldGroupsOf(
    [
      { field: 'name', before: 'Payment', after: 'Paid' },
      { field: 'steps.in-app.controlValues.body', before: 'a', after: 'b' },
      { field: 'steps.email.controlValues.subject', before: 'Hi', after: 'Hello' },
      { field: 'steps.email.name', before: 'Email', after: 'Receipt' },
      { field: 'preferences.default.all.enabled', before: true, after: false },
    ],
    workflow
  );

  it('shows two parts and keeps the others, with the fields they hold, behind Show more', () => {
    const { shown, rest, restFields } = partsShownOf(parts);

    expect(shown.map((group) => group.key)).toEqual(['workflow', 'step:in-app']);
    expect(rest.map((group) => group.key)).toEqual(['step:email', 'preferences']);
    expect(restFields).toBe(3);
  });

  it('shows every part of a save, since the Saves section has the one Show more', () => {
    expect(partsShownOf(parts, true)).toEqual({ shown: parts, rest: [], restFields: 0 });
  });
});
