import { type JSONSchemaDto, StepTypeEnum, TriggerEventStatusEnum } from '@novu/shared';
import type { AgentSetupWorkflowPreview } from '@/hooks/use-agent-setup-progress';

/** Shown in the command where Novu does not know the subscriber of the user's app. */
export const SUBSCRIBER_ID_PLACEHOLDER = '<subscriber-id>';

const KEY_MASK = '••••••••';
const VISIBLE_KEY_CHARACTERS = 4;

/** The key as the screen shows it: its last characters only. The whole key goes to the clipboard, never to the page. */
export function maskApiKey(key: string): string {
  return `${KEY_MASK}${key.slice(-VISIBLE_KEY_CHARACTERS)}`;
}

/**
 * The workflow the first notification is sent with: the oldest one that has an In-App step. The list is newest
 * first, and the preview shows the first one the agent created. A workflow without an In-App step cannot reach the
 * Inbox, so it is never sent, and there is nothing to send when no workflow has one.
 */
export function pickWorkflowToSend<T extends Pick<AgentSetupWorkflowPreview, 'stepTypes'>>(
  workflows: T[]
): T | undefined {
  const oldestFirst = [...workflows].reverse();

  return oldestFirst.find((workflow) => workflow.stepTypes.includes(StepTypeEnum.IN_APP));
}

/** `http://localhost:3000` is shown as `localhost:3000`. */
export function formatAppHost(origin: string | undefined): string | undefined {
  if (!origin) return undefined;

  try {
    return new URL(origin).host || undefined;
  } catch {
    return undefined;
  }
}

type TriggerCommandInput = {
  apiHost: string;
  /** The Development secret key, or its masked form for the screen. */
  apiKey: string;
  workflowId: string;
  subscriberId?: string;
  payload?: Record<string, unknown>;
  /** The context of the app's Inbox. That Inbox shows only notifications sent with it. */
  context?: Record<string, string>;
};

