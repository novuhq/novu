import { FILTERED_VALUE, type RedactionNote } from '@novu/shared';
import { Tooltip, TooltipTrigger } from '@/components/primitives/tooltip';
import { Code, DataPrivacyTooltipContent } from '@/components/settings/data-privacy-info';

/** When Filter replaced a value, as its tooltip says: a run's values when the run finished, a request's before Novu kept it. */
export type FilteredSource = 'run' | 'request';

/**
 * Where to draw the values Filter replaced in a JSON value: the note of the item it comes from, the key it sits under in
 * that item (`payload` of a run, `requestBody` of a request) and when they were filtered.
 */
export type FilteredValues = {
  note: RedactionNote | undefined;
  root: string;
  source: FilteredSource;
};

type FilteredValueProps = {
  /** The sensitive field entry the value's key matched (`getFilteredWord`). */
  word: string;
  source: FilteredSource;
};

function FilteredValueTooltip({ word, source }: FilteredValueProps) {
  const matched = <Code>{word}</Code>;

  return source === 'run' ? (
    <>Filtered when the workflow run finished. Matches {matched}.</>
  ) : (
    <>Filtered because the key matches {matched}. Novu didn’t keep this value.</>
  );
}

/**
 * A value Filter replaced, in place of the value: `[filtered]` in code type, explaining on hover which word its key
 * matched. Draw it only where the item's note lists the value; a `[filtered]` the note leaves out was sent that way.
 */
export function FilteredValue({ word, source }: FilteredValueProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="text-neutral-500 font-code text-code-label-xsmall-plus bg-subtle rounded-4 inline-flex shrink-0 items-center px-1 tracking-[-0.02em]">
          {FILTERED_VALUE}
        </span>
      </TooltipTrigger>
      <DataPrivacyTooltipContent side="top" align="start">
        <FilteredValueTooltip word={word} source={source} />
      </DataPrivacyTooltipContent>
    </Tooltip>
  );
}
