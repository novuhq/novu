import { Liquid, LiquidOptions } from 'liquidjs';
import { digest } from '../filters/digest';
import { pluralize } from '../filters/pluralize';
import { toSentence } from '../filters/to-sentence';
/**
 * Default output escape function that properly handles objects, arrays, and strings with newlines.
 *
 * @param output - The value to escape
 * @returns The escaped value as a string
 */
export function defaultOutputEscape(output: unknown): string {
  // For objects and arrays, use the existing function
  if (Array.isArray(output) || (typeof output === 'object' && output !== null)) {
    return stringifyDataStructureWithSingleQuotes(output);
  }
  // For strings, escape special JSON characters: backslashes, double quotes, and newlines
  else if (typeof output === 'string') {
    return output
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t');
  } else {
    return output === undefined || output === null ? '' : String(output as unknown);
  }
}

/**
 * Converts a data structure to a string with single quotes,
 * converting primitives to strings.
 * @param value The value to convert
 * @returns A string with single quotes around objects and arrays, and the stringified value itself if it's not an object or array
 */
export const stringifyDataStructureWithSingleQuotes = (value: unknown, spaces: number = 0): string => {
  if (Array.isArray(value) || (typeof value === 'object' && value !== null)) {
    const valueStringified = JSON.stringify(value, null, spaces);
    const valueSingleQuotes = valueStringified.replace(/"/g, "'");
    const valueEscapedNewLines = valueSingleQuotes.replace(/\n/g, '\\n');

    return valueEscapedNewLines;
  } else {
    return value === undefined || value === null ? '' : String(value as unknown);
  }
};

/**
 * DoS limits for rendering untrusted templates. LiquidJS renders on the event loop, so an
 * unbounded loop or range blocks the whole process. Each limit applies per `parse()`/`render()` call.
 */
export const LIQUID_ENGINE_LIMITS = {
  /** Max template length in characters per `parse()` call. */
  parseLimit: 10_000_000,
  /** Max wall-clock milliseconds per `render()` call. */
  renderLimit: 2_000,
  /** Max allocation units (string chars, array items, range size) per `render()` call. */
  memoryLimit: 20_000_000,
} as const;

/** Callers may tighten a limit, never loosen or remove it. */
function capLimit(requested: number | undefined, max: number): number {
  return typeof requested === 'number' && requested > 0 ? Math.min(requested, max) : max;
}

/**
 * Creates a configured Liquid instance with Novu's default settings.
 *
 * @param options - LiquidJS options. Note: By default, this uses a custom outputEscape function
 *   that escapes special JSON characters. If you need different escaping behavior (e.g., for HTML
 *   rendering), you can override the outputEscape function in the options.
 *
 * Templates come from untrusted control values, so file tags (`render`, `include`, `layout`) must
 * never reach the disk. An empty in-memory `templates` map replaces liquidjs's default Node
 * filesystem (rooted at the process cwd); it is set after `options` so callers cannot re-enable it.
 * For the same reason `parseLimit`, `renderLimit` and `memoryLimit` are capped at
 * {@link LIQUID_ENGINE_LIMITS}: a render that exceeds them throws instead of holding the event loop.
 */
export function createLiquidEngine(options?: LiquidOptions): Liquid {
  const liquidEngine = new Liquid({
    outputEscape: defaultOutputEscape,
    ...options,
    templates: Object.create(null),
    parseLimit: capLimit(options?.parseLimit, LIQUID_ENGINE_LIMITS.parseLimit),
    renderLimit: capLimit(options?.renderLimit, LIQUID_ENGINE_LIMITS.renderLimit),
    memoryLimit: capLimit(options?.memoryLimit, LIQUID_ENGINE_LIMITS.memoryLimit),
  });

  // Register default filters
  liquidEngine.registerFilter('json', (value: unknown, spaces: number) =>
    stringifyDataStructureWithSingleQuotes(value, spaces)
  );
  liquidEngine.registerFilter('digest', digest);
  liquidEngine.registerFilter('toSentence', toSentence);
  liquidEngine.registerFilter('pluralize', pluralize);

  return liquidEngine;
}
