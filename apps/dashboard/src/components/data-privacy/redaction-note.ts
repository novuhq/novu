import { formatRedactionPath, HIDDEN_VALUE, type RedactionNote } from '@novu/shared';

/**
 * An API type as a response carries it once Hide may have changed it: the item, plus the note listing what was hidden.
 * Extend a dashboard type locally with it, e.g. `WithRedaction<ISubscriberResponseDto>`.
 */
export type WithRedaction<T> = T & { redaction?: RedactionNote };

/**
 * A path from the root of the item that carries the note: as the note writes it (`jobs.0.payload.otp`, a dot inside a
 * key escaped as `\.`), or as keys and array indexes (`['jobs', 0, 'payload', 'otp']`), as a JSON viewer gives it.
 */
export type RedactionPath = string | readonly (string | number)[];

/**
 * The path in the note's own format. Comparing there keeps keys of digits as written (`01` stays apart from `1`), which
 * reading the note's paths back into segments wouldn't.
 */
function toNotePath(path: RedactionPath): string {
  return typeof path === 'string' ? path : formatRedactionPath(path);
}

/** The note escapes every `.` and `\` inside a key, so a block's path followed by a `.` starts only what's inside it. */
function isAtOrInside(path: string, block: string): boolean {
  return path === block || path.startsWith(`${block}.`);
}

/**
 * Whether the value at `path` is a block Hide hid whole, or inside one: every value in it reads `••••••`. A screen that
 * draws a Hidden block in place of such a value (custom data, Slack connections) asks this first.
 */
export function isWholeBlock(note: RedactionNote | undefined, path: RedactionPath): boolean {
  const notePath = toNotePath(path);

  return !!note?.wholeBlocks.some((block) => isAtOrInside(notePath, block));
}

/**
 * Whether Hide hid the value at `path`: the note lists it, or it's inside a block hidden whole. The parent of a hidden
 * value isn't hidden itself. A single value reads `••••••` anyway (`isHiddenValue`); this answers from the note, for a
 * key whose value is an object or for a screen that draws the field rather than the value.
 */
export function isHiddenPath(note: RedactionNote | undefined, path: RedactionPath): boolean {
  return !!note && (note.hidden.includes(toNotePath(path)) || isWholeBlock(note, path));
}

/** A subscriber as the preview context shows it: custom data may read as one `••••••`, and the note is left out. */
export type PreviewSubscriber<T> = Omit<
  { [K in keyof T]: K extends 'data' ? T[K] | typeof HIDDEN_VALUE : T[K] },
  'redaction'
>;

/**
 * The subscriber a picker puts into a workflow preview (test workflow, step preview). Profile values Hide hid already
 * read `••••••`; custom data hidden as a block reads as one `••••••` rather than an object of masked values. Everything
 * else, such as `subscriberId`, `locale` and `timezone`, stays as it is. The note is the subscriber's own unless one is
 * given, such as after its fields were picked into a new object.
 */
export function toPreviewSubscriber<T extends { data?: unknown; redaction?: RedactionNote }>(
  subscriber: T,
  note: RedactionNote | undefined = subscriber.redaction
): PreviewSubscriber<T> {
  const { redaction: _redaction, ...rest } = subscriber;
  const preview: Record<string, unknown> = rest;

  if (isHiddenPath(note, 'data')) {
    preview.data = HIDDEN_VALUE;
  }

  return preview as PreviewSubscriber<T>;
}

/**
 * The sensitive field entry the key of the value at `path` matched when Filter replaced it, or undefined when the note
 * doesn't list that value. A value reading `[filtered]` that the note leaves out was sent that way, so it stays text.
 */
export function getFilteredWord(note: RedactionNote | undefined, path: RedactionPath): string | undefined {
  const notePath = toNotePath(path);

  return note?.filtered.find((field) => field.path === notePath)?.word;
}
