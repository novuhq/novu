import { PlusCircle } from 'lucide-react';
import * as React from 'react';
import { RiLockLine } from 'react-icons/ri';
import { DataPrivacyTooltipContent } from '@/components/settings/data-privacy-info';
import { cn } from '../../../../utils/ui';
import { Button } from '../../button';
import { Popover, PopoverContent, PopoverTrigger } from '../../popover';
import { Tooltip, TooltipTrigger } from '../../tooltip';
import { FilterBadge } from './components/filter-badge';
import { MultiFilterContent } from './components/multi-filter-content';
import { SingleFilterContent } from './components/single-filter-content';
import { TextFilterContent } from './components/text-filter-content';
import { STYLES } from './styles';
import { FacetedFilterProps, FilterOption, SizeType } from './types';

function getTriggerClassName(size: SizeType, isEmpty: boolean, className: string | undefined) {
  return cn(
    'h-10 border-neutral-300 bg-white px-3 text-fg-subtle',
    'hover:border-neutral-300 hover:bg-neutral-50/30 hover:text-fg-base',
    'rounded-lg border-neutral-200 shadow-xs ring-0 ring-offset-0 transition-colors duration-200 ease-out',
    '[&:disabled:not(.loading)]:shadow-none',
    STYLES.size[size].trigger,
    isEmpty && 'border border-dashed px-1.5 hover:border-neutral-300',
    !isEmpty && 'border bg-white',
    className
  );
}

/**
 * The empty chip with a lock, which doesn't open and says why on hover. Draw it alone for a filter that doesn't exist
 * but would be refused anyway, such as a search Hide refuses; lock a real filter with `lockedReason`.
 */
export function LockedFilter({
  title,
  size,
  reason,
  className,
}: Pick<FacetedFilterProps, 'title' | 'className'> & { size: SizeType; reason: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="secondary"
          mode="outline"
          size="sm"
          aria-disabled
          // A click would close the tooltip, the only thing the chip has to say.
          onClick={(event) => event.preventDefault()}
          className={getTriggerClassName(
            size,
            true,
            cn('cursor-default hover:border-neutral-200 hover:bg-white hover:shadow-xs', className)
          )}
        >
          <div className="flex items-center gap-1">
            <RiLockLine className="text-fg-disabled h-4 w-4" aria-hidden />
            <span className="text-fg-disabled text-label-xsmall font-normal">{title}</span>
          </div>
        </Button>
      </TooltipTrigger>
      <DataPrivacyTooltipContent>{reason}</DataPrivacyTooltipContent>
    </Tooltip>
  );
}

