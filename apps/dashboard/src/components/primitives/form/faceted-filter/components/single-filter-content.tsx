import { useRef } from 'react';
import { cn } from '../../../../../utils/ui';
import { Label } from '../../../label';
import { RadioGroup, RadioGroupItem } from '../../../radio-group';
import { useKeyboardNavigation } from '../hooks/use-keyboard-navigation';
import { FilterLoadError as FilterLoadErrorType, FilterOption, SizeType } from '../types';
import { BaseFilterContent } from './base-filter-content';
import { FilterLoadError } from './filter-load-error';

interface SingleFilterContentProps {
  inputRef: React.RefObject<HTMLInputElement | null>;
  title?: string;
  options: FilterOption[];
  selectedValues: Set<string>;
  onSelect: (value: string) => void;
  onClear: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  size: SizeType;
  hideSearch?: boolean;
  hideClear?: boolean;
  isLoading?: boolean;
  loadError?: FilterLoadErrorType;
}

export function SingleFilterContent({
  inputRef,
  title,
  options,
  selectedValues,
  onSelect,
  onClear,
  searchQuery,
  onSearchChange,
  size,
  hideSearch = false,
  hideClear = false,
  isLoading = false,
  loadError,
}: SingleFilterContentProps) {
  const currentValue = Array.from(selectedValues)[0] || '';
  const listRef = useRef<HTMLDivElement>(null);
  const { focusedIndex, setFocusedIndex } = useKeyboardNavigation({
    options,
    onSelect,
    initialSelectedValue: currentValue,
    enabled: !isLoading && !loadError,
    listRef,
  });

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onSearchChange(e.target.value);
  };

  return (
    <BaseFilterContent
      inputRef={inputRef}
      title={title}
      onClear={onClear}
      size={size}
      hideSearch={hideSearch}
      hideClear={hideClear}
      searchValue={searchQuery}
      onSearchChange={handleSearchChange}
      searchPlaceholder={`Search ${title}...`}
      showNavigationFooter={true}
    >
      {isLoading ? (
        <div className="flex items-center justify-center p-4">
          <span className="text-xs text-fg-muted">Loading...</span>
        </div>
      ) : loadError ? (
        <FilterLoadError {...loadError} />
      ) : options.length === 0 && searchQuery ? (
        <div className="flex items-center justify-center p-4">
          <span className="text-xs text-fg-muted">No results found</span>
        </div>
      ) : (
        <RadioGroup
          ref={listRef}
          value={currentValue}
          onValueChange={onSelect}
          className={cn('flex flex-col gap-1 p-1')}
        >
          {options.map((option, index) => {
            const isFocused = index === focusedIndex;
            const isDisabled = option.disabled;

            return (
              <div
                key={option.value}
                data-option-index={index}
                className={cn(
                  'flex items-center justify-between rounded-[4px] p-1.5',
                  isFocused && 'bg-neutral-50 ring-1 ring-neutral-200',
                  isDisabled && 'cursor-default'
                )}
                onMouseEnter={() => setFocusedIndex(index)}
                onClick={() => !isDisabled && onSelect(option.value)}
              >
                <div className="flex items-center gap-2">
                  <RadioGroupItem value={option.value} id={option.value} disabled={isDisabled} />
                  <Label
                    className={cn('text-label-xsmall-plus font-medium', isDisabled && 'cursor-default')}
                    htmlFor={option.value}
                    disabled={isDisabled}
                  >
                    {option.label}
                  </Label>
                </div>
                {option.icon && <option.icon />}
              </div>
            );
          })}
        </RadioGroup>
      )}
    </BaseFilterContent>
  );
}