// A single quote would end the shell string the JSON body is in.
function escapeForSingleQuotes(text: string): string {
  return text.replace(/'/g, `'\\''`);
}

/** The curl command that sends the workflow once to the subscriber of the user's app. */
export function buildTriggerCommand({
  apiHost,
  apiKey,
  workflowId,
  subscriberId,
  payload,
  context,
}: TriggerCommandInput) {
  const body = JSON.stringify(
    {
      name: workflowId,
      to: { subscriberId: subscriberId ?? SUBSCRIBER_ID_PLACEHOLDER },
      payload: payload ?? {},
      ...(context && Object.keys(context).length > 0 ? { context } : {}),
    },
    null,
    2
  );

  return [
    `curl -X POST '${apiHost.replace(/\/$/, '')}/v1/events/trigger' \\`,
    `-H 'Authorization: ApiKey ${apiKey}' \\`,
    `-H 'Content-Type: application/json' \\`,
    `-d '${escapeForSingleQuotes(body)}'`,
  ].join('\n');
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'} ago`;
}

/** `just now`, `5 minutes ago`: how long ago the notification was delivered. */
export function formatDeliveredAgo(deliveredAt: string, now: number): string {
  const elapsed = now - Date.parse(deliveredAt);

  if (!Number.isFinite(elapsed) || elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS) return plural(Math.floor(elapsed / MINUTE_MS), 'minute');
  if (elapsed < DAY_MS) return plural(Math.floor(elapsed / HOUR_MS), 'hour');

  return plural(Math.floor(elapsed / DAY_MS), 'day');
}

/** What the screen says when Novu answered the request but did not start the workflow. */
export function describeTriggerStatus(status: string | undefined): string | undefined {
  switch (status) {
    case undefined:
    case TriggerEventStatusEnum.PROCESSED:
      return undefined;
    case TriggerEventStatusEnum.NOT_ACTIVE:
      return 'This workflow is not active. Activate it, then send again.';
    case TriggerEventStatusEnum.NO_WORKFLOW_STEPS:
    case TriggerEventStatusEnum.NO_WORKFLOW_ACTIVE_STEPS:
      return 'This workflow has no active steps, so nothing was sent.';
    case TriggerEventStatusEnum.INVALID_RECIPIENTS:
      return 'Novu did not accept the subscriber, so nothing was sent.';
    default:
      return 'Novu did not start the workflow, so nothing was sent.';
  }
}

const EXAMPLE_STRINGS_BY_FORMAT: Record<string, string> = {
  email: 'user@example.com',
  uri: 'https://example.com',
  url: 'https://example.com',
  'date-time': '2026-01-01T12:00:00.000Z',
  date: '2026-01-01',
  time: '12:00:00',
  uuid: '00000000-0000-4000-8000-000000000000',
};

const MAX_EXAMPLE_DEPTH = 10;

/** A value of an example payload: anything JSON can hold. */
type ExampleValue = string | number | boolean | null | ExampleValue[] | { [key: string]: ExampleValue };

// `userName` and `user_name` read as `User name`.
function toWords(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();

  return words ? words[0].toUpperCase() + words.slice(1) : 'Example';
}

function exampleString(schema: JSONSchemaDto, key: string): string {
  const byFormat = schema.format ? EXAMPLE_STRINGS_BY_FORMAT[schema.format] : undefined;

  if (byFormat) return byFormat;

  let text = toWords(key);

  if (schema.minLength !== undefined && text.length < schema.minLength) text = text.padEnd(schema.minLength, '.');
  if (schema.maxLength !== undefined && text.length > schema.maxLength) text = text.slice(0, schema.maxLength);

  return text;
}

function exampleNumber(schema: JSONSchemaDto, isInteger: boolean): number {
  const step = isInteger ? 1 : 0.5;
  let value = 1;

  if (schema.minimum !== undefined) value = Math.max(value, schema.minimum);
  if (schema.exclusiveMinimum !== undefined) value = Math.max(value, schema.exclusiveMinimum + step);
  if (schema.maximum !== undefined) value = Math.min(value, schema.maximum);
  if (schema.exclusiveMaximum !== undefined) value = Math.min(value, schema.exclusiveMaximum - step);
  if (schema.multipleOf) value = Math.ceil(value / schema.multipleOf) * schema.multipleOf;

  return isInteger ? Math.ceil(value) : value;
}

// The test data of a workflow gives each field without a default the placeholder `{{payload.field}}` as its default.
// It is the name of the field, not a value for it.
const PLACEHOLDER_DEFAULT = /^\{\{\s*payload\.[^}]+\}\}$/;

function hasOwnDefault(definition: JSONSchemaDto): boolean {
  if (definition.default === undefined) return false;

  return !(typeof definition.default === 'string' && PLACEHOLDER_DEFAULT.test(definition.default));
}

type SchemaWithForms = JSONSchemaDto & {
  $ref?: string;
  anyOf?: (JSONSchemaDto | boolean)[];
  oneOf?: (JSONSchemaDto | boolean)[];
  allOf?: (JSONSchemaDto | boolean)[];
};

