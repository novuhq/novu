import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { FilterOption } from '../types';

interface UseKeyboardNavigationProps {
  options: FilterOption[];
  onSelect: (value: string) => void;
  initialSelectedValue?: string;
  /** Off while the options are hidden, such as while they load or failed to, so Enter reaches what has focus. */
  enabled?: boolean;
  /** The list of options, each marked with `data-option-index`: the arrow keys scroll it to the option they reach. */
  listRef?: RefObject<HTMLElement | null>;
}

export function useKeyboardNavigation({
  options,
  onSelect,
  initialSelectedValue,
  enabled = true,
  listRef,
}: UseKeyboardNavigationProps) {
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);
  // Only the arrow keys scroll: an option the pointer is on is already in view.
  const shouldScrollRef = useRef(false);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!enabled || options.length === 0) return;

      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          shouldScrollRef.current = true;
          setFocusedIndex((prev) => (prev < options.length - 1 ? prev + 1 : prev));
          break;
        case 'ArrowUp':
          e.preventDefault();
          shouldScrollRef.current = true;
          setFocusedIndex((prev) => (prev > 0 ? prev - 1 : prev));
          break;
        case 'Enter':
          // A focused button, such as a group's heading or Reset, takes Enter itself: the browser clicks it.
          if (e.target instanceof Element && e.target.closest('button')) {
            break;
          }

          e.preventDefault();

          if (focusedIndex >= 0 && focusedIndex < options.length) {
            onSelect(options[focusedIndex].value);
          }

          break;
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [enabled, focusedIndex, options, onSelect]);

  useEffect(() => {
    if (!shouldScrollRef.current || focusedIndex < 0) return;

    shouldScrollRef.current = false;
    listRef?.current
      ?.querySelector<HTMLElement>(`[data-option-index="${focusedIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [focusedIndex, listRef]);

  // Initialize focusedIndex based on selected value
  useEffect(() => {
    if (initialSelectedValue) {
      const index = options.findIndex((option) => option.value === initialSelectedValue);

      if (index !== -1) {
        setFocusedIndex(index);
      }
    }
  }, [initialSelectedValue, options]);

  const focusWithPointer = useCallback((index: number) => {
    shouldScrollRef.current = false;
    setFocusedIndex(index);
  }, []);

  return {
    focusedIndex,
    setFocusedIndex: focusWithPointer,
  };
}
