import { toSentenceArgsValidator } from './to-sentence.validator';
import { LiquidFilterIssue } from './types';

type FilterValidators = {
  // biome-ignore lint/suspicious/noExplicitAny: each filter validator takes its own arguments; the template parser passes them as unknown[].
  [key: string]: (...args: any[]) => LiquidFilterIssue[];
};

export const FILTER_VALIDATORS: FilterValidators = {
  toSentence: toSentenceArgsValidator,
};
