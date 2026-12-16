import { HIDDEN_VALUE, parseRedactionPath, type RedactionNote } from '@novu/shared';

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

function toSegments(path: RedactionPath): string[] {
  const segments = typeof path === 'string' ? parseRedactionPath(path) : path;

  // An index and a key of digits read the same, so a viewer's `'0'` matches the note's `0`.
  return segments.map(String);
}

function isAtOrInside(path: readonly string[], entry: readonly string[]): boolean {
  return entry.length <= path.length && entry.every((segment, index) => segment === path[index]);
}

function isInsideBlock(note: RedactionNote, path: readonly string[]): boolean {
  return note.wholeBlocks.some((block) => isAtOrInside(path, toSegments(block)));
}

/**
 * Whether Hide hid the value at `path`: the note lists it, or it's inside a block hidden whole. The parent of a hidden
 * value isn't hidden itself.
 */
export function isHiddenPath(note: RedactionNote | undefined, path: RedactionPath): boolean {
  if (!note) {
    return false;
  }

  const segments = toSegments(path);
  const isListed = note.hidden.some((entry) => {
    const listed = toSegments(entry);

    return listed.length === segments.length && isAtOrInside(segments, listed);
  });

  return isListed || isInsideBlock(note, segments);
}

/**
 * Whether the value at `path` is a block Hide hid whole, or inside one: every value in it reads `••••••`. Screens that
 * draw a Hidden block in place of such a value (custom data, Slack connections) ask this.
 */
export function isWholeBlock(note: RedactionNote | undefined, path: RedactionPath): boolean {
  return note ? isInsideBlock(note, toSegments(path)) : false;
}

const PREVIEW_PROFILE_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'avatar'] as const;

/** A subscriber as the preview context shows it: custom data may read as one `••••••`, and the note is left out. */
export type PreviewSubscriber<T extends { data?: unknown }> = Omit<T, 'data' | 'redaction'> & {
  data?: T['data'] | typeof HIDDEN_VALUE;
};

/**
 * The subscriber a picker puts into a workflow preview (test workflow, step preview). Every profile value the note
 * hides (`firstName`, `lastName`, `email`, `phone`, `avatar`) reads `••••••`, and custom data hidden as a block reads
 * as one `••••••` rather than an object of masked values. Everything else, such as `subscriberId`, `locale` and
 * `timezone`, stays as it is.
 */
export function toPreviewSubscriber<T extends { data?: unknown; redaction?: RedactionNote }>(
  subscriber: T,
  note: RedactionNote | undefined
): PreviewSubscriber<T> {
  const { redaction: _redaction, ...rest } = subscriber;
  const preview: Record<string, unknown> = rest;

  for (const field of PREVIEW_PROFILE_FIELDS) {
    if (isHiddenPath(note, field)) {
      preview[field] = HIDDEN_VALUE;
    }
  }

  if (isHiddenPath(note, 'data')) {
    preview.data = HIDDEN_VALUE;
  }

  return preview as PreviewSubscriber<T>;
}
