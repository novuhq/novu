import { Check, Minus } from 'lucide-react';
import { useRef } from 'react';
import { cn } from '../../../../../utils/ui';
import { useKeyboardNavigation } from '../hooks/use-keyboard-navigation';
import { FilterGroupSelection, FilterLoadError as FilterLoadErrorType, FilterOption, SizeType } from '../types';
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
  groupSelection?: FilterGroupSelection;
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
  groupSelection,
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
            <span className="text-xs text-fg-muted">Loading...</span>
          </div>
        ) : loadError ? (
          <FilterLoadError {...loadError} />
        ) : options.length === 0 && searchQuery ? (
          <div className="flex items-center justify-center p-4">
            <span className="text-xs text-fg-muted">No results found</span>
          </div>
        ) : (
          options.map((option, index) => {
            const isSelected = selectedValues.has(option.value);
            const isFocused = index === focusedIndex;
            const startsGroup = Boolean(option.group) && option.group !== options[index - 1]?.group;

            // An option keeps its group's heading with it, so scrolling up to it shows the heading too.
            return (
              <div key={option.value} data-option-index={index} className="flex flex-col gap-1">
                {startsGroup &&
                  (groupSelection && option.group ? (
                    <GroupHeading
                      group={option.group}
                      state={groupSelection.stateOf(option.group)}
                      onToggle={groupSelection.onToggle}
                    />
                  ) : (
                    <div className="px-1 pb-0.5 pt-1.5 text-label-2xsmall-plus font-medium uppercase leading-4 text-fg-muted">
                      {option.group}
                    </div>
                  ))}
                <div
                  onClick={() => onSelect(option.value)}
                  onMouseEnter={() => setFocusedIndex(index)}
                  className={cn(
                    'flex cursor-pointer items-center rounded-[6px] p-1 hover:bg-subtle',
                    isSelected && 'bg-subtle',
                    isFocused && 'ring-1 ring-neutral-200'
                  )}
                >
                  {option.icon && <option.icon className="mr-2 h-4 w-4 text-neutral-500" />}
                  <span className={cn('text-label-xsmall font-normal text-neutral-700', optionLabelClassName)}>
                    {option.label}
                  </span>
                  {isSelected && (
                    <div className={'ml-auto'}>
                      <Check className="h-2.5 w-2.5 text-fg-subtle" />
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

/**
 * A group's heading that picks the whole group, drawn like the plain heading with a tick on the right like an option's:
 * a check when all of the group is picked, a dash when part of it is.
 */
function GroupHeading({
  group,
  state,
  onToggle,
}: {
  group: string;
  state: boolean | 'indeterminate';
  onToggle: (group: string) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={state === 'indeterminate' ? 'mixed' : state}
      onClick={() => onToggle(group)}
      className={cn(
        'flex items-center rounded-[6px] px-1 pb-0.5 pt-1.5 text-left text-label-2xsmall-plus font-medium uppercase leading-4',
        'text-fg-muted outline-none transition-colors duration-150 ease-out',
        'hover:bg-subtle hover:text-fg-subtle focus-visible:ring-1 focus-visible:ring-neutral-200'
      )}
    >
      <span className="flex-1">{group}</span>
      {/* The tick zooms in as it swaps, by CSS, so a heading picked or cleared doesn't blink. */}
      <span
        key={String(state)}
        className="ml-auto flex animate-in fade-in-0 zoom-in-50 duration-150 ease-out motion-reduce:animate-none"
      >
        {state === true && <Check className="h-2.5 w-2.5 text-fg-subtle" />}
        {state === 'indeterminate' && <Minus className="h-2.5 w-2.5 text-fg-subtle" />}
      </span>
    </button>
  );
}
