import { useEffect, useRef, useState } from 'react';
import { FacetedFormFilter } from '@/components/primitives/form/faceted-filter/facated-form-filter';
import { useDebounce } from '@/hooks/use-debounce';

const TYPING_PAUSE_MS = 400;

type LogsTextFilterProps = {
  title: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  /** Rewrites the input as it is typed, such as keeping only a key's last 4 characters. */
  normalize?: (value: string) => string;
  /** The filter value typed text stands for, such as none for a key ending still being typed (default: the text). */
  toValue?: (text: string) => string;
};

/** A text filter that shows each key typed at once and reports the text once typing pauses: one query per pause. */
export function LogsTextFilter({ title, placeholder, value, onChange, normalize, toValue }: LogsTextFilterProps) {
  const [draft, setDraft] = useState(value);
  // The value this filter last reported, trimmed as the URL keeps it. It comes back as `value`, by which time the user
  // may be typing more, so it must not replace the text; text standing for the same value isn't reported again.
  const reported = useRef(value);
  const debouncedOnChange = useDebounce((text: string) => {
    const next = (toValue ? toValue(text) : text).trim();

    if (next === reported.current) return;

    reported.current = next;
    onChange(next);
  }, TYPING_PAUSE_MS);

  // A value changed elsewhere, such as by Clear filters or a link, replaces the text and drops a pending report.
  useEffect(() => {
    if (value === reported.current) return;

    reported.current = value;
    debouncedOnChange.cancel();
    setDraft(value);
  }, [value, debouncedOnChange]);

  const handleChange = (input: string) => {
    const text = normalize ? normalize(input) : input;

    // A key the normalizer drops, such as a space in a key ending, changes nothing.
    if (text === draft) return;

    setDraft(text);
    debouncedOnChange(text);
  };

  return (
    <FacetedFormFilter
      type="text"
      size="small"
      title={title}
      value={draft}
      onChange={handleChange}
      placeholder={placeholder}
    />
  );
}
