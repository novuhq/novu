import {
  type DataClassEnum,
  findSensitiveFieldInPath,
  findSensitiveFields,
  formatRedactionPath,
  HIDDEN_VALUE,
  type HideMode,
  type RedactionNote,
  type SensitiveFieldMatch,
  type SensitiveFieldMatcher,
  type SensitiveFieldPathSegment,
} from '@novu/shared';
import type { RedactionPolicy, RestrictedRedactionPolicy } from './redaction-policy';

/** The key each response item carries its `RedactionNote` under. The engine writes it, so redactors have no rule for it. */
export const REDACTION_NOTE_KEY = 'redaction';

/**
 * A value the redaction engine walks: in a response, a request body or a stored record. These mix strings, numbers,
 * dates, DTOs, free-form JSON and arrays, so the engine checks each value's shape as it goes.
 */
export type RedactableValue = string | number | boolean | bigint | symbol | null | undefined | object;

type Present<V> = Exclude<V, null | undefined>;
type IsAny<V> = 0 extends 1 & V ? true : false;
type Primitive = string | number | boolean | bigint | symbol;

/** A free-form object or array: with Hide on, its values follow the data class's mode and its keys stay. */
export type ObjectBlockRule = { block: DataClassEnum; json?: never };

/** A string holding JSON, treated as a block: parsed, redacted and serialized back; hidden whole when it doesn't parse. */
export type JsonBlockRule = {
  block: DataClassEnum;
  json: true;
  /**
   * With "Sensitive fields only", the values to hide besides the keys that match the word list, for JSON that holds
   * some away from their name. A key that matches at or above such a value hides whole as usual.
   */
  findQuotedValues?(parsed: RedactableValue, matcher: SensitiveFieldMatcher): QuotedValue[];
};

/** A value its key doesn't describe, such as a sentence that quotes one: where it is, and what the caller sees there. */
export type QuotedValue = { path: SensitiveFieldPathSegment[]; hidden: string };

export type BlockRule = ObjectBlockRule | JsonBlockRule;

/**
 * Picks the rule for a value by what the value or its object holds, such as a sender name that's hidden only when a
 * subscriber sent the message. The predicate also gets the caller's policy, for a value whose rule depends on more
 * than one Hide option.
 */
export type WhenRule<V, P> = {
  when(value: V, parent: P, policy: RestrictedRedactionPolicy): boolean;
  rule: FieldRule<V, P>;
  otherwise: FieldRule<V, P>;
};

/**
 * Redacts a value no other rule describes, such as a URL whose query values hide. A result other than the value
 * itself is recorded as hidden. Never called for `null` or `undefined`.
 */
export type CustomRule<V> = {
  custom(value: Present<V>, policy: RestrictedRedactionPolicy): Present<V>;
};

type ValueRuleFor<V> = IsAny<V> extends true ? DataClassEnum : [Present<V>] extends [string] ? DataClassEnum : never;

type BlockRuleFor<V> = IsAny<V> extends true
  ? BlockRule
  : [Present<V>] extends [string]
    ? JsonBlockRule
    : [Present<V>] extends [Primitive]
      ? never
      : ObjectBlockRule;

type NestedRuleFor<V> = IsAny<V> extends true
  ? Redactor<RedactableValue>
  : [Present<V>] extends [string]
    ? Redactor<string>
    : [Present<V>] extends [Primitive]
      ? never
      : Redactor<Present<V>>;

/**
 * How a redactor treats one field `V` of its type `P`:
 * - `'visible'`: shown as it is (IDs, status, timing, step names, workflow content).
 * - a `DataClassEnum`: a single string value, `••••••` while the class is hidden. String fields only.
 * - `{ block }`: an object or array whose values the class hides, keys kept; `{ block, json: true }` for a string
 *   holding JSON.
 * - a `Redactor`: a nested object or array (`arrayOf`, `listOf`), or a string holding JSON (`jsonOf`).
 * - `when(...)`, `custom(...)`: see those.
 */
