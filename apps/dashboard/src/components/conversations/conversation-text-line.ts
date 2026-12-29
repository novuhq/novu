import { isHiddenValue } from '@novu/shared';
import type { HiddenTextPart } from '@/components/data-privacy/hidden-text-parts';

/** A line the dashboard writes about an activity: text, with a hidden part for each field Hide hid. */
export type TextLine = readonly HiddenTextPart[];

/**
 * Builds a line from a template and an activity's fields, such as ``textLine`Answered by ${actor}: ${text}` ``. A field
 * whose whole value Hide replaced becomes a hidden part, drawn as the Hidden value chip; the template and every other
 * field stay text, so text that only contains bullets is never taken for a hidden value.
 */
export function textLine(strings: TemplateStringsArray, ...fields: unknown[]): TextLine {
  const parts: HiddenTextPart[] = [];
  let pending = '';

  const flush = () => {
    if (pending) {
      parts.push({ type: 'text', text: pending });
      pending = '';
    }
  };

  strings.forEach((template, index) => {
    pending += template;

    if (index >= fields.length) {
      return;
    }

    const field = fields[index];

    if (isHiddenValue(field)) {
      flush();
      parts.push({ type: 'hidden' });
    } else {
      pending += String(field);
    }
  });
  flush();

  return parts;
}
