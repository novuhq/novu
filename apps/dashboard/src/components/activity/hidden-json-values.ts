import { HIDDEN_VALUE, isHiddenValue } from '@novu/shared';

/** A run of JSON text as written, or a value Hide replaced, to draw as the Hidden value chip. */
export type JsonTextPart = { type: 'text'; text: string } | { type: 'hidden' };

const QUOTED_HIDDEN_VALUE = JSON.stringify(HIDDEN_VALUE);

/** The index of the quote that closes the JSON string opening at `start`, past any escaped quote. */
function findStringEnd(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === '\\') {
      index++;
    } else if (text[index] === '"') {
      return index;
    }
  }

  return text.length - 1;
}

/** A JSON string followed by a colon is a key. */
function isKey(text: string, afterString: number): boolean {
  let index = afterString;

  while (index < text.length && /\s/.test(text[index])) {
    index++;
  }

  return text[index] === ':';
}

/**
 * Splits JSON text, such as a step's raw data as `formatJSONString` lays it out, around the values Hide replaced, so
 * each can be drawn as a chip in place while the keys and the rest stay as written. A key, or a string that only
 * contains `••••••`, stays text. Raw data Hide hid whole arrives as a bare `••••••` and is one hidden part.
 */
export function splitHiddenJsonValues(text: string): JsonTextPart[] {
  if (isHiddenValue(text)) {
    return [{ type: 'hidden' }];
  }

  const parts: JsonTextPart[] = [];
  let textStart = 0;
  let index = 0;

  while (index < text.length) {
    if (text[index] !== '"') {
      index++;
      continue;
    }

    const stringEnd = findStringEnd(text, index);

    if (text.slice(index, stringEnd + 1) === QUOTED_HIDDEN_VALUE && !isKey(text, stringEnd + 1)) {
      if (index > textStart) {
        parts.push({ type: 'text', text: text.slice(textStart, index) });
      }

      parts.push({ type: 'hidden' });
      textStart = stringEnd + 1;
    }

    index = stringEnd + 1;
  }

  if (textStart < text.length) {
    parts.push({ type: 'text', text: text.slice(textStart) });
  }

  return parts;
}