export type FieldRule<V, P> =
  | 'visible'
  | ValueRuleFor<V>
  | BlockRuleFor<V>
  | NestedRuleFor<V>
  | WhenRule<V, P>
  | CustomRule<V>;

/**
 * A rule for every field of `T`: a field without one, or a rule for a field `T` doesn't have, fails the build. The
 * `redaction` note is the engine's, so it takes no rule. At run time a key without a rule is hidden.
 */
export type FieldRules<T> = { [K in Exclude<keyof T, typeof REDACTION_NOTE_KEY>]-?: FieldRule<T[K], T> };

/** Any rule, as the engine applies it once `FieldRules` checked it against its field. */
type EngineRule =
  | 'visible'
  | DataClassEnum
  | BlockRule
  | Redactor<RedactableValue>
  | {
      when(value: RedactableValue, parent: RedactableValue, policy: RestrictedRedactionPolicy): boolean;
      rule: EngineRule;
      otherwise: EngineRule;
    }
  | { custom(value: Present<RedactableValue>, policy: RestrictedRedactionPolicy): RedactableValue };

type Note = Pick<RedactionNote, 'hidden' | 'wholeBlocks'>;

/** Where the engine is: the caller's policy, the note of the item being redacted and the path from its root. */
type Visit = { policy: RestrictedRedactionPolicy; note: Note; path: SensitiveFieldPathSegment[] };

/**
 * Masks the customer data in a response DTO for a caller Hide restricts. Built with `defineRedactor`, `arrayOf`,
 * `listOf` and `pageOf`, and attached to a route with `@SensitiveResource`.
 */
export abstract class Redactor<T> {
  protected constructor(readonly name: string) {}

  /**
   * A copy of the value with what the policy hides replaced by `••••••`: same prototype, every key kept, `null`
   * kept. Each response item (the value itself, or each element of a bare array or a page's list) in which something
   * was hidden, or which came with a note, gets a `redaction` note listing what was hidden, keeping the `filtered`
   * part it came with. An unrestricted policy gets the value itself.
   */
  redact(value: T, policy: RedactionPolicy): T {
    return policy.restricted ? (this.visitItem(value as RedactableValue, policy) as T) : value;
  }

  /** @internal Redacts a value in an item's place: the response itself or an element of a list. */
  abstract visitItem(value: RedactableValue, policy: RestrictedRedactionPolicy): RedactableValue;

  /**
   * @internal Redacts a value inside an item, recording what it hides in that item's note. `parent` is what holds the
   * value, for a rule that reads it.
   */
  abstract visitNested(value: RedactableValue, visit: Visit, parent?: RedactableValue): RedactableValue;

  /** @internal Whether the value has the shape this redactor reads, such as an object for `defineRedactor`. */
  reads(_value: RedactableValue): boolean {
    return true;
  }
}

class ObjectRedactor<T> extends Redactor<T> {
  constructor(
    private readonly rules: Record<string, EngineRule>,
    name: string
  ) {
    super(name);
  }

  visitItem(value: RedactableValue, policy: RestrictedRedactionPolicy): RedactableValue {
    if (value === null || value === undefined) {
      return value;
    }

    if (!isRecord(value)) {
      throw new TypeError(`${this.name} redacts objects, got ${describeShape(value)}`);
    }

    const note: Note = { hidden: [], wholeBlocks: [] };
    const copy = this.redactFields(value, { policy, note, path: [] });
    const incoming = value[REDACTION_NOTE_KEY] as Partial<RedactionNote> | undefined;

    if (incoming || note.hidden.length > 0 || note.wholeBlocks.length > 0) {
      const redaction: RedactionNote = { ...incoming, ...note, filtered: incoming?.filtered ?? [] };
      setOwn(copy, REDACTION_NOTE_KEY, redaction);
    }

    return copy;
  }

  visitNested(value: RedactableValue, visit: Visit): RedactableValue {
    if (value === null || value === undefined) {
      return value;
    }

    return isRecord(value) ? this.redactFields(value, visit) : hideWhole(value, visit);
  }

