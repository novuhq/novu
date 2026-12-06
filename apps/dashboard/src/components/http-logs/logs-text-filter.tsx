import { useEffect, useState } from 'react';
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
};

/** A text filter that shows each key typed at once and reports the text once typing pauses: one query, not one per key. */
export function LogsTextFilter({ title, placeholder, value, onChange, normalize }: LogsTextFilterProps) {
  const [draft, setDraft] = useState(value);
  const debouncedOnChange = useDebounce(onChange, TYPING_PAUSE_MS);

  // A change made elsewhere, such as Clear filters, replaces the text and drops a pending report.
  useEffect(() => {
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
