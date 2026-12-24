/*
 * Template validation for the `toSentence` filter, used by Novu's API through `@novu/framework/internal`.
 * Kept apart from the filter itself: it needs `zod`, an optional peer dependency, and the filter is loaded by every
 * bridge.
 */
import { Filter, TokenKind } from 'liquidjs';
import { NumberToken, QuotedToken } from 'liquidjs/dist/tokens';
import { z } from 'zod';
import {
  DEFAULT_KEY_PATH,
  DEFAULT_LAST_WORD_CONNECTOR,
  DEFAULT_LIMIT,
  DEFAULT_OVERFLOW_SUFFIX,
  DEFAULT_TWO_WORDS_CONNECTOR,
  DEFAULT_WORDS_CONNECTOR,
} from './to-sentence.defaults';
import { LiquidFilterIssue } from './types';

const ARG_INDEX_TO_ARG_NAME: Record<number, string> = {
  0: 'keyPath',
  1: 'limit',
  2: 'overflowSuffix',
  3: 'wordsConnector',
  4: 'twoWordsConnector',
  5: 'lastWordConnector',
};

/** The type each argument takes, named in issue messages. Zod v3 and v4 issues describe it differently. */
const ARG_TYPES: Record<string, 'string' | 'number'> = {
  keyPath: 'string',
  limit: 'number',
  overflowSuffix: 'string',
  wordsConnector: 'string',
  twoWordsConnector: 'string',
  lastWordConnector: 'string',
};

/**
 * Validate the arguments for the toSentence filter
 * @param options Options for validation. Can include requireKeyPath to make keyPath required.
 * @param args The arguments for the toSentence filter
 * @returns An array of issues with the validation errors
 */
export function toSentenceArgsValidator(
  options: { requireKeyPath?: boolean } = {},
  ...args: Filter['args']
): LiquidFilterIssue[] {
  const { requireKeyPath = false } = options;
  const issues: LiquidFilterIssue[] = [];
  if (args.length < 1) {
    issues.push({
      message: 'Expected at least 1 argument',
      begin: 0,
      end: 0,
      value: '',
    });

    return issues;
  }

  const argsSchema = z.object({
    keyPath: requireKeyPath ? z.string().min(1, 'must be non-empty') : z.string().optional().default(DEFAULT_KEY_PATH),
    limit: z
      .number()
      .optional()
      .default(DEFAULT_LIMIT)
      .refine((val) => {
        return val >= 0;
      }, 'must be greater than or equal to 0'),
    overflowSuffix: z.string().optional().default(DEFAULT_OVERFLOW_SUFFIX),
    wordsConnector: z.string().optional().default(DEFAULT_WORDS_CONNECTOR),
    twoWordsConnector: z.string().optional().default(DEFAULT_TWO_WORDS_CONNECTOR),
    lastWordConnector: z.string().optional().default(DEFAULT_LAST_WORD_CONNECTOR),
  });

  const argsObject: Record<string, number | string> = {};
  args.forEach((arg, index) => {
    if (!Array.isArray(arg)) {
      let value: string | number = arg.getText();
      if (arg.kind === TokenKind.Quoted) {
        value = (arg as QuotedToken).content;
      } else if (arg.kind === TokenKind.Number) {
        value = (arg as NumberToken).content;
      }
      const argName = ARG_INDEX_TO_ARG_NAME[index];
      argsObject[argName] = value;
    }
  });

  const result = argsSchema.safeParse(argsObject);

  if (!result.success) {
    for (const error of result.error.issues) {
      const path = String(error.path[0]);
      const type = ARG_TYPES[path] ?? 'string';
      const argIndexToArgName = Object.entries(ARG_INDEX_TO_ARG_NAME).find(([_, argName]) => argName === path);
      const argIndex = argIndexToArgName ? parseInt(argIndexToArgName[0], 10) : null;
      const token = typeof argIndex === 'number' ? args[argIndex] : null;

      if (token && !Array.isArray(token)) {
        issues.push({
          message: `"toSentence" expects a ${type}${error.message ? ` that ${error.message}` : ''} for argument "${path}"`,
          begin: token.begin,
          end: token.end,
          value: token.getText(),
        });
      }
    }
  }

  return issues;
}