  reads(value: RedactableValue): boolean {
    return isRecord(value);
  }

  private redactFields(value: Record<string, RedactableValue>, visit: Visit): Record<string, RedactableValue> {
    const copy = Object.create(Object.getPrototypeOf(value));

    for (const [key, field] of Object.entries(value)) {
      // The item's own note, which the engine merges into; deeper down, a `redaction` key is data like any other.
      if (key === REDACTION_NOTE_KEY && visit.path.length === 0) {
        setOwn(copy, key, field);
        continue;
      }

      const fieldVisit = { ...visit, path: [...visit.path, key] };
      const redacted = Object.hasOwn(this.rules, key)
        ? applyRule(this.rules[key], field, value, fieldVisit)
        : hideWhole(field, fieldVisit);
      setOwn(copy, key, redacted);
    }

    return copy;
  }
}

class ArrayRedactor<T> extends Redactor<T[]> {
  constructor(
    protected readonly item: Redactor<T>,
    name: string
  ) {
    super(name);
  }

  /** A bare array response: each element is an item with its own note. */
  visitItem(value: RedactableValue, policy: RestrictedRedactionPolicy): RedactableValue {
    if (value === null || value === undefined) {
      return value;
    }

    if (!Array.isArray(value)) {
      throw new TypeError(`${this.name} redacts arrays, got ${describeShape(value)}`);
    }

    return value.map((element) => this.item.visitItem(element, policy));
  }

  /** An array inside an item: its elements are part of that item. */
  visitNested(value: RedactableValue, visit: Visit): RedactableValue {
    if (value === null || value === undefined) {
      return value;
    }

    if (!Array.isArray(value)) {
      return hideWhole(value, visit);
    }

    return value.map((element, index) =>
      this.item.visitNested(element, { ...visit, path: [...visit.path, index] }, value)
    );
  }

  reads(value: RedactableValue): boolean {
    return Array.isArray(value);
  }
}

class ListRedactor<T> extends ArrayRedactor<T> {
  /** A page's list: each element is an item with its own note, wherever the list sits. */
  visitNested(value: RedactableValue, visit: Visit): RedactableValue {
    if (value !== null && value !== undefined && !Array.isArray(value)) {
      return hideWhole(value, visit);
    }

    return this.visitItem(value, visit.policy);
  }
}

/**
 * A string holding JSON: parsed, redacted by the redactor of what it holds and serialized back. The string comes back
 * as it was when the redacted JSON reads the same.
 */
class JsonRedactor<T> extends Redactor<string> {
  constructor(
    private readonly item: Redactor<T>,
    name: string
  ) {
    super(name);
  }

  visitItem(): RedactableValue {
    throw new TypeError(`${this.name} redacts a field of a response item, not the item`);
  }

  visitNested(value: RedactableValue, visit: Visit): RedactableValue {
    // An empty string holds no JSON and nothing to hide.
    if (value === null || value === undefined || value === '') {
      return value;
    }

    const parsed = typeof value === 'string' ? parseJson(value) : NOT_JSON;

    if (parsed === NOT_JSON || !this.item.reads(parsed)) {
      return hideWhole(value, visit);
    }

    const redacted = JSON.stringify(this.item.visitNested(parsed, { ...visit, path: [...visit.path, { json: true }] }));

    return redacted === JSON.stringify(parsed) ? value : redacted;
  }

  reads(value: RedactableValue): boolean {
    return typeof value === 'string';
  }
}

/** A rule standing in for a redactor, for an array whose elements a rule describes (`arrayOf(when(...))`). */
class RuleRedactor<T> extends Redactor<T> {
  constructor(
    private readonly rule: EngineRule,
    name: string
  ) {
    super(name);
  }

  visitItem(): RedactableValue {
    throw new TypeError(`${this.name} redacts a value inside a response item, not the item`);
  }