// `#/$defs/money` is the schema at that path of the root schema.
function followRef(ref: string, root: JSONSchemaDto): JSONSchemaDto | undefined {
  if (!ref.startsWith('#/')) return undefined;

  let found: unknown = root;

  for (const part of ref.slice(2).split('/')) {
    if (typeof found !== 'object' || found === null) return undefined;

    found = (found as Record<string, unknown>)[decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~')];
  }

  return typeof found === 'object' && found !== null ? (found as JSONSchemaDto) : undefined;
}

function isNullSchema(schema: JSONSchemaDto | boolean): boolean {
  return typeof schema === 'object' && schema !== null && schema.type === 'null';
}

function isSchema(schema: JSONSchemaDto | boolean | undefined): schema is JSONSchemaDto {
  return typeof schema === 'object' && schema !== null;
}

// All the parts of an `allOf` together, with the properties of each part.
function mergeAllOf(definition: SchemaWithForms, root: JSONSchemaDto, depth: number): JSONSchemaDto {
  const { allOf = [], ...rest } = definition;

  return allOf.filter(isSchema).reduce<JSONSchemaDto>((merged, part) => {
    const resolved = resolveSchema(part, root, depth + 1);
    const properties = { ...merged.properties, ...resolved.properties };

    return { ...merged, ...resolved, ...(Object.keys(properties).length > 0 ? { properties } : {}) };
  }, rest);
}

// The first choice of an `anyOf` or a `oneOf` that is not null.
function pickChoice(
  definition: SchemaWithForms,
  choices: (JSONSchemaDto | boolean)[],
  root: JSONSchemaDto,
  depth: number
): JSONSchemaDto {
  const choice = choices.find((candidate) => !isNullSchema(candidate)) ?? choices[0];
  const { anyOf: _anyOf, oneOf: _oneOf, ...rest } = definition;

  return isSchema(choice)
    ? resolveSchema({ ...rest, ...resolveSchema(choice, root, depth + 1) }, root, depth + 1)
    : rest;
}

/**
 * The plain schema behind a `$ref`, an `anyOf`, a `oneOf` or an `allOf`: the schema the reference names, the first
 * choice that is not null, or all the parts together.
 */
function resolveSchema(definition: SchemaWithForms, root: JSONSchemaDto, depth: number): JSONSchemaDto {
  if (depth >= MAX_EXAMPLE_DEPTH) return definition;

  if (definition.$ref) {
    const target = followRef(definition.$ref, root);

    return target ? resolveSchema(target, root, depth + 1) : definition;
  }

  const choices = definition.anyOf ?? definition.oneOf;

  if (choices?.length && definition.type === undefined) return pickChoice(definition, choices, root, depth);
  if (definition.allOf?.length) return mergeAllOf(definition, root, depth);

  return definition;
}

function exampleValue(
  rawDefinition: JSONSchemaDto | boolean | undefined,
  key: string,
  depth: number,
  root: JSONSchemaDto
): ExampleValue {
  if (typeof rawDefinition !== 'object' || rawDefinition === null) return toWords(key);

  const definition = resolveSchema(rawDefinition, root, depth);

  if (hasOwnDefault(definition)) return definition.default as ExampleValue;
  if (definition.const !== undefined) return definition.const as ExampleValue;
  if (Array.isArray(definition.enum) && definition.enum.length > 0) return definition.enum[0] as ExampleValue;

  const types = Array.isArray(definition.type) ? definition.type : [definition.type];
  const type =
    types.find((candidate) => candidate && candidate !== 'null') ?? (definition.properties ? 'object' : types[0]);

  switch (type) {
    case 'object':
      return buildExamplePayload(definition, depth + 1, root);
    case 'array': {
      const item = Array.isArray(definition.items) ? definition.items[0] : definition.items;
      const count = Math.max(definition.minItems ?? 1, 1);

      return depth >= MAX_EXAMPLE_DEPTH
        ? []
        : Array.from({ length: count }, () => exampleValue(item, key, depth + 1, root));
    }
    case 'number':
      return exampleNumber(definition, false);
    case 'integer':
      return exampleNumber(definition, true);
    case 'boolean':
      return true;
    case 'null':
      return null;
    default:
      return exampleString(definition, key);
  }
}

/**
 * An example payload for a workflow, from its payload schema. Each value has the type the schema asks for, so a
 * workflow that validates its payload accepts it: a number for a number, the first value of an enum, a default
 * where the schema has one of its own. A `$ref`, an `anyOf`, a `oneOf` and an `allOf` are followed. A `pattern` is not.
 */
export function buildExamplePayload(
  schema: JSONSchemaDto | undefined,
  depth = 0,
  root: JSONSchemaDto | undefined = schema
): { [key: string]: ExampleValue } {
  if (!schema || !root || depth >= MAX_EXAMPLE_DEPTH) return {};

  const resolved = resolveSchema(schema, root, depth);

  if (!resolved.properties) return {};

  return Object.fromEntries(
    Object.entries(resolved.properties).map(([key, definition]) => [key, exampleValue(definition, key, depth, root)])
  );
}