export function FacetedFormFilter({
  title,
  type = 'multi',
  size = 'default',
  options = [],
  selected = [],
  onSelect,
  value = '',
  onChange,
  placeholder,
  open,
  onOpenChange,
  icon: Icon,
  hideTitle = false,
  hidePlusIcon = false,
  hideSearch = false,
  hideClear = false,
  className,
  trailingNode,
  disabled,
  searchQuery: controlledSearchQuery,
  onSearchQueryChange,
  isLoading = false,
  loadError,
  optionLabelClassName,
  lockedReason,
  groupSelection,
  selectedLabels,
}: FacetedFilterProps) {
  const [internalSearchQuery, setInternalSearchQuery] = React.useState('');
  const [internalOpen, setInternalOpen] = React.useState(false);
  const isOpen = open ?? internalOpen;
  // What is typed shows at once: `value` can come back later, such as from the URL, and would drop keys typed meanwhile.
  const [draftValue, setDraftValue] = React.useState(value);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [contentRef, contentMinWidth] = useWidestWidth();

  const isSearchControlled = controlledSearchQuery !== undefined && onSearchQueryChange !== undefined;
  const searchQuery = isSearchControlled ? controlledSearchQuery : internalSearchQuery;
  const setSearchQuery = isSearchControlled ? onSearchQueryChange : setInternalSearchQuery;

  const selectedValues = React.useMemo(() => new Set(selected), [selected]);
  const currentValue = React.useMemo(() => value, [value]);

  const filteredOptions = React.useMemo(() => {
    if (!searchQuery) return options;
    return options.filter((option) => option.label.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [options, searchQuery]);

  React.useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
    }
  }, [open]);

  React.useEffect(() => {
    if (!isOpen) {
      setDraftValue(value);
    }
  }, [isOpen, value]);

  const handleOpenChange = (nextOpen: boolean) => {
    setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  const handleSelect = (selectedValue: string) => {
    if (type === 'single') {
      onSelect?.([selectedValue]);
      return;
    }

    const newSelectedValues = new Set(selectedValues);

    if (newSelectedValues.has(selectedValue)) {
      newSelectedValues.delete(selectedValue);
    } else {
      newSelectedValues.add(selectedValue);
    }

    onSelect?.(Array.from(newSelectedValues));
  };

  const handleClear = () => {
    if (type === 'text') {
      setDraftValue('');
      onChange?.('');
    } else {
      onSelect?.([]);
    }

    setSearchQuery('');
  };

  const renderTriggerContent = () => {
    if (type === 'text' && currentValue) {
      return <FilterBadge content={currentValue} size={size} />;
    }

    if (selectedValues.size === 0) return null;

    const selectedCount = selectedValues.size;
    // Names given, such as a group picked whole, show in place of the ticked options' labels; one can stand for several.
    const selectedItems: Pick<FilterOption, 'value' | 'label'>[] = selectedLabels
      ? selectedLabels.map((label) => ({ value: label, label }))
      : options.filter((option) => selectedValues.has(option.value));
    const namedCount = selectedLabels ? selectedLabels.length : selectedCount;

    return (
      <>
        <div className="lg:hidden">
          <FilterBadge content={selectedCount} size={size} />
        </div>
        <div className="hidden space-x-1 lg:flex">
          {namedCount > 2 && type === 'multi' ? (
            <FilterBadge content={`${selectedCount} selected`} size={size} />
          ) : (
            selectedItems.map((option) => <FilterBadge key={option.value} content={option.label} size={size} />)
          )}
        </div>
      </>
    );
  };

  const isEmpty = type === 'text' ? !currentValue : selectedValues.size === 0;

  const shouldShowClear = React.useMemo(() => {
    if (hideClear) return false;
    if (type === 'text') return Boolean(currentValue);
    if (type === 'multi' || type === 'single') return !isEmpty;

    return false;
  }, [hideClear, type, currentValue, isEmpty]);

  const renderContent = () => {
    const commonProps = {
      inputRef,
      title,
      size,
      onClear: handleClear,
      hideSearch,
      hideClear: !shouldShowClear,
    };

    if (type === 'text') {
      return (
        <TextFilterContent
          {...commonProps}
          value={draftValue}
          onChange={(e) => {
            setDraftValue(e.target.value);
            onChange?.(e.target.value);
          }}
          placeholder={placeholder}
        />
      );
    }

    const filterProps = {
      ...commonProps,
      options: filteredOptions,
      selectedValues,
      onSelect: handleSelect,
      searchQuery,
      onSearchChange: (value: string) => setSearchQuery(value),
      isLoading,
      loadError,
      optionLabelClassName,
    };

    return type === 'single' ? (
      <SingleFilterContent {...filterProps} />
    ) : (
      <MultiFilterContent {...filterProps} groupSelection={groupSelection} />
    );
  };

  if (lockedReason) {
    return <LockedFilter title={title} size={size} reason={lockedReason} className={className} />;
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          mode="outline"
          size="sm"
          className={getTriggerClassName(size, isEmpty, className)}
          disabled={disabled}
        >
          <div className="flex items-center gap-1">
            {Icon && <Icon className="h-4 w-4 text-fg-subtle" />}
            {isEmpty && !hidePlusIcon && <PlusCircle className="h-4 w-4 text-fg-disabled" />}
            {(isEmpty || !hideTitle) && (
              <span className={cn('text-label-xsmall font-normal', isEmpty ? 'text-fg-muted' : 'text-fg-subtle')}>
                {title}
              </span>
            )}
            {!isEmpty && renderTriggerContent()}
            {trailingNode}
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        className="min-w-[245px] p-0"
        style={{ minWidth: contentMinWidth }}
        align="start"
      >
        {renderContent()}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The widest the popover has been since it opened, so a search that narrows its options doesn't make it jump. Its
 * content mounts after the popover opens, so the ref reports it.
 */
function useWidestWidth(): [(element: HTMLElement | null) => void, number | undefined] {
  const [element, setElement] = React.useState<HTMLElement | null>(null);
  const [width, setWidth] = React.useState<number>();

  React.useLayoutEffect(() => {
    setWidth(undefined);

    if (!element) return;

    const observer = new ResizeObserver(() => {
      setWidth((widest) => Math.max(widest ?? 0, element.offsetWidth));
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, [element]);

  return [setElement, width];
}

export * from './types';