  visitNested(value: RedactableValue, visit: Visit, parent?: RedactableValue): RedactableValue {
    return applyRule(this.rule, value, parent, visit);
  }
}

/** A subscriber's record shown as it is to the member it belongs to; any other goes through `record`. */
class OwnSubscriberRedactor<T> extends Redactor<T> {
  constructor(private readonly record: Redactor<T>) {
    super(record.name);
  }

  visitItem(value: RedactableValue, policy: RestrictedRedactionPolicy): RedactableValue {
    return isOwnSubscriber(value, policy) ? value : this.record.visitItem(value, policy);
  }

  visitNested(value: RedactableValue, visit: Visit, parent?: RedactableValue): RedactableValue {
    return isOwnSubscriber(value, visit.policy) ? value : this.record.visitNested(value, visit, parent);
  }

  reads(value: RedactableValue): boolean {
    return this.record.reads(value);
  }
}

/** Whether the value is the record of a subscriber that is the caller's own, by its own `subscriberId`. */
function isOwnSubscriber(value: RedactableValue, policy: RestrictedRedactionPolicy): boolean {
  return (
    isRecord(value) && typeof value.subscriberId === 'string' && policy.ownSubscriberIds.includes(value.subscriberId)
  );
}

/** Stands in for the type a `defineRedactor` call left out, so its rules fail the build. */
type MissingRedactorType = { 'Pass the type: defineRedactor<YourDto>(rules)': never };

/** A response that carries only the fields its DTO declares. */
type NoUndeclaredFields = Record<never, never>;

/**
 * A redactor for a response DTO or a part of one, with a rule for each of its fields. Pass the type explicitly:
 * `defineRedactor<SubscriberResponseDto>({ ... }, 'SubscriberResponseDto')`. A response that also carries fields its
 * DTO doesn't declare, such as a stored record's version key, names them as `Undeclared` (a key the DTO declares
 * keeps the DTO's type), so they need rules too:
 * `defineRedactor<SubscriberResponseDto, { id?: string }>(...)`. The name shows in the logs when redaction fails.
 */
export function defineRedactor<T = MissingRedactorType, Undeclared extends object = NoUndeclaredFields>(
  rules: FieldRules<NoInfer<T & Omit<Undeclared, keyof T>>>,
  name = 'Redactor'
): Redactor<T> {
  return new ObjectRedactor<T>(rules as Record<string, EngineRule>, name);
}

/**
 * An array of `T`. As a route's response (a bare array), each element is an item with its own note; as a field, the
 * elements are part of the item that holds them. A rule can describe the elements too, such as `when(...)` for a list
 * that mixes shapes; its predicate gets the array as the parent.
 */
export function arrayOf<T>(item: Redactor<T>): Redactor<T[]>;
export function arrayOf<T>(item: FieldRule<T, readonly T[]>): Redactor<T[]>;
export function arrayOf<T>(item: Redactor<T> | FieldRule<T, readonly T[]>): Redactor<T[]> {
  const element: Redactor<T> =
    item instanceof Redactor ? (item as Redactor<T>) : new RuleRedactor<T>(item as EngineRule, 'element');

  return new ArrayRedactor(element, `${element.name}[]`);
}

/**
 * A rule as a redactor, for a value kept with different types in different places, such as a trigger's recipients (a
 * union on the trigger request, a free-form object on a notification). Typed `Redactor<never>`, so it fits a field of
 * any object or string type; the rule reads the value's shape at run time, and a shape it doesn't know is hidden.
 */
export function redactorOf(rule: FieldRule<RedactableValue, unknown>, name: string): Redactor<never> {
  return new RuleRedactor<never>(rule as EngineRule, name);
}

/**
 * A string holding JSON that `item` describes, such as a stored request body: parsed, redacted field by field and
 * serialized back, with the paths inside it in the item's note (`requestBody.payload.otp`). The string comes back as
 * it was when the redacted JSON reads the same. A string that doesn't parse, or holds a shape `item` doesn't read, is hidden
 * whole; an empty one stays. With "Sensitive fields only", the keys on the way to a value count from the JSON's root:
 * the field holding the string, such as `requestBody`, is the response's own.
 */
