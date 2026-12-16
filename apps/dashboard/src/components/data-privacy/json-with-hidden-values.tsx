import { useMemo } from 'react';
import { splitHiddenJsonValues } from './hidden-json-values';
import { HiddenTextParts } from './hidden-text-parts';

/** JSON text as written, each value Hide replaced drawn as the Hidden value chip in place, its key kept. */
export function JsonWithHiddenValues({ text }: { text: string }) {
  const parts = useMemo(() => splitHiddenJsonValues(text), [text]);

  return <HiddenTextParts parts={parts} />;
}
