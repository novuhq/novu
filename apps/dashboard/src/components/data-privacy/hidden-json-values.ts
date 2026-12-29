import { HIDDEN_VALUE, isHiddenValue } from '@novu/shared';
import type { HiddenTextPart } from './hidden-text-parts';

const QUOTED_HIDDEN_VALUE = JSON.stringify(HIDDEN_VALUE);

/** Every JSON string, past any escaped quote, with the colon after it when it is a key. */
const JSON_STRING = /"(?:[^"\\]|\\.)*"(?:\s*:)?/g;

function isJson(text: string): boolean {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
}

/**
 * Splits JSON text, such as a step's raw data as `formatJSONString` lays it out, around the values Hide replaced, so
 * each can be drawn as a chip in place while the keys and the rest stay as written. A key, or a string that only
 * contains `••••••`, stays text, and so does text that isn't JSON, such as a provider's error. Raw data Hide hid whole
 * arrives as a bare `••••••` and is one hidden part.
 */
export function splitHiddenJsonValues(text: string): HiddenTextPart[] {
  if (isHiddenValue(text)) {
    return [{ type: 'hidden' }];
  }

  if (!isJson(text)) {
    return text ? [{ type: 'text', text }] : [];
  }

  const parts: HiddenTextPart[] = [];
  let textStart = 0;

  // A key carries its colon, so only a value reads exactly as the quoted hidden value.
  for (const { 0: quoted, index } of text.matchAll(JSON_STRING)) {
    if (quoted !== QUOTED_HIDDEN_VALUE) {
      continue;
    }

    if (index > textStart) {
      parts.push({ type: 'text', text: text.slice(textStart, index) });
    }

    parts.push({ type: 'hidden' });
    textStart = index + quoted.length;
  }

  if (textStart < text.length) {
    parts.push({ type: 'text', text: text.slice(textStart) });
  }

  return parts;
}