export function jsonOf<T>(item: Redactor<T>): Redactor<string> {
  return new JsonRedactor(item, `JSON ${item.name}`);
}

/**
 * A subscriber's record, its profile and credentials, shown as it is when it's one of the caller's own subscribers
 * (`policy.ownSubscriberIds`) and redacted by `record` otherwise. The member's own subscribers are the ones their
 * dashboard tests with: what they hold is the member's, not a customer's. Only the record itself: a payload, message
 * or conversation sent to one of them keeps its own rules.
 */
export function exceptOwnSubscriber<T extends { subscriberId?: string | null }>(record: Redactor<T>): Redactor<T> {
  return new OwnSubscriberRedactor(record);
}

/** A page's list field (`data: listOf(ItemRedactor)`): each element is an item with its own note. */
export function listOf<T>(item: Redactor<T>): Redactor<T[]> {
  return new ListRedactor(item, `${item.name}[]`);
}

/** A page with only a list of items under `key`, such as `{ data: T[] }`. */
export function pageOf<T, K extends string>(item: Redactor<T>, key: K): Redactor<{ [P in K]: T[] }> {
  return new ObjectRedactor<{ [P in K]: T[] }>({ [key]: listOf(item) }, `page of ${item.name}`);
}

/**
 * Applies `rule` when the predicate holds, `otherwise` when it doesn't. To show a value only in known cases, name
 * those cases in the predicate (`when(isAgent, 'visible', DataClassEnum.SUBSCRIBER_PROFILE)`), so a case nobody
 * foresaw, such as a new platform or sender type, is hidden.
 */
export function when<V, P>(
  predicate: (value: V, parent: P, policy: RestrictedRedactionPolicy) => boolean,
  rule: FieldRule<V, P>,
  otherwise: FieldRule<V, P>
): WhenRule<V, P> {
  return { when: predicate, rule, otherwise };
}

/** A rule written as a function, for a value no other rule describes. */
export function custom<V>(redact: CustomRule<V>['custom']): CustomRule<V> {
  return { custom: redact };
}

function applyRule(rule: EngineRule, value: RedactableValue, parent: RedactableValue, visit: Visit): RedactableValue {
  if (rule === 'visible') {
    return value;
  }

  if (typeof rule === 'string') {
    return applyValueRule(rule, value, visit);
  }

  if (rule instanceof Redactor) {
    return rule.visitNested(value, visit, parent);
  }

  if ('when' in rule) {
    const chosen = rule.when(value, parent, visit.policy) ? rule.rule : rule.otherwise;

    return applyRule(chosen, value, parent, visit);
  }

  if ('custom' in rule) {
    if (value === null || value === undefined) {
      return value;
    }

    const redacted = rule.custom(value, visit.policy);
    if (!Object.is(redacted, value)) {
      record(visit.note.hidden, visit.path);
    }

    return redacted;
  }

  if ('block' in rule) {
    return applyBlockRule(rule, value, visit);
  }

  // A rule the engine can't read, such as a redactor from another copy of this module: refuse rather than guess.
  throw new TypeError(`Unknown redaction rule at "${formatRedactionPath(visit.path)}"`);
}

/** A string value: hidden whole, or with "Sensitive fields only", the matching keys of a JSON string it holds. */
function applyValueRule(dataClass: DataClassEnum, value: RedactableValue, visit: Visit): RedactableValue {
  const mode = visit.policy.modes[dataClass];

  if (mode === 'visible') {
    return value;
  }

  return isNarrowedToSensitiveFields(mode, visit) ? hideSensitiveFields(value, visit) : hideWhole(value, visit);
}

