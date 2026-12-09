import { Check } from 'lucide-react';
import { useRef } from 'react';
import { cn } from '../../../../../utils/ui';
import { useKeyboardNavigation } from '../hooks/use-keyboard-navigation';
import { FilterLoadError as FilterLoadErrorType, FilterOption, SizeType } from '../types';
import { BaseFilterContent } from './base-filter-content';
import { FilterLoadError } from './filter-load-error';

type MultiFilterContentProps = {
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
  optionLabelClassName?: string;
};

export function MultiFilterContent({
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
  optionLabelClassName,
}: MultiFilterContentProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const { focusedIndex, setFocusedIndex } = useKeyboardNavigation({
    options,
    onSelect,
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
      <div ref={listRef} className={cn('flex flex-col gap-1 p-1')}>
        {isLoading ? (
          <div className="flex items-center justify-center p-4">
            <span className="text-xs text-neutral-400">Loading...</span>
          </div>
        ) : loadError ? (
          <FilterLoadError {...loadError} />
        ) : options.length === 0 && searchQuery ? (
          <div className="flex items-center justify-center p-4">
            <span className="text-xs text-neutral-400">No results found</span>
          </div>
        ) : (
          options.map((option, index) => {
            const isSelected = selectedValues.has(option.value);
            const isFocused = index === focusedIndex;
            const startsGroup = Boolean(option.group) && option.group !== options[index - 1]?.group;

            // An option keeps its group's heading with it, so scrolling up to it shows the heading too.
            return (
              <div key={option.value} data-option-index={index} className="flex flex-col gap-1">
                {startsGroup && (
                  <div className="px-1 pb-0.5 pt-1.5 text-[11px] font-medium uppercase leading-4 text-neutral-400">
                    {option.group}
                  </div>
                )}
                <div
                  onClick={() => onSelect(option.value)}
                  onMouseEnter={() => setFocusedIndex(index)}
                  className={cn(
                    'flex cursor-pointer items-center rounded-[6px] p-1 hover:bg-[#F8F8F8]',
                    isSelected && 'bg-[#F8F8F8]',
                    isFocused && 'ring-1 ring-neutral-200'
                  )}
                >
                  {option.icon && <option.icon className="mr-2 h-4 w-4 text-[#737373]" />}
                  <span className={cn('text-xs font-normal text-[#404040]', optionLabelClassName)}>{option.label}</span>
                  {isSelected && (
                    <div className={'ml-auto'}>
                      <Check className="h-2.5 w-2.5 text-neutral-600" />
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </BaseFilterContent>
  );
}
