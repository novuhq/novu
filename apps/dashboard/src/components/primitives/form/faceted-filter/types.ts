import { ComponentType } from 'react';

export type ValueType = 'single' | 'multi' | 'text';
export type SizeType = 'default' | 'small';

export interface FilterOption {
  label: string;
  value: string;
  disabled?: boolean;
  icon?: ComponentType<{ className?: string }>;
  /** Options that share a group are listed under its heading, in the order given. */
  group?: string;
}

export interface FacetedFilterProps {
  title?: string;
  type?: ValueType;
  size?: SizeType;
  options?: FilterOption[];
  selected?: string[];
  onSelect?: (values: string[]) => void;
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  icon?: ComponentType<{ className?: string }>;
  hideTitle?: boolean;
  hidePlusIcon?: boolean;
  hideSearch?: boolean;
  hideClear?: boolean;
  className?: string;
  trailingNode?: React.ReactNode;
  disabled?: boolean;
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
  isLoading?: boolean;
  /** Shown in place of the options when they couldn't be loaded, with a way to try again. */
  loadError?: FilterLoadError;
  /** Extra classes for each option's label, such as a code font. */
  optionLabelClassName?: string;
  /**
   * Locks the filter, saying why on hover: the empty chip with a lock in place of the plus and its title disabled, which
   * doesn't open. For a filter the member can't use, such as a search Hide refuses. It shows no value, so keep a locked
   * filter's value out of the query.
   */
  lockedReason?: React.ReactNode;
  /** Makes each group's heading pick the whole group (multi only). */
  groupSelection?: FilterGroupSelection;
  /** What the button names as picked, in place of the picked options' labels, such as a group picked whole. */
  selectedLabels?: string[];
}

export interface FilterGroupSelection {
  /** Whether a group's heading shows as picked: all of the group, part of it, or none. */
  stateOf: (group: string) => boolean | 'indeterminate';
  /** Picks the whole group, or clears it when all of it is picked. */
  onToggle: (group: string) => void;
}

export interface FilterLoadError {
  message: string;
  onRetry: () => void;
}