function applyBlockRule(rule: BlockRule, value: RedactableValue, visit: Visit): RedactableValue {
  const mode: HideMode = visit.policy.modes[rule.block];

  if (value === null || value === undefined || mode === 'visible') {
    return value;
  }

  if (rule.json) {
    return applyJsonBlockRule(rule, mode, value, visit);
  }

  return isNarrowedToSensitiveFields(mode, visit) ? hideSensitiveFields(value, visit) : hideBlock(value, visit);
}

function applyJsonBlockRule(
  rule: JsonBlockRule,
  mode: HideMode,
  value: RedactableValue,
  visit: Visit
): RedactableValue {
  // An empty string holds no JSON and nothing to hide.
  if (value === '') {
    return value;
  }

  const parsed = typeof value === 'string' ? parseJson(value) : NOT_JSON;

  if (parsed === NOT_JSON) {
    return hideBlock(value, visit);
  }

  if (!isNarrowedToSensitiveFields(mode, visit)) {
    return JSON.stringify(hideBlock(parsed, visit));
  }

  const redacted = hideSensitiveFields(
    parsed,
    { ...visit, path: [...visit.path, { json: true }] },
    rule.findQuotedValues?.(parsed, visit.policy.matcher)
  );

  return redacted === parsed ? value : JSON.stringify(redacted);
}

/**
 * Hides every key under the value that matches the word list, and everything under those keys, then the `quoted` values
 * no matching key covers. A value nested deeper than the walk can go, such as a string of a few thousand nested JSON
 * arrays, is hidden whole instead of failing the response.
 */
function hideSensitiveFields(value: RedactableValue, visit: Visit, quoted: QuotedValue[] = []): RedactableValue {
  try {
    // The last match given for a path wins, so a matching key comes after a value quoted under it.
    const matches = [...quoted, ...findSensitiveFields(value, visit.policy.matcher)];

    return matches.length === 0
      ? value
      : replaceMatches(value, matches, (matched, match) => {
          const path = [...visit.path, ...match.path];

          if (!('hidden' in match)) {
            return hideWhole(matched, { ...visit, path });
          }

          record(visit.note.hidden, path);

          return match.hidden;
        });
  } catch (error) {
    if (error instanceof RangeError) {
      return hideWhole(value, visit);
    }

    throw error;
  }
}

/**
 * Whether only the keys matching the word list are hidden: "Sensitive fields only", and no key on the way to the
 * value matches, from its item's root or, inside a string `jsonOf` parsed, from that JSON's root. Any other mode, an
 * unknown one included, hides the whole value.
 */
function isNarrowedToSensitiveFields(mode: HideMode, visit: Visit): boolean {
  return (
    mode === 'sensitive' && findSensitiveFieldInPath(pathFromJsonRoot(visit.path), visit.policy.matcher) === undefined
  );
}

/** The part of a path after the last point a string holding JSON was parsed, or all of it. */
function pathFromJsonRoot(path: readonly SensitiveFieldPathSegment[]): readonly SensitiveFieldPathSegment[] {
  let start = path.length;
  while (start > 0 && typeof path[start - 1] !== 'object') {
    start -= 1;
  }

  return path.slice(start);
}

/**
 * Hides a block whole: every value inside it, keys kept, recorded as a whole block. An empty object or array hides
 * nothing, so it isn't recorded.
 */
function hideBlock(value: RedactableValue, visit: Visit): RedactableValue {
  if (!isContainer(value) || Object.keys(value).length > 0) {
    record(visit.note.wholeBlocks, visit.path);
  }

  return maskAll(value);
}

/** Hides a value whatever it holds: an object or array as a whole block, anything else as a single value. */
function hideWhole(value: RedactableValue, visit: Visit): RedactableValue {
  if (value === null || value === undefined) {
    return value;
  }

  if (isContainer(value)) {
    return hideBlock(value, visit);
  }

  record(visit.note.hidden, visit.path);

  return HIDDEN_VALUE;
}

/**
 * How many objects and arrays deep a hidden block keeps its shape. Below that, what's left is one `••••••`: JSON.parse
 * takes any depth, but walking it back overflows the stack a few thousand levels down.
 */
