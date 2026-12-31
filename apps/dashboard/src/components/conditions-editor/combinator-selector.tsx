import { type CombinatorSelectorProps } from 'react-querybuilder';

import { fromSafeValue, toSafeValue, toSelectOptions } from '@/components/conditions-editor/select-option-utils';
import { Select, SelectContent, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { cn } from '@/utils/ui';

export const CombinatorSelector = ({ disabled, value, options, handleOnChange, context }: CombinatorSelectorProps) => {
  return (
    <Select
      onValueChange={(e) => {
        handleOnChange(fromSafeValue(e));
        context?.saveForm();
      }}
      disabled={disabled}
      value={toSafeValue(value)}
    >
      <SelectTrigger size="2xs" className={cn('w-18 hover:bg-subtle hover:text-fg-base text-label-xsmall-plus gap-1')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className={cn('min-w-18 text-label-xsmall-plus gap-1')}>{toSelectOptions(options)}</SelectContent>
    </Select>
  );
};
