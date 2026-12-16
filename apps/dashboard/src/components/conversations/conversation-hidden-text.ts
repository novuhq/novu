import { HIDDEN_VALUE } from '@novu/shared';

/** A run of a line as written, or a value Hide replaced in it, to draw as the Hidden value chip. */
export type HiddenTextPart = { type: 'text'; text: string } | { type: 'hidden' };

/**
 * Splits a line the dashboard builds from an activity, such as "Answered by ••••••: ••••••", around each value Hide
 * replaced, so each can be drawn as a chip in place.
 */
export function splitHiddenText(text: string): HiddenTextPart[] {
  return text
    .split(HIDDEN_VALUE)
    .flatMap((segment, index): HiddenTextPart[] => [
      ...(index > 0 ? [{ type: 'hidden' } as const] : []),
      ...(segment ? [{ type: 'text', text: segment } as const] : []),
    ]);
}