const MAX_MASK_DEPTH = 32;

/** Every value inside replaced with `••••••`, numbers and booleans included; keys and `null` kept. */
function maskAll(value: RedactableValue, depth = 0): RedactableValue {
  if (value === null || value === undefined) {
    return value;
  }

  if (isContainer(value) && depth >= MAX_MASK_DEPTH) {
    return HIDDEN_VALUE;
  }

  if (Array.isArray(value)) {
    return value.map((item) => maskAll(item, depth + 1));
  }

  if (isContainer(value)) {
    const copy = Object.create(Object.getPrototypeOf(value));
    for (const [key, field] of Object.entries(value)) {
      setOwn(copy, key, maskAll(field, depth + 1));
    }

    return copy;
  }

  return HIDDEN_VALUE;
}

const JSON_KEY = Symbol('JSON string');

/** What the caller doesn't see: the value of a matching key, or a quoted one. */
type HiddenMatch = SensitiveFieldMatch | QuotedValue;

/** The matches under one point of a value: the match ending there, or the keys (or JSON string) leading to deeper ones. */
type MatchTree = {
  match?: HiddenMatch;
  children: Map<string | number | typeof JSON_KEY, MatchTree>;
};

/**
 * The value with every match replaced in one rebuild: each object on the way to a match copied once, and each string
 * holding JSON parsed and serialized once, however many matches it holds.
 */
function replaceMatches(
  value: RedactableValue,
  matches: readonly HiddenMatch[],
  replace: (found: RedactableValue, match: HiddenMatch) => RedactableValue
): RedactableValue {
  const root: MatchTree = { children: new Map() };
  for (const match of matches) {
    let node = root;
    for (const segment of match.path) {
      const key = typeof segment === 'object' ? JSON_KEY : segment;
      let child = node.children.get(key);
      if (!child) {
        child = { children: new Map() };
        node.children.set(key, child);
      }
      node = child;
    }
    node.match = match;
  }

  return rebuild(value, root, replace);
}

function rebuild(
  value: RedactableValue,
  node: MatchTree,
  replace: (found: RedactableValue, match: HiddenMatch) => RedactableValue
): RedactableValue {
  if (node.match) {
    return replace(value, node.match);
  }

  const json = node.children.get(JSON_KEY);
  if (json) {
    // Parsed the way the matcher found the keys in it: trimmed, so a leading byte order mark or space parses too.
    return JSON.stringify(rebuild(JSON.parse(String(value).trim()), json, replace));
  }

  const container = value as Record<string | number, RedactableValue>;
  const copy = Array.isArray(container) ? [...container] : Object.create(Object.getPrototypeOf(container));
  if (!Array.isArray(container)) {
    for (const [key, field] of Object.entries(container)) {
      setOwn(copy, key, field);
    }
  }
  for (const [key, child] of node.children) {
    if (key !== JSON_KEY) {
      setOwn(copy, key, rebuild(container[key], child, replace));
    }
  }

  return copy;
}

function record(list: string[], path: readonly SensitiveFieldPathSegment[]): void {
  list.push(formatRedactionPath(path));
}

/** Writes an own property, so a key such as `__proto__` in parsed JSON stays a key. */
function setOwn(target: object, key: string | number, value: RedactableValue): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function isRecord(value: RedactableValue): value is Record<string, RedactableValue> {
  return isContainer(value) && !Array.isArray(value);
}

/** An object or array whose fields hold values; a date or an ObjectId serializes to a single value. */
function isContainer(value: RedactableValue): value is object {
  return typeof value === 'object' && value !== null && typeof (value as { toJSON?: unknown }).toJSON !== 'function';
}

function describeShape(value: RedactableValue): string {
  return Array.isArray(value) ? 'an array' : typeof value;
}

const NOT_JSON = Symbol('not JSON');

function parseJson(value: string): RedactableValue {
  try {
    return JSON.parse(value);
  } catch {
    return NOT_JSON;
  }
}
